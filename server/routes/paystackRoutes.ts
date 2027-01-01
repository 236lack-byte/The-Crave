import type express from "express";
import type http from "http";
import crypto from "crypto";
import {
  getDb,
  getFieldValue,
  isUsingAdminSdkBackend,
  verifyAdminCaller,
  verifyFirebaseToken,
  resolvePaystackSecretKey
} from "../firebaseBackend.js";
import { extractFirebaseIdToken, requestAuthStorage } from "../authAndRest.js";
import {
  collectCustomerPushTokensServer,
  sendExpoPushNotification,
  isValidExpoPushToken
} from "../services/expoPushService.js";

export function registerPaystackRoutes(
  app: express.Express,
  deps: {
    server: http.Server;
    dispatchRestaurantNewOrderPush: (
      orderId: string,
      existingOrderData?: any,
      source?: "api" | "watcher" | "webhook"
    ) => Promise<any>;
  }
) {
  const db = getDb();
  const FieldValue = getFieldValue();
  const { server, dispatchRestaurantNewOrderPush } = deps;

  const getPaystackCandidateKeys = async (): Promise<string[]> => {
    const candidateKeys: string[] = [];
    if (process.env.PAYSTACK_LIVE_SECRET_KEY) candidateKeys.push(process.env.PAYSTACK_LIVE_SECRET_KEY.trim());
    if (process.env.PAYSTACK_SECRET_KEY) candidateKeys.push(process.env.PAYSTACK_SECRET_KEY.trim());
    if (process.env.PAYSTACK_TEST_SECRET_KEY) candidateKeys.push(process.env.PAYSTACK_TEST_SECRET_KEY.trim());

    if (db) {
      try {
        const settingsSnap = await db.collection('settings').doc('business').get();
        if (settingsSnap.exists) {
          const bData = settingsSnap.data() || {};
          const bank = bData.bankDetails || {};
          if (bData.paystackLiveSecretKey) candidateKeys.push(String(bData.paystackLiveSecretKey).trim());
          if (bank.paystackLiveSecretKey) candidateKeys.push(String(bank.paystackLiveSecretKey).trim());
          if (bData.paystackSecretKey) candidateKeys.push(String(bData.paystackSecretKey).trim());
          if (bank.paystackSecretKey) candidateKeys.push(String(bank.paystackSecretKey).trim());
          if (bData.paystackTestSecretKey) candidateKeys.push(String(bData.paystackTestSecretKey).trim());
          if (bank.paystackTestSecretKey) candidateKeys.push(String(bank.paystackTestSecretKey).trim());
        }
      } catch (err) {
        console.warn("Could not read business settings for Paystack keys:", err);
      }
    }

    const unique = Array.from(new Set(candidateKeys)).filter(Boolean);
    // Always prioritize live keys before test keys
    return unique.sort((a, b) => {
      const aLive = a.startsWith('sk_live_') ? 0 : 1;
      const bLive = b.startsWith('sk_live_') ? 0 : 1;
      return aLive - bLive;
    });
  };

  app.post("/api/paystack/initialize", async (req, res) => {
    const { email, amount, subaccount, transaction_charge, mode } = req.body;
    const isTestMode = mode === 'test';
    const rawEnvSecret = process.env.PAYSTACK_SECRET_KEY?.trim() || '';
    let SECRET_KEY = isTestMode
      ? (process.env.PAYSTACK_TEST_SECRET_KEY?.trim() || (rawEnvSecret.startsWith('sk_test_') ? rawEnvSecret : ''))
      : (process.env.PAYSTACK_LIVE_SECRET_KEY?.trim() || (rawEnvSecret.startsWith('sk_live_') ? rawEnvSecret : ''));

    if (!SECRET_KEY && db) {
      try {
        const settingsSnap = await db.collection('settings').doc('business').get();
        if (settingsSnap.exists) {
          const bData = settingsSnap.data() || {};
          const bank = bData.bankDetails || {};
          const bSecret = (bData.paystackSecretKey || bank.paystackSecretKey || '').trim();
          SECRET_KEY = isTestMode
            ? ((bData.paystackTestSecretKey || bank.paystackTestSecretKey || '').trim() || (bSecret.startsWith('sk_test_') ? bSecret : ''))
            : ((bData.paystackLiveSecretKey || bank.paystackLiveSecretKey || '').trim() || (bSecret.startsWith('sk_live_') ? bSecret : ''));
        }
      } catch (err) {
        console.warn("Could not read business settings for Paystack initialize key:", err);
      }
    }

    if (!SECRET_KEY) {
      console.error(`Paystack ${isTestMode ? 'test' : 'live'} secret key not configured in environment or database`);
      return res.status(500).json({ status: "error", message: `Paystack ${isTestMode ? 'test' : 'live'} secret key not configured` });
    }

    try {
      const body: any = {
        email,
        amount: Math.round(Number(amount) * 100), // convert to cents
        currency: "ZAR", // Defaulting to South African Rand based on "R" currency in UI
        callback_url: `${req.protocol}://${req.get('host')}/order-confirmation`,
      };

      if (subaccount) {
        body.subaccount = subaccount;
        body.bearer = req.body.bearer || "account"; // Platform absorbs 100% of Paystack fee on food orders
        if (transaction_charge) {
          body.transaction_charge = Math.round(Number(transaction_charge) * 100);
        }
      }

      const response = await fetch("https://api.paystack.co/transaction/initialize", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${SECRET_KEY}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify(body)
      });

      const data = await response.json();
      res.status(response.status).json(data);
    } catch (error) {
      console.error("Paystack initialization error:", error);
      res.status(500).json({ status: "error", error: "Internal server error" });
    }
  });

  const PAYSTACK_LATE_WATCH_WINDOW_MS = 60_000;
  const activePaystackWatchTimers = new Map<string, NodeJS.Timeout[]>();

  const clearPaystackWatchTimers = (reference: string) => {
    const timers = activePaystackWatchTimers.get(reference);
    if (timers && timers.length > 0) {
      timers.forEach((t) => clearTimeout(t));
    }
    activePaystackWatchTimers.delete(reference);
  };

  function stripUndefinedServer<T>(value: T): T {
    if (value === null || value === undefined) return value;
    if (Array.isArray(value)) {
      return value
        .filter((item) => item !== undefined)
        .map((item) => stripUndefinedServer(item)) as unknown as T;
    }
    if (typeof value === 'object') {
      if (value instanceof Date) return value;
      const out: Record<string, any> = {};
      for (const [k, v] of Object.entries(value as Record<string, any>)) {
        if (v !== undefined) {
          out[k] = stripUndefinedServer(v);
        }
      }
      return out as T;
    }
    return value;
  }

  async function collectCustomerPushTokensServer(
    customerId?: string,
    customerEmail?: string,
    fallbackToken?: string
  ): Promise<string[]> {
    const tokens = new Set<string>();
    const addToken = (t: unknown) => {
      if (isValidExpoPushToken(t)) {
        tokens.add(t.trim());
      }
    };

    addToken(fallbackToken);
    if (!db) return Array.from(tokens);

    let resolvedEmail = typeof customerEmail === 'string' ? customerEmail.trim() : '';
    const cleanUid = typeof customerId === 'string' ? customerId.trim() : '';

    if (cleanUid) {
      try {
        const userSnap = await db.collection('users').doc(cleanUid).get();
        if (userSnap.exists) {
          const u = userSnap.data() || {};
          addToken(u.pushToken);
          if (Array.isArray(u.pushTokens)) u.pushTokens.forEach(addToken);
          if (!resolvedEmail && typeof u.email === 'string') {
            resolvedEmail = u.email.trim();
          }
        }
      } catch {}

      try {
        const regSnap = await db.collection('push_tokens').where('userId', '==', cleanUid).get();
        regSnap.forEach((docSnap: any) => addToken(docSnap.data()?.pushToken));
      } catch {}
    }

    if (resolvedEmail && resolvedEmail.includes('@')) {
      const variants = Array.from(new Set([resolvedEmail, resolvedEmail.toLowerCase()]));
      for (const em of variants) {
        try {
          const uByEmail = await db.collection('users').where('email', '==', em).limit(5).get();
          uByEmail.forEach((docSnap: any) => {
            const u = docSnap.data() || {};
            addToken(u.pushToken);
            if (Array.isArray(u.pushTokens)) u.pushTokens.forEach(addToken);
          });
        } catch {}

        try {
          const tByEmail = await db.collection('push_tokens').where('userEmail', '==', em).get();
          tByEmail.forEach((docSnap: any) => addToken(docSnap.data()?.pushToken));
        } catch {}

        try {
          const tByLower = await db.collection('push_tokens').where('userEmailLower', '==', em.toLowerCase()).get();
          tByLower.forEach((docSnap: any) => addToken(docSnap.data()?.pushToken));
        } catch {}
      }
    }

    return Array.from(tokens);
  }

  async function verifyPaystackReferenceServer(safeRef: string): Promise<{
    status: 'success' | 'pending' | 'failed';
    gatewayMode?: 'live' | 'test';
    isLiveGateway?: boolean;
    domain?: 'live' | 'test';
    paystackStatus?: string;
    message?: string;
    confirmedVia?: string;
    data?: any;
  }> {
    const candidateKeys = await getPaystackCandidateKeys();

    if (candidateKeys.length === 0) {
      console.warn("No Paystack secret key configured, returning sandbox test approved for reference:", safeRef);
      return {
        status: "success",
        gatewayMode: "test",
        isLiveGateway: false,
        domain: "test",
        data: { reference: safeRef, status: "success", domain: "test", gateway_response: "Approved (Sandbox/Simulated)" }
      };
    }

    let lastError: any = null;
    let pendingMatch: any = null;
    let lastPaystackStatus = '';

    for (const key of candidateKeys) {
      try {
        const response = await fetch(`https://api.paystack.co/transaction/verify/${encodeURIComponent(safeRef)}`, {
          headers: { Authorization: `Bearer ${key}` }
        });

        const data = await response.json();
        const txStatus = String(data?.data?.status || '').toLowerCase();
        if (txStatus) lastPaystackStatus = txStatus;

        if (data.status && txStatus === "success") {
          const paystackDomain: 'live' | 'test' = data.data?.domain === 'live' ? 'live' : 'test';
          const isLiveGateway = paystackDomain === 'live' && key.startsWith('sk_live_');
          const gatewayMode: 'live' | 'test' = isLiveGateway ? 'live' : 'test';
          return {
            status: "success",
            gatewayMode,
            isLiveGateway,
            domain: paystackDomain,
            paystackStatus: 'success',
            data: data.data
          };
        } else if (data.status && ['pending', 'ongoing', 'queued', 'processing'].includes(txStatus)) {
          pendingMatch = {
            paystackStatus: txStatus,
            message: data.data?.gateway_response || "Payment is still being confirmed by Paystack.",
            data: data.data
          };
        } else {
          lastError = data;
        }
      } catch (error) {
        console.error("Paystack verification error with key attempt:", error);
        lastError = error;
      }
    }

    if (pendingMatch) {
      return {
        status: "pending",
        paystackStatus: pendingMatch.paystackStatus,
        message: pendingMatch.message,
        data: pendingMatch.data
      };
    }

    if (db) {
      try {
        const pendingSnap = await db.collection('pending_paystack_checkouts').doc(safeRef).get();
        if (pendingSnap.exists) {
          const pData = pendingSnap.data() || {};
          if (pData.webhookConfirmed === true && pData.paystackStatus === 'success') {
            return {
              status: "success",
              gatewayMode: pData.gatewayMode === 'live' ? 'live' : 'test',
              isLiveGateway: Boolean(pData.isLiveGateway),
              domain: pData.domain === 'live' ? 'live' : 'test',
              paystackStatus: 'success',
              confirmedVia: 'webhook',
              data: pData.verifiedPayload || { reference: safeRef, status: 'success', domain: pData.domain || 'live' }
            };
          }
        }
      } catch (whFallbackErr) {
        console.warn("Could not inspect pending_paystack_checkouts fallback:", whFallbackErr);
      }
    }

    return {
      status: "failed",
      paystackStatus: lastPaystackStatus || "unknown",
      message: lastError?.data?.gateway_response || lastError?.message || "Verification failed"
    };
  }

  async function fulfillLatePaystackOrderOnServer(
    reference: string,
    verifyResult: {
      gatewayMode?: string;
      isLiveGateway?: boolean;
      domain?: string;
      data?: any;
    },
    source: 'webhook' | 'watch_poll' | 'watch_expiry' | 'watch_start'
  ): Promise<{ ok: boolean; orderId?: string; createdOnServer?: boolean; customerNotified?: boolean }> {
    clearPaystackWatchTimers(reference);
    if (!db) return { ok: false };

    const pendingRef = db.collection('pending_paystack_checkouts').doc(reference);
    const pendingSnap = await pendingRef.get();
    const pData = pendingSnap.exists ? (pendingSnap.data() || {}) : {};

    let orderId = typeof pData.orderId === 'string' ? pData.orderId.trim() : '';
    let orderData: any = null;
    let createdOnServer = false;

    if (!orderId) {
      const existingSnap = await db.collection('orders').where('paystackReference', '==', reference).limit(1).get();
      if (!existingSnap.empty) {
        orderId = existingSnap.docs[0].id;
        orderData = existingSnap.docs[0].data() || {};
      }
    } else {
      const existingById = await db.collection('orders').doc(orderId).get();
      if (existingById.exists) {
        orderData = existingById.data() || {};
      } else {
        orderId = '';
      }
    }

    const now = new Date().toISOString();

    if (!orderId && pData?.preparedOrderData && typeof pData.preparedOrderData === 'object') {
      const draftOrder = stripUndefinedServer({ ...pData.preparedOrderData });
      const verifiedLiveGateway =
        verifyResult.isLiveGateway === true &&
        verifyResult.gatewayMode === 'live' &&
        verifyResult.domain !== 'test' &&
        !Boolean(pData.isTestAccountOrRestaurant);

      const resolvedMode: 'live' | 'test' = verifiedLiveGateway ? 'live' : 'test';
      const resolvedDomain: 'live' | 'test' = verifyResult.domain === 'live' ? 'live' : 'test';

      let debtRepaidInOrder = Number(draftOrder.debtRepaidInOrder || 0);
      let refundDebtRepaidInOrder = Number(draftOrder.refundDebtRepaidInOrder || 0);
      const restId = String(draftOrder.restaurantId || pData.restaurantId || '').trim();
      const plannedCodDebt = Math.max(0, Number(pData.plannedCodDebtRepaid || 0));
      const plannedRefundDebt = Math.max(0, Number(pData.plannedRefundDebtRepaid || 0));

      if (restId && (plannedCodDebt > 0 || plannedRefundDebt > 0) && !pData.debtRepaymentApplied) {
        try {
          const restDocRef = db.collection('restaurants').doc(restId);
          await db.runTransaction(async (tx) => {
            const restSnap = await tx.get(restDocRef);
            if (!restSnap.exists) return;
            const latest = restSnap.data() || {};
            const updateFields: Record<string, number> = {};

            const latestCod = Math.max(0, Number(latest.pendingCodDebt || 0));
            if (latestCod > 0 && plannedCodDebt > 0) {
              debtRepaidInOrder = Math.min(latestCod, Math.round(plannedCodDebt * 100) / 100);
              updateFields.pendingCodDebt = Math.max(0, Math.round((latestCod - debtRepaidInOrder) * 100) / 100);
            }

            const latestRefund = Math.max(0, Number(latest.pendingRefundDebt || 0));
            if (latestRefund > 0 && plannedRefundDebt > 0) {
              refundDebtRepaidInOrder = Math.min(latestRefund, Math.round(plannedRefundDebt * 100) / 100);
              updateFields.pendingRefundDebt = Math.max(0, Math.round((latestRefund - refundDebtRepaidInOrder) * 100) / 100);
            }

            if (Object.keys(updateFields).length > 0) {
              tx.update(restDocRef, updateFields);
            }
          });
        } catch (debtErr) {
          console.warn(`[Paystack Late Fulfill] Debt repayment skipped for ${reference}:`, debtErr);
        }
      }

      const finalOrderPayload = stripUndefinedServer({
        ...draftOrder,
        paystackReference: reference,
        paymentMethod: 'online',
        paymentStatus: 'completed',
        status: 'paid',
        createdAt: now,
        debtRepaidInOrder,
        ...(refundDebtRepaidInOrder > 0 ? { refundDebtRepaidInOrder } : {}),
        isTestOrder: !verifiedLiveGateway,
        isTestPayment: !verifiedLiveGateway,
        paymentMode: resolvedMode,
        paystackGatewayMode: resolvedMode,
        paystackDomain: resolvedDomain,
        confirmedLateVia: source,
      });

      const txRes = await db.runTransaction(async (tx) => {
        const lockRef = db.collection('paystack_fulfilled_refs').doc(reference);
        const lockSnap = await tx.get(lockRef);
        if (lockSnap.exists) {
          return { orderId: String(lockSnap.data()?.orderId || ''), created: false };
        }
        const newOrderRef = db.collection('orders').doc();
        tx.set(newOrderRef, finalOrderPayload);
        tx.set(lockRef, {
          orderId: newOrderRef.id,
          reference,
          customerId: finalOrderPayload.customerId || pData.customerId || '',
          createdAt: now,
          source
        });
        return { orderId: newOrderRef.id, created: true };
      });

      orderId = txRes.orderId;
      createdOnServer = txRes.created;
      if (txRes.created) {
        orderData = finalOrderPayload;
      } else if (orderId) {
        const existingCreated = await db.collection('orders').doc(orderId).get();
        orderData = existingCreated.exists ? (existingCreated.data() || finalOrderPayload) : finalOrderPayload;
      }
    }

    if (orderId && orderData) {
      await dispatchRestaurantNewOrderPush(orderId, orderData, 'watcher').catch((err) => {
        console.warn(`[Paystack Late Fulfill] Restaurant push note for ${orderId}:`, err);
      });

      if (createdOnServer && orderData.is_batched && orderData.batchId) {
        try {
          const anchorId = String(orderData.batchId).trim();
          if (anchorId && anchorId !== orderId) {
            const anchorRef = db.collection('orders').doc(anchorId);
            const anchorSnap = await anchorRef.get();
            if (anchorSnap.exists) {
              const anchorData = anchorSnap.data() || {};
              if (!anchorData.batchId || anchorData.is_batched !== true) {
                await anchorRef.set({
                  batchId: anchorId,
                  is_batched: true,
                  isFirstInBatch: true,
                  batchAddedOrder: false,
                  batchStatus: anchorData.batchStatus || 'pending',
                  batchCreatedAt: anchorData.batchCreatedAt || anchorData.createdAt || now,
                }, { merge: true });
              }
            }
          }
        } catch (batchLinkErr) {
          console.warn(`[Paystack Late Fulfill] Anchor batch link note for ${orderId}:`, batchLinkErr);
        }
      }

      if (createdOnServer && orderData.customerId) {
        try {
          await db.collection('users').doc(String(orderData.customerId)).set({
            lastOrderDate: now,
            isUnpaid: false
          }, { merge: true });
        } catch {}
      }
    }

    let shouldNotifyCustomerSuccess = false;
    try {
      shouldNotifyCustomerSuccess = await db.runTransaction(async (tx) => {
        const snap = await tx.get(pendingRef);
        const cur = snap.exists ? (snap.data() || {}) : {};
        const wasLateWatch = Boolean(cur.lateWatchActive || source !== 'webhook' || createdOnServer);
        const alreadySent = Boolean(cur.customerOutcomePushSent);
        tx.set(pendingRef, {
          reference,
          status: orderId ? 'completed' : (cur.status || 'completed'),
          ...(orderId ? { orderId } : {}),
          completedAt: cur.completedAt || now,
          confirmedVia: source,
          lateWatchActive: false,
          webhookConfirmed: source === 'webhook' ? true : Boolean(cur.webhookConfirmed),
          paystackStatus: 'success',
          ...(createdOnServer ? { debtRepaymentApplied: true } : {}),
          ...(!alreadySent && wasLateWatch && orderId ? { customerOutcomePushSent: true, customerOutcomeType: 'late_success' } : {})
        }, { merge: true });
        return Boolean(!alreadySent && wasLateWatch && orderId);
      });
    } catch (txErr) {
      console.warn(`[Paystack Late Fulfill] Pending status update error for ${reference}:`, txErr);
    }

    let customerNotified = false;
    if (shouldNotifyCustomerSuccess && orderId) {
      try {
        const customerTokens = await collectCustomerPushTokensServer(
          orderData?.customerId || pData.customerId,
          orderData?.customerEmail || pData.customerEmail,
          orderData?.customerPushToken || pData.customerPushToken
        );
        if (customerTokens.length > 0) {
          const shortId = orderId.slice(-6).toUpperCase();
          const restName = orderData?.restaurantName || pData.restaurantName || 'the restaurant';
          const totalNum = Number(orderData?.totalAmount ?? pData.totalAmount ?? 0);
          const totalLabel = Number.isFinite(totalNum) && totalNum > 0 ? `R${totalNum.toFixed(2)}` : '';
          const pushRes = await sendExpoPushNotification({
            to: customerTokens,
            title: "✅ Payment Successful — Order Placed!",
            body: `Good news! Your payment for ${restName}${totalLabel ? ` (${totalLabel})` : ''} came through late and Order #${shortId} has now been placed.`,
            sound: "default",
            channelId: "order_alerts",
            priority: "high",
            data: {
              type: 'LATE_PAYMENT_CONFIRMED',
              orderId,
              reference,
              restaurantId: orderData?.restaurantId || pData.restaurantId || '',
              path: `/track?orderId=${encodeURIComponent(orderId)}`,
              url: `/track?orderId=${encodeURIComponent(orderId)}`,
              fullUrl: `https://thecrave.co.za/track?orderId=${encodeURIComponent(orderId)}`
            }
          });
          customerNotified = Boolean(pushRes.success);
          console.log(`[Paystack Late Fulfill] Sent late-success Expo notification for ${reference} (order ${orderId}):`, pushRes.success);
        }
      } catch (pushErr) {
        console.warn(`[Paystack Late Fulfill] Customer success push error for ${reference}:`, pushErr);
      }
    }

    if (orderId && orderData) {
      void detectAndRecordDuplicateChargesForOrderServer(orderId, orderData).catch((dupErr) => {
        console.warn(`[Paystack Duplicate Check] Post-fulfill check note for ${orderId}:`, dupErr);
      });
    }

    return { ok: true, orderId: orderId || undefined, createdOnServer, customerNotified };
  }

  async function finalizeExpiredWatchAttemptServer(reference: string) {
    clearPaystackWatchTimers(reference);
    if (!db) return;

    try {
      // 1. Check if already fulfilled in Firestore
      const pendingRef = db.collection('pending_paystack_checkouts').doc(reference);
      const pendingSnap = await pendingRef.get();
      const pData = pendingSnap.exists ? (pendingSnap.data() || {}) : {};
      if (pData.status === 'completed' || pData.status === 'confirmed_failed') {
        return;
      }

      const existingOrderSnap = await db.collection('orders').where('paystackReference', '==', reference).limit(1).get();
      if (!existingOrderSnap.empty) {
        const existingDoc = existingOrderSnap.docs[0];
        await fulfillLatePaystackOrderOnServer(
          reference,
          {
            gatewayMode: existingDoc.data()?.paystackGatewayMode || 'live',
            isLiveGateway: existingDoc.data()?.paymentMode === 'live',
            domain: existingDoc.data()?.paystackDomain || 'live',
            data: { reference, status: 'success' }
          },
          'watch_expiry'
        );
        return;
      }

      // 2. Final authoritative check against Paystack before declaring failure
      const finalVerify = await verifyPaystackReferenceServer(reference);
      if (finalVerify.status === 'success') {
        await fulfillLatePaystackOrderOnServer(reference, finalVerify, 'watch_expiry');
        return;
      }

      // 3. Window expired & Paystack still did not approve -> lock as confirmed_failed and notify customer via Expo Push
      const now = new Date().toISOString();
      const shouldNotifyFailure = await db.runTransaction(async (tx) => {
        const curSnap = await tx.get(pendingRef);
        const cur = curSnap.exists ? (curSnap.data() || {}) : {};
        if (cur.status === 'completed' || cur.status === 'confirmed_failed' || cur.customerOutcomePushSent) {
          return false;
        }
        tx.set(pendingRef, {
          reference,
          status: 'confirmed_failed',
          lateWatchActive: false,
          failedConfirmedAt: now,
          finalPaystackStatus: finalVerify.paystackStatus || 'failed',
          customerOutcomePushSent: true,
          customerOutcomeType: 'late_failed'
        }, { merge: true });
        return true;
      });

      if (shouldNotifyFailure) {
        const tokens = await collectCustomerPushTokensServer(
          pData.customerId,
          pData.customerEmail,
          pData.customerPushToken
        );
        if (tokens.length > 0) {
          const restName = pData.restaurantName || 'the restaurant';
          const totalNum = Number(pData.totalAmount ?? 0);
          const totalLabel = Number.isFinite(totalNum) && totalNum > 0 ? ` (${`R${totalNum.toFixed(2)}`})` : '';
          await sendExpoPushNotification({
            to: tokens,
            title: "❌ Payment Failed — Order Not Placed",
            body: `We checked if your payment for ${restName}${totalLabel} came through late, but unfortunately it failed. No order was placed.`,
            sound: "default",
            channelId: "order_alerts",
            priority: "high",
            data: {
              type: 'LATE_PAYMENT_FAILED',
              reference,
              restaurantId: pData.restaurantId || '',
              path: '/order',
              url: '/order',
              fullUrl: 'https://thecrave.co.za/order'
            }
          });
          console.log(`[Paystack Late Watch] Sent confirmed-failure Expo notification for ${reference}`);
        }
      }
    } catch (err) {
      console.error(`[Paystack Late Watch] Finalize failed for ${reference}:`, err);
    }
  }

  const schedulePaystackWatchTimers = (reference: string, expiresAtMs: number) => {
    clearPaystackWatchTimers(reference);
    const nowMs = Date.now();
    const remainingMs = Math.max(1000, expiresAtMs - nowMs);
    const timers: NodeJS.Timeout[] = [];

    const pollOffsets = [10_000, 22_000, 36_000, 50_000];
    for (const offset of pollOffsets) {
      if (offset < remainingMs - 2500) {
        timers.push(
          setTimeout(async () => {
            try {
              const check = await verifyPaystackReferenceServer(reference);
              if (check.status === 'success') {
                await fulfillLatePaystackOrderOnServer(reference, check, 'watch_poll');
              }
            } catch {}
          }, offset)
        );
      }
    }

    timers.push(
      setTimeout(() => {
        void finalizeExpiredWatchAttemptServer(reference);
      }, remainingMs)
    );

    activePaystackWatchTimers.set(reference, timers);
  };

  // Backup sweeper every 15s (Admin SDK mode only) so expired watch windows finalize across restarts
  const latePaystackWatchSweeper = isUsingAdminSdkBackend()
    ? setInterval(async () => {
        if (!db) return;
        try {
          const watchingSnap = await db.collection('pending_paystack_checkouts').where('status', '==', 'watching').get();
          if (watchingSnap.empty) return;
          const nowMs = Date.now();
          for (const docSnap of watchingSnap.docs) {
            const d = docSnap.data() || {};
            const expMs = Number(d.watchExpiresAtMs || 0);
            if (expMs > 0 && nowMs >= expMs) {
              await finalizeExpiredWatchAttemptServer(docSnap.id);
            } else {
              // Mid-watch check in case webhook didn't fire or server restarted mid-window
              const check = await verifyPaystackReferenceServer(docSnap.id);
              if (check.status === 'success') {
                await fulfillLatePaystackOrderOnServer(docSnap.id, check, 'watch_poll');
              }
            }
          }
        } catch {
          // Quietly ignore transient sweep errors
        }
      }, 15_000)
    : null;

  server.on('close', () => {
    if (latePaystackWatchSweeper) clearInterval(latePaystackWatchSweeper);
    activePaystackWatchTimers.forEach((timers) => timers.forEach((t) => clearTimeout(t)));
    activePaystackWatchTimers.clear();
  });

  // Paystack verification route (supports both Live and Test secret keys, pending detection, & existing order check)
  app.get("/api/paystack/verify/:reference", async (req, res) => {
    const safeRef = String(req.params.reference || '').trim();
    if (!safeRef || !/^[A-Za-z0-9._-]{3,128}$/.test(safeRef)) {
      return res.status(400).json({ status: "failed", paystackStatus: "invalid_reference", message: "Invalid payment reference format." });
    }

    let existingOrderId: string | null = null;
    if (db) {
      try {
        const lockSnap = await db.collection('paystack_fulfilled_refs').doc(safeRef).get();
        if (lockSnap.exists && lockSnap.data()?.orderId) {
          existingOrderId = String(lockSnap.data()?.orderId || '');
        }
      } catch {}

      if (!existingOrderId) {
        const idToken = extractFirebaseIdToken(req);
        if (idToken) {
          try {
            const decoded = await verifyFirebaseToken(idToken);
            const callerUid = String(decoded?.uid || decoded?.user_id || decoded?.sub || '').trim();
            if (callerUid) {
              const existingSnap = await db
                .collection('orders')
                .where('customerId', '==', callerUid)
                .where('paystackReference', '==', safeRef)
                .limit(1)
                .get();
              if (!existingSnap.empty) {
                existingOrderId = existingSnap.docs[0].id;
              }
            }
          } catch {}
        } else {
          try {
            const existingSnap = await db.collection('orders').where('paystackReference', '==', safeRef).limit(1).get();
            if (!existingSnap.empty) {
              existingOrderId = existingSnap.docs[0].id;
            }
          } catch {}
        }
      }
    }

    const result = await verifyPaystackReferenceServer(safeRef);
    if (result.status === 'success') {
      return res.status(200).json({
        status: "success",
        gatewayMode: result.gatewayMode,
        isLiveGateway: result.isLiveGateway,
        domain: result.domain,
        existingOrderId,
        ...(result.confirmedVia ? { confirmedVia: result.confirmedVia } : {}),
        data: result.data
      });
    }
    if (result.status === 'pending') {
      return res.status(202).json({
        status: "pending",
        paystackStatus: result.paystackStatus || 'pending',
        message: result.message || "Payment is still being confirmed by Paystack.",
        existingOrderId,
        data: result.data
      });
    }
    return res.status(400).json({
      status: "failed",
      paystackStatus: result.paystackStatus || "unknown",
      existingOrderId,
      message: result.message || "Verification failed"
    });
  });

  // Authenticated endpoint to start the 60s server + webhook confirmation watch window for an unconfirmed/failed popup attempt
  app.post("/api/paystack/watch-attempt", async (req, res) => {
    if (!db) {
      return res.status(503).json({ status: "error", message: "Database is unavailable." });
    }
    const idToken = extractFirebaseIdToken(req);
    if (!idToken) {
      return res.status(401).json({ status: "error", message: "Sign in required." });
    }

    let decoded: any;
    try {
      decoded = await verifyFirebaseToken(idToken);
    } catch {
      return res.status(401).json({ status: "error", message: "Invalid or expired session." });
    }

    const callerUid = String(decoded?.uid || decoded?.user_id || decoded?.sub || '').trim();
    const callerEmail = String(decoded?.email || '').trim().toLowerCase();
    const safeRef = String(req.body?.reference || '').trim();
    if (!safeRef || !/^[A-Za-z0-9._-]{3,128}$/.test(safeRef)) {
      return res.status(400).json({ status: "error", message: "Invalid payment reference." });
    }

    const pendingRef = db.collection('pending_paystack_checkouts').doc(safeRef);
    const existingPendingSnap = await pendingRef.get();
    const existingPending = existingPendingSnap.exists ? (existingPendingSnap.data() || {}) : null;

    if (existingPending) {
      const ownerId = String(existingPending.customerId || '').trim();
      const ownerEmail = String(existingPending.customerEmail || '').trim().toLowerCase();
      if (ownerId && ownerId !== callerUid && (!ownerEmail || ownerEmail !== callerEmail)) {
        return res.status(403).json({ status: "error", message: "Unauthorized payment reference." });
      }
      if (existingPending.status === 'completed' && existingPending.orderId) {
        return res.status(200).json({
          status: 'completed',
          reference: safeRef,
          orderId: existingPending.orderId
        });
      }
      if (existingPending.status === 'confirmed_failed') {
        return res.status(200).json({
          status: 'confirmed_failed',
          reference: safeRef
        });
      }
    }

    const incomingPrepared = req.body?.preparedOrderData && typeof req.body.preparedOrderData === 'object'
      ? stripUndefinedServer(req.body.preparedOrderData)
      : null;

    if (incomingPrepared?.customerId && incomingPrepared.customerId !== callerUid) {
      return res.status(403).json({ status: "error", message: "Customer mismatch on checkout draft." });
    }

    const customerPushToken = typeof req.body?.customerPushToken === 'string' && isValidExpoPushToken(req.body.customerPushToken)
      ? req.body.customerPushToken.trim()
      : existingPending?.customerPushToken;

    const nowMs = Date.now();
    const expiresAtMs = existingPending?.watchExpiresAtMs && Number(existingPending.watchExpiresAtMs) > nowMs
      ? Number(existingPending.watchExpiresAtMs)
      : (nowMs + PAYSTACK_LATE_WATCH_WINDOW_MS);

    await pendingRef.set(stripUndefinedServer({
      reference: safeRef,
      customerId: callerUid,
      customerEmail: callerEmail || existingPending?.customerEmail || '',
      restaurantId: String(req.body?.restaurantId || existingPending?.restaurantId || incomingPrepared?.restaurantId || ''),
      restaurantName: String(req.body?.restaurantName || existingPending?.restaurantName || incomingPrepared?.restaurantName || ''),
      totalAmount: Number(req.body?.totalAmount ?? existingPending?.totalAmount ?? incomingPrepared?.totalAmount ?? 0),
      ...(customerPushToken ? { customerPushToken } : {}),
      ...(incomingPrepared && !existingPending?.preparedOrderData ? { preparedOrderData: incomingPrepared } : {}),
      ...(typeof req.body?.isTestAccountOrRestaurant === 'boolean' ? { isTestAccountOrRestaurant: req.body.isTestAccountOrRestaurant } : {}),
      ...(typeof req.body?.plannedRefundDebtRepaid === 'number' ? { plannedRefundDebtRepaid: req.body.plannedRefundDebtRepaid } : {}),
      ...(typeof req.body?.plannedCodDebtRepaid === 'number' ? { plannedCodDebtRepaid: req.body.plannedCodDebtRepaid } : {}),
      lateWatchActive: true,
      status: 'watching',
      triggerReason: String(req.body?.triggerReason || 'popup_unconfirmed'),
      watchStartedAtMs: existingPending?.watchStartedAtMs || nowMs,
      watchExpiresAtMs: expiresAtMs,
      createdAt: existingPending?.createdAt || new Date().toISOString()
    }), { merge: true });

    // Check immediately if Paystack or an existing order already succeeded right at the start of watch
    const existingLockSnap = await db.collection('paystack_fulfilled_refs').doc(safeRef).get();
    if (existingLockSnap.exists && existingLockSnap.data()?.orderId) {
      return res.status(200).json({
        status: 'completed',
        reference: safeRef,
        orderId: String(existingLockSnap.data()?.orderId || '')
      });
    }

    const existingOrderSnap = await db
      .collection('orders')
      .where('customerId', '==', callerUid)
      .where('paystackReference', '==', safeRef)
      .limit(1)
      .get();
    if (!existingOrderSnap.empty) {
      const exDoc = existingOrderSnap.docs[0];
      const done = await fulfillLatePaystackOrderOnServer(safeRef, {
        gatewayMode: exDoc.data()?.paystackGatewayMode || 'live',
        isLiveGateway: exDoc.data()?.paymentMode === 'live',
        domain: exDoc.data()?.paystackDomain || 'live',
        data: { reference: safeRef, status: 'success' }
      }, 'watch_start');
      return res.status(200).json({ status: 'completed', reference: safeRef, orderId: done.orderId });
    }

    const immediateCheck = await verifyPaystackReferenceServer(safeRef);
    if (immediateCheck.status === 'success') {
      const done = await fulfillLatePaystackOrderOnServer(safeRef, immediateCheck, 'watch_start');
      return res.status(200).json({ status: 'completed', reference: safeRef, orderId: done.orderId });
    }

    schedulePaystackWatchTimers(safeRef, expiresAtMs);
    return res.status(200).json({
      status: 'watching',
      reference: safeRef,
      expiresAtMs,
      windowSeconds: Math.max(1, Math.ceil((expiresAtMs - Date.now()) / 1000))
    });
  });

  // Authenticated recovery endpoint: checks Paystack directly for recent unfulfilled paid transactions belonging to the signed-in customer
  app.post("/api/paystack/recover-recent", async (req, res) => {
    const idToken = extractFirebaseIdToken(req);
    if (!idToken) {
      return res.status(401).json({ status: "error", message: "Sign in required to confirm payment with Paystack." });
    }

    let decoded: any;
    try {
      decoded = await verifyFirebaseToken(idToken);
    } catch (err) {
      return res.status(401).json({ status: "error", message: "Invalid or expired authentication session." });
    }

    const callerUid = String(decoded?.uid || decoded?.user_id || decoded?.sub || '').trim();
    const callerEmail = String(decoded?.email || '').trim().toLowerCase();
    if (!callerUid || !callerEmail) {
      return res.status(401).json({ status: "error", message: "Verified user email required." });
    }

    const rawCandidateRefs = Array.isArray(req.body?.candidateReferences) ? req.body.candidateReferences : [];
    const candidateReferences: string[] = Array.from(
      new Set(
        rawCandidateRefs
          .map((r: any) => String(r || '').trim())
          .filter((r: string) => /^[A-Za-z0-9._-]{3,128}$/.test(r))
      )
    ).slice(0, 10) as string[];
    const expectedAmountZar = Number(req.body?.expectedAmount || 0);
    const expectedAmountCents = expectedAmountZar > 0 ? Math.round(expectedAmountZar * 100) : 0;
    const draftCreatedAtMs = Number(req.body?.draftCreatedAtMs || 0);
    const includeTest = Boolean(req.body?.includeTest);

    return requestAuthStorage.run({ idToken }, async () => {
      const candidateKeys = await getPaystackCandidateKeys();
      const keysToSearch = includeTest
        ? candidateKeys
        : candidateKeys.filter(k => k.startsWith('sk_live_'));
      const effectiveKeys = keysToSearch.length > 0 ? keysToSearch : candidateKeys;

      if (effectiveKeys.length === 0) {
        return res.status(200).json({ status: "not_found", matches: [] });
      }

      const foundMap = new Map<string, any>();

      // Pre-load all references already belonging to callerUid's existing orders (customerId-scoped for Firestore rules)
      const customerOrderRefs = new Set<string>();
      if (db) {
        try {
          const customerOrdersSnap = await db
            .collection('orders')
            .where('customerId', '==', callerUid)
            .get();
          customerOrdersSnap.forEach((docSnap: any) => {
            const pRef = String(docSnap.data()?.paystackReference || '').trim();
            if (pRef) customerOrderRefs.add(pRef);
          });
        } catch (ordListErr) {
          console.warn("[Recover-recent] Could not pre-load customer orders:", ordListErr);
        }
      }

      const checkOrderExistsForRef = async (ref: string): Promise<boolean> => {
        if (!ref) return false;
        if (customerOrderRefs.has(ref)) return true;
        if (!db) return false;

        try {
          const lockSnap = await db.collection('paystack_fulfilled_refs').doc(ref).get();
          if (lockSnap.exists && lockSnap.data()?.orderId) {
            customerOrderRefs.add(ref);
            return true;
          }
        } catch {}

        try {
          const pendingSnap = await db.collection('pending_paystack_checkouts').doc(ref).get();
          if (pendingSnap.exists) {
            const p = pendingSnap.data() || {};
            if (p.status === 'completed' || p.orderId) {
              customerOrderRefs.add(ref);
              return true;
            }
          }
        } catch {}

        try {
          const snap = await db
            .collection('orders')
            .where('customerId', '==', callerUid)
            .where('paystackReference', '==', ref)
            .limit(1)
            .get();
          if (!snap.empty) {
            customerOrderRefs.add(ref);
            return true;
          }
        } catch {}

        return false;
      };

      // 1. Check any explicit candidate references first
      for (const ref of candidateReferences) {
        if (await checkOrderExistsForRef(ref)) continue;

        let ownsPendingCheckout = false;
        if (db) {
          try {
            const pSnap = await db.collection('pending_paystack_checkouts').doc(ref).get();
            if (pSnap.exists) {
              const pData = pSnap.data() || {};
              if (pData.customerId === callerUid || String(pData.customerEmail || '').toLowerCase() === callerEmail) {
                ownsPendingCheckout = true;
              }
            }
          } catch {}
        }

        for (const key of effectiveKeys) {
          try {
            const resp = await fetch(`https://api.paystack.co/transaction/verify/${encodeURIComponent(ref)}`, {
              headers: { Authorization: `Bearer ${key}` }
            });
            const payload = await resp.json();
            if (payload?.status && String(payload?.data?.status || '').toLowerCase() === 'success') {
              const tx = payload.data;
              const txEmail = String(tx?.customer?.email || '').trim().toLowerCase();
              if (txEmail === callerEmail || ownsPendingCheckout) {
                const paystackDomain = tx?.domain === 'live' ? 'live' : 'test';
                const isLiveGateway = paystackDomain === 'live' && key.startsWith('sk_live_');
                foundMap.set(tx.reference, {
                  reference: tx.reference,
                  amountCents: Number(tx.amount || 0),
                  amountZar: Math.round(Number(tx.amount || 0)) / 100,
                  paidAt: tx.paid_at || tx.created_at || new Date().toISOString(),
                  channel: tx.channel || 'card',
                  gatewayMode: isLiveGateway ? 'live' : 'test',
                  isLiveGateway,
                  domain: paystackDomain,
                  amountMatched: expectedAmountCents > 0 ? Math.abs(Number(tx.amount || 0) - expectedAmountCents) <= 150 : true,
                  data: tx
                });
                break;
              }
            }
          } catch (err) {
            console.warn("Recover-recent ref verify error:", err);
          }
        }
      }

      // 2. Query recent successful Paystack transactions for this customer's email (scoped to active checkout window / last 2h)
      const fallbackWindowMs = 2 * 60 * 60 * 1000;
      const cutoffMs = draftCreatedAtMs > 0
        ? Math.max(Date.now() - fallbackWindowMs, draftCreatedAtMs - 5 * 60 * 1000)
        : Date.now() - fallbackWindowMs;

      for (const key of effectiveKeys) {
        try {
          const listResp = await fetch(`https://api.paystack.co/transaction?status=success&perPage=30`, {
            headers: { Authorization: `Bearer ${key}` }
          });
          const listPayload = await listResp.json();
          const txList = Array.isArray(listPayload?.data) ? listPayload.data : [];

          for (const tx of txList) {
            if (!tx?.reference || foundMap.has(tx.reference)) continue;
            if (String(tx.status || '').toLowerCase() !== 'success') continue;
            const txEmail = String(tx?.customer?.email || '').trim().toLowerCase();
            if (txEmail !== callerEmail) continue;

            const txTimeMs = new Date(tx.paid_at || tx.created_at || 0).getTime();
            if (txTimeMs && txTimeMs < cutoffMs) continue;

            const amountCents = Number(tx.amount || 0);
            const amountMatched = expectedAmountCents > 0 ? Math.abs(amountCents - expectedAmountCents) <= 150 : true;
            if (expectedAmountCents > 0 && !amountMatched) continue;

            if (await checkOrderExistsForRef(tx.reference)) continue;

            const paystackDomain = tx?.domain === 'live' ? 'live' : 'test';
            const isLiveGateway = paystackDomain === 'live' && key.startsWith('sk_live_');
            foundMap.set(tx.reference, {
              reference: tx.reference,
              amountCents,
              amountZar: Math.round(amountCents) / 100,
              paidAt: tx.paid_at || tx.created_at || new Date().toISOString(),
              channel: tx.channel || 'card',
              gatewayMode: isLiveGateway ? 'live' : 'test',
              isLiveGateway,
              domain: paystackDomain,
              amountMatched,
              data: tx
            });
          }
        } catch (err) {
          console.warn("Recover-recent transaction list error:", err);
        }
      }

      const matches = Array.from(foundMap.values()).sort((a, b) => {
        if (a.amountMatched !== b.amountMatched) return a.amountMatched ? -1 : 1;
        return new Date(b.paidAt || 0).getTime() - new Date(a.paidAt || 0).getTime();
      });

      return res.status(200).json({
        status: matches.length > 0 ? "found" : "not_found",
        matches
      });
    });
  });

  // Paystack Webhook listener (verifies HMAC-SHA512 signature, creates late orders atomically, and pushes customer confirmation)
  app.post("/api/paystack/webhook", async (req: any, res) => {
    const signature = String(req.headers['x-paystack-signature'] || '').trim();
    const rawBodyBuf: Buffer = req.rawBody instanceof Buffer
      ? req.rawBody
      : Buffer.from(JSON.stringify(req.body || {}));

    const candidateKeys = await getPaystackCandidateKeys();
    if (!signature || candidateKeys.length === 0) {
      return res.sendStatus(401);
    }

    let matchedKey: string | null = null;
    for (const key of candidateKeys) {
      const expectedSig = crypto.createHmac('sha512', key).update(rawBodyBuf).digest('hex');
      const sigBuf = Buffer.from(signature, 'utf8');
      const expBuf = Buffer.from(expectedSig, 'utf8');
      if (sigBuf.length === expBuf.length && crypto.timingSafeEqual(sigBuf, expBuf)) {
        matchedKey = key;
        break;
      }
    }

    if (!matchedKey) {
      return res.sendStatus(401);
    }

    const event = req.body?.event;
    const txData = req.body?.data;
    const reference = String(txData?.reference || '').trim();

    if (event === 'charge.success' && reference && db) {
      try {
        const paystackDomain: 'live' | 'test' = txData?.domain === 'live' ? 'live' : 'test';
        const isLiveGateway = paystackDomain === 'live' && matchedKey.startsWith('sk_live_');
        const verifiedPayload = {
          id: txData.id,
          reference,
          status: txData.status,
          amount: txData.amount,
          currency: txData.currency,
          channel: txData.channel,
          domain: paystackDomain,
          paid_at: txData.paid_at || new Date().toISOString(),
          ...(txData.subaccount ? { subaccount: txData.subaccount } : {}),
          ...(txData.fees_split ? { fees_split: txData.fees_split } : {}),
          ...(txData.transaction_charge !== undefined ? { transaction_charge: txData.transaction_charge } : {}),
          ...(txData.customer?.email ? { customer: { email: txData.customer.email } } : {})
        };

        await db.collection('pending_paystack_checkouts').doc(reference).set({
          reference,
          webhookConfirmed: true,
          paystackStatus: 'success',
          gatewayMode: isLiveGateway ? 'live' : 'test',
          isLiveGateway,
          domain: paystackDomain,
          webhookConfirmedAt: new Date().toISOString(),
          verifiedPayload
        }, { merge: true });

        const fulfillOutcome = await fulfillLatePaystackOrderOnServer(
          reference,
          {
            gatewayMode: isLiveGateway ? 'live' : 'test',
            isLiveGateway,
            domain: paystackDomain,
            data: verifiedPayload
          },
          'webhook'
        );

        // If this webhook reference did NOT fulfill an order (e.g. an extra attempt settled late after another reference succeeded),
        // match it against the customer's recent paid online order and raise a duplicate-payment alert for customer review.
        if (!fulfillOutcome.orderId) {
          void handleUnlinkedWebhookChargeDuplicateCheckServer({
            tx: verifiedPayload,
            gatewayMode: isLiveGateway ? 'live' : 'test'
          }).catch((dupErr) => {
            console.warn(`[Paystack Webhook] Unlinked duplicate scan error for ${reference}:`, dupErr);
          });
        }
      } catch (err) {
        console.error("[Paystack Webhook] Failed to process charge.success:", err);
      }
    }

    return res.sendStatus(200);
  });

  
  
  
  // Initiate a full or partial Paystack refund & record restaurant recovery debt
  app.post("/api/paystack/refund", async (req, res) => {
    const caller = await verifyAdminCaller(req);
    if (!caller) {
      return res.status(401).json({ status: "error", message: "Unauthorized: Admin authentication required." });
    }

    const orderId = typeof req.body?.orderId === "string" ? req.body.orderId.trim() : "";
    const cancellationAlertId = typeof req.body?.cancellationAlertId === "string" ? req.body.cancellationAlertId.trim() : "";
    const rawAmount = req.body?.amount;
    const rawRecovery = req.body?.restaurantRecoveryAmount;
    const customerNote = typeof req.body?.customerNote === "string" ? req.body.customerNote.trim().slice(0, 250) : "";
    const merchantNote = typeof req.body?.merchantNote === "string" ? req.body.merchantNote.trim().slice(0, 250) : "";

    if (!orderId) {
      return res.status(400).json({ status: "error", message: "orderId is required." });
    }
    if (!db) {
      return res.status(500).json({ status: "error", message: "Database unavailable." });
    }

    try {
      const orderSnap = await db.collection("orders").doc(orderId).get();
      if (!orderSnap || !orderSnap.exists) {
        return res.status(404).json({ status: "error", message: "Order not found." });
      }
      const orderData = orderSnap.data() || {};

      if (orderData.paymentMethod !== "online" || !orderData.paystackReference) {
        return res.status(400).json({ status: "error", message: "This order was not paid via Paystack online checkout." });
      }

      const existingRefundStatus = String(orderData.refundStatus || "").toLowerCase();
      if (["pending", "processing", "processed"].includes(existingRefundStatus)) {
        return res.status(409).json({
          status: "error",
          message: `Refund already ${existingRefundStatus} for this order.`
        });
      }

      const orderTotal = Number(orderData.totalAmount || 0);
      if (!Number.isFinite(orderTotal) || orderTotal <= 0) {
        return res.status(400).json({ status: "error", message: "Invalid order total amount." });
      }

      const refundAmountZar = rawAmount !== undefined && rawAmount !== null && rawAmount !== ""
        ? Math.round(Number(rawAmount) * 100) / 100
        : Math.round(orderTotal * 100) / 100;

      if (!Number.isFinite(refundAmountZar) || refundAmountZar <= 0 || refundAmountZar > orderTotal + 0.01) {
        return res.status(400).json({
          status: "error",
          message: `Refund amount must be between R0.01 and R${orderTotal.toFixed(2)}.`
        });
      }

      const clampedRefundZar = Math.min(refundAmountZar, orderTotal);
      const recoveryZar = rawRecovery !== undefined && rawRecovery !== null && rawRecovery !== ""
        ? Math.max(0, Math.min(clampedRefundZar, Math.round(Number(rawRecovery) * 100) / 100))
        : 0;

      const paystackRef = String(orderData.paystackReference).trim();
      const isTestOrder = Boolean(
        orderData.isTestOrder ||
        orderData.isTestPayment ||
        orderData.paymentMode === "test" ||
        orderData.paystackGatewayMode === "test" ||
        orderData.paystackDomain === "test" ||
        String(orderData.paystackPublicKey || "").trim().startsWith("pk_test_") ||
        /^(sim_|test_|mock_|crave_test)/i.test(paystackRef)
      );

      const secretKey = await resolvePaystackSecretKey(isTestOrder);
      if (!secretKey) {
        return res.status(500).json({
          status: "error",
          message: `Paystack ${isTestOrder ? "test" : "live"} secret key is not configured.`
        });
      }

      const refundPayload = {
        transaction: paystackRef,
        amount: Math.round(clampedRefundZar * 100),
        currency: "ZAR",
        customer_note: customerNote || `Refund for Order #${orderId.slice(-6).toUpperCase()}`,
        merchant_note:
          merchantNote ||
          `Admin refund by ${caller.email || caller.uid}${recoveryZar > 0 ? ` | Restaurant recovery: R${recoveryZar.toFixed(2)}` : ""}`
      };

      const paystackRes = await fetch("https://api.paystack.co/refund", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${secretKey}`,
          "Content-Type": "application/json",
          "Cache-Control": "no-cache"
        },
        body: JSON.stringify(refundPayload)
      });

      const paystackData = await paystackRes.json().catch(() => ({}));
      if (!paystackRes.ok || !paystackData?.status) {
        return res.status(paystackRes.status >= 400 && paystackRes.status < 500 ? paystackRes.status : 502).json({
          status: "error",
          message: paystackData?.message || "Paystack rejected the refund request."
        });
      }

      const paystackRefund = paystackData.data || {};
      const refundStatus = String(paystackRefund.status || "pending").toLowerCase();
      const refundPaystackId = paystackRefund.id ?? "";
      const nowIso = new Date().toISOString();
      const isFullRefund = clampedRefundZar >= orderTotal - 0.01;

      const orderUpdate: Record<string, any> = {
        refundStatus,
        refundAmount: clampedRefundZar,
        refundReference: String(paystackRefund?.transaction?.reference || paystackRef),
        refundPaystackId,
        refundReason: customerNote || merchantNote || "Admin Paystack refund",
        refundedAt: nowIso,
        refundedByEmail: caller.email || caller.uid,
        refundRestaurantDebtCharged: recoveryZar
      };

      if (isFullRefund && orderData.status !== "delivered") {
        orderUpdate.status = "cancelled";
      }

      await db.collection("orders").doc(orderId).set(orderUpdate, { merge: true });

      let newRestaurantRefundDebt = 0;
      if (recoveryZar > 0 && typeof orderData.restaurantId === "string" && orderData.restaurantId.trim()) {
        const restId = orderData.restaurantId.trim();
        const restSnap = await db.collection("restaurants").doc(restId).get();
        const currentRefundDebt = restSnap && restSnap.exists ? Number(restSnap.data()?.pendingRefundDebt || 0) : 0;
        newRestaurantRefundDebt = Math.round((currentRefundDebt + recoveryZar) * 100) / 100;
        await db.collection("restaurants").doc(restId).set(
          { pendingRefundDebt: newRestaurantRefundDebt },
          { merge: true }
        );
      }

      if (cancellationAlertId) {
        await db.collection("cancellation_alerts").doc(cancellationAlertId).set(
          {
            status: "resolved",
            resolvedAt: nowIso,
            refundStatus,
            refundAmount: clampedRefundZar,
            refundPaystackId,
            refundRestaurantDebtCharged: recoveryZar
          },
          { merge: true }
        );
      }

      return res.status(200).json({
        status: "success",
        refundStatus,
        refundAmount: clampedRefundZar,
        refundPaystackId,
        restaurantDebtAdded: recoveryZar,
        newRestaurantRefundDebt,
        data: paystackRefund
      });
    } catch (error: any) {
      console.error("[Paystack Refund] Error:", error);
      return res.status(500).json({
        status: "error",
        message: error?.message || "Failed to process Paystack refund."
      });
    }
  });

  // Refresh refund status directly from Paystack
  app.get("/api/paystack/refund/:refundId", async (req, res) => {
    const caller = await verifyAdminCaller(req);
    if (!caller) {
      return res.status(401).json({ status: "error", message: "Unauthorized: Admin authentication required." });
    }

    const refundId = String(req.params.refundId || "").trim();
    const orderId = typeof req.query?.orderId === "string" ? req.query.orderId.trim() : "";
    const isTestOrder = req.query?.mode === "test";

    if (!refundId) {
      return res.status(400).json({ status: "error", message: "refundId is required." });
    }

    try {
      const secretKey = await resolvePaystackSecretKey(isTestOrder);
      if (!secretKey) {
        return res.status(500).json({ status: "error", message: "Paystack secret key not configured." });
      }

      const paystackRes = await fetch(`https://api.paystack.co/refund/${encodeURIComponent(refundId)}`, {
        headers: { Authorization: `Bearer ${secretKey}` }
      });
      const paystackData = await paystackRes.json().catch(() => ({}));
      if (!paystackRes.ok || !paystackData?.status) {
        return res.status(paystackRes.status || 400).json({
          status: "error",
          message: paystackData?.message || "Could not fetch refund status from Paystack."
        });
      }

      const nextStatus = String(paystackData.data?.status || "").toLowerCase();
      if (orderId && nextStatus && db) {
        await db.collection("orders").doc(orderId).set({ refundStatus: nextStatus }, { merge: true });
      }

      return res.status(200).json({
        status: "success",
        refundStatus: nextStatus,
        data: paystackData.data
      });
    } catch (error: any) {
      console.error("[Paystack Refund Status] Error:", error);
      return res.status(500).json({ status: "error", message: error?.message || "Failed to check refund status." });
    }
  });

  function computeEstimatedRestaurantSubaccountShareServer(
    tx: any,
    extraAmountZar: number,
    activeOrderData: any,
    restaurantData: any
  ): {
    paystackSubaccountCode: string;
    hasSubaccountSplit: boolean;
    estimatedRestaurantSubaccountShare: number;
  } {
    const txSubaccountCode =
      typeof tx?.subaccount === 'string'
        ? tx.subaccount.trim()
        : String(tx?.subaccount?.subaccount_code || tx?.subaccount?.code || '').trim();
    const orderSubCode = String(activeOrderData?.paystackSubaccountCode || '').trim();
    const restSubCode = String(restaurantData?.paystackSubaccountCode || '').trim();
    const resolvedSubCode = txSubaccountCode || orderSubCode || (tx?.subaccount !== null ? restSubCode : '');
    const hasSubaccountSplit = Boolean(resolvedSubCode);

    if (!hasSubaccountSplit || extraAmountZar <= 0) {
      return {
        paystackSubaccountCode: resolvedSubCode,
        hasSubaccountSplit,
        estimatedRestaurantSubaccountShare: 0
      };
    }

    const feesSplitSubKobo = Number(tx?.fees_split?.subaccount || 0);
    if (Number.isFinite(feesSplitSubKobo) && feesSplitSubKobo > 0) {
      return {
        paystackSubaccountCode: resolvedSubCode,
        hasSubaccountSplit: true,
        estimatedRestaurantSubaccountShare: Math.min(
          extraAmountZar,
          Math.round(feesSplitSubKobo) / 100
        )
      };
    }

    const txChargeKobo = Number(tx?.transaction_charge || 0);
    if (Number.isFinite(txChargeKobo) && txChargeKobo > 0) {
      const remainderAfterPlatform = Math.max(0, extraAmountZar - txChargeKobo / 100);
      return {
        paystackSubaccountCode: resolvedSubCode,
        hasSubaccountSplit: true,
        estimatedRestaurantSubaccountShare: Math.min(
          extraAmountZar,
          Math.round(remainderAfterPlatform * 100) / 100
        )
      };
    }

    // Fallback: compute restaurant food base (+ in-house delivery share if applicable) proportionally
    const itemsList = Array.isArray(activeOrderData?.items) ? activeOrderData.items : [];
    const hasTrackedOrig = itemsList.length > 0 && itemsList.every((it: any) => typeof it?.originalPrice === 'number' && it.originalPrice > 0);
    const itemsOriginalTotal = hasTrackedOrig
      ? itemsList.reduce((sum: number, it: any) => sum + Number(it.originalPrice || 0) * Number(it?.quantity || 1), 0)
      : 0;
    const itemsGrossTotal = itemsList.reduce(
      (sum: number, it: any) => sum + Number(it?.price || 0) * Number(it?.quantity || 1),
      0
    );
    const fallbackCommRate = Number(activeOrderData?.appliedCommissionPercentage ?? 7);
    const baseFoodShare = hasTrackedOrig
      ? itemsOriginalTotal
      : (itemsGrossTotal > 0 ? itemsGrossTotal / (1 + Math.max(0, fallbackCommRate) / 100) : 0);
    const activeTotal = Math.max(0, Number(activeOrderData?.totalAmount || 0));
    const ratio = activeTotal > 0 ? Math.min(1.5, extraAmountZar / activeTotal) : 1;
    let estShare = baseFoodShare > 0
      ? Math.round(baseFoodShare * ratio * 100) / 100
      : Math.round(extraAmountZar * 0.8 * 100) / 100;
    estShare = Math.max(0, Math.min(extraAmountZar, estShare));

    return {
      paystackSubaccountCode: resolvedSubCode,
      hasSubaccountSplit: true,
      estimatedRestaurantSubaccountShare: estShare
    };
  }

  async function isPaystackRefAlreadyLinkedToOrderServer(reference: string, customerId?: string): Promise<boolean> {
    if (!db || !reference) return false;
    try {
      const lockSnap = await db.collection('paystack_fulfilled_refs').doc(reference).get();
      if (lockSnap.exists && lockSnap.data()?.orderId) return true;
      const pendingSnap = await db.collection('pending_paystack_checkouts').doc(reference).get();
      if (pendingSnap.exists && (pendingSnap.data()?.orderId || pendingSnap.data()?.status === 'completed')) return true;
      if (customerId) {
        const orderSnap = await db
          .collection('orders')
          .where('customerId', '==', customerId)
          .where('paystackReference', '==', reference)
          .limit(1)
          .get();
        if (!orderSnap.empty) return true;
      } else {
        const orderSnap = await db.collection('orders').where('paystackReference', '==', reference).limit(1).get();
        if (!orderSnap.empty) return true;
      }
    } catch {}
    return false;
  }

  async function upsertDuplicatePaymentAlertServer(params: {
    tx: any;
    activeOrderId: string;
    activeOrderData: any;
    gatewayMode: 'live' | 'test';
    restaurantData?: any;
  }): Promise<{ createdOrUpdated: boolean; alertId?: string; pushSent?: boolean }> {
    if (!db) return { createdOrUpdated: false };
    const { tx, activeOrderId, activeOrderData, gatewayMode } = params;
    const extraRef = String(tx?.reference || '').trim();
    const activeRef = String(activeOrderData?.paystackReference || '').trim();

    if (!extraRef || !activeOrderId || extraRef === activeRef) {
      return { createdOrUpdated: false };
    }
    if (await isPaystackRefAlreadyLinkedToOrderServer(extraRef, String(activeOrderData?.customerId || '').trim())) {
      return { createdOrUpdated: false };
    }

    const extraAmountZar = Math.round(Number(tx?.amount || 0)) / 100;
    if (!Number.isFinite(extraAmountZar) || extraAmountZar <= 0) {
      return { createdOrUpdated: false };
    }

    const docId = extraRef.replace(/[/\\]/g, '_');
    const restId = String(activeOrderData?.restaurantId || '').trim();
    let restaurantData = params.restaurantData || null;
    if (!restaurantData && restId) {
      try {
        const restSnap = await db.collection('restaurants').doc(restId).get();
        if (restSnap.exists) restaurantData = restSnap.data() || null;
      } catch {}
    }

    const subInfo = computeEstimatedRestaurantSubaccountShareServer(
      tx,
      extraAmountZar,
      activeOrderData,
      restaurantData
    );

    const nowIso = new Date().toISOString();
    const alertRef = db.collection('duplicate_payment_alerts').doc(docId);

    const txOutcome = await db.runTransaction(async (fTx) => {
      const curSnap = await fTx.get(alertRef);
      const cur = curSnap.exists ? (curSnap.data() || {}) : null;

      if (cur && ['intentional_confirmed', 'refund_requested', 'refunded', 'resolved_manually'].includes(String(cur.status || ''))) {
        return { skip: true, shouldPush: false };
      }

      const payload = stripUndefinedServer({
        id: docId,
        extraPaystackReference: extraRef,
        ...(tx?.id !== undefined ? { extraPaystackTransactionId: tx.id } : {}),
        extraAmount: extraAmountZar,
        channel: String(tx?.channel || 'card'),
        paidAt: String(tx?.paid_at || tx?.created_at || cur?.paidAt || nowIso),
        gatewayMode,
        activeOrderId,
        activeOrderReference: activeRef,
        activeOrderAmount: Math.round(Number(activeOrderData?.totalAmount || 0) * 100) / 100,
        customerId: String(activeOrderData?.customerId || ''),
        customerName: String(activeOrderData?.customerName || 'Customer'),
        customerEmail: String(activeOrderData?.customerEmail || tx?.customer?.email || '').trim().toLowerCase(),
        ...(activeOrderData?.customerPhone ? { customerPhone: String(activeOrderData.customerPhone) } : {}),
        restaurantId: restId,
        restaurantName: String(activeOrderData?.restaurantName || restaurantData?.name || ''),
        ...(subInfo.paystackSubaccountCode ? { paystackSubaccountCode: subInfo.paystackSubaccountCode } : {}),
        hasSubaccountSplit: subInfo.hasSubaccountSplit,
        estimatedRestaurantSubaccountShare: subInfo.estimatedRestaurantSubaccountShare,
        status: cur?.status || 'pending_customer_choice',
        customerPromptPushSent: Boolean(cur?.customerPromptPushSent),
        createdAt: cur?.createdAt || nowIso,
        updatedAt: nowIso
      });

      fTx.set(alertRef, payload, { merge: true });
      return {
        skip: false,
        shouldPush: !Boolean(cur?.customerPromptPushSent)
      };
    });

    if (txOutcome.skip) {
      return { createdOrUpdated: false, alertId: docId };
    }

    let pushSent = false;
    if (txOutcome.shouldPush) {
      try {
        const customerTokens = await collectCustomerPushTokensServer(
          activeOrderData?.customerId,
          activeOrderData?.customerEmail || tx?.customer?.email,
          activeOrderData?.customerPushToken
        );
        if (customerTokens.length > 0) {
          const shortOrderId = activeOrderId.slice(-6).toUpperCase();
          const restLabel = activeOrderData?.restaurantName || 'your order';
          const pushRes = await sendExpoPushNotification({
            to: customerTokens,
            title: "⚠️ Extra Payment Detected — Intentional?",
            body: `We spotted an extra payment of R${extraAmountZar.toFixed(2)} alongside Order #${shortOrderId} (${restLabel}). Was this intentional? Tap to confirm or request a refund.`,
            sound: "default",
            channelId: "order_alerts",
            priority: "high",
            data: {
              type: 'DUPLICATE_PAYMENT_DETECTED',
              orderId: activeOrderId,
              alertId: docId,
              extraReference: extraRef,
              path: `/track?orderId=${encodeURIComponent(activeOrderId)}`,
              url: `/track?orderId=${encodeURIComponent(activeOrderId)}`,
              fullUrl: `https://thecrave.co.za/track?orderId=${encodeURIComponent(activeOrderId)}`
            }
          });
          pushSent = Boolean(pushRes.success);
          if (pushSent) {
            await alertRef.set({ customerPromptPushSent: true, updatedAt: new Date().toISOString() }, { merge: true });
          }
        }
      } catch (pushErr) {
        console.warn(`[Paystack Duplicate] Push notification error for ${docId}:`, pushErr);
      }
    }

    return { createdOrUpdated: true, alertId: docId, pushSent };
  }

  async function detectAndRecordDuplicateChargesForOrderServer(orderId: string, providedOrderData?: any): Promise<any[]> {
    if (!db || !orderId) return [];

    let orderData = providedOrderData;
    if (!orderData) {
      const snap = await db.collection('orders').doc(orderId).get();
      if (!snap.exists) return [];
      orderData = snap.data() || {};
    }

    if (orderData.paymentMethod !== 'online' || !orderData.paystackReference) {
      return [];
    }

    const activeRef = String(orderData.paystackReference).trim();
    const customerEmail = String(orderData.customerEmail || '').trim().toLowerCase();
    const customerId = String(orderData.customerId || '').trim();
    if (!customerEmail) return [];

    const orderMs = new Date(orderData.createdAt || Date.now()).getTime() || Date.now();
    const windowMs = 45 * 60 * 1000;

    const isTestOrder = Boolean(
      orderData.isTestOrder ||
      orderData.isTestPayment ||
      orderData.paymentMode === 'test' ||
      orderData.paystackGatewayMode === 'test' ||
      orderData.paystackDomain === 'test' ||
      String(orderData.paystackPublicKey || '').trim().startsWith('pk_test_') ||
      /^(sim_|test_|mock_|crave_test)/i.test(activeRef)
    );

    const candidateKeys = await getPaystackCandidateKeys();
    const scopedKeys = isTestOrder
      ? candidateKeys.filter((k) => k.startsWith('sk_test_'))
      : candidateKeys.filter((k) => k.startsWith('sk_live_'));
    const effectiveKeys = scopedKeys.length > 0 ? scopedKeys : candidateKeys;

    let restaurantData: any = null;
    if (orderData.restaurantId) {
      try {
        const restSnap = await db.collection('restaurants').doc(String(orderData.restaurantId)).get();
        if (restSnap.exists) restaurantData = restSnap.data() || null;
      } catch {}
    }

    const candidateTxs = new Map<string, { tx: any; gatewayMode: 'live' | 'test' }>();

    // 1. Scan recent successful Paystack transactions for this customer's email within +-45 mins of order
    for (const key of effectiveKeys) {
      try {
        const listResp = await fetch(`https://api.paystack.co/transaction?status=success&perPage=50`, {
          headers: { Authorization: `Bearer ${key}` }
        });
        const listPayload = await listResp.json().catch(() => ({}));
        const txList = Array.isArray(listPayload?.data) ? listPayload.data : [];

        for (const tx of txList) {
          const ref = String(tx?.reference || '').trim();
          if (!ref || ref === activeRef || candidateTxs.has(ref)) continue;
          if (String(tx?.status || '').toLowerCase() !== 'success') continue;

          const txEmail = String(tx?.customer?.email || '').trim().toLowerCase();
          if (txEmail !== customerEmail) continue;

          const txMs = new Date(tx?.paid_at || tx?.created_at || 0).getTime();
          if (txMs && Math.abs(txMs - orderMs) > windowMs) continue;

          const paystackDomain = tx?.domain === 'live' ? 'live' : 'test';
          const gatewayMode: 'live' | 'test' = paystackDomain === 'live' && key.startsWith('sk_live_') ? 'live' : 'test';
          candidateTxs.set(ref, { tx, gatewayMode });
        }
      } catch (err) {
        console.warn('[Paystack Duplicate Scan] List error:', err);
      }
    }

    // 2. Also check any recent pending_paystack_checkouts by customerId whose reference never got linked to an order
    if (customerId) {
      try {
        const pSnap = await db.collection('pending_paystack_checkouts').where('customerId', '==', customerId).get();
        for (const pDoc of pSnap.docs) {
          const pData = pDoc.data() || {};
          const pRef = String(pData.reference || pDoc.id || '').trim();
          if (!pRef || pRef === activeRef || candidateTxs.has(pRef)) continue;
          if (pData.orderId) continue;
          const pMs = new Date(pData.createdAt || pData.watchStartedAtMs || 0).getTime();
          if (pMs && Math.abs(pMs - orderMs) > windowMs) continue;

          const verifyRes = await verifyPaystackReferenceServer(pRef);
          if (verifyRes.status === 'success' && verifyRes.data) {
            candidateTxs.set(pRef, {
              tx: verifyRes.data,
              gatewayMode: verifyRes.gatewayMode === 'live' ? 'live' : 'test'
            });
          }
        }
      } catch {}
    }

    // 3. Filter out any ref that belongs to a real order and upsert alerts for genuine duplicates
    for (const [ref, entry] of candidateTxs.entries()) {
      await upsertDuplicatePaymentAlertServer({
        tx: { ...entry.tx, reference: ref },
        activeOrderId: orderId,
        activeOrderData: orderData,
        gatewayMode: entry.gatewayMode,
        restaurantData
      });
    }

    const alertsSnap = await db.collection('duplicate_payment_alerts').where('activeOrderId', '==', orderId).get();
    return alertsSnap.docs.map((d: any) => ({ id: d.id, ...d.data() }));
  }

  async function handleUnlinkedWebhookChargeDuplicateCheckServer(params: {
    tx: any;
    gatewayMode: 'live' | 'test';
  }) {
    if (!db) return;
    const { tx, gatewayMode } = params;
    const reference = String(tx?.reference || '').trim();
    if (!reference) return;

    if (await isPaystackRefAlreadyLinkedToOrderServer(reference)) {
      return;
    }

    const txEmail = String(tx?.customer?.email || '').trim().toLowerCase();
    let pendingCustomerId = '';
    try {
      const pSnap = await db.collection('pending_paystack_checkouts').doc(reference).get();
      if (pSnap.exists) {
        pendingCustomerId = String(pSnap.data()?.customerId || '').trim();
      }
    } catch {}

    let candidateOrders: Array<{ id: string; data: any }> = [];
    if (pendingCustomerId) {
      const snapByUid = await db.collection('orders').where('customerId', '==', pendingCustomerId).get();
      candidateOrders = snapByUid.docs.map((d: any) => ({ id: d.id, data: d.data() || {} }));
    } else if (txEmail) {
      const snapByEmail = await db.collection('orders').where('customerEmail', '==', txEmail).get();
      candidateOrders = snapByEmail.docs.map((d: any) => ({ id: d.id, data: d.data() || {} }));
    }

    const txMs = new Date(tx?.paid_at || Date.now()).getTime() || Date.now();
    const recentPaidOnline = candidateOrders
      .filter((o) => {
        if (o.data.paymentMethod !== 'online' || !o.data.paystackReference) return false;
        if (o.data.paystackReference === reference) return false;
        if (o.data.status === 'cancelled') return false;
        const oMs = new Date(o.data.createdAt || 0).getTime();
        return oMs > 0 && Math.abs(txMs - oMs) <= 60 * 60 * 1000;
      })
      .sort((a, b) => new Date(b.data.createdAt || 0).getTime() - new Date(a.data.createdAt || 0).getTime());

    if (recentPaidOnline.length > 0) {
      const targetOrder = recentPaidOnline[0];
      await upsertDuplicatePaymentAlertServer({
        tx,
        activeOrderId: targetOrder.id,
        activeOrderData: targetOrder.data,
        gatewayMode
      });
    }
  }

  // Customer-triggered duplicate scan when viewing an order on TrackOrder
  app.post("/api/paystack/check-duplicates", async (req, res) => {
    if (!db) {
      return res.status(503).json({ status: "error", message: "Database unavailable." });
    }
    const idToken = extractFirebaseIdToken(req);
    if (!idToken) {
      return res.status(401).json({ status: "error", message: "Sign in required." });
    }

    let decoded: any;
    try {
      decoded = await verifyFirebaseToken(idToken);
    } catch {
      return res.status(401).json({ status: "error", message: "Invalid or expired session." });
    }

    const callerUid = String(decoded?.uid || decoded?.user_id || decoded?.sub || '').trim();
    const callerEmail = String(decoded?.email || '').trim().toLowerCase();
    const orderId = typeof req.body?.orderId === 'string' ? req.body.orderId.trim() : '';

    if (!orderId) {
      return res.status(400).json({ status: "error", message: "orderId is required." });
    }

    try {
      const orderSnap = await db.collection('orders').doc(orderId).get();
      if (!orderSnap.exists) {
        return res.status(404).json({ status: "error", message: "Order not found." });
      }
      const orderData = orderSnap.data() || {};
      const orderOwnerUid = String(orderData.customerId || '').trim();
      const orderOwnerEmail = String(orderData.customerEmail || '').trim().toLowerCase();

      if (orderOwnerUid !== callerUid && (!callerEmail || orderOwnerEmail !== callerEmail)) {
        return res.status(403).json({ status: "error", message: "Unauthorized for this order." });
      }

      const alerts = await detectAndRecordDuplicateChargesForOrderServer(orderId, orderData);
      return res.status(200).json({ status: "ok", alerts });
    } catch (err: any) {
      console.error("[Paystack Check Duplicates] Error:", err);
      return res.status(500).json({ status: "error", message: err?.message || "Failed to check duplicate payments." });
    }
  });

  // Customer confirms whether an extra Paystack payment was intentional or requests a refund
  app.post("/api/paystack/duplicate-decision", async (req, res) => {
    if (!db) {
      return res.status(503).json({ status: "error", message: "Database unavailable." });
    }
    const idToken = extractFirebaseIdToken(req);
    if (!idToken) {
      return res.status(401).json({ status: "error", message: "Sign in required." });
    }

    let decoded: any;
    try {
      decoded = await verifyFirebaseToken(idToken);
    } catch {
      return res.status(401).json({ status: "error", message: "Invalid or expired session." });
    }

    const callerUid = String(decoded?.uid || decoded?.user_id || decoded?.sub || '').trim();
    const callerEmail = String(decoded?.email || '').trim().toLowerCase();
    const alertId = typeof req.body?.alertId === 'string' ? req.body.alertId.trim() : '';
    const decision = req.body?.decision === 'refund_requested' ? 'refund_requested' : req.body?.decision === 'intentional' ? 'intentional' : null;

    if (!alertId || !decision) {
      return res.status(400).json({ status: "error", message: "alertId and valid decision ('refund_requested' or 'intentional') are required." });
    }

    try {
      const alertRef = db.collection('duplicate_payment_alerts').doc(alertId);
      const alertSnap = await alertRef.get();
      if (!alertSnap.exists) {
        return res.status(404).json({ status: "error", message: "Duplicate payment alert not found." });
      }
      const alertData = alertSnap.data() || {};

      const ownerUid = String(alertData.customerId || '').trim();
      const ownerEmail = String(alertData.customerEmail || '').trim().toLowerCase();
      if (ownerUid !== callerUid && (!callerEmail || ownerEmail !== callerEmail)) {
        return res.status(403).json({ status: "error", message: "Unauthorized for this alert." });
      }

      if (['refunded', 'resolved_manually'].includes(String(alertData.status || ''))) {
        return res.status(409).json({ status: "error", message: "This duplicate payment alert has already been refunded/resolved." });
      }

      const nowIso = new Date().toISOString();
      const nextStatus = decision === 'refund_requested' ? 'refund_requested' : 'intentional_confirmed';
      await alertRef.set({
        status: nextStatus,
        customerDecision: decision,
        customerRespondedAt: nowIso,
        updatedAt: nowIso
      }, { merge: true });

      return res.status(200).json({
        status: "ok",
        alertStatus: nextStatus,
        decision
      });
    } catch (err: any) {
      console.error("[Paystack Duplicate Decision] Error:", err);
      return res.status(500).json({ status: "error", message: err?.message || "Failed to record decision." });
    }
  });

  // Admin issues a refund for an unlinked extra Paystack charge (excluding active order) and adds restaurant recovery to ledger
  app.post("/api/paystack/refund-duplicate", async (req, res) => {
    const caller = await verifyAdminCaller(req);
    if (!caller) {
      return res.status(401).json({ status: "error", message: "Unauthorized: Admin authentication required." });
    }
    if (!db) {
      return res.status(500).json({ status: "error", message: "Database unavailable." });
    }

    const alertId = typeof req.body?.alertId === 'string' ? req.body.alertId.trim() : '';
    const actionMode: 'paystack' | 'manual_ledger_only' =
      req.body?.actionMode === 'manual_ledger_only' ? 'manual_ledger_only' : 'paystack';
    const rawAmount = req.body?.amount;
    const rawRecovery = req.body?.restaurantRecoveryAmount;
    const customerNote = typeof req.body?.customerNote === 'string' ? req.body.customerNote.trim().slice(0, 250) : '';
    const merchantNote = typeof req.body?.merchantNote === 'string' ? req.body.merchantNote.trim().slice(0, 250) : '';

    if (!alertId) {
      return res.status(400).json({ status: "error", message: "alertId is required." });
    }

    try {
      const alertRef = db.collection('duplicate_payment_alerts').doc(alertId);
      const alertSnap = await alertRef.get();
      if (!alertSnap.exists) {
        return res.status(404).json({ status: "error", message: "Duplicate payment alert not found." });
      }
      const alertData = alertSnap.data() || {};

      if (['refunded', 'resolved_manually'].includes(String(alertData.status || ''))) {
        return res.status(409).json({ status: "error", message: "This duplicate charge has already been refunded/resolved." });
      }

      const extraRef = String(alertData.extraPaystackReference || '').trim();
      const activeOrderId = String(alertData.activeOrderId || '').trim();
      const activeOrderRef = String(alertData.activeOrderReference || '').trim();

      if (!extraRef) {
        return res.status(400).json({ status: "error", message: "Missing extra Paystack reference." });
      }
      if (extraRef === activeOrderRef || (await isPaystackRefAlreadyLinkedToOrderServer(extraRef))) {
        return res.status(409).json({
          status: "error",
          message: "Safety block: This Paystack reference is linked to an active order and cannot be refunded as a duplicate."
        });
      }

      const maxExtraAmount = Math.round(Number(alertData.extraAmount || 0) * 100) / 100;
      if (!Number.isFinite(maxExtraAmount) || maxExtraAmount <= 0) {
        return res.status(400).json({ status: "error", message: "Invalid duplicate payment amount." });
      }

      const refundAmountZar = rawAmount !== undefined && rawAmount !== null && rawAmount !== ''
        ? Math.round(Number(rawAmount) * 100) / 100
        : maxExtraAmount;

      if (!Number.isFinite(refundAmountZar) || refundAmountZar <= 0 || refundAmountZar > maxExtraAmount + 0.01) {
        return res.status(400).json({
          status: "error",
          message: `Refund amount must be between R0.01 and R${maxExtraAmount.toFixed(2)}.`
        });
      }

      const clampedRefundZar = Math.min(refundAmountZar, maxExtraAmount);
      const recoveryZar = rawRecovery !== undefined && rawRecovery !== null && rawRecovery !== ''
        ? Math.max(0, Math.min(clampedRefundZar, Math.round(Number(rawRecovery) * 100) / 100))
        : 0;

      let refundStatus = actionMode === 'manual_ledger_only' ? 'manual_resolved' : 'pending';
      let refundPaystackId: string | number = '';

      if (actionMode === 'paystack') {
        const isTestPayment = alertData.gatewayMode === 'test' || /^(sim_|test_|mock_|crave_test)/i.test(extraRef);
        const secretKey = await resolvePaystackSecretKey(isTestPayment);
        if (!secretKey) {
          return res.status(500).json({
            status: "error",
            message: `Paystack ${isTestPayment ? 'test' : 'live'} secret key is not configured.`
          });
        }

        const refundPayload = {
          transaction: extraRef,
          amount: Math.round(clampedRefundZar * 100),
          currency: 'ZAR',
          customer_note:
            customerNote ||
            `Duplicate payment refund (kept Order #${activeOrderId.slice(-6).toUpperCase()} active)`,
          merchant_note:
            merchantNote ||
            `Duplicate charge refund (${extraRef}) excluding active order (${activeOrderRef}) by ${caller.email || caller.uid}${recoveryZar > 0 ? ` | Restaurant ledger recovery: R${recoveryZar.toFixed(2)}` : ''}`
        };

        const paystackRes = await fetch('https://api.paystack.co/refund', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${secretKey}`,
            'Content-Type': 'application/json',
            'Cache-Control': 'no-cache'
          },
          body: JSON.stringify(refundPayload)
        });

        const paystackData = await paystackRes.json().catch(() => ({}));
        if (!paystackRes.ok || !paystackData?.status) {
          return res.status(paystackRes.status >= 400 && paystackRes.status < 500 ? paystackRes.status : 502).json({
            status: "error",
            message: paystackData?.message || "Paystack rejected the duplicate refund request."
          });
        }

        const pRefund = paystackData.data || {};
        refundStatus = String(pRefund.status || 'pending').toLowerCase();
        refundPaystackId = pRefund.id ?? '';
      }

      const nowIso = new Date().toISOString();
      const restId = String(alertData.restaurantId || '').trim();

      const ledgerResult = await db.runTransaction(async (tx) => {
        let previousPendingRefundDebt = 0;
        let newPendingRefundDebt = 0;

        if (recoveryZar > 0 && restId) {
          const restRef = db.collection('restaurants').doc(restId);
          const restSnap = await tx.get(restRef);
          previousPendingRefundDebt = restSnap.exists ? Math.max(0, Number(restSnap.data()?.pendingRefundDebt || 0)) : 0;
          newPendingRefundDebt = Math.round((previousPendingRefundDebt + recoveryZar) * 100) / 100;
          tx.set(restRef, { pendingRefundDebt: newPendingRefundDebt }, { merge: true });
        }

        if (recoveryZar > 0) {
          const ledgerDocRef = db.collection('restaurant_refund_ledger').doc();
          tx.set(ledgerDocRef, stripUndefinedServer({
            id: ledgerDocRef.id,
            alertId,
            restaurantId: restId,
            restaurantName: String(alertData.restaurantName || ''),
            activeOrderId,
            activeOrderReference: activeOrderRef,
            extraPaystackReference: extraRef,
            refundAmount: clampedRefundZar,
            restaurantRecoveryAdded: recoveryZar,
            previousPendingRefundDebt,
            newPendingRefundDebt,
            actionMode,
            processedByEmail: caller.email || caller.uid,
            createdAt: nowIso
          }));
        }

        tx.set(alertRef, stripUndefinedServer({
          status: actionMode === 'manual_ledger_only' ? 'resolved_manually' : 'refunded',
          refundStatus,
          refundAmount: clampedRefundZar,
          refundPaystackId,
          refundRestaurantDebtCharged: recoveryZar,
          refundedAt: nowIso,
          refundedByEmail: caller.email || caller.uid,
          actionMode,
          updatedAt: nowIso
        }), { merge: true });

        return { previousPendingRefundDebt, newPendingRefundDebt };
      });

      // Notify customer via Expo Push Notification that their extra payment was refunded
      try {
        const customerTokens = await collectCustomerPushTokensServer(
          alertData.customerId,
          alertData.customerEmail,
          undefined
        );
        if (customerTokens.length > 0) {
          const shortOrderId = activeOrderId ? activeOrderId.slice(-6).toUpperCase() : '';
          await sendExpoPushNotification({
            to: customerTokens,
            title: "💸 Extra Payment Refunded",
            body: `Your duplicate payment of R${clampedRefundZar.toFixed(2)} (Ref: ${extraRef}) has been refunded while Order #${shortOrderId} remains active.`,
            sound: "default",
            channelId: "order_alerts",
            priority: "high",
            data: {
              type: 'DUPLICATE_REFUND_ISSUED',
              orderId: activeOrderId,
              alertId,
              extraReference: extraRef,
              path: activeOrderId ? `/track?orderId=${encodeURIComponent(activeOrderId)}` : '/track',
              url: activeOrderId ? `/track?orderId=${encodeURIComponent(activeOrderId)}` : '/track',
              fullUrl: activeOrderId
                ? `https://thecrave.co.za/track?orderId=${encodeURIComponent(activeOrderId)}`
                : 'https://thecrave.co.za/track'
            }
          });
        }
      } catch (pushErr) {
        console.warn('[Paystack Duplicate Refund] Customer push note:', pushErr);
      }

      return res.status(200).json({
        status: "success",
        refundStatus,
        refundAmount: clampedRefundZar,
        refundPaystackId,
        restaurantDebtAdded: recoveryZar,
        newRestaurantRefundDebt: ledgerResult.newPendingRefundDebt,
        actionMode
      });
    } catch (err: any) {
      console.error("[Paystack Duplicate Refund] Error:", err);
      return res.status(500).json({ status: "error", message: err?.message || "Failed to process duplicate refund." });
    }
  });

  const maskBankAccountNumber = (accountNumber: unknown): string => {
    const digits = String(accountNumber || "").replace(/\s+/g, "");
    if (!digits) return "";
    if (digits.length <= 4) return digits;
    return `${"*".repeat(Math.max(4, digits.length - 4))}${digits.slice(-4)}`;
  };

  const resolveDefaultPaystackTestMode = async (requestedMode: unknown): Promise<boolean> => {
    if (requestedMode === "test") return true;
    if (requestedMode === "live") return false;
    if (db) {
      try {
        const snap = await db.collection("settings").doc("business").get();
        if (snap && snap.exists && snap.data()?.paymentMode === "test") {
          return true;
        }
      } catch {}
    }
    return false;
  };

  const persistSubaccountStatusToFirestore = async (
    entityType: unknown,
    entityId: unknown,
    payload: {
      subaccountCode: string;
      isVerified: boolean;
      active: boolean;
      settlementBank: string;
      accountNumberMask: string;
      businessName: string;
      checkedAt: string;
    },
    entityEmail?: unknown
  ) => {
    if (!db) return;

    const subaccountFields = {
      paystackSubaccountCode: payload.subaccountCode,
      paystackSubaccountVerified: payload.isVerified,
      paystackSubaccountActive: payload.active,
      paystackSubaccountSettlementBank: payload.settlementBank,
      paystackSubaccountAccountNumberMask: payload.accountNumberMask,
      paystackSubaccountAccountName: payload.businessName,
      paystackSubaccountCheckedAt: payload.checkedAt
    };

    const id = typeof entityId === "string" ? entityId.trim() : "";

    if (!id || !/^[A-Za-z0-9_-]{2,128}$/.test(id)) return;
    const targetCollection =
      entityType === "contractor"
        ? "transport_contractors"
        : entityType === "restaurant"
          ? "restaurants"
          : "";
    if (!targetCollection) return;

    await db.collection(targetCollection).doc(id).set(subaccountFields, { merge: true });
  };

  // List South African banks supported by Paystack
  app.get("/api/paystack/banks", async (req, res) => {
    const caller = await verifyAdminCaller(req);
    if (!caller) {
      return res.status(401).json({ status: "error", message: "Unauthorized: Admin authentication required." });
    }

    try {
      const preferTest = await resolveDefaultPaystackTestMode(req.query?.mode);
      let secretKey = await resolvePaystackSecretKey(preferTest);
      if (!secretKey) {
        secretKey = await resolvePaystackSecretKey(!preferTest);
      }
      if (!secretKey) {
        return res.status(500).json({ status: "error", message: "Paystack secret key is not configured on the server." });
      }

      const paystackRes = await fetch("https://api.paystack.co/bank?country=south%20africa&currency=ZAR&perPage=100", {
        headers: {
          Authorization: `Bearer ${secretKey}`,
          "Content-Type": "application/json"
        }
      });
      const paystackData = await paystackRes.json().catch(() => ({}));
      if (!paystackRes.ok || !paystackData?.status || !Array.isArray(paystackData.data)) {
        return res.status(paystackRes.status || 400).json({
          status: "error",
          message: paystackData?.message || "Failed to fetch South African banks from Paystack."
        });
      }

      const banks = paystackData.data
        .filter((b: any) => b && b.code && b.name && b.is_deleted !== true)
        .map((b: any) => ({
          id: b.id,
          name: String(b.name),
          code: String(b.code),
          slug: String(b.slug || ""),
          active: b.active !== false,
          enabledForVerification: Boolean(b.enabled_for_verification),
          currency: String(b.currency || "ZAR"),
          type: String(b.type || "")
        }))
        .sort((a: any, b: any) => a.name.localeCompare(b.name));

      return res.status(200).json({ status: "success", banks });
    } catch (error: any) {
      console.error("[Paystack Banks] Error:", error);
      return res.status(500).json({ status: "error", message: error?.message || "Failed to load Paystack banks." });
    }
  });

  // Validate a South African bank account with Paystack (/bank/validate)
  app.post("/api/paystack/validate-bank", async (req, res) => {
    const caller = await verifyAdminCaller(req);
    if (!caller) {
      return res.status(401).json({ status: "error", message: "Unauthorized: Admin authentication required." });
    }

    const bankCode = typeof req.body?.bank_code === "string" ? req.body.bank_code.trim() : "";
    const accountNumber = typeof req.body?.account_number === "string" ? req.body.account_number.replace(/\s+/g, "") : "";
    const accountName = typeof req.body?.account_name === "string" ? req.body.account_name.trim() : "";
    const accountType = req.body?.account_type === "personal" ? "personal" : "business";
    const documentType = ["identityNumber", "passportNumber", "businessRegistrationNumber"].includes(req.body?.document_type)
      ? req.body.document_type
      : (accountType === "personal" ? "identityNumber" : "businessRegistrationNumber");
    const documentNumber = typeof req.body?.document_number === "string" ? req.body.document_number.trim() : "";

    if (!bankCode || !/^\d{6,20}$/.test(accountNumber)) {
      return res.status(400).json({ status: "error", message: "Valid bank code and 6-20 digit account number are required." });
    }
    if (!accountName || !documentNumber) {
      return res.status(400).json({
        status: "error",
        message: "Account holder name and ID/registration number are required for Paystack South Africa bank validation."
      });
    }

    try {
      const preferTest = await resolveDefaultPaystackTestMode(req.body?.mode);
      const secretKey = await resolvePaystackSecretKey(preferTest);
      if (!secretKey) {
        return res.status(500).json({
          status: "error",
          message: `Paystack ${preferTest ? "test" : "live"} secret key is not configured.`
        });
      }

      const paystackRes = await fetch("https://api.paystack.co/bank/validate", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${secretKey}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          bank_code: bankCode,
          country_code: "ZA",
          account_number: accountNumber,
          account_name: accountName,
          account_type: accountType,
          document_type: documentType,
          document_number: documentNumber
        })
      });

      const paystackData = await paystackRes.json().catch(() => ({}));
      if (!paystackRes.ok || !paystackData?.status) {
        return res.status(paystackRes.status >= 400 && paystackRes.status < 500 ? paystackRes.status : 400).json({
          status: "error",
          verified: false,
          message: paystackData?.message || "Paystack bank validation could not confirm this account."
        });
      }

      const verified = Boolean(paystackData.data?.verified);
      return res.status(200).json({
        status: "success",
        verified,
        verificationMessage: String(paystackData.data?.verificationMessage || paystackData.message || (verified ? "Account validated." : "Account validation failed.")),
        data: paystackData.data
      });
    } catch (error: any) {
      console.error("[Paystack Validate Bank] Error:", error);
      return res.status(500).json({ status: "error", message: error?.message || "Failed to validate bank account with Paystack." });
    }
  });

  // Create a Paystack subaccount and return its live verification + active status
  app.post("/api/paystack/subaccount", async (req, res) => {
    const caller = await verifyAdminCaller(req);
    if (!caller) {
      return res.status(401).json({ status: "error", message: "Unauthorized: Admin authentication required." });
    }

    const businessName = typeof req.body?.business_name === "string" ? req.body.business_name.trim().slice(0, 120) : "";
    const bankCode = typeof req.body?.bank_code === "string" ? req.body.bank_code.trim().slice(0, 32) : "";
    const accountNumber = typeof req.body?.account_number === "string" ? req.body.account_number.replace(/\s+/g, "") : "";
    const rawPercentage = Number(req.body?.percentage_charge ?? 13);
    const primaryContactEmail = typeof req.body?.primary_contact_email === "string" ? req.body.primary_contact_email.trim() : "";
    const primaryContactName = typeof req.body?.primary_contact_name === "string" ? req.body.primary_contact_name.trim() : "";
    const primaryContactPhone = typeof req.body?.primary_contact_phone === "string" ? req.body.primary_contact_phone.trim() : "";
    const description = typeof req.body?.description === "string" ? req.body.description.trim().slice(0, 200) : "";

    if (!businessName) {
      return res.status(400).json({ status: "error", message: "Business name is required." });
    }
    if (!bankCode) {
      return res.status(400).json({ status: "error", message: "Bank selection is required." });
    }
    if (!/^\d{6,20}$/.test(accountNumber)) {
      return res.status(400).json({ status: "error", message: "Valid 6-20 digit bank account number is required." });
    }
    if (!Number.isFinite(rawPercentage) || rawPercentage < 0 || rawPercentage > 100) {
      return res.status(400).json({ status: "error", message: "Platform percentage charge must be between 0 and 100." });
    }

    try {
      const preferTest = await resolveDefaultPaystackTestMode(req.body?.mode);
      const secretKey = await resolvePaystackSecretKey(preferTest);
      if (!secretKey) {
        return res.status(500).json({
          status: "error",
          message: `Paystack ${preferTest ? "test" : "live"} secret key is not configured.`
        });
      }

      const createBody: Record<string, any> = {
        business_name: businessName,
        bank_code: bankCode,
        account_number: accountNumber,
        percentage_charge: Math.round(rawPercentage * 100) / 100,
      };
      if (description) createBody.description = description;
      if (primaryContactEmail) createBody.primary_contact_email = primaryContactEmail;
      if (primaryContactName) createBody.primary_contact_name = primaryContactName;
      if (primaryContactPhone) createBody.primary_contact_phone = primaryContactPhone;

      const createRes = await fetch("https://api.paystack.co/subaccount", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${secretKey}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify(createBody)
      });

      const createData = await createRes.json().catch(() => ({}));
      if (!createRes.ok || !createData?.status || !createData?.data?.subaccount_code) {
        return res.status(createRes.status >= 400 && createRes.status < 500 ? createRes.status : 400).json({
          status: "error",
          message: createData?.message || "Paystack rejected subaccount creation."
        });
      }

      let subData = createData.data;
      const subaccountCode = String(subData.subaccount_code).trim();

      // Re-fetch subaccount so we always get the latest Paystack is_verified & active flags
      try {
        const checkRes = await fetch(`https://api.paystack.co/subaccount/${encodeURIComponent(subaccountCode)}`, {
          headers: { Authorization: `Bearer ${secretKey}` }
        });
        const checkJson = await checkRes.json().catch(() => ({}));
        if (checkRes.ok && checkJson?.status && checkJson?.data) {
          subData = checkJson.data;
        }
      } catch {}

      const checkedAt = new Date().toISOString();
      const resultPayload = {
        subaccountCode,
        isVerified: Boolean(subData.is_verified),
        active: Boolean(subData.active),
        settlementBank: String(subData.settlement_bank || ""),
        accountNumberMask: maskBankAccountNumber(subData.account_number || accountNumber),
        businessName: String(subData.business_name || businessName),
        checkedAt
      };

      await persistSubaccountStatusToFirestore(req.body?.entityType, req.body?.entityId, resultPayload, req.body?.entityEmail);

      return res.status(200).json({
        status: "success",
        gatewayMode: preferTest ? "test" : "live",
        ...resultPayload,
        percentageCharge: Number(subData.percentage_charge ?? rawPercentage)
      });
    } catch (error: any) {
      console.error("[Paystack Subaccount Create] Error:", error);
      return res.status(500).json({ status: "error", message: error?.message || "Failed to create Paystack subaccount." });
    }
  });

  // Verify an existing Paystack subaccount's is_verified & active status
  app.get("/api/paystack/subaccount/:code", async (req, res) => {
    const caller = await verifyAdminCaller(req);
    if (!caller) {
      return res.status(401).json({ status: "error", message: "Unauthorized: Admin authentication required." });
    }

    const code = String(req.params.code || "").trim();
    if (!/^[A-Za-z0-9_-]{4,64}$/.test(code)) {
      return res.status(400).json({ status: "error", message: "Invalid Paystack subaccount code format." });
    }

    try {
      const preferTest = await resolveDefaultPaystackTestMode(req.query?.mode);
      const primaryKey = await resolvePaystackSecretKey(preferTest);
      const fallbackKey = await resolvePaystackSecretKey(!preferTest);
      const keysToTry = [primaryKey, fallbackKey].filter((k, idx, arr) => Boolean(k) && arr.indexOf(k) === idx);

      if (keysToTry.length === 0) {
        return res.status(500).json({ status: "error", message: "Paystack secret key is not configured on the server." });
      }

      let foundData: any = null;
      let usedTestKey = preferTest;
      let lastMessage = "Could not verify subaccount on Paystack.";

      for (const key of keysToTry) {
        const checkRes = await fetch(`https://api.paystack.co/subaccount/${encodeURIComponent(code)}`, {
          headers: { Authorization: `Bearer ${key}` }
        });
        const checkJson = await checkRes.json().catch(() => ({}));
        if (checkRes.ok && checkJson?.status && checkJson?.data) {
          foundData = checkJson.data;
          usedTestKey = key.startsWith("sk_test_");
          break;
        }
        if (checkJson?.message) lastMessage = checkJson.message;
      }

      if (!foundData) {
        return res.status(404).json({ status: "error", message: lastMessage });
      }

      const checkedAt = new Date().toISOString();
      const resultPayload = {
        subaccountCode: String(foundData.subaccount_code || code),
        isVerified: Boolean(foundData.is_verified),
        active: Boolean(foundData.active),
        settlementBank: String(foundData.settlement_bank || ""),
        accountNumberMask: maskBankAccountNumber(foundData.account_number),
        businessName: String(foundData.business_name || ""),
        checkedAt
      };

      await persistSubaccountStatusToFirestore(req.query?.entityType, req.query?.entityId, resultPayload, req.query?.entityEmail);

      return res.status(200).json({
        status: "success",
        gatewayMode: usedTestKey ? "test" : "live",
        ...resultPayload,
        percentageCharge: Number(foundData.percentage_charge ?? 0)
      });
    } catch (error: any) {
      console.error("[Paystack Subaccount Verify] Error:", error);
      return res.status(500).json({ status: "error", message: error?.message || "Failed to verify Paystack subaccount." });
    }
  });



  // Helper to trigger Pabbly Webhook
}
