import express from "express";
import http from "http";
import path from "path";
import dns from "dns";
import dotenv from "dotenv";
import { createServer as createViteServer } from "vite";
import { createCorsMiddleware, extractFirebaseIdToken, requestAuthStorage } from "./server/authAndRest.js";
import { initFirebaseBackend } from "./server/firebaseBackend.js";
import { registerStorefrontRoutes } from "./server/routes/storefrontRoutes.js";
import { registerPushAndDispatchRoutes } from "./server/routes/pushAndDispatchRoutes.js";
import { registerPaystackRoutes } from "./server/routes/paystackRoutes.js";
import { registerErpAndAccountingRoutes } from "./server/routes/erpAndAccountingRoutes.js";

try {
  dns.setDefaultResultOrder("ipv4first");
} catch {}

dotenv.config();

async function startServer() {
  const app = express();
  const PORT = 3000;

  console.log("[Server] Booting...");

  const server = http.createServer(app);
  server.on("error", (err: any) => {
    console.error("[Server] Fatal HTTP server error:", err?.message || err);
    process.exit(1);
  });

  process.on("uncaughtException", (err) => {
    console.error("[Server] Uncaught Exception:", err);
  });
  process.on("unhandledRejection", (reason, promise) => {
    console.error("[Server] Unhandled Rejection at:", promise, "reason:", reason);
  });

  app.use(
    express.json({
      limit: "25mb",
      verify: (req: any, _res, buf) => {
        req.rawBody = buf;
      }
    })
  );
  app.use(express.urlencoded({ extended: true, limit: "25mb" }));

  // Origin-validated CORS (allows live app domains, AI Studio preview hosts, localhost, native mobile WebView, and non-browser APIs)
  app.use(createCorsMiddleware());

  // Bind verified caller's Firebase ID token into AsyncLocalStorage for per-request Firestore rules evaluation
  app.use((req, _res, next) => {
    const allowQuery = req.path.startsWith("/api/partner-applications/files/") || req.path === "/api/accounting/export-eft-pasa";
    const idToken = extractFirebaseIdToken(req, allowQuery);
    if (idToken) {
      return requestAuthStorage.run({ idToken }, () => next());
    }
    return next();
  });

  // Initialize Firebase Backend (Admin SDK when service account exists, otherwise authenticated REST + Client SDK adapter)
  initFirebaseBackend();

  // Register modular API routers
  registerStorefrontRoutes(app);
  const { dispatchRestaurantNewOrderPush, startServerOrderPushWatcher } = registerPushAndDispatchRoutes(app, server);
  registerPaystackRoutes(app, { server, dispatchRestaurantNewOrderPush });
  registerErpAndAccountingRoutes(app);

  // Start server-side order push watcher
  startServerOrderPushWatcher();

  // Vite middleware for development or static dist in production
  if (process.env.NODE_ENV !== "production") {
    console.log("[Vite] Initializing development middleware...");
    try {
      const vite = await createViteServer({
        server: { middlewareMode: true },
        appType: "spa"
      });
      app.use(vite.middlewares);
      console.log("[Vite] Development middleware mounted successfully.");
    } catch (viteError) {
      console.error("[Vite] Failed to initialize development middleware:", viteError);
    }
  } else {
    const distPath = path.join(process.cwd(), "dist");
    app.use(express.static(distPath));
    app.get("*", (_req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  server.listen(PORT, "0.0.0.0", () => {
    console.log(`[Server] Listening on http://0.0.0.0:${PORT}`);
  });
}

startServer();
