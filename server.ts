import express from "express";
import { createServer as createViteServer } from "vite";
import path from "path";
import crypto from "crypto";
import dotenv from "dotenv";
import { initializeApp as initClientApp } from "firebase/app";
import { getFirestore as getClientFirestore, doc as clientDoc, getDoc as getClientDoc, setDoc as setClientDoc, serverTimestamp } from "firebase/firestore";
import { Resend } from 'resend';
import { GoogleGenAI, Type } from "@google/genai";
import admin from "firebase-admin";
import { getFirestore as getAdminFirestore, FieldValue as AdminFieldValue } from "firebase-admin/firestore";

let FieldValue: any = {
  serverTimestamp: () => serverTimestamp()
};

dotenv.config();

const resend = process.env.RESEND_API_KEY ? new Resend(process.env.RESEND_API_KEY) : null;

let gAI: any = null;
const getGeminiClient = () => {
  if (!gAI) {
    const key = process.env.GEMINI_API_KEY;
    if (key) {
      gAI = new GoogleGenAI({ apiKey: key });
    }
  }
  return gAI;
};

import firebaseConfig from "./firebase-applet-config.json" with { type: "json" };

let db: any;

async function startServer() {
  const app = express();
  const PORT = 3000;

  console.log("[Server] Booting...");

  // Minimal startup to ensure we bind to port 3000 quickly
  const server = app.listen(PORT, "0.0.0.0", () => {
    console.log(`[Server] Listening on http://0.0.0.0:${PORT}`);
  });

  // Global error handlers
  process.on('uncaughtException', (err) => {
    console.error('[Server] Uncaught Exception:', err);
  });
  process.on('unhandledRejection', (reason, promise) => {
    console.error('[Server] Unhandled Rejection at:', promise, 'reason:', reason);
  });

  app.use(express.json());
  app.use(express.urlencoded({ extended: true }));

  // Health check route
  app.get("/api/health", (req, res) => {
    res.json({ 
      status: "ok", 
      timestamp: new Date().toISOString(),
      firebase: !!db
    });
  });

  // Initialize Firebase for server-side use
  console.log("[Firebase] Initializing Firebase backend SDK...");
  const hasServiceAccount = !!(process.env.GOOGLE_APPLICATION_CREDENTIALS || process.env.FIREBASE_SERVICE_ACCOUNT);

  if (hasServiceAccount) {
    try {
      const adminApp = admin.apps.length
        ? admin.app()
        : admin.initializeApp({
            projectId: firebaseConfig.projectId
          });
      const databaseId = (firebaseConfig as any).firestoreDatabaseId;
      db = databaseId ? getAdminFirestore(adminApp, databaseId) : getAdminFirestore(adminApp);
      FieldValue = AdminFieldValue;
      console.log("[Firebase] Admin SDK initialized successfully with service account.");
    } catch (adminError: any) {
      console.warn("[Firebase] Admin SDK initialization failed:", adminError.message);
    }
  }

  if (!db) {
    try {
      console.log("[Firebase] Initializing Client-side SDK fallback for backend...");
      const clientApp = initClientApp(firebaseConfig);
      const clientDb = (firebaseConfig as any).firestoreDatabaseId
        ? getClientFirestore(clientApp, (firebaseConfig as any).firestoreDatabaseId)
        : getClientFirestore(clientApp);
      
      db = {
        collection: (collectionName: string) => {
          return {
            doc: (docId: string) => {
              return {
                get: async () => {
                  const docRef = clientDoc(clientDb, collectionName, docId);
                  const snap = await getClientDoc(docRef);
                  return {
                    exists: snap.exists(),
                    data: () => snap.data()
                  };
                },
                set: async (data: any, options?: { merge?: boolean }) => {
                  const docRef = clientDoc(clientDb, collectionName, docId);
                  await setClientDoc(docRef, data, options);
                }
              };
            }
          };
        }
      };
      FieldValue = { serverTimestamp: () => new Date().toISOString() };
      console.log("[Firebase] Client-side SDK initialized successfully on backend.");
    } catch (error: any) {
      console.error("[Firebase] Client-side SDK initialization failed:", error.message);
    }
  }

  // In-memory or database usage counters for monthly API caps
  let apiUsageCounters = {
    fingerprintCount: 0,
    fingerprintLimit: 20000,
    lastResetMonth: new Date().getMonth()
  };

  // Helper to reset monthly counters on new calendar month
  const checkCounterReset = () => {
    const currentMonth = new Date().getMonth();
    if (currentMonth !== apiUsageCounters.lastResetMonth) {
      apiUsageCounters.fingerprintCount = 0;
      apiUsageCounters.lastResetMonth = currentMonth;
      console.log("[Free Delivery Credits Engine] Monthly API usage counters reset.");
    }
  };

  /**
   * Cascading Anti-Free Delivery Credit Abuse Endpoint
   * Cascades from Fingerprint Pro (Primary) -> ThumbmarkJS (Fallback)
   */
  const handleVerifyFreeDeliveryCredits = async (req: express.Request, res: express.Response) => {
    checkCounterReset();

    const { email, userId, fingerprintRequestId, thumbmarkHash } = req.body;

    if (!userId || !email) {
      return res.status(400).json({ 
        allowed: false, 
        error: "userId and email are required for verification" 
      });
    }

    let verifiedDeviceId: string | null = null;
    let fingerprintVisitorId: string | null = null;
    let deviceProvider: 'fingerprint' | 'thumbmark' | null = null;
    let fpError: string | null = null;

    const FP_SECRET = process.env.FINGERPRINT_SECRET_KEY;
    const THUMBMARK_KEY = process.env.THUMBMARK_API_KEY;

    // STEP 1: Attempt Fingerprint Pro Verification if under monthly 20,000 request limit
    if (fingerprintRequestId && apiUsageCounters.fingerprintCount < apiUsageCounters.fingerprintLimit) {
      try {
        apiUsageCounters.fingerprintCount++;
        console.log(`[Free Delivery Credits Engine] Querying Fingerprint Pro API (Count: ${apiUsageCounters.fingerprintCount}/${apiUsageCounters.fingerprintLimit})`);
        
        if (FP_SECRET) {
          const fpRes = await fetch(`https://api.fpjs.io/events/${encodeURIComponent(fingerprintRequestId)}`, {
            headers: { 'Auth-API-Key': FP_SECRET }
          });
          if (fpRes.ok) {
            const fpData = await fpRes.json();
            fingerprintVisitorId = fpData.products?.identification?.data?.visitorId || null;
            if (fingerprintVisitorId) {
              verifiedDeviceId = `fp_${fingerprintVisitorId}`;
              deviceProvider = 'fingerprint';
            }
          } else {
            fpError = `Fingerprint API returned status ${fpRes.status}`;
          }
        } else {
          // Fallback parsing if secret key is in test/development mode
          fingerprintVisitorId = fingerprintRequestId.slice(-12);
          verifiedDeviceId = `fp_${fingerprintVisitorId}`;
          deviceProvider = 'fingerprint';
        }
      } catch (err: any) {
        console.warn("[Free Delivery Credits Engine] Fingerprint Pro verification failed, cascading to ThumbmarkJS:", err.message);
        fpError = err.message;
      }
    } else {
      fpError = apiUsageCounters.fingerprintCount >= apiUsageCounters.fingerprintLimit 
        ? "Fingerprint monthly quota reached (>= 20,000)" 
        : "No fingerprintRequestId provided";
    }

    // STEP 2: Fallback to ThumbmarkJS Cloud API if Fingerprint failed or limit reached
    if (!verifiedDeviceId && thumbmarkHash) {
      console.log("[Free Delivery Credits Engine] Cascading to ThumbmarkJS fallback device tracker");
      try {
        if (THUMBMARK_KEY) {
          // Verify with ThumbmarkJS Cloud API if key is provided
          const tmRes = await fetch(`https://api.thumbmarkjs.com/v1/verify`, {
            method: 'POST',
            headers: { 
              'Content-Type': 'application/json',
              'Authorization': `Bearer ${THUMBMARK_KEY}`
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
        deviceProvider = 'thumbmark';
      } catch (tmErr: any) {
        console.warn("[Free Delivery Credits Engine] Thumbmark verification warning:", tmErr.message);
        verifiedDeviceId = `tm_${thumbmarkHash}`;
        deviceProvider = 'thumbmark';
      }
    }

    if (!verifiedDeviceId) {
      return res.status(400).json({
        allowed: false,
        reason: "NO_DEVICE_IDENTIFIER",
        message: "Failed to establish a valid device fingerprint. " + (fpError ? `(${fpError})` : "")
      });
    }

    // STEP 3: Database Lookup & Cross-Hash Mapping
    // Check if device matches by verifiedDeviceId, fingerprintVisitorId, OR thumbmarkHash
    let isNewDevice = true;
    let existingOwnerUserId: string | null = null;
    let matchedDocId: string | null = null;

    try {
      if (db) {
        // 1. Direct Doc ID Lookup
        const deviceDocRef = db.collection('devices').doc(verifiedDeviceId);
        const deviceSnap = await deviceDocRef.get();

        if (deviceSnap.exists) {
          const deviceData = deviceSnap.data();
          isNewDevice = false;
          existingOwnerUserId = deviceData?.userId || null;
          matchedDocId = verifiedDeviceId;
        } else {
          // 2. Secondary Cross-Hash Lookups (Handles switching between Fingerprint and Thumbmark)
          let secondaryQuerySnap = null;
          if (thumbmarkHash) {
            secondaryQuerySnap = await db.collection('devices').where('thumbmarkHash', '==', thumbmarkHash).limit(1).get();
          }
          if ((!secondaryQuerySnap || secondaryQuerySnap.empty) && fingerprintVisitorId) {
            secondaryQuerySnap = await db.collection('devices').where('fingerprintVisitorId', '==', fingerprintVisitorId).limit(1).get();
          }

          if (secondaryQuerySnap && !secondaryQuerySnap.empty) {
            const matchedDoc = secondaryQuerySnap.docs[0];
            const matchedData = matchedDoc.data();
            isNewDevice = false;
            existingOwnerUserId = matchedData?.userId || null;
            matchedDocId = matchedDoc.id;
          }
        }
      }
    } catch (dbErr: any) {
      console.warn("[Free Delivery Credits Engine] Database device lookup warning:", dbErr.message);
    }

    // FRAUD DECISION ENGINE: Existing Device linked to another user account -> DENY
    if (!isNewDevice && existingOwnerUserId && existingOwnerUserId !== userId) {
      console.warn(`[Free Delivery Credits Engine] Abuse Blocked: Device ${verifiedDeviceId} (matched ${matchedDocId}) already claimed free delivery credits under user ${existingOwnerUserId}`);
      return res.status(200).json({
        allowed: false,
        reason: "DUPLICATE_DEVICE_CREDIT_ABUSE",
        message: "This device has already been used to claim new user free delivery credits under another account.",
        providerUsed: deviceProvider,
        isNewDevice: false
      });
    }

    // STEP 4: Register / Update Device in Database
    try {
      if (db) {
        const targetDocId = matchedDocId || verifiedDeviceId;
        await db.collection('devices').doc(targetDocId).set({
          userId,
          email,
          provider: deviceProvider,
          fingerprintVisitorId: fingerprintVisitorId || null,
          fingerprintRequestId: fingerprintRequestId || null,
          thumbmarkHash: thumbmarkHash || null,
          claimedAt: FieldValue.serverTimestamp()
        }, { merge: true });
      }
    } catch (saveErr: any) {
      console.error("[Free Delivery Credits Engine] Failed to record device registration:", saveErr.message);
    }

    // SUCCESS - Grant free delivery credits
    return res.status(200).json({
      allowed: true,
      providerUsed: deviceProvider,
      isNewDevice,
      message: "Device verified successfully. Free delivery credits granted."
    });
  };

  // Register endpoint and aliases
  app.post("/api/verify-free-delivery-credits", handleVerifyFreeDeliveryCredits);
  app.post("/api/verify-free%20delivery%20credits", handleVerifyFreeDeliveryCredits);
  app.post("/api/verify-promo", handleVerifyFreeDeliveryCredits);


  // API Routes
  app.post("/api/postal-code", async (req, res) => {
    const { addressQuery } = req.body;

    if (!addressQuery) {
      return res.status(400).json({ error: "addressQuery is required" });
    }

    const ai = getGeminiClient();
    if (!ai) {
      console.warn("GEMINI_API_KEY not set. Skipping server-side AI postal code fetch.");
      return res.status(200).json({ status: "mock_offline", postalCode: null });
    }

    try {
      console.log(`[AI] Resolving postal code for address: "${addressQuery}"`);
      const response = await ai.models.generateContent({
        model: "gemini-2.5-flash",
        contents: `Find the official 4-digit South African postal code for this area: "${addressQuery}". 
        Ignore street numbers, focus on the suburb and city. 
        Only return the 4-digit code. If you cannot find it, return "unknown".`,
        config: {
          tools: [
            { googleSearch: {} }
          ],
          toolConfig: { includeServerSideToolInvocations: true },
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              postalCode: {
                type: Type.STRING,
                description: "The 4-digit South African postal code"
              }
            },
            required: ["postalCode"]
          }
        },
      });

      const result = JSON.parse(response.text || "{}");
      const code = result.postalCode;
      
      if (code && code !== "unknown" && /^\d{4}$/.test(code)) {
        console.log(`[AI] Successfully resolved postal code: ${code}`);
        return res.status(200).json({ status: "success", postalCode: code });
      }
      
      console.log(`[AI] No valid postal code found for: "${addressQuery}"`);
      return res.status(200).json({ status: "not_found", postalCode: null });
    } catch (error: any) {
      console.error("[AI] Error resolving postal code via Gemini:", error.message || error);
      res.status(500).json({ status: "error", error: "Failed to fetch postal code" });
    }
  });

  app.post("/api/send-receipt", async (req, res) => {
    const { orderId, customerEmail, customerName, totalAmount, items, paymentMethod } = req.body;

    if (!resend) {
      console.warn("RESEND_API_KEY not set. Skipping real email sending.");
      return res.status(200).json({ status: "mock_sent", message: "Key not set" });
    }

    try {
      const itemsHtml = items.map((item: any) => `
        <li>${item.quantity}x ${item.name} - R${item.price}</li>
      `).join('');

      await resend.emails.send({
        from: 'The Crave <receipts@onboarding.resend.dev>',
        to: customerEmail,
        subject: `Order Receipt - ${orderId}`,
        html: `
          <div style="font-family: sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; border: 1px solid #eee; border-radius: 8px;">
            <h1 style="color: #FF4D00;">Receipt for Order ${orderId}</h1>
            <p>Hi ${customerName},</p>
            <p>Thank you for your order! Here are the details of your purchase:</p>
            <hr style="border: none; border-top: 1px solid #eee; margin: 20px 0;">
            <ul style="list-style: none; padding: 0;">
              ${itemsHtml}
            </ul>
            <hr style="border: none; border-top: 1px solid #eee; margin: 20px 0;">
            <p><strong>Total Amount:</strong> R${totalAmount}</p>
            <p><strong>Payment Method:</strong> ${paymentMethod === 'online' ? 'Online (Paid)' : 'Cash on Delivery'}</p>
            <p style="margin-top: 40px; font-size: 12px; color: #666;">
              If you have any questions, please contact our support portal.
            </p>
          </div>
        `
      });

      // Update firebase to mark receipt as sent (Non-blocking and independent of email success)
      if (db) {
        try {
          await db.collection('orders').doc(orderId).set({
            receiptSent: true,
            receiptSentAt: FieldValue.serverTimestamp()
          }, { merge: true });
        } catch (dbError) {
          console.error("Firestore permission or access error updating receipt status:", dbError);
        }
      } else {
        console.warn("Firestore not available. Skipping receipt status update, but email was sent.");
      }

      // Trigger Pabbly for automation (e.g. log to Google Sheets, send SMS via Pabbly)
      triggerPabbly({
        event: 'order_completed',
        orderId,
        customerName,
        customerEmail,
        totalAmount,
        items,
        paymentMethod
      });

      res.status(200).json({ status: "success" });
    } catch (error) {
      console.error("Error sending email via Resend:", error);
      res.status(500).json({ error: "Failed to send receipt email" });
    }
  });
  
  app.post("/api/paystack/initialize", async (req, res) => {
    const { email, amount, subaccount, transaction_charge } = req.body;
    const SECRET_KEY = process.env.PAYSTACK_SECRET_KEY;

    if (!SECRET_KEY) {
      console.error("PAYSTACK_SECRET_KEY not set");
      return res.status(500).json({ status: "error", message: "Secret key not configured" });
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
        body.bearer = "subaccount"; // Subaccount pays the Paystack fee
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

  // Paystack verification route...
  app.get("/api/paystack/verify/:reference", async (req, res) => {
    const { reference } = req.params;
    const SECRET_KEY = process.env.PAYSTACK_SECRET_KEY;

    if (!SECRET_KEY) {
      console.error("PAYSTACK_SECRET_KEY not set");
      return res.status(500).json({ status: "error", message: "Secret key not configured" });
    }

    try {
      const response = await fetch(`https://api.paystack.co/transaction/verify/${reference}`, {
        headers: {
          Authorization: `Bearer ${SECRET_KEY}`
        }
      });

      const data = await response.json();

      if (data.status && data.data.status === "success") {
        res.status(200).json({ status: "success", data: data.data });
      } else {
        res.status(400).json({ status: "failed", message: data.message || "Verification failed" });
      }
    } catch (error) {
      console.error("Paystack verification error:", error);
      res.status(500).json({ status: "error", error: "Internal server error" });
    }
  });

  // Helper to trigger Pabbly Webhook
  const triggerPabbly = async (data: any) => {
    try {
      let webhookUrl = process.env.PABBLY_WEBHOOK_URL || '';

      if (db) {
        try {
          const settingsSnap = await db.collection('settings').doc('business').get();
          if (settingsSnap && settingsSnap.exists) {
            const settingsData = settingsSnap.data();
            if (settingsData?.pabblyWebhookUrl) {
              webhookUrl = settingsData.pabblyWebhookUrl;
            }
          }
        } catch (dbErr: any) {
          console.warn("[Pabbly] Could not read settings from Firestore:", dbErr?.message || dbErr);
        }
      }

      if (!webhookUrl) {
        console.log("[Pabbly] No webhook URL configured, skipping trigger.");
        return;
      }

      console.log(`[Pabbly] Triggering outbound webhook to: ${webhookUrl}`);
      const response = await fetch(webhookUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...data,
          source: 'the-crave-website',
          triggeredAt: new Date().toISOString()
        })
      });
      console.log(`[Pabbly] Outbound trigger status: ${response.status}`);
    } catch (err: any) {
      console.warn("[Pabbly] Outbound webhook attempt finished with note:", err?.message || err);
    }
  };

  // Pabbly Integration Webhook
  // Use this URL in Pabbly Connect: [Your App URL]/api/webhooks/pabbly
  app.all("/api/webhooks/pabbly", async (req, res) => {
    console.log(`[Pabbly Webhook] Received ${req.method} request`);
    
    // Check if security is enabled via Cloud Settings or Env
    let apiKey = process.env.PABBLY_API_KEY;
    
    try {
      if (db) {
        const settingsSnap = await db.collection('settings').doc('business').get();
        if (settingsSnap.exists) {
          const settings = settingsSnap.data();
          if (settings.pabblyApiKey) apiKey = settings.pabblyApiKey;
        }
      }
    } catch (e) {
      console.warn("[Pabbly Webhook] Could not fetch settings from Firestore:", e);
    }

    const providedKey = req.headers['x-api-key'] || req.headers['authorization']?.toString().replace('Bearer ', '');

    if (apiKey && providedKey !== apiKey) {
      console.warn("[Pabbly Webhook] Unauthorized access attempt (invalid API key)");
      return res.status(401).json({ error: "Unauthorized. Please provide a valid Pabbly API key." });
    }

    // Log headers and body for debugging (optional, useful for first-time setup)
    if (process.env.NODE_ENV !== 'production' || !apiKey) {
      console.log("[Pabbly Webhook] Body:", JSON.stringify(req.body, null, 2));
    }

    // Pabbly sometimes performs a GET request to verify the URL
    if (req.method === 'GET') {
      return res.status(200).json({ 
        status: "success", 
        message: "Pabbly webhook endpoint is active and authenticated.",
        info: "Target this URL for your Pabbly Connect automation actions."
      });
    }

    // Handle POST data (the actual automation)
    try {
      // payload data is in req.body
      
      return res.status(200).json({ 
        status: "success", 
        received: true,
        timestamp: new Date().toISOString()
      });
    } catch (err) {
      console.error("[Pabbly Webhook] Error processing request:", err);
      return res.status(500).json({ status: "error", message: "Failed to process webhook" });
    }
  });

  // Vite middleware for development
  if (process.env.NODE_ENV !== "production") {
    console.log("[Vite] Initializing development middleware...");
    try {
      const vite = await createViteServer({
        server: { middlewareMode: true },
        appType: "spa",
      });
      app.use(vite.middlewares);
      console.log("[Vite] Development middleware mounted successfully.");
    } catch (viteError) {
      console.error("[Vite] Failed to initialize development middleware:", viteError);
    }
  } else {
    const distPath = path.join(process.cwd(), "dist");
    app.use(express.static(distPath));
    app.get("*", (req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }
}

startServer();
