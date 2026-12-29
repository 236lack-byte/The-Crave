import type express from "express";
import path from "path";
import { Type } from "@google/genai";
import { getDb, getFieldValue, isUsingAdminSdkBackend, verifySignedInCaller } from "../firebaseBackend.js";
import { getGeminiClient, resend } from "../services/externalClients.js";
import { triggerPabbly } from "../services/pabblyService.js";

let apiUsageCounters = {
  fingerprintCount: 0,
  fingerprintLimit: 20000,
  lastResetMonth: new Date().getMonth()
};

const checkCounterReset = () => {
  const currentMonth = new Date().getMonth();
  if (currentMonth !== apiUsageCounters.lastResetMonth) {
    apiUsageCounters.fingerprintCount = 0;
    apiUsageCounters.lastResetMonth = currentMonth;
  }
};

function escapeHtml(input: unknown): string {
  return String(input ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function haversineDistanceKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function registerStorefrontRoutes(app: express.Express) {
  const serveManifest = (_req: express.Request, res: express.Response) => {
    res.setHeader("Content-Type", "application/manifest+json");
    res.setHeader("Access-Control-Allow-Origin", "*");
    const manifestPath = path.join(process.cwd(), "public", "manifest.json");
    res.sendFile(manifestPath);
  };

  app.get("/manifest.json", serveManifest);
  app.get("/site.webmanifest", serveManifest);
  app.get("/manifest.webmanifest", serveManifest);

  app.get("/api/health", (_req, res) => {
    res.json({
      status: "ok",
      timestamp: new Date().toISOString(),
      firebase: !!getDb()
    });
  });

  const aasaPayload = {
    applinks: {
      apps: [],
      details: [{ appID: "MC6KD5LH6M.com.linda012.craveapp", paths: ["*"] }]
    }
  };
  const serveAasa = (_req: express.Request, res: express.Response) => {
    res.setHeader("Content-Type", "application/json");
    res.status(200).send(JSON.stringify(aasaPayload, null, 2));
  };
  app.get("/apple-app-site-association", serveAasa);
  app.get("/.well-known/apple-app-site-association", serveAasa);

  const handleVerifyFreeDeliveryCredits = async (req: express.Request, res: express.Response) => {
    checkCounterReset();
    const db = getDb();
    const FieldValue = getFieldValue();
    const { email, userId, fingerprintRequestId, thumbmarkHash } = req.body;

    if (!userId || !email) {
      return res.status(400).json({ allowed: false, error: "userId and email are required for verification" });
    }

    let verifiedDeviceId: string | null = null;
    let fingerprintVisitorId: string | null = null;
    let deviceProvider: "fingerprint" | "thumbmark" | null = null;
    let fpError: string | null = null;

    const FP_SECRET = process.env.FINGERPRINT_SECRET_KEY;
    const THUMBMARK_KEY = process.env.THUMBMARK_API_KEY;

    if (fingerprintRequestId && apiUsageCounters.fingerprintCount < apiUsageCounters.fingerprintLimit) {
      try {
        apiUsageCounters.fingerprintCount++;
        if (FP_SECRET) {
          const fpRes = await fetch(`https://api.fpjs.io/events/${encodeURIComponent(fingerprintRequestId)}`, {
            headers: { "Auth-API-Key": FP_SECRET }
          });
          if (fpRes.ok) {
            const fpData = await fpRes.json();
            fingerprintVisitorId = fpData.products?.identification?.data?.visitorId || null;
            if (fingerprintVisitorId) {
              verifiedDeviceId = `fp_${fingerprintVisitorId}`;
              deviceProvider = "fingerprint";
            }
          } else {
            fpError = `Fingerprint API returned status ${fpRes.status}`;
          }
        } else {
          fingerprintVisitorId = String(fingerprintRequestId).slice(-12);
          verifiedDeviceId = `fp_${fingerprintVisitorId}`;
          deviceProvider = "fingerprint";
        }
      } catch (err: any) {
        fpError = err?.message || "Fingerprint error";
      }
    } else {
      fpError =
        apiUsageCounters.fingerprintCount >= apiUsageCounters.fingerprintLimit
          ? "Fingerprint monthly quota reached (>= 20,000)"
          : "No fingerprintRequestId provided";
    }

    if (!verifiedDeviceId && thumbmarkHash) {
      try {
        if (THUMBMARK_KEY) {
          const tmRes = await fetch(`https://api.thumbmarkjs.com/v1/verify`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${THUMBMARK_KEY}`
            },
            body: JSON.stringify({ hash: thumbmarkHash })
          });
          if (tmRes.ok) {
            const tmData = await tmRes.json();
            verifiedDeviceId = `tm_${tmData.verifiedHash || thumbmarkHash}`;
          } else {
            verifiedDeviceId = `tm_${thumbmarkHash}`;
          }
        } else {
          verifiedDeviceId = `tm_${thumbmarkHash}`;
        }
        deviceProvider = "thumbmark";
      } catch {
        verifiedDeviceId = `tm_${thumbmarkHash}`;
        deviceProvider = "thumbmark";
      }
    }

    if (!verifiedDeviceId) {
      return res.status(400).json({
        allowed: false,
        reason: "NO_DEVICE_IDENTIFIER",
        message: "Failed to establish a valid device fingerprint. " + (fpError ? `(${fpError})` : "")
      });
    }

    const caller = await verifySignedInCaller(req);
    const hasAdminDeviceListAccess =
      isUsingAdminSdkBackend() ||
      Boolean(caller && ["owner", "admin", "admin_senior", "admin_junior"].includes(caller.role));
    const canAccessDevicesDoc = isUsingAdminSdkBackend() || Boolean(caller);

    let isNewDevice = true;
    let existingOwnerUserId: string | null = null;
    let matchedDocId: string | null = null;

    try {
      if (db && canAccessDevicesDoc) {
        const deviceSnap = await db.collection("devices").doc(verifiedDeviceId).get();
        if (deviceSnap.exists) {
          isNewDevice = false;
          existingOwnerUserId = deviceSnap.data()?.userId || null;
          matchedDocId = verifiedDeviceId;
        } else if (hasAdminDeviceListAccess) {
          let secondaryQuerySnap = null;
          if (thumbmarkHash) {
            secondaryQuerySnap = await db
              .collection("devices")
              .where("thumbmarkHash", "==", thumbmarkHash)
              .limit(1)
              .get();
          }
          if ((!secondaryQuerySnap || secondaryQuerySnap.empty) && fingerprintVisitorId) {
            secondaryQuerySnap = await db
              .collection("devices")
              .where("fingerprintVisitorId", "==", fingerprintVisitorId)
              .limit(1)
              .get();
          }
          if (secondaryQuerySnap && !secondaryQuerySnap.empty) {
            const matchedDoc = secondaryQuerySnap.docs[0];
            isNewDevice = false;
            existingOwnerUserId = matchedDoc.data()?.userId || null;
            matchedDocId = matchedDoc.id;
          }
        }
      }
    } catch {}

    if (!isNewDevice && existingOwnerUserId && existingOwnerUserId !== userId) {
      return res.status(200).json({
        allowed: false,
        reason: "DUPLICATE_DEVICE_CREDIT_ABUSE",
        message: "This device has already been used to claim new user free delivery credits under another account.",
        providerUsed: deviceProvider,
        isNewDevice: false
      });
    }

    try {
      if (db && canAccessDevicesDoc) {
        const targetDocId = matchedDocId || verifiedDeviceId;
        await db
          .collection("devices")
          .doc(targetDocId)
          .set(
            {
              userId,
              email,
              provider: deviceProvider,
              fingerprintVisitorId: fingerprintVisitorId || null,
              fingerprintRequestId: fingerprintRequestId || null,
              thumbmarkHash: thumbmarkHash || null,
              claimedAt: FieldValue.serverTimestamp()
            },
            { merge: true }
          );
      }
    } catch {}

    return res.status(200).json({
      allowed: true,
      providerUsed: deviceProvider,
      isNewDevice,
      message: "Device verified successfully. Free delivery credits granted."
    });
  };

  app.post("/api/verify-free-delivery-credits", handleVerifyFreeDeliveryCredits);
  app.post("/api/verify-free%20delivery%20credits", handleVerifyFreeDeliveryCredits);
  app.post("/api/verify-promo", handleVerifyFreeDeliveryCredits);

  app.post("/api/security/audit-telemetry", async (req: express.Request, res: express.Response) => {
    const { userUid, userEmail, visitorId, telemetry } = req.body;
    const clientIp = req.headers["x-forwarded-for"] || req.socket.remoteAddress || "unknown";

    const fallbackResponse = () => {
      const userAgent = (telemetry?.userAgent || req.headers["user-agent"] || "").toLowerCase();
      if (
        !telemetry ||
        !telemetry.screenResolution ||
        telemetry.screenResolution === "0x0" ||
        telemetry.screenResolution === "null" ||
        telemetry.localStorageCapable === false ||
        !telemetry.hardwareConcurrency ||
        !telemetry.canvasRendering
      ) {
        return {
          promo_eligible: false,
          customer_facing_reason: "Device verification required. Missing or masked browser telemetry attributes."
        };
      }
      const isAutomated =
        userAgent.includes("headless") ||
        userAgent.includes("puppeteer") ||
        userAgent.includes("selenium") ||
        userAgent.includes("phantom") ||
        userAgent.includes("bot");
      if (isAutomated) {
        return {
          promo_eligible: false,
          customer_facing_reason: "Please disable your VPN, proxy, or automated browsing tools to claim this offer."
        };
      }
      if (telemetry.hasPersistentCookies === false && telemetry.adBlockerDetected === true) {
        return {
          promo_eligible: false,
          customer_facing_reason: "Please disable your Incognito mode or ad-blocker payload to claim this offer."
        };
      }
      return {
        promo_eligible: true,
        customer_facing_reason: "Device footprint verified transparent and traceable."
      };
    };

    const ai = getGeminiClient();
    if (!ai) {
      return res.status(200).json(fallbackResponse());
    }

    try {
      const systemPrompt = `You are the Security Gateway for thecrave.co.za. Audit incoming device telemetry for signup promotion eligibility. Return JSON: promo_eligible (boolean), customer_facing_reason (string).`;
      const promptPayload = {
        userUid,
        userEmail,
        visitorId,
        clientIp,
        headers: { userAgent: req.headers["user-agent"], acceptLanguage: req.headers["accept-language"] },
        deviceTelemetry: telemetry
      };

      const response = await ai.models.generateContent({
        model: "gemini-3.8-flash",
        contents: [{ text: systemPrompt }, { text: `Telemetry:\n${JSON.stringify(promptPayload, null, 2)}` }],
        config: {
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              promo_eligible: { type: Type.BOOLEAN },
              customer_facing_reason: { type: Type.STRING }
            },
            required: ["promo_eligible", "customer_facing_reason"]
          }
        }
      });

      const auditResult = JSON.parse(response.text || "{}");
      return res.status(200).json({
        promo_eligible: Boolean(auditResult.promo_eligible),
        customer_facing_reason: auditResult.customer_facing_reason || "Device verification required."
      });
    } catch {
      return res.status(200).json(fallbackResponse());
    }
  });

  app.post("/api/postal-code", async (req, res) => {
    const { addressQuery } = req.body;
    if (!addressQuery) {
      return res.status(400).json({ error: "addressQuery is required" });
    }
    const ai = getGeminiClient();
    if (!ai) {
      return res.status(200).json({ status: "mock_offline", postalCode: null });
    }

    try {
      const response = await ai.models.generateContent({
        model: "gemini-3.8-flash",
        contents: `Find the official 4-digit South African postal code for this area: "${addressQuery}". Ignore street numbers, focus on the suburb and city. Only return the 4-digit code. If you cannot find it, return "unknown".`,
        config: {
          tools: [{ googleSearch: {} }],
          toolConfig: { includeServerSideToolInvocations: true },
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.OBJECT,
            properties: { postalCode: { type: Type.STRING } },
            required: ["postalCode"]
          }
        }
      });
      const result = JSON.parse(response.text || "{}");
      const code = result.postalCode;
      if (code && code !== "unknown" && /^\d{4}$/.test(code)) {
        return res.status(200).json({ status: "success", postalCode: code });
      }
      return res.status(200).json({ status: "not_found", postalCode: null });
    } catch (error: any) {
      if (error?.status === "RESOURCE_EXHAUSTED" || error?.code === 429) {
        return res.status(200).json({ status: "quota_exceeded", postalCode: null });
      }
      return res.status(200).json({ status: "error", postalCode: null });
    }
  });

  app.post("/api/ai-location-search", async (req: express.Request, res: express.Response) => {
    const { query, userLat, userLng } = req.body;
    if (!query || typeof query !== "string" || !query.trim()) {
      return res.status(400).json({ error: "query string is required" });
    }
    const ai = getGeminiClient();
    if (!ai) {
      return res.status(200).json({ status: "offline", places: [] });
    }

    try {
      const userLocationContext =
        typeof userLat === "number" && typeof userLng === "number" && userLat !== 0
          ? `The customer is currently located around latitude: ${userLat}, longitude: ${userLng} in South Africa.`
          : `Focus on South African locations, townships, suburbs, streets, wards, malls, and landmarks.`;

      const response = await ai.models.generateContent({
        model: "gemini-3.8-flash",
        contents: `Perform Google Search / Google Maps lookup for South African place query: "${query}". ${userLocationContext} Return up to 4 places with area_name, sub_title, lat, lng, category.`,
        config: {
          tools: [{ googleSearch: {} }],
          toolConfig: { includeServerSideToolInvocations: true },
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              places: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    area_name: { type: Type.STRING },
                    sub_title: { type: Type.STRING },
                    lat: { type: Type.NUMBER },
                    lng: { type: Type.NUMBER },
                    category: { type: Type.STRING }
                  },
                  required: ["area_name", "sub_title", "lat", "lng", "category"]
                }
              }
            },
            required: ["places"]
          }
        }
      });

      const result = JSON.parse(response.text || "{}");
      const foundPlaces = Array.isArray(result.places) ? result.places : [];
      const validPlaces = foundPlaces
        .filter((p: any) => p && p.area_name && typeof p.lat === "number" && typeof p.lng === "number" && p.lat !== 0 && p.lng !== 0)
        .map((p: any) => ({
          display_name: p.area_name,
          lat: p.lat.toString(),
          lon: p.lng.toString(),
          subTitle: `${p.sub_title} • Google Search AI Verified`,
          category: p.category || "Google Search AI Verified",
          isGoogleMapsGrounding: true
        }));

      if (validPlaces.length > 0) {
        return res.status(200).json({ status: "success", places: validPlaces });
      }
      return res.status(200).json({ status: "not_found", places: [] });
    } catch (err: any) {
      if (err?.status === "RESOURCE_EXHAUSTED" || err?.code === 429) {
        return res.status(200).json({ status: "quota_exceeded", places: [] });
      }
      return res.status(200).json({ status: "fallback", places: [] });
    }
  });

  app.post("/api/send-receipt", async (req, res) => {
    const db = getDb();
    const FieldValue = getFieldValue();
    const { orderId, customerEmail, customerName, totalAmount, items, paymentMethod } = req.body;

    if (!resend) {
      return res.status(200).json({ status: "mock_sent", message: "Key not set" });
    }

    try {
      const safeItems = Array.isArray(items) ? items : [];
      const itemsHtml = safeItems
        .map(
          (item: any) =>
            `<li>${escapeHtml(item?.quantity)}x ${escapeHtml(item?.name)} - R${escapeHtml(item?.price)}</li>`
        )
        .join("");

      await resend.emails.send({
        from: "The Crave <receipts@onboarding.resend.dev>",
        to: customerEmail,
        subject: `Order Receipt - ${escapeHtml(orderId)}`,
        html: `
          <div style="font-family: sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; border: 1px solid #eee; border-radius: 8px;">
            <h1 style="color: #FF4D00;">Receipt for Order ${escapeHtml(orderId)}</h1>
            <p>Hi ${escapeHtml(customerName)},</p>
            <p>Thank you for your order! Here are the details of your purchase:</p>
            <hr style="border: none; border-top: 1px solid #eee; margin: 20px 0;">
            <ul style="list-style: none; padding: 0;">${itemsHtml}</ul>
            <hr style="border: none; border-top: 1px solid #eee; margin: 20px 0;">
            <p><strong>Total Amount:</strong> R${escapeHtml(totalAmount)}</p>
            <p><strong>Payment Method:</strong> ${paymentMethod === "online" ? "Online (Paid)" : "Cash on Delivery"}</p>
          </div>
        `
      });

      if (db && orderId) {
        try {
          await db.collection("orders").doc(orderId).set(
            { receiptSent: true, receiptSentAt: FieldValue.serverTimestamp() },
            { merge: true }
          );
        } catch {}
      }

      void triggerPabbly({
        event: "order_completed",
        orderId,
        customerName,
        customerEmail,
        totalAmount,
        items: safeItems,
        paymentMethod
      });

      res.status(200).json({ status: "success" });
    } catch (error) {
      console.error("Error sending email via Resend:", error);
      res.status(500).json({ error: "Failed to send receipt email" });
    }
  });

  // PII-safe Smart Batching slot discovery (never returns other customers' names/emails/phones/addresses)
  app.get("/api/orders/batch-candidate", async (req, res) => {
    const db = getDb();
    const restaurantId = String(req.query.restaurantId || "").trim();
    const userLat = Number(req.query.lat);
    const userLng = Number(req.query.lng);
    const restLat = Number(req.query.restLat);
    const restLng = Number(req.query.restLng);
    const caller = await verifySignedInCaller(req);

    if (!db || !restaurantId) {
      return res.status(200).json({ candidate: null });
    }

    const canQueryRestaurantOrders =
      isUsingAdminSdkBackend() ||
      Boolean(
        caller &&
          ["owner", "admin", "admin_senior", "admin_junior", "accountant", "driver", "restaurant", "franchise"].includes(
            caller.role
          )
      );

    if (!canQueryRestaurantOrders) {
      return res.status(200).json({ candidate: null });
    }

    try {
      const snap = await db
        .collection("orders")
        .where("restaurantId", "==", restaurantId)
        .where("status", "in", ["pending", "confirmed", "cooking", "ready", "paid"])
        .limit(25)
        .get();

      if (!snap || snap.empty) {
        return res.status(200).json({ candidate: null });
      }

      let found: any = null;
      let minDiff = Infinity;
      const now = Date.now();

      for (const docSnap of snap.docs) {
        const data = docSnap.data() || {};
        const orderTime = data.createdAt?.toDate
          ? data.createdAt.toDate().getTime()
          : typeof data.createdAt === "number"
            ? data.createdAt
            : new Date(data.createdAt).getTime();

        if (!Number.isFinite(orderTime)) continue;
        const diffMs = now - orderTime;
        const diffMins = diffMs / 60000;
        if (diffMins < 0 || diffMins >= 5) continue;
        if (caller?.uid && (data.userId === caller.uid || data.customerId === caller.uid)) continue;

        const orderLat = Number(data.location?.lat);
        const orderLng = Number(data.location?.lng);
        let isMatch = false;
        if (
          Number.isFinite(orderLat) &&
          Number.isFinite(orderLng) &&
          Number.isFinite(userLat) &&
          Number.isFinite(userLng) &&
          orderLat !== 0 &&
          userLat !== 0
        ) {
          const dist = haversineDistanceKm(userLat, userLng, orderLat, orderLng);
          if (dist <= 2.5) {
            isMatch = true;
          } else if (Number.isFinite(restLat) && Number.isFinite(restLng) && restLat !== 0) {
            const v1x = orderLat - restLat;
            const v1y = orderLng - restLng;
            const v2x = userLat - restLat;
            const v2y = userLng - restLng;
            const mag1 = Math.sqrt(v1x * v1x + v1y * v1y);
            const mag2 = Math.sqrt(v2x * v2x + v2y * v2y);
            if (mag1 > 0 && mag2 > 0) {
              const cosAngle = (v1x * v2x + v1y * v2y) / (mag1 * mag2);
              if (cosAngle >= 0.5 && dist <= 5.0) isMatch = true;
            }
          }
        }

        if (isMatch && diffMs < minDiff) {
          minDiff = diffMs;
          found = {
            id: docSnap.id,
            createdAt: data.createdAt,
            orderTimestamp: orderTime,
            batchId: data.batchId || null,
            is_batched: Boolean(data.is_batched),
            batchStatus: data.batchStatus || "pending",
            batchCreatedAt: data.batchCreatedAt || data.createdAt || orderTime,
            isOwnOrder: false
          };
        }
      }

      return res.status(200).json({ candidate: found });
    } catch {
      return res.status(200).json({ candidate: null });
    }
  });

  app.post("/api/orders/link-batch", async (req, res) => {
    const caller = await verifySignedInCaller(req);
    if (!caller) {
      return res.status(401).json({ error: "Unauthorized" });
    }
    const db = getDb();
    const { anchorOrderId, resolvedBatchId } = req.body || {};
    if (!db || typeof anchorOrderId !== "string" || !anchorOrderId.trim() || typeof resolvedBatchId !== "string") {
      return res.status(400).json({ error: "Invalid batch link payload" });
    }
    try {
      const snap = await db.collection("orders").doc(anchorOrderId.trim()).get();
      if (!snap || !snap.exists) {
        return res.status(200).json({ linked: false });
      }
      const existing = snap.data() || {};
      if (!existing.batchId || existing.is_batched !== true) {
        await db.collection("orders").doc(anchorOrderId.trim()).set(
          {
            batchId: resolvedBatchId,
            is_batched: true,
            isFirstInBatch: true,
            batchAddedOrder: false,
            batchStatus: existing.batchStatus || "pending",
            batchCreatedAt: existing.batchCreatedAt || existing.createdAt || new Date().toISOString()
          },
          { merge: true }
        );
      }
      return res.status(200).json({ linked: true });
    } catch {
      return res.status(200).json({ linked: false });
    }
  });
}
