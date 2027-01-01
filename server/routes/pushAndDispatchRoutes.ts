import type express from "express";
import type http from "http";
import {
  getDb,
  getFieldValue,
  isUsingAdminSdkBackend,
  verifySignedInCaller,
  verifyFirebaseToken,
  verifyAdminCaller,
  verifyAdminOrAccountantCaller
} from "../firebaseBackend.js";
import { extractFirebaseIdToken } from "../authAndRest.js";
import {
  isValidExpoPushToken,
  sendExpoPushNotification,
  collectUserExpoTokens,
  collectAdminPushTokens,
  collectCustomerPushTokensServer,
  isSystemOwnerEmailServer,
  toMillisSafe,
  expoTokenProjectCache,
  ADMIN_PUSH_ROLES,
  STAFF_ROUTE_ROLES,
  hashPushEmail,
  upsertPushRouteToken,
  upsertPushRouteTokenDetailed,
  UpsertPushRouteResult,
  removePushRouteToken,
  clearDriverLivePushRoute,
  readPushRouteTokens,
  buildPushRouteDocId
} from "../services/expoPushService.js";

export function registerPushAndDispatchRoutes(app: express.Express, server: http.Server) {
  const db = getDb();
  const FieldValue = getFieldValue();

  app.post(["/api/save-push-token", "/api/save-token"], async (req: express.Request, res: express.Response) => {
    const rawToken = req.body?.pushToken || req.body?.expoPushToken || req.body?.token;
    const resolvedToken = typeof rawToken === 'string' ? rawToken.trim() : '';
    const rawUserId = typeof req.body?.userId === 'string' && req.body.userId.trim() ? req.body.userId.trim() : null;
    const rawEmail = typeof req.body?.userEmail === 'string' && req.body.userEmail.includes('@') ? req.body.userEmail.trim() : '';
    const emailLower = rawEmail ? rawEmail.toLowerCase() : null;
    const requestedRestaurantId = typeof req.body?.restaurantId === 'string' && req.body.restaurantId.trim() ? req.body.restaurantId.trim() : null;
    const action = typeof req.body?.action === 'string' ? req.body.action.trim().toLowerCase() : 'register';
    const platform = typeof req.body?.platform === 'string' ? req.body.platform.trim() : null;
    const userAgent = typeof req.body?.userAgent === 'string' ? req.body.userAgent : null;

    if (!resolvedToken || !isValidExpoPushToken(resolvedToken)) {
      return res.status(400).json({ success: false, error: "A valid Expo pushToken string is required" });
    }
    if (!db) {
      console.error("[Expo Push] Cannot register token because Firestore is unavailable.");
      return res.status(503).json({ success: false, error: "Push token database is unavailable" });
    }

    const caller = await verifySignedInCaller(req);
    if (!caller) {
      return res.status(202).json({
        success: false,
        authRequired: true,
        cachedOnly: true,
        message: "Sign-in is required before syncing Expo push token to Firestore."
      });
    }

    const isPrivilegedCaller = ["owner", "admin", "admin_senior", "admin_junior"].includes(caller.role);
    const userId = isPrivilegedCaller && rawUserId ? rawUserId : caller.uid;
    const resolvedEmailLower = (!isPrivilegedCaller || !emailLower)
      ? (caller.email || emailLower || null)
      : emailLower;
    const resolvedRole = (caller.role || 'customer').toLowerCase();

    try {
      const tokenDocRef = db.collection("push_tokens").doc(encodeURIComponent(resolvedToken));

      const resolveVerifiedAssignedRestaurantIds = async (targetUid: string, targetEmailLower: string | null): Promise<Set<string>> => {
        const assignedIds = new Set<string>();

        try {
          const uSnap = await db.collection("users").doc(targetUid).get();
          const uRid = uSnap.exists ? uSnap.data()?.restaurantId : null;
          if (typeof uRid === 'string' && uRid.trim()) {
            assignedIds.add(uRid.trim());
          }
        } catch {}

        if (targetEmailLower) {
          const authEmailVariants = Array.from(new Set([targetEmailLower, rawEmail].filter((v): v is string => Boolean(v && v.includes('@')))));
          for (const authIdVariant of authEmailVariants) {
            try {
              const directAuthSnap = await db.collection('authorized_users').doc(authIdVariant).get();
              const directRid = directAuthSnap.exists ? directAuthSnap.data()?.restaurantId : null;
              if (typeof directRid === 'string' && directRid.trim()) {
                assignedIds.add(directRid.trim());
              }
            } catch {}
            try {
              const authByEmailSnap = await db.collection('authorized_users').where('email', '==', authIdVariant).limit(5).get();
              authByEmailSnap.forEach((d: any) => {
                const authRid = d.data()?.restaurantId;
                if (typeof authRid === 'string' && authRid.trim()) {
                  assignedIds.add(authRid.trim());
                }
              });
            } catch {}
          }

          const emailVariants = Array.from(new Set([rawEmail, targetEmailLower].filter((v): v is string => Boolean(v && v.includes('@')))));
          for (const field of ['ownerEmail', 'assignedEmail', 'email'] as const) {
            for (const variant of emailVariants) {
              try {
                const restSnap = await db.collection('restaurants').where(field, '==', variant).get();
                restSnap.forEach((d: any) => {
                  if (d.id) assignedIds.add(d.id);
                });
              } catch {}
            }
          }

          // Case-insensitive fallback scan of public restaurant catalog docs
          try {
            const allRestsSnap = await db.collection('restaurants').get();
            allRestsSnap.forEach((d: any) => {
              const r = d.data() || {};
              const restEmails = [r.ownerEmail, r.assignedEmail, r.email]
                .filter((v): v is string => typeof v === 'string' && v.includes('@'))
                .map((v) => v.trim().toLowerCase());
              const restUids = [r.ownerId, r.userId].filter((v): v is string => typeof v === 'string' && v.trim().length > 0);
              if (restEmails.includes(targetEmailLower) || restUids.includes(targetUid)) {
                assignedIds.add(d.id);
              }
            });
          } catch {}
        }

        // Only accept requestedRestaurantId if caller is explicitly assigned to that restaurant
        if (requestedRestaurantId) {
          if (assignedIds.has(requestedRestaurantId)) {
            assignedIds.add(requestedRestaurantId);
          } else if (targetEmailLower) {
            try {
              const reqRestSnap = await db.collection('restaurants').doc(requestedRestaurantId).get();
              if (reqRestSnap.exists) {
                const r = reqRestSnap.data() || {};
                const explicitEmails = [r.ownerEmail, r.assignedEmail, r.email]
                  .filter((v): v is string => typeof v === 'string' && v.includes('@'))
                  .map((v) => v.trim().toLowerCase());
                if (explicitEmails.includes(targetEmailLower)) {
                  assignedIds.add(requestedRestaurantId);
                }
              }
            } catch {}
          }
        }

        return assignedIds;
      };

      if (action === 'logout') {
        console.log(`[Expo Push] Disassociating push token "${resolvedToken.substring(0, 25)}..." on logout for user: ${userId}`);
        const assignedRids = await resolveVerifiedAssignedRestaurantIds(userId, resolvedEmailLower);
        if (requestedRestaurantId) assignedRids.add(requestedRestaurantId);

        await tokenDocRef.set({
          pushToken: resolvedToken,
          userId: null,
          userEmail: null,
          userEmailLower: null,
          restaurantId: null,
          loggedOutAt: new Date().toISOString(),
          updatedAt: FieldValue.serverTimestamp()
        }, { merge: true });

        const userDoc = db.collection("users").doc(userId);
        const userSnap = await userDoc.get();
        if (userSnap.exists) {
          const uData = userSnap.data() || {};
          const remaining = (Array.isArray(uData.pushTokens) ? uData.pushTokens : [])
            .filter((t: unknown) => typeof t === 'string' && t.trim() !== resolvedToken && isValidExpoPushToken(t.trim()));
          const nextPrimary = uData.pushToken === resolvedToken ? (remaining[0] || null) : (uData.pushToken || null);
          await userDoc.set({
            pushToken: nextPrimary,
            pushTokens: remaining,
            pushTokenUpdatedAt: FieldValue.serverTimestamp()
          }, { merge: true });
        }

        const emailHash = hashPushEmail(resolvedEmailLower);
        await Promise.allSettled([
          removePushRouteToken({ routeType: 'user', key: userId, ownerUid: userId, token: resolvedToken }),
          ...(emailHash ? [removePushRouteToken({ routeType: 'email_hash', key: emailHash, ownerUid: userId, emailHash, token: resolvedToken })] : []),
          ...((STAFF_ROUTE_ROLES as readonly string[]).includes(resolvedRole)
            ? [removePushRouteToken({ routeType: 'role', key: resolvedRole, role: resolvedRole, token: resolvedToken })]
            : []),
          ...Array.from(assignedRids).map((rid) =>
            removePushRouteToken({ routeType: 'restaurant', key: rid, restaurantId: rid, token: resolvedToken })
          ),
          clearDriverLivePushRoute(userId, userId)
        ]);

        try {
          const driverLocRef = db.collection("driver_locations").doc(userId);
          const driverLocSnap = await driverLocRef.get();
          if (driverLocSnap.exists && driverLocSnap.data()?.activePushToken === resolvedToken) {
            await driverLocRef.set({
              activePushToken: null,
              activePushTokenUpdatedAt: null
            }, { merge: true });
          }
        } catch {}

        return res.status(200).json({ success: true, message: "Push token disassociated on logout." });
      }

      console.log(
        `[Expo Push] Registering push token "${resolvedToken.substring(0, 25)}..." platform=${platform || 'unknown'} role=${resolvedRole} user=${userId} (${resolvedEmailLower || 'no-email'})`
      );

      const assignedRestaurantIds = await resolveVerifiedAssignedRestaurantIds(userId, resolvedEmailLower);
      const primaryRestaurantId = requestedRestaurantId && assignedRestaurantIds.has(requestedRestaurantId)
        ? requestedRestaurantId
        : (Array.from(assignedRestaurantIds)[0] || null);

      let existingTokens: string[] = [];
      const userDoc = db.collection("users").doc(userId);
      const userSnap = await userDoc.get().catch(() => null);
      if (userSnap && userSnap.exists) {
        const uData = userSnap.data() || {};
        if (Array.isArray(uData.pushTokens)) {
          existingTokens = uData.pushTokens
            .map((t: unknown) => (typeof t === 'string' ? t.trim() : ''))
            .filter((t: string) => isValidExpoPushToken(t));
        }
        const dedupedWithoutCurrent = existingTokens.filter((t) => t !== resolvedToken);
        const updatedTokens = [...dedupedWithoutCurrent, resolvedToken].slice(-45);
        await userDoc.set({
          pushToken: resolvedToken,
          pushTokens: updatedTokens,
          pushTokenUpdatedAt: FieldValue.serverTimestamp()
        }, { merge: true }).catch((uErr: any) => {
          console.warn(`[Expo Push] Users doc token merge note for ${userId}:`, uErr?.message || uErr);
        });
      }

      const expoExperienceId = typeof req.body?.experienceId === 'string' && req.body.experienceId.trim()
        ? req.body.experienceId.trim()
        : (typeof req.body?.expoExperienceId === 'string' && req.body.expoExperienceId.trim() ? req.body.expoExperienceId.trim() : null);
      if (expoExperienceId) {
        expoTokenProjectCache.set(resolvedToken, expoExperienceId);
      }

      const tokenPayload: Record<string, any> = {
        pushToken: resolvedToken,
        userId,
        role: resolvedRole,
        userAgent: userAgent || req.headers['user-agent'] || null,
        updatedAt: FieldValue.serverTimestamp(),
        loggedOutAt: null,
        fcmInvalidCredentials: false,
        lastPushError: null
      };
      if (expoExperienceId) tokenPayload.expoExperienceId = expoExperienceId;
      if (platform) tokenPayload.platform = platform;
      if (resolvedEmailLower) {
        tokenPayload.userEmail = resolvedEmailLower;
        tokenPayload.userEmailLower = resolvedEmailLower;
      }
      tokenPayload.restaurantId = primaryRestaurantId || null;

      let tokenDocError: string | null = null;
      await tokenDocRef.set(tokenPayload, { merge: true }).catch((tokErr: any) => {
        tokenDocError = tokErr?.message || String(tokErr);
        console.error(
          `[Expo Push] Failed saving push_tokens doc for user=${userId} (${resolvedEmailLower || 'no-email'}) platform=${platform || 'unknown'}:`,
          tokenDocError
        );
      });

      const emailHash = hashPushEmail(resolvedEmailLower);
      const routeOps: Array<{ label: string; critical: boolean; promise: Promise<UpsertPushRouteResult> }> = [
        {
          label: `uid_${userId}`,
          critical: true,
          promise: upsertPushRouteTokenDetailed({
            routeType: 'user',
            key: userId,
            ownerUid: userId,
            token: resolvedToken,
            experienceId: expoExperienceId
          })
        },
        ...(emailHash
          ? [{
              label: `em_${emailHash}`,
              critical: true,
              promise: upsertPushRouteTokenDetailed({
                routeType: 'email_hash',
                key: emailHash,
                ownerUid: userId,
                emailHash,
                token: resolvedToken,
                experienceId: expoExperienceId
              })
            }]
          : []),
        ...((STAFF_ROUTE_ROLES as readonly string[]).includes(resolvedRole)
          ? [{
              label: `role_${resolvedRole}`,
              critical: false,
              promise: upsertPushRouteTokenDetailed({
                routeType: 'role',
                key: resolvedRole,
                role: resolvedRole,
                ownerUid: userId,
                token: resolvedToken,
                experienceId: expoExperienceId
              })
            }]
          : []),
        ...Array.from(assignedRestaurantIds).map((rid) => ({
          label: `rest_${rid}`,
          critical: true,
          promise: upsertPushRouteTokenDetailed({
            routeType: 'restaurant',
            key: rid,
            restaurantId: rid,
            ownerUid: userId,
            emailHash: emailHash || null,
            token: resolvedToken,
            experienceId: expoExperienceId
          })
        }))
      ];

      const routeResults = await Promise.allSettled(routeOps.map((op) => op.promise));
      const criticalFailures: Array<{ route: string; error: string }> = [];
      if (tokenDocError) {
        criticalFailures.push({ route: 'push_tokens', error: tokenDocError });
      }
      routeResults.forEach((result, idx) => {
        const op = routeOps[idx];
        if (result.status === 'rejected') {
          const reason = result.reason?.message || String(result.reason);
          console.error(`[PushRoute] Sync error for ${op.label}:`, reason);
          if (op.critical) criticalFailures.push({ route: op.label, error: reason });
        } else if (!result.value.ok) {
          const errMsg = result.value.error || 'write returned false';
          if (op.critical) {
            criticalFailures.push({ route: op.label, error: errMsg });
          } else {
            console.warn(`[PushRoute] Non-critical sync warning for ${op.label}:`, errMsg);
          }
        }
      });

      // If this user is currently broadcasting as an active online driver, update their live driver route immediately
      try {
        const drvLocSnap = await db.collection("driver_locations").doc(userId).get().catch(() => null);
        if (drvLocSnap && drvLocSnap.exists) {
          const dl = drvLocSnap.data() || {};
          if (dl.status === 'online' && dl.trackingActive !== false) {
            await db.collection("driver_locations").doc(userId).set({
              activePushToken: resolvedToken,
              activePushTokenUpdatedAt: new Date().toISOString()
            }, { merge: true }).catch(() => {});
            await upsertPushRouteToken({
              routeType: 'driver_live',
              key: userId,
              driverId: userId,
              ownerUid: userId,
              token: resolvedToken,
              exclusive: true
            });
          }
        }
      } catch {}

      for (const rid of assignedRestaurantIds) {
        void dispatchMissedOrdersForRestaurant(rid);
      }

      if (criticalFailures.length > 0) {
        console.error(
          `[Expo Push] Critical push persistence failure for user=${userId} (${resolvedEmailLower || 'no-email'}) platform=${platform || 'unknown'} role=${resolvedRole}:`,
          criticalFailures
        );
        return res.status(500).json({
          success: false,
          partialWrite: true,
          error: `Critical push route persistence failed (${criticalFailures.map((f) => `${f.route}: ${f.error}`).join('; ')})`,
          failedRoutes: criticalFailures.map((f) => f.route),
          pushToken: resolvedToken,
          assignedRestaurantIds: Array.from(assignedRestaurantIds)
        });
      }

      return res.status(200).json({ 
        success: true, 
        message: "Push token registered successfully!",
        pushToken: resolvedToken,
        platform: platform || 'unknown',
        assignedRestaurantIds: Array.from(assignedRestaurantIds)
      });
    } catch (err: any) {
      console.error("[Expo Push] Error saving push token to database:", err?.message || err);
      return res.status(500).json({ success: false, error: err?.message || "Failed to save push token" });
    }
  });

  app.post("/api/admin/backfill-push-routes", async (req: express.Request, res: express.Response) => {
    if (!db) return res.status(503).json({ success: false, error: "Database unavailable" });
    const adminCaller = await verifyAdminCaller(req);
    if (!adminCaller) {
      return res.status(401).json({ success: false, error: "Admin sign-in required" });
    }

    try {
      const [restSnap, authSnap, usersSnap, tokensSnap, drvLocSnap] = await Promise.all([
        db.collection("restaurants").get(),
        db.collection("authorized_users").get(),
        db.collection("users").get(),
        db.collection("push_tokens").get(),
        db.collection("driver_locations").where("status", "==", "online").get()
      ]);

      const tokensByUid = new Map<string, Set<string>>();
      const tokensByEmail = new Map<string, Set<string>>();
      const uidByEmail = new Map<string, string>();
      const roleByEmail = new Map<string, string>();
      const restaurantIdsByEmail = new Map<string, Set<string>>();
      const restaurantIdsByUid = new Map<string, Set<string>>();
      const tokensByRestaurant = new Map<string, Set<string>>();
      const tokensByRole = new Map<string, Set<string>>();
      const experienceByToken = new Map<string, string>();

      const addMapSet = (map: Map<string, Set<string>>, key: string, val: string) => {
        if (!key || !val) return;
        const set = map.get(key) || new Set<string>();
        set.add(val);
        map.set(key, set);
      };

      // 1. Collect restaurant email/uid links
      const restaurantNames = new Map<string, string>();
      restSnap.forEach((docSnap: any) => {
        const r = docSnap.data() || {};
        restaurantNames.set(docSnap.id, String(r.name || docSnap.id));
        [r.ownerEmail, r.assignedEmail, r.email].forEach((em: unknown) => {
          if (typeof em === "string" && em.includes("@")) {
            addMapSet(restaurantIdsByEmail, em.trim().toLowerCase(), docSnap.id);
          }
        });
        [r.ownerId, r.userId].forEach((uid: unknown) => {
          if (typeof uid === "string" && uid.trim() && !uid.includes("@")) {
            addMapSet(restaurantIdsByUid, uid.trim(), docSnap.id);
          }
        });
      });

      // 2. Collect authorized_users email -> restaurant/role links
      authSnap.forEach((docSnap: any) => {
        const a = docSnap.data() || {};
        const em = String(a.email || docSnap.id || "").trim().toLowerCase();
        const role = String(a.role || "").trim().toLowerCase();
        const rid = typeof a.restaurantId === "string" ? a.restaurantId.trim() : "";
        if (em.includes("@")) {
          if (role) roleByEmail.set(em, role);
          if (rid) addMapSet(restaurantIdsByEmail, em, rid);
        }
        [a.uid, a.accessCodeVerifiedUid].forEach((uid: unknown) => {
          if (typeof uid === "string" && uid.trim()) {
            if (em.includes("@") && !uidByEmail.has(em)) uidByEmail.set(em, uid.trim());
            if (rid) addMapSet(restaurantIdsByUid, uid.trim(), rid);
          }
        });
      });

      // 3. Collect tokens from users
      usersSnap.forEach((docSnap: any) => {
        const u = docSnap.data() || {};
        const uid = docSnap.id;
        const em = typeof u.email === "string" && u.email.includes("@") ? u.email.trim().toLowerCase() : "";
        if (em && !uidByEmail.has(em)) uidByEmail.set(em, uid);
        const rid = typeof u.restaurantId === "string" ? u.restaurantId.trim() : "";
        let role = String(u.role || (em ? roleByEmail.get(em) || "" : "") || "").trim().toLowerCase();
        if (em && isSystemOwnerEmailServer(em)) role = "owner";
        if (rid) addMapSet(restaurantIdsByUid, uid, rid);
        if (rid && em) addMapSet(restaurantIdsByEmail, em, rid);

        const userTokens = new Set<string>();
        if (isValidExpoPushToken(u.pushToken)) userTokens.add(u.pushToken.trim());
        if (isValidExpoPushToken(u.expoPushToken)) userTokens.add(u.expoPushToken.trim());
        if (Array.isArray(u.pushTokens)) {
          u.pushTokens.forEach((t: unknown) => {
            if (isValidExpoPushToken(t)) userTokens.add(t.trim());
          });
        }

        const rids = new Set<string>([
          ...(restaurantIdsByUid.get(uid) || []),
          ...(em ? restaurantIdsByEmail.get(em) || [] : [])
        ]);

        userTokens.forEach((tok) => {
          addMapSet(tokensByUid, uid, tok);
          if (em) addMapSet(tokensByEmail, em, tok);
          rids.forEach((rId) => addMapSet(tokensByRestaurant, rId, tok));
          if ((STAFF_ROUTE_ROLES as readonly string[]).includes(role)) {
            addMapSet(tokensByRole, role, tok);
          }
        });
      });

      // 4. Collect active tokens from push_tokens collection
      tokensSnap.forEach((docSnap: any) => {
        const d = docSnap.data() || {};
        if (d.loggedOutAt) return;
        const tok = isValidExpoPushToken(d.pushToken) ? d.pushToken.trim() : "";
        if (!tok) return;
        if (typeof d.expoExperienceId === "string" && d.expoExperienceId.trim()) {
          experienceByToken.set(tok, d.expoExperienceId.trim());
        }
        const uid = typeof d.userId === "string" ? d.userId.trim() : "";
        const em = typeof (d.userEmailLower || d.userEmail) === "string" && String(d.userEmailLower || d.userEmail).includes("@")
          ? String(d.userEmailLower || d.userEmail).trim().toLowerCase()
          : "";
        if (em && uid && !uidByEmail.has(em)) uidByEmail.set(em, uid);
        const rid = typeof d.restaurantId === "string" ? d.restaurantId.trim() : "";
        let role = String(d.role || (em ? roleByEmail.get(em) || "" : "") || "").trim().toLowerCase();
        if (em && isSystemOwnerEmailServer(em)) role = "owner";

        const rids = new Set<string>([
          ...(rid ? [rid] : []),
          ...(uid ? restaurantIdsByUid.get(uid) || [] : []),
          ...(em ? restaurantIdsByEmail.get(em) || [] : [])
        ]);

        if (uid) addMapSet(tokensByUid, uid, tok);
        if (em) addMapSet(tokensByEmail, em, tok);
        rids.forEach((rId) => addMapSet(tokensByRestaurant, rId, tok));
        if ((STAFF_ROUTE_ROLES as readonly string[]).includes(role)) {
          addMapSet(tokensByRole, role, tok);
        }
      });

      let syncedCount = 0;
      const tasks: Array<Promise<boolean>> = [];

      for (const [uid, toks] of tokensByUid.entries()) {
        for (const tok of toks) {
          tasks.push(upsertPushRouteToken({
            routeType: "user",
            key: uid,
            ownerUid: uid,
            token: tok,
            experienceId: experienceByToken.get(tok) || null
          }));
        }
      }

      for (const [em, toks] of tokensByEmail.entries()) {
        const emailHash = hashPushEmail(em);
        if (!emailHash) continue;
        const matchedUid = uidByEmail.get(em) || null;
        for (const tok of toks) {
          tasks.push(upsertPushRouteToken({
            routeType: "email_hash",
            key: emailHash,
            emailHash,
            ownerUid: matchedUid,
            token: tok,
            experienceId: experienceByToken.get(tok) || null
          }));
        }
      }

      for (const [rId, toks] of tokensByRestaurant.entries()) {
        for (const tok of toks) {
          tasks.push(upsertPushRouteToken({
            routeType: "restaurant",
            key: rId,
            restaurantId: rId,
            ownerUid: null,
            token: tok,
            experienceId: experienceByToken.get(tok) || null
          }));
        }
      }

      for (const [role, toks] of tokensByRole.entries()) {
        for (const tok of toks) {
          tasks.push(upsertPushRouteToken({
            routeType: "role",
            key: role,
            role,
            ownerUid: null,
            token: tok,
            experienceId: experienceByToken.get(tok) || null
          }));
        }
      }

      drvLocSnap.forEach((docSnap: any) => {
        const dl = docSnap.data() || {};
        if (dl.trackingActive === false) return;
        const activeTok = isValidExpoPushToken(dl.activePushToken)
          ? dl.activePushToken.trim()
          : (Array.from(tokensByUid.get(docSnap.id) || [])[0] || "");
        if (activeTok) {
          tasks.push(upsertPushRouteToken({
            routeType: "driver_live",
            key: docSnap.id,
            driverId: docSnap.id,
            ownerUid: !docSnap.id.startsWith("inhouse_") ? docSnap.id : null,
            token: activeTok,
            exclusive: true
          }));
        }
      });

      const results = await Promise.allSettled(tasks);
      results.forEach((r) => {
        if (r.status === "fulfilled" && r.value) syncedCount++;
      });

      const restaurantSummary = Array.from(restaurantNames.entries()).map(([id, name]) => ({
        id,
        name,
        tokenCount: tokensByRestaurant.get(id)?.size || 0
      }));

      return res.status(200).json({
        success: true,
        syncedOperations: syncedCount,
        totalUsersWithTokens: tokensByUid.size,
        totalStaffRolesWithTokens: tokensByRole.size,
        restaurants: restaurantSummary
      });
    } catch (err: any) {
      console.error("[PushRoute Backfill] Error:", err?.message || err);
      return res.status(500).json({ success: false, error: err?.message || "Failed to backfill push routes" });
    }
  });

  /**
   * Endpoint to trigger/send an Expo Push Notification
   */
  app.post("/api/send-push-notification", async (req: express.Request, res: express.Response) => {
    const caller = await verifySignedInCaller(req);
    if (!caller) {
      return res.status(401).json({ success: false, error: "Authentication required to send push notifications." });
    }

    const {
      to,
      userId,
      email,
      role,
      title,
      body,
      sound,
      channelId,
      priority,
      categoryId,
      _contentAvailable,
      interruptionLevel,
      data
    } = req.body;

    const isPrivilegedAdmin = ["owner", "admin", "admin_senior", "admin_junior", "accountant"].includes(caller.role);
    const isRestaurantBannerNotify = ["restaurant", "franchise"].includes(caller.role) && role === "admin" && !to && !userId && !email;
    if (!isPrivilegedAdmin && !isRestaurantBannerNotify) {
      return res.status(403).json({ success: false, error: "Insufficient permissions for direct push notification broadcast." });
    }

    let targetTokens: string[] = [];

    if (to) {
      if (Array.isArray(to)) targetTokens = to;
      else if (typeof to === 'string') targetTokens = [to];
    }

    // Resolve push tokens for target userId and/or email if provided
    if ((userId || email) && targetTokens.length === 0 && db) {
      try {
        const resolved = await collectUserExpoTokens(
          typeof userId === 'string' ? userId.trim() : undefined,
          typeof email === 'string' ? email.trim().toLowerCase() : undefined
        );
        targetTokens.push(...resolved);
      } catch (e: any) {
        console.warn("[Expo Push] Error resolving user/email tokens:", e?.message || e);
      }
    }

    // Resolve push tokens by role if provided (e.g., driver, kitchen, admin)
    if (role && targetTokens.length === 0 && db) {
      try {
        if (role === 'admin') {
          const adminTokens = await collectAdminPushTokens();
          targetTokens.push(...adminTokens);
        } else {
          const routeTokens = await readPushRouteTokens(buildPushRouteDocId('role', role));
          targetTokens.push(...routeTokens);

          const roleQuery = await db.collection("users").where("role", "==", role).get();
          roleQuery.forEach((doc: any) => {
            const u = doc.data();
            if (u?.pushToken) targetTokens.push(u.pushToken);
            if (Array.isArray(u?.pushTokens)) targetTokens.push(...u.pushTokens);
          });

          const authorizedQuery = await db.collection('authorized_users').where('role', '==', role).get();
          for (const authorizedDoc of authorizedQuery.docs) {
            const authorizedData = authorizedDoc.data() || {};
            const authEmail = authorizedData.email || authorizedDoc.id;
            if (typeof authEmail !== 'string' || !authEmail.includes('@')) continue;
            const emailTokens = await collectUserExpoTokens(undefined, authEmail.trim().toLowerCase());
            targetTokens.push(...emailTokens);
          }
        }
      } catch (e: any) {
        console.warn("[Expo Push] Error resolving role tokens:", e?.message || e);
      }
    }

    targetTokens = Array.from(new Set(targetTokens.filter(t => typeof t === 'string' && t.trim().length > 0)));

    if (targetTokens.length === 0) {
      return res.status(400).json({ 
        success: false, 
        error: "No target push tokens found for specified 'to', 'userId', 'email', or 'role'." 
      });
    }

    const result = await sendExpoPushNotification({
      to: targetTokens.length === 1 ? targetTokens[0] : targetTokens,
      title: title || "🔔 NEW ORDER RECEIVED!",
      body: body || "Order needs confirmation. Tap to view.",
      sound: sound || "default",
      channelId: channelId || "order_alerts",
      priority: priority || "high",
      ...(categoryId ? { categoryId } : {}),
      ...(_contentAvailable !== undefined ? { _contentAvailable } : {}),
      ...(interruptionLevel ? { interruptionLevel } : {}),
      data: data || {}
    });

    return res.status(result.success ? 200 : 500).json(result);
  });


  const supportTicketPushCache = new Map<string, string>();
  const supportTicketPushInFlight = new Set<string>();
  const supportAlertNotifiedSet = new Set<string>();
  const supportAlertInFlight = new Set<string>();

  const buildSupportTicketSignature = (ticket: any): string => {
    const status = String(ticket?.status || 'open').trim().toLowerCase();
    const adminNotes = String(ticket?.adminNotes || '').trim();
    const replies = Array.isArray(ticket?.replies) ? ticket.replies : [];
    const lastReply = replies.length > 0 ? replies[replies.length - 1] : null;
    const lastReplyKey = lastReply ? String(lastReply.id || lastReply.createdAt || lastReply.text || '') : '';
    const lastActivity = String(ticket?.lastActivityAt || ticket?.updatedAt || ticket?.createdAt || '');
    return `${status}|${adminNotes}|${replies.length}|${lastReplyKey}|${lastActivity}`;
  };

  async function dispatchSupportTicketAdminPush(
    ticketId: string,
    ticketData: any,
    options?: {
      activityType?: 'created' | 'reply' | 'updated';
      summary?: string;
      actorRole?: 'customer' | 'admin';
      force?: boolean;
    }
  ): Promise<{ success: boolean; skipped?: boolean; sentCount: number; error?: string }> {
    if (!db || !ticketId || !ticketData) {
      return { success: false, sentCount: 0, error: 'Missing ticket data' };
    }
    if (supportTicketPushInFlight.has(ticketId)) {
      return { success: true, skipped: true, sentCount: 0 };
    }

    const signature = buildSupportTicketSignature(ticketData);
    if (!options?.force && (ticketData.lastAdminPushSignature === signature || supportTicketPushCache.get(ticketId) === signature)) {
      supportTicketPushCache.set(ticketId, signature);
      return { success: true, skipped: true, sentCount: 0 };
    }

    supportTicketPushInFlight.add(ticketId);
    try {
      const adminTokens = await collectAdminPushTokens();
      supportTicketPushCache.set(ticketId, signature);

      const replies = Array.isArray(ticketData.replies) ? ticketData.replies : [];
      const latestReply = replies.length > 0 ? replies[replies.length - 1] : null;
      const inferredType: 'created' | 'reply' | 'updated' = options?.activityType || (
        latestReply && ticketData.lastActivityAt && latestReply.createdAt === ticketData.lastActivityAt
          ? 'reply'
          : (ticketData.updatedAt && ticketData.updatedAt !== ticketData.createdAt ? 'updated' : 'created')
      );

      const customerName = String(ticketData.customerName || 'Customer').trim();
      const ticketTypeLabel = ticketData.type === 'refund' ? 'REFUND' : 'ENQUIRY';
      const subjectText = String(ticketData.subject || 'Support Request').trim().slice(0, 70);
      const statusLabel = String(ticketData.status || 'open').toUpperCase();

      let title = `🎫 NEW SUPPORT ${ticketTypeLabel}: ${subjectText}`;
      let body = `${customerName}: ${String(ticketData.message || '').trim().slice(0, 110)}`;

      if (inferredType === 'reply' && latestReply) {
        const senderLabel = latestReply.senderRole === 'admin' ? 'Admin' : 'Customer';
        const senderName = String(latestReply.senderName || senderLabel).trim();
        const replyText = String(options?.summary || latestReply.text || '').trim().slice(0, 110);
        title = `💬 SUPPORT REPLY (${senderLabel}): ${subjectText}`;
        body = `${senderName}: ${replyText || 'Added a reply.'} [Status: ${statusLabel}]`;
      } else if (inferredType === 'updated') {
        const notesPreview = String(options?.summary || ticketData.adminNotes || '').trim().slice(0, 100);
        title = `📝 SUPPORT TICKET ${statusLabel}: ${subjectText}`;
        body = notesPreview
          ? `${customerName} • ${notesPreview}`
          : `${customerName} • Ticket status is now ${statusLabel}.`;
      }

      if (adminTokens.length === 0) {
        console.log(`[Admin Support Push] No admin Expo tokens registered for ticket ${ticketId}.`);
        return { success: false, sentCount: 0, error: 'No admin Expo push tokens found' };
      }

      const pushResult = await sendExpoPushNotification({
        to: adminTokens,
        title,
        body,
        sound: 'default',
        channelId: 'admin_alerts',
        priority: 'high',
        _contentAvailable: true,
        interruptionLevel: 'time-sensitive',
        data: {
          type: 'SUPPORT_ACTIVITY',
          ticketId,
          activityType: inferredType,
          status: ticketData.status || 'open',
          path: '/admin?tab=support',
          url: '/admin?tab=support',
          fullUrl: 'https://thecrave.co.za/admin?tab=support',
        },
      });

      const acceptedCount = Array.isArray((pushResult as any)?.acceptedTokens)
        ? (pushResult as any).acceptedTokens.length
        : (pushResult.success ? adminTokens.length : 0);

      if (pushResult.success) {
        await db.collection('support_tickets').doc(ticketId).set(
          { lastAdminPushSignature: signature },
          { merge: true }
        ).catch(() => {});
        console.log(`[Admin Support Push] Sent ${inferredType} alert for ticket ${ticketId} to ${acceptedCount} admin device(s).`);
      }

      return {
        success: Boolean(pushResult.success),
        sentCount: acceptedCount,
        error: (pushResult as any)?.error,
      };
    } finally {
      supportTicketPushInFlight.delete(ticketId);
    }
  }

  app.post('/api/notify-admin-support-activity', async (req: express.Request, res: express.Response) => {
    const ticketId = typeof req.body?.ticketId === 'string' ? req.body.ticketId.trim() : '';
    const activityType = (['created', 'reply', 'updated'].includes(req.body?.activityType)
      ? req.body.activityType
      : 'updated') as 'created' | 'reply' | 'updated';
    const summary = typeof req.body?.summary === 'string' ? req.body.summary.trim() : undefined;
    const actorRole = req.body?.actorRole === 'admin' ? 'admin' : 'customer';

    if (!ticketId) return res.status(400).json({ success: false, error: 'ticketId is required' });
    if (!db) return res.status(503).json({ success: false, error: 'Database unavailable' });

    const idToken = extractFirebaseIdToken(req);
    if (!idToken) return res.status(401).json({ success: false, error: 'Firebase sign-in is required' });

    try {
      const decoded = await verifyFirebaseToken(idToken);
      const callerUid = String(decoded.uid || '').trim();
      const callerEmail = typeof decoded.email === 'string' ? decoded.email.trim().toLowerCase() : '';

      const ticketSnap = await db.collection('support_tickets').doc(ticketId).get();
      if (!ticketSnap.exists) return res.status(404).json({ success: false, error: 'Support ticket not found' });
      const ticketData = ticketSnap.data() || {};

      let authorized = Boolean(
        (callerUid && ticketData.customerId === callerUid) ||
        (callerEmail && typeof ticketData.customerEmail === 'string' && ticketData.customerEmail.trim().toLowerCase() === callerEmail) ||
        isSystemOwnerEmailServer(callerEmail)
      );

      if (!authorized && callerUid) {
        const userSnap = await db.collection('users').doc(callerUid).get();
        const role = String(userSnap.data()?.role || '').toLowerCase();
        if ((ADMIN_PUSH_ROLES as readonly string[]).includes(role)) {
          authorized = true;
        }
      }
      if (!authorized && callerEmail) {
        const authSnap = await db.collection('authorized_users').doc(callerEmail).get();
        const authRole = String(authSnap.data()?.role || '').toLowerCase();
        if ((ADMIN_PUSH_ROLES as readonly string[]).includes(authRole)) {
          authorized = true;
        }
      }

      if (!authorized) {
        return res.status(403).json({ success: false, error: 'Not authorized to notify support activity for this ticket' });
      }

      const outcome = await dispatchSupportTicketAdminPush(ticketId, ticketData, {
        activityType,
        summary,
        actorRole,
      });
      return res.status(200).json(outcome);
    } catch (err: any) {
      const authError = typeof err?.code === 'string' && err.code.startsWith('auth/');
      return res.status(authError ? 401 : 500).json({
        success: false,
        error: err?.message || 'Failed to notify admins for support activity',
      });
    }
  });

  const orderPushHandled = new Set<string>();
  const pendingBackupOrderTimers = new Map<string, NodeJS.Timeout>();
  const driverOfferTimers = new Map<string, { offerTime: string; timers: NodeJS.Timeout[] }>();
  const restaurantFollowUpTimers = new Map<string, NodeJS.Timeout>();
  const serverOfferRotationInFlight = new Set<string>();
  const adminUnresponsiveAlertSentAtMs = new Map<string, number>();
  const adminUnresponsiveAlertInFlight = new Set<string>();
  const stuckDriverAlertSentAtMs = new Map<string, number>();
  const stuckDriverAlertInFlight = new Set<string>();
  const breakdownNoDriverAlertSentAtMs = new Map<string, number>();
  const breakdownRescueSearchCooldownMs = new Map<string, number>();

  const clearDriverOfferTimers = (orderId: string) => {
    const entry = driverOfferTimers.get(orderId);
    if (entry) {
      entry.timers.forEach((t) => clearTimeout(t));
      driverOfferTimers.delete(orderId);
    }
  };

  const clearRestaurantOrderTimers = (orderId: string) => {
    const timer = restaurantFollowUpTimers.get(orderId);
    if (timer) {
      clearTimeout(timer);
      restaurantFollowUpTimers.delete(orderId);
    }
  };

  async function resolveRestaurantRecipients(
    restaurantId: string,
    options?: { includeFranchiseHq?: boolean }
  ): Promise<{ tokens: string[]; emailsLower: Set<string>; userIds: Set<string> }> {
    const includeFranchiseHq = options?.includeFranchiseHq ?? false;
    const restaurantIdsToCheck = new Set<string>([restaurantId]);
    const userIds = new Set<string>();
    const emailVariants = new Set<string>();
    const emailsLower = new Set<string>();
    const tokens = new Set<string>();

    const addEmail = (value: unknown) => {
      if (typeof value === 'string' && value.includes('@')) {
        const trimmed = value.trim();
        const lower = trimmed.toLowerCase();
        emailVariants.add(trimmed);
        emailVariants.add(lower);
        emailsLower.add(lower);
      }
    };
    const addToken = (value: unknown) => {
      if (isValidExpoPushToken(value)) {
        tokens.add(value.trim());
      }
    };
    const addUserTokens = (data: any) => {
      if (!data) return;
      addToken(data.pushToken);
      if (Array.isArray(data.pushTokens)) {
        data.pushTokens.forEach(addToken);
      }
    };

    const restaurantSnap = await db.collection('restaurants').doc(restaurantId).get();
    const restaurant = restaurantSnap.exists ? restaurantSnap.data() || {} : {};

    // Strictly consider emails explicitly assigned to this restaurant
    [restaurant.ownerEmail, restaurant.assignedEmail, restaurant.email].forEach(addEmail);
    [restaurant.ownerId, restaurant.userId].forEach((value: unknown) => {
      if (typeof value === 'string' && value && !value.includes('@')) userIds.add(value);
    });

    // Optional Franchise HQ escalation (disabled for normal store order alerts)
    if (includeFranchiseHq && typeof restaurant.franchiseId === 'string' && restaurant.franchiseId.trim()) {
      const hqId = restaurant.franchiseId.trim();
      restaurantIdsToCheck.add(hqId);
      const hqSnap = await db.collection('restaurants').doc(hqId).get();
      if (hqSnap.exists) {
        const hq = hqSnap.data() || {};
        [hq.ownerEmail, hq.assignedEmail, hq.email].forEach(addEmail);
        [hq.ownerId, hq.userId].forEach((value: unknown) => {
          if (typeof value === 'string' && value && !value.includes('@')) userIds.add(value);
        });
      }
    }

    for (const rid of restaurantIdsToCheck) {
      // Read PII-free restaurant push_routes bucket (populated solely for verified assigned accounts)
      try {
        const routeTokens = await readPushRouteTokens(buildPushRouteDocId('restaurant', rid));
        routeTokens.forEach(addToken);
      } catch {}

      try {
        const authorizedSnap = await db.collection('authorized_users').where('restaurantId', '==', rid).get();
        authorizedSnap.forEach((docSnap: any) => {
          const data = docSnap.data() || {};
          addEmail(data.email || docSnap.id);
          if (typeof data.uid === 'string') userIds.add(data.uid);
          if (typeof data.accessCodeVerifiedUid === 'string') userIds.add(data.accessCodeVerifiedUid);
        });
      } catch {}

      try {
        const linkedUsersSnap = await db.collection('users').where('restaurantId', '==', rid).get();
        linkedUsersSnap.forEach((docSnap: any) => {
          const data = docSnap.data() || {};
          userIds.add(docSnap.id);
          addEmail(data.email);
        });
      } catch {}

      try {
        const directRestTokensSnap = await db.collection('push_tokens').where('restaurantId', '==', rid).get();
        directRestTokensSnap.forEach((docSnap: any) => {
          const d = docSnap.data() || {};
          if (d.loggedOutAt) return;
          addToken(d.pushToken);
        });
      } catch {}
    }

    for (const lower of emailsLower) {
      try {
        const emailTokens = await collectUserExpoTokens(undefined, lower);
        emailTokens.forEach(addToken);
      } catch {}
    }

    for (const email of emailVariants) {
      try {
        const userSnap = await db.collection('users').where('email', '==', email).limit(10).get();
        userSnap.forEach((docSnap: any) => {
          userIds.add(docSnap.id);
          addUserTokens(docSnap.data());
        });
      } catch {}
    }

    for (const userId of Array.from(userIds)) {
      try {
        const uidTokens = await collectUserExpoTokens(userId, undefined);
        uidTokens.forEach(addToken);
      } catch {}
    }

    return {
      tokens: Array.from(tokens),
      emailsLower,
      userIds
    };
  }

  async function collectRestaurantPushTokens(
    restaurantId: string,
    options?: { includeFranchiseHq?: boolean }
  ): Promise<string[]> {
    const resolved = await resolveRestaurantRecipients(restaurantId, options);
    return resolved.tokens;
  }

  const RESTAURANT_FOLLOW_UP_INTERVAL_MS = 40_000;
  const RESTAURANT_FOLLOW_UP_MAX_RINGS = 15; // 15 * 40s = 10 minutes max

  const scheduleRestaurantOrderFollowUps = (orderId: string, referenceIso?: string) => {
    if (!db || !orderId || restaurantFollowUpTimers.has(orderId)) return;
    const refMs = referenceIso ? Date.parse(referenceIso) : Date.now();
    const elapsedMs = Number.isFinite(refMs) ? Math.max(0, Date.now() - refMs) : 0;
    if (elapsedMs >= RESTAURANT_FOLLOW_UP_MAX_RINGS * RESTAURANT_FOLLOW_UP_INTERVAL_MS) return;

    const firstFollowUpIndex = Math.floor(elapsedMs / RESTAURANT_FOLLOW_UP_INTERVAL_MS) + 1;
    if (firstFollowUpIndex > RESTAURANT_FOLLOW_UP_MAX_RINGS) return;
    const firstDelayMs = Math.max(
      5_000,
      firstFollowUpIndex * RESTAURANT_FOLLOW_UP_INTERVAL_MS - elapsedMs
    );

    const scheduleTick = (followUpNumber: number, delayMs: number) => {
      if (followUpNumber > RESTAURANT_FOLLOW_UP_MAX_RINGS) {
        clearRestaurantOrderTimers(orderId);
        return;
      }
      const timer = setTimeout(async () => {
        if (restaurantFollowUpTimers.get(orderId) !== timer) return;
        try {
          const orderSnap = await db.collection('orders').doc(orderId).get();
          if (!orderSnap.exists) {
            clearRestaurantOrderTimers(orderId);
            return;
          }
          const order = orderSnap.data() || {};
          const status = String(order.status || '').toLowerCase();
          if (!['pending', 'paid'].includes(status)) {
            clearRestaurantOrderTimers(orderId);
            return;
          }
          const restaurantId = typeof order.restaurantId === 'string' ? order.restaurantId.trim() : '';
          if (!restaurantId) {
            clearRestaurantOrderTimers(orderId);
            return;
          }

          const targetTokens = await collectRestaurantPushTokens(restaurantId, { includeFranchiseHq: false });
          if (targetTokens.length > 0) {
            const shortId = orderId.slice(-6).toUpperCase();
            const customerLabel = order.customerName ? `${order.customerName} • ` : '';
            const isPickupOrder = Boolean(
              order.isCollection ||
              order.orderType === 'collection' ||
              /\[(CUSTOMER PICK UP|IN-STORE COLLECTION)/i.test(String(order.specialInstructions || ''))
            );
            const fulfillmentLabel = isPickupOrder ? 'PICK UP' : 'DELIVERY';
            await sendExpoPushNotification({
              to: targetTokens,
              title: isPickupOrder
                ? `🔔 REMINDER: PICK UP ORDER (#${followUpNumber + 1})`
                : `🔔 REMINDER: DELIVERY ORDER (#${followUpNumber + 1})`,
              body: `Still waiting for confirmation! ${customerLabel}[${fulfillmentLabel}] Order #${shortId} (R${order.totalAmount ?? ''}) — Tap Accept or Reject/Cancel.`,
              sound: "driver_offer_ring.wav",
              channelId: "driver_offer_ring",
              priority: "high",
              categoryId: "RESTAURANT_ORDER",
              _contentAvailable: true,
              interruptionLevel: "time-sensitive",
              data: {
                type: 'NEW_ORDER',
                actorType: 'restaurant',
                orderType: isPickupOrder ? 'collection' : 'delivery',
                isCollection: isPickupOrder,
                ringtone: 'driver_offer_ring.wav',
                isFollowUp: true,
                followUpNumber,
                path: `/restaurant?orderId=${encodeURIComponent(orderId)}`,
                url: `/restaurant?orderId=${encodeURIComponent(orderId)}`,
                fullUrl: `https://thecrave.co.za/restaurant?orderId=${encodeURIComponent(orderId)}`,
                orderId,
                restaurantId
              }
            });
            console.log(`[Expo Push] Sent restaurant follow-up ring #${followUpNumber}/${RESTAURANT_FOLLOW_UP_MAX_RINGS} for order ${orderId} to ${targetTokens.length} device(s).`);
          }

          if (restaurantFollowUpTimers.get(orderId) !== timer) return;
          if (followUpNumber >= RESTAURANT_FOLLOW_UP_MAX_RINGS) {
            console.log(`[Expo Push] Reached 10-minute cap (${RESTAURANT_FOLLOW_UP_MAX_RINGS} follow-ups) for restaurant order ${orderId}.`);
            clearRestaurantOrderTimers(orderId);
            return;
          }
          scheduleTick(followUpNumber + 1, RESTAURANT_FOLLOW_UP_INTERVAL_MS);
        } catch (err: any) {
          console.warn(`[Expo Push] Restaurant follow-up #${followUpNumber} error for ${orderId}:`, err?.message || err);
          if (restaurantFollowUpTimers.get(orderId) !== timer) return;
          if (followUpNumber < RESTAURANT_FOLLOW_UP_MAX_RINGS) {
            scheduleTick(followUpNumber + 1, RESTAURANT_FOLLOW_UP_INTERVAL_MS);
          } else {
            clearRestaurantOrderTimers(orderId);
          }
        }
      }, delayMs);

      restaurantFollowUpTimers.set(orderId, timer);
    };

    scheduleTick(firstFollowUpIndex, firstDelayMs);
  };

  async function dispatchRestaurantNewOrderPush(orderId: string, existingOrderData?: any, source: 'api' | 'watcher' = 'api') {
    const timer = pendingBackupOrderTimers.get(orderId);
    if (timer) {
      clearTimeout(timer);
      pendingBackupOrderTimers.delete(orderId);
    }

    const orderSnap = await db.collection('orders').doc(orderId).get();
    if (!orderSnap.exists && !existingOrderData) {
      return { statusCode: 404, body: { success: false, error: "Order not found" } };
    }
    const order = orderSnap.exists ? (orderSnap.data() || {}) : (existingOrderData || {});
    const restaurantId = order.restaurantId;
    if (!restaurantId) {
      return { statusCode: 400, body: { success: false, error: "Order has no restaurantId" } };
    }

    const statusLower = String(order.status || '').toLowerCase();
    if (orderPushHandled.has(orderId) || order.restaurantPushNotifiedAt) {
      if (['pending', 'paid'].includes(statusLower)) {
        scheduleRestaurantOrderFollowUps(orderId, order.restaurantPushNotifiedAt || order.createdAt);
      } else {
        clearRestaurantOrderTimers(orderId);
      }
      return {
        statusCode: 200,
        body: { success: true, alreadyNotified: true, restaurantId, orderId }
      };
    }

    const targetTokens = await collectRestaurantPushTokens(restaurantId, { includeFranchiseHq: false });
    if (targetTokens.length === 0) {
      console.warn(`[Expo Push] (${source}) No registered device tokens found for restaurant ${restaurantId} (order ${orderId}).`);
      return {
        statusCode: 200,
        body: { success: false, noTokensRegistered: true, error: "No push token is registered for this restaurant account" }
      };
    }

    const shortId = orderId.slice(-6).toUpperCase();
    const customerLabel = order.customerName ? `${order.customerName} • ` : '';
    const isPickupOrder = Boolean(
      order.isCollection ||
      order.orderType === 'collection' ||
      /\[(CUSTOMER PICK UP|IN-STORE COLLECTION)/i.test(String(order.specialInstructions || ''))
    );
    const fulfillmentLabel = isPickupOrder ? 'PICK UP' : 'DELIVERY';
    const result = await sendExpoPushNotification({
      to: targetTokens,
      title: isPickupOrder ? "🔔 NEW PICK UP ORDER!" : "🔔 NEW DELIVERY ORDER!",
      body: `${customerLabel}[${fulfillmentLabel}] Order #${shortId} (R${order.totalAmount ?? ''}) — Tap Accept or Reject/Cancel.`,
      sound: "driver_offer_ring.wav",
      channelId: "driver_offer_ring",
      priority: "high",
      categoryId: "RESTAURANT_ORDER",
      _contentAvailable: true,
      interruptionLevel: "time-sensitive",
      data: {
        type: 'NEW_ORDER',
        actorType: 'restaurant',
        orderType: isPickupOrder ? 'collection' : 'delivery',
        isCollection: isPickupOrder,
        ringtone: 'driver_offer_ring.wav',
        path: `/restaurant?orderId=${encodeURIComponent(orderId)}`,
        url: `/restaurant?orderId=${encodeURIComponent(orderId)}`,
        fullUrl: `https://thecrave.co.za/restaurant?orderId=${encodeURIComponent(orderId)}`,
        orderId,
        restaurantId
      }
    });

    if (result.success) {
      const notifiedIso = new Date().toISOString();
      orderPushHandled.add(orderId);
      if (orderPushHandled.size > 1000) {
        const oldest = orderPushHandled.values().next().value;
        if (oldest) orderPushHandled.delete(oldest);
      }
      try {
        await db.collection('orders').doc(orderId).set({
          restaurantPushNotifiedAt: notifiedIso,
          restaurantPushAcceptedCount: 'acceptedCount' in result ? result.acceptedCount : 0,
          restaurantPushSource: source
        }, { merge: true });
      } catch (stampErr) {
        console.warn(`[Expo Push] Could not stamp restaurantPushNotifiedAt on ${orderId}:`, stampErr);
      }
      if (['pending', 'paid'].includes(statusLower)) {
        scheduleRestaurantOrderFollowUps(orderId, notifiedIso);
      }
    }

    return {
      statusCode: result.success || (result as any).fcmCredentialsMissing ? 200 : 502,
      body: { ...result, restaurantId, orderId, source }
    };
  }

  async function dispatchMissedOrdersForRestaurant(restaurantId: string) {
    if (!db || !restaurantId) return;
    try {
      const lookbackIso = new Date(Date.now() - 15 * 60_000).toISOString();
      const recentSnap = await db
        .collection('orders')
        .where('restaurantId', '==', restaurantId)
        .where('createdAt', '>=', lookbackIso)
        .get();
      for (const orderDoc of recentSnap.docs) {
        const orderData = orderDoc.data() || {};
        const status = String(orderData.status || '').toLowerCase();
        if (!['pending', 'paid'].includes(status)) continue;
        if (orderData.restaurantPushNotifiedAt || orderPushHandled.has(orderDoc.id)) continue;
        try {
          console.log(`[Expo Push] Flushing unnotified recent order ${orderDoc.id} after restaurant ${restaurantId} token registration...`);
          await dispatchRestaurantNewOrderPush(orderDoc.id, orderData, 'watcher');
        } catch (flushErr: any) {
          console.warn(`[Expo Push] Missed-order flush notice for ${orderDoc.id}:`, flushErr?.message || flushErr);
        }
      }
    } catch (queryErr: any) {
      console.warn(`[Expo Push] Missed-order check notice for restaurant ${restaurantId}:`, queryErr?.message || queryErr);
    }
  }

  const ADMIN_UNRESPONSIVE_THRESHOLD_MS = 3 * 60_000;
  const ADMIN_UNRESPONSIVE_REPEAT_MS = 3 * 60_000;
  const ADMIN_UNRESPONSIVE_MAX_WINDOW_MS = 60 * 60_000;

  async function checkAdminUnresponsiveRestaurantOrder(orderId: string, orderData: any) {
    if (!db || !orderId || !orderData) return;
    if (adminUnresponsiveAlertInFlight.has(orderId)) return;

    const status = String(orderData.status || '').toLowerCase();
    if (!['pending', 'paid'].includes(status)) return;

    const createdMs = toMillisSafe(orderData.createdAt);
    if (!Number.isFinite(createdMs)) return;

    const nowMs = Date.now();
    const elapsedMs = nowMs - createdMs;
    if (elapsedMs < ADMIN_UNRESPONSIVE_THRESHOLD_MS || elapsedMs > ADMIN_UNRESPONSIVE_MAX_WINDOW_MS) {
      return;
    }

    const persistedLastMs = toMillisSafe(orderData.lastAdminUnresponsiveNotifiedAt);
    const cachedLastMs = adminUnresponsiveAlertSentAtMs.get(orderId) || 0;
    const lastSentMs = Math.max(
      Number.isFinite(persistedLastMs) ? persistedLastMs : 0,
      cachedLastMs
    );

    if (lastSentMs > 0 && nowMs - lastSentMs < ADMIN_UNRESPONSIVE_REPEAT_MS) {
      return;
    }

    adminUnresponsiveAlertInFlight.add(orderId);
    adminUnresponsiveAlertSentAtMs.set(orderId, nowMs);

    try {
      const adminTokens = await collectAdminPushTokens();
      if (adminTokens.length === 0) {
        return;
      }

      const restaurantId = typeof orderData.restaurantId === 'string' ? orderData.restaurantId.trim() : '';
      let restaurantName = typeof orderData.restaurantName === 'string' ? orderData.restaurantName.trim() : '';
      if (!restaurantName && restaurantId) {
        try {
          const restSnap = await db.collection('restaurants').doc(restaurantId).get();
          restaurantName = String(restSnap.data()?.name || '').trim();
        } catch {}
      }
      if (!restaurantName) restaurantName = 'Restaurant';

      const shortId = orderId.slice(-6).toUpperCase();
      const elapsedMinutes = Math.max(3, Math.floor(elapsedMs / 60_000));
      const nextCount = Number(orderData.adminUnresponsiveAlertCount || 0) + 1;
      const customerLabel = orderData.customerName ? `${orderData.customerName} • ` : '';
      const totalLabel = orderData.totalAmount !== undefined ? `R${orderData.totalAmount}` : '';
      const orderDetailUrl = `/admin?tab=orders&orderId=${encodeURIComponent(orderId)}`;

      const pushOutcome = await sendExpoPushNotification({
        to: adminTokens,
        title: `🚨 UNRESPONSIVE RESTAURANT (${elapsedMinutes}m+): ${restaurantName}`,
        body: `Order #${shortId} (${customerLabel}${totalLabel}) has not been accepted after ${elapsedMinutes} min. Tap to handle.`,
        sound: 'default',
        channelId: 'admin_alerts',
        priority: 'high',
        _contentAvailable: true,
        interruptionLevel: 'time-sensitive',
        data: {
          type: 'UNRESPONSIVE_RESTAURANT_ORDER',
          orderId,
          restaurantId,
          restaurantName,
          elapsedMinutes,
          alertCount: nextCount,
          path: orderDetailUrl,
          url: orderDetailUrl,
          fullUrl: `https://thecrave.co.za${orderDetailUrl}`,
        },
      });

      if (pushOutcome.success) {
        await db.collection('orders').doc(orderId).set(
          {
            lastAdminUnresponsiveNotifiedAt: new Date(nowMs).toISOString(),
            adminUnresponsiveAlertCount: nextCount,
          },
          { merge: true }
        ).catch(() => {});
        console.log(`[Admin Unresponsive Alert] Alert #${nextCount} sent for order ${orderId} (${restaurantName}, ${elapsedMinutes}m unaccepted) to ${adminTokens.length} admin device(s).`);
      }
    } catch (err: any) {
      console.warn(`[Admin Unresponsive Alert] Failed for order ${orderId}:`, err?.message || err);
    } finally {
      adminUnresponsiveAlertInFlight.delete(orderId);
    }
  }

  // Server-side safety-net watcher for newly created pending/paid orders and support section activity in Firestore.
  // Uses lightweight unary polling instead of a persistent Node gRPC Listen stream so
  // long-lived HTTP/2 connections never hit 1-hour gRPC RST_STREAM teardowns.
  let pushWatcherStarted = false;
  const startServerOrderPushWatcher = () => {
    if (pushWatcherStarted) return;
    pushWatcherStarted = true;
    if (!isUsingAdminSdkBackend()) {
      console.log('[Expo Push Watcher] Admin service account not configured; skipping unauthenticated background Firestore polling (HTTP push & dispatch routes remain active).');
      return;
    }
    const MISSED_ORDER_LOOKBACK_MS = 10 * 60_000;
    const UNNOTIFIED_RETRY_COOLDOWN_MS = 30_000;
    const SUPPORT_RECENT_LOOKBACK_MS = 2 * 60_000;
    const bootCursorMs = Date.now() - MISSED_ORDER_LOOKBACK_MS;
    const supportBootCursorMs = Date.now() - SUPPORT_RECENT_LOOKBACK_MS;
    const seenWatcherOrderIds = new Set<string>();
    const unnotifiedOrderRetryAt = new Map<string, number>();
    let supportBaselineInitialized = false;
    let isPollingOrders = false;
    let isPollingSupport = false;

    const handleOrderDocInWatcher = (orderId: string, orderData: any) => {
      if (!orderId || !orderData) return;
      const status = String(orderData.status || '').toLowerCase();

      if (['pending', 'paid'].includes(status)) {
        // Always monitor 3-minute unresponsive restaurant threshold regardless of restaurant token registration
        void checkAdminUnresponsiveRestaurantOrder(orderId, orderData);

        if (orderData.restaurantPushNotifiedAt || orderPushHandled.has(orderId)) {
          seenWatcherOrderIds.add(orderId);
          unnotifiedOrderRetryAt.delete(orderId);
          if (!restaurantFollowUpTimers.has(orderId)) {
            scheduleRestaurantOrderFollowUps(orderId, orderData.restaurantPushNotifiedAt || orderData.createdAt);
          }
          return;
        }
        if (seenWatcherOrderIds.has(orderId) || pendingBackupOrderTimers.has(orderId)) return;

        // Guard initial backup push so old abandoned pre-boot orders don't burst on restart
        const createdMs = toMillisSafe(orderData.createdAt);
        if (Number.isFinite(createdMs) && (createdMs < bootCursorMs || Date.now() - createdMs > MISSED_ORDER_LOOKBACK_MS)) {
          seenWatcherOrderIds.add(orderId);
          unnotifiedOrderRetryAt.delete(orderId);
          return;
        }

        const nextAllowedMs = unnotifiedOrderRetryAt.get(orderId) || 0;
        if (Date.now() < nextAllowedMs) {
          return;
        }

        const timer = setTimeout(async () => {
          pendingBackupOrderTimers.delete(orderId);
          if (orderPushHandled.has(orderId)) {
            seenWatcherOrderIds.add(orderId);
            unnotifiedOrderRetryAt.delete(orderId);
            return;
          }
          try {
            console.log(`[Expo Push Watcher] Running backup restaurant push check for order ${orderId}...`);
            const outcome = await dispatchRestaurantNewOrderPush(orderId, orderData, 'watcher');
            if (outcome?.body?.success) {
              seenWatcherOrderIds.add(orderId);
              unnotifiedOrderRetryAt.delete(orderId);
            } else {
              // Do not permanently silence pending/paid orders when restaurant has no registered token yet;
              // re-check every 30s within the 10-minute window in case the restaurant opens the app.
              unnotifiedOrderRetryAt.set(orderId, Date.now() + UNNOTIFIED_RETRY_COOLDOWN_MS);
            }
          } catch (watchDispatchErr: any) {
            console.warn(`[Expo Push Watcher] Backup dispatch notice for ${orderId}:`, watchDispatchErr?.message || watchDispatchErr);
            unnotifiedOrderRetryAt.set(orderId, Date.now() + UNNOTIFIED_RETRY_COOLDOWN_MS);
          }
          if (seenWatcherOrderIds.size > 2000) {
            const oldest = seenWatcherOrderIds.values().next().value;
            if (oldest) seenWatcherOrderIds.delete(oldest);
          }
          if (unnotifiedOrderRetryAt.size > 500) {
            const oldestRetry = unnotifiedOrderRetryAt.keys().next().value;
            if (oldestRetry) unnotifiedOrderRetryAt.delete(oldestRetry);
          }
        }, 4000);

        pendingBackupOrderTimers.set(orderId, timer);
        return;
      }

      unnotifiedOrderRetryAt.delete(orderId);
      adminUnresponsiveAlertSentAtMs.delete(orderId);
      // No longer pending/paid -> stop any active restaurant follow-up ring loop
      clearRestaurantOrderTimers(orderId);

      // Active driver offer recovery & timeout enforcement (runs even when all apps/portals are closed)
      const isActiveBreakdownSearch =
        status === 'out_for_delivery' &&
        orderData.handoffType === 'mechanical_breakdown' &&
        orderData.handoffStatus === 'searching';
      if (
        (
          (['preparing', 'ready_for_collection'].includes(status) && !orderData.driverId) ||
          isActiveBreakdownSearch
        ) &&
        orderData.assignmentStatus === 'offered' &&
        orderData.assignmentCandidateId
      ) {
        const offerMs = typeof orderData.assignmentOfferTime === 'string'
          ? Date.parse(orderData.assignmentOfferTime)
          : NaN;
        if (!Number.isFinite(offerMs)) return;

        const isHq = Boolean(orderData.assignmentCandidateHqId) &&
          Number(orderData.assignmentOfferDurationSeconds || 120) > 60 &&
          !orderData.assignmentHqReminderCheckedNoPeer;
        const timeoutAtMs = isHq ? 121_000 : 61_000;
        const elapsedMs = Math.max(0, Date.now() - offerMs);

        if (elapsedMs >= timeoutAtMs) {
          if (!serverOfferRotationInFlight.has(orderId)) {
            clearDriverOfferTimers(orderId);
            void rotateOrQueueOfferServer(orderId, {
              reason: 'timeout',
              declinedDriverId: orderData.assignmentCandidateId,
              expectedOfferTime: orderData.assignmentOfferTime
            }).catch((rotErr: any) => {
              console.warn(`[Driver Timeout Watcher] Rotation failed for ${orderId}:`, rotErr?.message || rotErr);
            });
          }
        } else if (!driverOfferTimers.has(orderId)) {
          scheduleDriverOfferFollowUpsAndTimeout(
            orderId,
            String(orderData.assignmentCandidateId),
            orderData,
            { isHqOffer: isHq, elapsedMs }
          );
        }
      } else {
        clearDriverOfferTimers(orderId);
      }
    };

    const pollSupportSectionActivity = async () => {
      if (!db || isPollingSupport) return;
      isPollingSupport = true;
      try {
        const ticketsSnap = await db
          .collection('support_tickets')
          .orderBy('updatedAt', 'desc')
          .limit(35)
          .get();

        for (const docSnap of ticketsSnap.docs) {
          const data = docSnap.data() || {};
          const signature = buildSupportTicketSignature(data);

          if (!supportBaselineInitialized) {
            const activityMs = toMillisSafe(data.lastActivityAt || data.updatedAt || data.createdAt);
            if (!Number.isFinite(activityMs) || activityMs < supportBootCursorMs || data.lastAdminPushSignature === signature) {
              supportTicketPushCache.set(docSnap.id, signature);
              continue;
            }
          }

          if (data.lastAdminPushSignature === signature || supportTicketPushCache.get(docSnap.id) === signature) {
            supportTicketPushCache.set(docSnap.id, signature);
            continue;
          }

          await dispatchSupportTicketAdminPush(docSnap.id, data);
        }

        // Also monitor cancellation_alerts and duplicate_payment_alerts surfaced in Admin Support tab
        const cancelSnap = await db
          .collection('cancellation_alerts')
          .where('status', '==', 'pending')
          .get();

        for (const docSnap of cancelSnap.docs) {
          const data = docSnap.data() || {};
          const cacheKey = `cancel:${docSnap.id}`;
          if (data.adminPushNotifiedAt || supportAlertNotifiedSet.has(cacheKey) || supportAlertInFlight.has(cacheKey)) {
            supportAlertNotifiedSet.add(cacheKey);
            continue;
          }
          if (!supportBaselineInitialized) {
            const createdMs = toMillisSafe(data.createdAt);
            if (!Number.isFinite(createdMs) || createdMs < supportBootCursorMs) {
              supportAlertNotifiedSet.add(cacheKey);
              continue;
            }
          }

          supportAlertInFlight.add(cacheKey);
          try {
            const adminTokens = await collectAdminPushTokens();
            if (adminTokens.length > 0) {
              const res = await sendExpoPushNotification({
                to: adminTokens,
                title: `🔴 ORDER CANCELLED — REFUND NEEDED: ${data.restaurantName || 'Restaurant'}`,
                body: `Order #${String(data.orderId || docSnap.id).slice(-6).toUpperCase()} (${data.customerName || 'Customer'} • R${data.totalAmount ?? ''}) needs refund review.`,
                sound: 'default',
                channelId: 'admin_alerts',
                priority: 'high',
                _contentAvailable: true,
                interruptionLevel: 'time-sensitive',
                data: {
                  type: 'SUPPORT_CANCELLATION_ALERT',
                  alertId: docSnap.id,
                  orderId: data.orderId || '',
                  path: '/admin?tab=support',
                  url: '/admin?tab=support',
                  fullUrl: 'https://thecrave.co.za/admin?tab=support',
                },
              });
              if (res.success) {
                supportAlertNotifiedSet.add(cacheKey);
                await db.collection('cancellation_alerts').doc(docSnap.id).set(
                  { adminPushNotifiedAt: new Date().toISOString() },
                  { merge: true }
                ).catch(() => {});
              }
            }
          } finally {
            supportAlertInFlight.delete(cacheKey);
          }
        }

        const dupSnap = await db
          .collection('duplicate_payment_alerts')
          .where('status', '==', 'refund_requested')
          .get();

        for (const docSnap of dupSnap.docs) {
          const data = docSnap.data() || {};
          const cacheKey = `dup:${docSnap.id}`;
          if (data.adminPushNotifiedAt || supportAlertNotifiedSet.has(cacheKey) || supportAlertInFlight.has(cacheKey)) {
            supportAlertNotifiedSet.add(cacheKey);
            continue;
          }
          if (!supportBaselineInitialized) {
            const activityMs = toMillisSafe(data.updatedAt || data.customerRespondedAt || data.createdAt);
            if (!Number.isFinite(activityMs) || activityMs < supportBootCursorMs) {
              supportAlertNotifiedSet.add(cacheKey);
              continue;
            }
          }

          supportAlertInFlight.add(cacheKey);
          try {
            const adminTokens = await collectAdminPushTokens();
            if (adminTokens.length > 0) {
              const res = await sendExpoPushNotification({
                to: adminTokens,
                title: `💳 DUPLICATE CHARGE REFUND REQUESTED`,
                body: `${data.customerName || 'Customer'} requested a R${data.extraAmount ?? ''} duplicate-payment refund (${data.restaurantName || 'Order'}).`,
                sound: 'default',
                channelId: 'admin_alerts',
                priority: 'high',
                _contentAvailable: true,
                interruptionLevel: 'time-sensitive',
                data: {
                  type: 'SUPPORT_DUPLICATE_PAYMENT_ALERT',
                  alertId: docSnap.id,
                  orderId: data.activeOrderId || '',
                  path: '/admin?tab=support',
                  url: '/admin?tab=support',
                  fullUrl: 'https://thecrave.co.za/admin?tab=support',
                },
              });
              if (res.success) {
                supportAlertNotifiedSet.add(cacheKey);
                await db.collection('duplicate_payment_alerts').doc(docSnap.id).set(
                  { adminPushNotifiedAt: new Date().toISOString() },
                  { merge: true }
                ).catch(() => {});
              }
            }
          } finally {
            supportAlertInFlight.delete(cacheKey);
          }
        }

        supportBaselineInitialized = true;
      } catch (supportPollErr: any) {
        console.warn('[Admin Support Watcher] Polling check notice:', supportPollErr?.message || supportPollErr);
      } finally {
        isPollingSupport = false;
      }
    };

    const STUCK_DRIVER_THRESHOLD_MS = 5 * 60_000;
    const STUCK_DRIVER_REPEAT_COOLDOWN_MS = 5 * 60_000;
    const RESCUE_RESEARCH_INTERVAL_MS = 25_000;

    let isPollingDriverSafety = false;
    const pollActiveDriverSafetyAndHandoffs = async () => {
      if (!db || isPollingDriverSafety) return;
      isPollingDriverSafety = true;
      try {
        const activeSnap = await db
          .collection('orders')
          .where('status', 'in', ['preparing', 'ready_for_collection', 'out_for_delivery'])
          .get();

        const activeDocs = activeSnap.docs.map((d: any) => ({ id: d.id, ...(d.data() || {}) }));
        const ordersByDriver = new Map<string, any[]>();
        const rescueGroupsHandled = new Set<string>();

        for (const o of activeDocs) {
          if (o.isCollection || o.orderType === 'collection') continue;

          // 1. Keep timeout/offer state healthy even for active orders older than 1 hour
          handleOrderDocInWatcher(o.id, o);

          // 2. Continuous search fallback for mechanical breakdown post-pickup orders awaiting a rescue driver
          if (
            o.status === 'out_for_delivery' &&
            o.handoffType === 'mechanical_breakdown' &&
            o.handoffStatus === 'searching' &&
            o.assignmentStatus === 'no_drivers_available'
          ) {
            const gKey = String(o.handoffGroupId || o.id);
            if (!rescueGroupsHandled.has(gKey)) {
              rescueGroupsHandled.add(gKey);
              const lastRetryMs = breakdownRescueSearchCooldownMs.get(gKey) || 0;
              if (Date.now() - lastRetryMs >= RESCUE_RESEARCH_INTERVAL_MS) {
                breakdownRescueSearchCooldownMs.set(gKey, Date.now());
                const stuckId = String(o.handoffFromDriverId || o.driverId || '').trim();
                const reqMs = toMillisSafe(o.handoffRequestedAt);
                const shouldResetNonStuckDeclines =
                  Number.isFinite(reqMs) && Date.now() - reqMs >= 90_000 && Array.isArray(o.declinedDriverIds) && o.declinedDriverIds.length > 1;
                if (shouldResetNonStuckDeclines && stuckId) {
                  await db.collection('orders').doc(o.id).update({
                    declinedDriverIds: [stuckId]
                  }).catch(() => {});
                }
                void rotateOrQueueOfferServer(o.id, { reason: 'queue_new' }).catch(() => {});
              }
            }
            continue;
          }

          // Skip stuck-driver alert if already in rescue handoff or no driver assigned yet
          if (!o.driverId || o.handoffStatus === 'searching' || o.handoffStatus === 'rescue_en_route') {
            continue;
          }

          const dId = String(o.driverId).trim();
          const list = ordersByDriver.get(dId);
          if (list) list.push(o);
          else ordersByDriver.set(dId, [o]);
        }

        const nowMs = Date.now();
        for (const [driverId, driverOrders] of ordersByDriver.entries()) {
          if (stuckDriverAlertInFlight.has(driverId)) continue;

          // Exclude orders only if every active out_for_delivery order already tapped "I'm Here" at delivery dropoff
          const relevantOrders = driverOrders.filter((o: any) => !(o.status === 'out_for_delivery' && o.driverArrivedAt));
          if (relevantOrders.length === 0) continue;

          const locSnap = await db.collection('driver_locations').doc(driverId).get().catch(() => null);
          const loc = locSnap?.exists ? (locSnap.data() || {}) : {};

          // If driver is waiting inside a preparing pickup zone (<= 35m), exempt up to 7 min so a stacked 2nd kitchen does not trigger a false stuck alert
          const hasValidDriverLoc = serverIsValidCoords(loc.lat, loc.lng);
          const waitingAtPreparingStoreOnly =
            hasValidDriverLoc &&
            relevantOrders.every((o: any) => {
              if (o.status !== 'preparing') return false;
              const pLoc = o.pickupLocation && serverIsValidCoords(o.pickupLocation.lat, o.pickupLocation.lng)
                ? o.pickupLocation
                : null;
              if (!pLoc) return false;
              return serverHaversineKm({ lat: Number(loc.lat), lng: Number(loc.lng) }, pLoc) * 1000 <= 35;
            });
          if (waitingAtPreparingStoreOnly) continue;

          const acceptedTimes = relevantOrders
            .map((o: any) => toMillisSafe(o.assignmentAcceptedAt || o.handedOverAt || o.createdAt))
            .filter((n: number) => Number.isFinite(n));
          const earliestAcceptedMs = acceptedTimes.length > 0 ? Math.min(...acceptedTimes) : NaN;
          if (!Number.isFinite(earliestAcceptedMs) || nowMs - earliestAcceptedMs < STUCK_DRIVER_THRESHOLD_MS) {
            continue;
          }

          const lastMoveIsoMs = toMillisSafe(loc.lastMovedAtIso || loc.locationUpdatedIso || loc.lastPingIso);
          const anchorMs = Number.isFinite(lastMoveIsoMs)
            ? Math.max(lastMoveIsoMs, earliestAcceptedMs)
            : earliestAcceptedMs;
          const stationaryMs = nowMs - anchorMs;

          const waitingAtPairedPreparingStore =
            hasValidDriverLoc &&
            stationaryMs < 7 * 60_000 &&
            relevantOrders.some((o: any) => {
              if (o.status !== 'preparing') return false;
              const pLoc = o.pickupLocation && serverIsValidCoords(o.pickupLocation.lat, o.pickupLocation.lng)
                ? o.pickupLocation
                : null;
              if (!pLoc) return false;
              return serverHaversineKm({ lat: Number(loc.lat), lng: Number(loc.lng) }, pLoc) * 1000 <= 35;
            });
          if (waitingAtPairedPreparingStore) continue;

          if (stationaryMs < STUCK_DRIVER_THRESHOLD_MS) continue;

          const persistedAlertMs = toMillisSafe(loc.lastStuckAlertSentAt);
          const cachedAlertMs = stuckDriverAlertSentAtMs.get(driverId) || 0;
          const lastAlertMs = Math.max(Number.isFinite(persistedAlertMs) ? persistedAlertMs : 0, cachedAlertMs);
          if (lastAlertMs > 0 && nowMs - lastAlertMs < STUCK_DRIVER_REPEAT_COOLDOWN_MS) {
            continue;
          }

          stuckDriverAlertInFlight.add(driverId);
          stuckDriverAlertSentAtMs.set(driverId, nowMs);
          try {
            const adminTokens = await collectAdminPushTokens();
            if (adminTokens.length > 0) {
              const userSnap = !driverId.startsWith('inhouse_')
                ? await db.collection('users').doc(driverId).get().catch(() => null)
                : null;
              const userProf = userSnap?.exists ? (userSnap.data() || {}) : {};
              const sampleOrder = relevantOrders[0] || {};
              const driverName =
                (userProf.firstName ? `${userProf.firstName} ${userProf.lastName || ''}`.trim() : '') ||
                userProf.displayName ||
                loc.driverName ||
                sampleOrder.driverName ||
                'Driver';
              const driverPhone = String(userProf.phone || loc.driverPhone || sampleOrder.driverPhone || 'No phone').trim();
              const driverEmail = String(userProf.email || loc.driverEmail || sampleOrder.driverEmail || 'No email').trim();
              const stationaryMins = Math.max(5, Math.floor(stationaryMs / 60_000));
              const hasPickedUp = relevantOrders.some((o: any) => o.status === 'out_for_delivery');
              const phaseLabel = hasPickedUp ? 'en route to customer' : 'en route to pickup';
              const shortIds = relevantOrders.map((o: any) => `#${String(o.id).slice(-6).toUpperCase()}`).join(', ');
              const driverInfoPath = `/admin?tab=drivers&driverId=${encodeURIComponent(driverId)}`;

              const pushRes = await sendExpoPushNotification({
                to: adminTokens,
                title: `⚠️ STUCK DRIVER (${stationaryMins}m Stationary): ${driverName}`,
                body: `${driverName} • ${driverPhone} • ${driverEmail} has not moved for ${stationaryMins} min (${phaseLabel}: ${shortIds}). Tap to view driver info.`,
                sound: 'default',
                channelId: 'admin_alerts',
                priority: 'high',
                _contentAvailable: true,
                interruptionLevel: 'time-sensitive',
                data: {
                  type: 'DRIVER_STUCK_ALERT',
                  driverId,
                  driverName,
                  driverPhone,
                  driverEmail,
                  orderId: sampleOrder.id || '',
                  orderIds: relevantOrders.map((o: any) => o.id),
                  stationaryMinutes: stationaryMins,
                  path: driverInfoPath,
                  url: driverInfoPath,
                  fullUrl: `https://thecrave.co.za${driverInfoPath}`,
                },
              });

              if (pushRes.success) {
                await db.collection('driver_locations').doc(driverId).set(
                  {
                    lastStuckAlertSentAt: new Date(nowMs).toISOString(),
                    lastStuckAlertReason: phaseLabel,
                    lastStuckOrderIds: relevantOrders.map((o: any) => o.id),
                  },
                  { merge: true }
                ).catch(() => {});
                console.log(`[Stuck Driver Alert] Notified ${adminTokens.length} admin device(s) about ${driverName} (${driverId}) stationary ${stationaryMins}m.`);
              }
            }
          } finally {
            stuckDriverAlertInFlight.delete(driverId);
          }
        }
      } catch (safetyErr: any) {
        console.warn('[Driver Safety Watcher] Check notice:', safetyErr?.message || safetyErr);
      } finally {
        isPollingDriverSafety = false;
      }
    };

    const pollRecentOrders = async () => {
      if (!db || isPollingOrders) return;
      isPollingOrders = true;
      try {
        const lookbackIso = new Date(Date.now() - ADMIN_UNRESPONSIVE_MAX_WINDOW_MS).toISOString();
        const snap = await db
          .collection('orders')
          .where('createdAt', '>=', lookbackIso)
          .get();
        snap.forEach((docSnap: any) => {
          handleOrderDocInWatcher(docSnap.id, docSnap.data());
        });
      } catch (pollErr: any) {
        console.warn('[Expo Push Watcher] Polling check notice:', pollErr?.message || pollErr);
      } finally {
        isPollingOrders = false;
      }
    };

    const initialTimer = setTimeout(() => {
      void pollRecentOrders();
      void pollSupportSectionActivity();
      void pollActiveDriverSafetyAndHandoffs();
    }, 4000);
    const pollInterval = setInterval(() => {
      void pollRecentOrders();
      void pollSupportSectionActivity();
      void pollActiveDriverSafetyAndHandoffs();
    }, 12_000);

    server.on('close', () => {
      clearTimeout(initialTimer);
      clearInterval(pollInterval);
      pendingBackupOrderTimers.forEach((t) => clearTimeout(t));
      pendingBackupOrderTimers.clear();
      driverOfferTimers.forEach((entry) => entry.timers.forEach((t) => clearTimeout(t)));
      driverOfferTimers.clear();
      restaurantFollowUpTimers.forEach((t) => clearTimeout(t));
      restaurantFollowUpTimers.clear();
      adminUnresponsiveAlertSentAtMs.clear();
      adminUnresponsiveAlertInFlight.clear();
      stuckDriverAlertSentAtMs.clear();
      stuckDriverAlertInFlight.clear();
      breakdownNoDriverAlertSentAtMs.clear();
      breakdownRescueSearchCooldownMs.clear();
    });

    console.log('[Expo Push Watcher] Server-side Firestore order, unresponsive-restaurant, support, & driver-safety watcher active (unary polling).');
  };
  startServerOrderPushWatcher();

  // Notify the restaurant attached to an order. The customer identity is
  // verified against Firebase Auth and the persisted order before any push is sent.
  app.post(["/api/notify-restaurant-new-order", "/api/notify-new-order"], async (req: express.Request, res: express.Response) => {
    const orderId = typeof req.body?.orderId === 'string' ? req.body.orderId.trim() : '';
    if (!orderId) return res.status(400).json({ success: false, error: "orderId is required" });
    if (!db) return res.status(503).json({ success: false, error: "Push database is unavailable" });

    const idToken = extractFirebaseIdToken(req);
    if (!idToken) return res.status(401).json({ success: false, error: "Firebase sign-in is required" });

    try {
      const decoded = await verifyFirebaseToken(idToken);
      const orderSnap = await db.collection('orders').doc(orderId).get();
      if (!orderSnap.exists) return res.status(404).json({ success: false, error: "Order not found" });
      const order = orderSnap.data() || {};
      const orderCustomerId = order.customerId || order.userId || '';
      const orderCustomerEmail = typeof order.customerEmail === 'string' ? order.customerEmail.trim().toLowerCase() : '';
      const decodedEmail = typeof decoded.email === 'string' ? decoded.email.trim().toLowerCase() : '';
      let isAuthorizedCaller = Boolean(
        (orderCustomerId && orderCustomerId === decoded.uid) ||
        (orderCustomerEmail && decodedEmail && orderCustomerEmail === decodedEmail) ||
        decodedEmail === '236lack@gmail.com' ||
        decodedEmail.includes('thewu')
      );
      if (!isAuthorizedCaller && decoded.uid) {
        const callerSnap = await db.collection('users').doc(decoded.uid).get();
        const callerRole = String(callerSnap.exists ? callerSnap.data()?.role || '' : '').toLowerCase();
        if (['owner', 'admin', 'admin_senior', 'admin_junior'].includes(callerRole)) {
          isAuthorizedCaller = true;
        }
      }
      if (!isAuthorizedCaller) {
        return res.status(403).json({ success: false, error: "You are not authorized to notify this order's restaurant" });
      }

      const outcome = await dispatchRestaurantNewOrderPush(orderId, order, 'api');
      return res.status(outcome.statusCode).json(outcome.body);
    } catch (error: any) {
      console.error(`[Expo Push] New order notification failed for ${orderId}:`, error?.message || error);
      return res.status(error?.code === 'auth/argument-error' || error?.code === 'auth/id-token-expired' || error?.code === 'auth/invalid-id-token' ? 401 : 500)
        .json({ success: false, error: error?.message || "Failed to notify restaurant" });
    }
  });

  app.post("/api/notify-customer-driver-arrival", async (req: express.Request, res: express.Response) => {
    const orderId = typeof req.body?.orderId === 'string' ? req.body.orderId.trim() : '';
    if (!orderId) return res.status(400).json({ success: false, error: "orderId is required" });
    if (!db) return res.status(503).json({ success: false, error: "Push database is unavailable" });
    const idToken = extractFirebaseIdToken(req);
    if (!idToken) return res.status(401).json({ success: false, error: "Firebase sign-in is required" });

    try {
      const decoded = await verifyFirebaseToken(idToken);
      const orderSnap = await db.collection('orders').doc(orderId).get();
      if (!orderSnap.exists) return res.status(404).json({ success: false, error: "Order not found" });
      const order = orderSnap.data() || {};
      if (order.status !== 'out_for_delivery' || !order.driverArrivedAt) {
        return res.status(409).json({ success: false, error: "The order is not marked as arrived at the delivery address" });
      }

      const callerProfileSnap = await db.collection('users').doc(decoded.uid).get();
      const callerProfile = callerProfileSnap.exists ? callerProfileSnap.data() || {} : {};
      const callerEmail = (decoded.email || '').toLowerCase();
      const isAssignedDriver = [order.driverId, order.driverEmail].some((value) =>
        typeof value === 'string' && [decoded.uid, decoded.email].includes(value)
      );
      const isRestaurantAccount = callerProfile.restaurantId === order.restaurantId ||
        (callerEmail && (order.restaurantId === callerProfile.restaurantId));
      if (!isAssignedDriver && !isRestaurantAccount) {
        return res.status(403).json({ success: false, error: "You are not authorized to send this arrival alert" });
      }

      const customerId = order.customerId || order.userId;
      if (!customerId && !order.customerEmail && !order.customerPushToken) {
        return res.status(400).json({ success: false, error: "Order has no customer account" });
      }
      const customerTokens = await collectCustomerPushTokensServer(
        customerId,
        order.customerEmail,
        order.customerPushToken
      );

      if (customerTokens.length === 0) {
        return res.status(404).json({ success: false, error: "No push token is registered for the customer" });
      }
      const shortId = orderId.slice(-6).toUpperCase();
      const result = await sendExpoPushNotification({
        to: customerTokens,
        title: "🚗 Your Driver is Outside!",
        body: `${order.driverName || 'Your Crave driver'} has arrived with Order #${shortId}. Please meet them outside${order.deliveryPin ? ` with PIN ${order.deliveryPin}` : ''}.`,
        sound: "default",
        channelId: "order_alerts",
        priority: "high",
        data: {
          type: 'DRIVER_ARRIVED',
          orderId,
          path: `/track?orderId=${encodeURIComponent(orderId)}`,
          url: `/track?orderId=${encodeURIComponent(orderId)}`,
          fullUrl: `https://thecrave.co.za/track?orderId=${encodeURIComponent(orderId)}`
        }
      });
      return res.status(result.success || (result as any).fcmCredentialsMissing ? 200 : 502).json({ ...result, orderId });
    } catch (error: any) {
      console.error(`[Expo Push] Customer arrival notification failed for ${orderId}:`, error?.message || error);
      const authError = typeof error?.code === 'string' && error.code.startsWith('auth/');
      return res.status(authError ? 401 : 500).json({ success: false, error: error?.message || "Failed to notify customer" });
    }
  });

  /**
   * Notify customer via Expo Push Notification when their Pick Up order is ready for collection.
   */
  app.post("/api/notify-customer-ready-for-pickup", async (req: express.Request, res: express.Response) => {
    const orderId = typeof req.body?.orderId === 'string' ? req.body.orderId.trim() : '';
    if (!orderId) return res.status(400).json({ success: false, error: "orderId is required" });
    if (!db) return res.status(503).json({ success: false, error: "Push database is unavailable" });
    const idToken = extractFirebaseIdToken(req);
    if (!idToken) return res.status(401).json({ success: false, error: "Firebase sign-in is required" });

    try {
      const decoded = await verifyFirebaseToken(idToken);
      const orderSnap = await db.collection('orders').doc(orderId).get();
      if (!orderSnap.exists) return res.status(404).json({ success: false, error: "Order not found" });
      const order = orderSnap.data() || {};

      // Verify caller belongs to this restaurant or is platform owner/admin
      const callerProfileSnap = await db.collection('users').doc(decoded.uid).get();
      const callerProfile = callerProfileSnap.exists ? callerProfileSnap.data() || {} : {};
      const callerEmail = (decoded.email || callerProfile.email || '').trim().toLowerCase();
      const callerRole = (callerProfile.role || '').toLowerCase();
      let isAuthorized = (
        callerEmail === '236lack@gmail.com' ||
        ['owner', 'admin', 'admin_senior', 'admin_junior'].includes(callerRole) ||
        callerProfile.restaurantId === order.restaurantId
      );

      if (!isAuthorized && order.restaurantId) {
        const restSnap = await db.collection('restaurants').doc(order.restaurantId).get();
        if (restSnap.exists) {
          const rest = restSnap.data() || {};
          const restEmails = [rest.ownerEmail, rest.assignedEmail, rest.email, rest.createdBy]
            .filter((v): v is string => typeof v === 'string')
            .map(v => v.trim().toLowerCase());
          if (
            (callerEmail && restEmails.includes(callerEmail)) ||
            [rest.ownerId, rest.userId, rest.createdBy].includes(decoded.uid)
          ) {
            isAuthorized = true;
          }
        }
      }

      if (!isAuthorized && callerEmail) {
        const authDoc = await db.collection('authorized_users').doc(callerEmail).get();
        if (authDoc.exists && authDoc.data()?.restaurantId === order.restaurantId) {
          isAuthorized = true;
        }
        if (!isAuthorized) {
          const authQuery = await db.collection('authorized_users').where('email', '==', callerEmail).limit(5).get();
          authQuery.forEach((docSnap: any) => {
            const d = docSnap.data() || {};
            if (d.restaurantId === order.restaurantId || ['owner', 'admin', 'admin_senior', 'admin_junior'].includes(String(d.role || '').toLowerCase())) {
              isAuthorized = true;
            }
          });
        }
      }

      if (!isAuthorized) {
        return res.status(403).json({ success: false, error: "You are not authorized to send pickup alerts for this restaurant" });
      }

      const customerId = order.customerId || order.userId;
      const customerTokens = await collectCustomerPushTokensServer(
        customerId,
        order.customerEmail,
        order.customerPushToken
      );

      if (customerTokens.length === 0) {
        return res.status(404).json({ success: false, error: "No Expo push token is registered for the customer's phone yet" });
      }

      const shortId = orderId.slice(-6).toUpperCase();
      const restaurantName = order.restaurantName || 'The restaurant';
      const result = await sendExpoPushNotification({
        to: customerTokens,
        title: "🛍️ Ready for Pick Up!",
        body: `Your food from ${restaurantName} (Order #${shortId}) is ready! Please come pick up your food${order.deliveryPin ? ` (PIN: ${order.deliveryPin})` : ''}.`,
        sound: "default",
        channelId: "order_alerts",
        priority: "high",
        data: {
          type: 'READY_FOR_PICKUP',
          orderId,
          restaurantId: order.restaurantId,
          path: `/track?orderId=${encodeURIComponent(orderId)}`,
          url: `/track?orderId=${encodeURIComponent(orderId)}`,
          fullUrl: `https://thecrave.co.za/track?orderId=${encodeURIComponent(orderId)}`
        }
      });

      return res.status(result.success || (result as any).fcmCredentialsMissing ? 200 : 502).json({
        ...result,
        orderId,
        sentCount: customerTokens.length
      });
    } catch (error: any) {
      console.error(`[Expo Push] Customer ready-for-pickup notification failed for ${orderId}:`, error?.message || error);
      const authError = typeof error?.code === 'string' && error.code.startsWith('auth/');
      return res.status(authError ? 401 : 500).json({ success: false, error: error?.message || "Failed to notify customer" });
    }
  });

  /**
   * Notify either the customer (when restaurant sends a message regarding an order)
   * or the restaurant (when customer replies — strictly only if the restaurant has already messaged them on the order).
   */
  app.post("/api/notify-order-message", async (req: express.Request, res: express.Response) => {
    const orderId = typeof req.body?.orderId === 'string' ? req.body.orderId.trim() : '';
    const messageText = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
    const requestedSenderRole = req.body?.senderRole === 'customer' ? 'customer' : (req.body?.senderRole === 'restaurant' ? 'restaurant' : '');
    if (!orderId || !messageText || !requestedSenderRole) {
      return res.status(400).json({ success: false, error: "orderId, senderRole, and text are required" });
    }
    if (!db) return res.status(503).json({ success: false, error: "Push database is unavailable" });
    const idToken = extractFirebaseIdToken(req);
    if (!idToken) return res.status(401).json({ success: false, error: "Firebase sign-in is required" });

    try {
      const decoded = await verifyFirebaseToken(idToken);
      const orderSnap = await db.collection('orders').doc(orderId).get();
      if (!orderSnap.exists) return res.status(404).json({ success: false, error: "Order not found" });
      const order = orderSnap.data() || {};

      const callerProfileSnap = await db.collection('users').doc(decoded.uid).get();
      const callerProfile = callerProfileSnap.exists ? callerProfileSnap.data() || {} : {};
      const callerEmail = (decoded.email || callerProfile.email || '').trim().toLowerCase();
      const callerRole = String(callerProfile.role || '').trim().toLowerCase();

      const isAdminCaller = Boolean(
        callerEmail === '236lack@gmail.com' ||
        callerEmail.includes('thewu') ||
        ['owner', 'admin', 'admin_senior', 'admin_junior'].includes(callerRole)
      );

      let isRestaurantCaller = Boolean(
        isAdminCaller ||
        (order.restaurantId && callerProfile.restaurantId === order.restaurantId)
      );

      if (!isRestaurantCaller && order.restaurantId) {
        const restSnap = await db.collection('restaurants').doc(order.restaurantId).get();
        if (restSnap.exists) {
          const rest = restSnap.data() || {};
          const restEmails = [rest.ownerEmail, rest.assignedEmail, rest.email, rest.createdBy]
            .filter((v): v is string => typeof v === 'string')
            .map(v => v.trim().toLowerCase());
          if (
            (callerEmail && restEmails.includes(callerEmail)) ||
            [rest.ownerId, rest.userId, rest.createdBy].includes(decoded.uid) ||
            (rest.franchiseId && callerProfile.restaurantId === rest.franchiseId)
          ) {
            isRestaurantCaller = true;
          }
          if (!isRestaurantCaller && rest.franchiseId) {
            const hqSnap = await db.collection('restaurants').doc(rest.franchiseId).get();
            if (hqSnap.exists) {
              const hq = hqSnap.data() || {};
              const hqEmails = [hq.ownerEmail, hq.assignedEmail, hq.email, hq.createdBy]
                .filter((v): v is string => typeof v === 'string')
                .map(v => v.trim().toLowerCase());
              if (
                (callerEmail && hqEmails.includes(callerEmail)) ||
                [hq.ownerId, hq.userId, hq.createdBy].includes(decoded.uid)
              ) {
                isRestaurantCaller = true;
              }
            }
          }
        }
      }

      if (!isRestaurantCaller && callerEmail) {
        const authDoc = await db.collection('authorized_users').doc(callerEmail).get();
        if (authDoc.exists && authDoc.data()?.restaurantId === order.restaurantId) {
          isRestaurantCaller = true;
        }
        if (!isRestaurantCaller) {
          const authQuery = await db.collection('authorized_users').where('email', '==', callerEmail).limit(5).get();
          authQuery.forEach((docSnap: any) => {
            const d = docSnap.data() || {};
            if (
              d.restaurantId === order.restaurantId ||
              ['owner', 'admin', 'admin_senior', 'admin_junior'].includes(String(d.role || '').toLowerCase())
            ) {
              isRestaurantCaller = true;
            }
          });
        }
      }

      const orderCustomerId = order.customerId || order.userId || '';
      const orderCustomerEmail = typeof order.customerEmail === 'string' ? order.customerEmail.trim().toLowerCase() : '';
      const isCustomerCaller = Boolean(
        isAdminCaller ||
        (orderCustomerId && orderCustomerId === decoded.uid) ||
        (orderCustomerEmail && callerEmail && orderCustomerEmail === callerEmail)
      );

      if (requestedSenderRole === 'restaurant' && !isRestaurantCaller) {
        return res.status(403).json({ success: false, error: "You are not authorized to message clients for this restaurant." });
      }

      if (requestedSenderRole === 'customer') {
        if (!isCustomerCaller) {
          return res.status(403).json({ success: false, error: "You are not authorized to reply on this order." });
        }

        // Strict rule: clients can ONLY reply if the restaurant has already sent a message regarding this order
        let hasRestaurantMessaged = Boolean(order.hasRestaurantMessage);
        if (!hasRestaurantMessaged) {
          const restMsgSnap = await db.collection('orders').doc(orderId).collection('messages')
            .where('senderRole', '==', 'restaurant')
            .limit(1)
            .get();
          hasRestaurantMessaged = !restMsgSnap.empty;
        }
        if (!hasRestaurantMessaged) {
          return res.status(403).json({
            success: false,
            error: "Customers can only reply after receiving a message from the restaurant."
          });
        }
      }

      const shortId = orderId.slice(-6).toUpperCase();
      const snippet = messageText.length > 140 ? `${messageText.slice(0, 137)}...` : messageText;

      if (requestedSenderRole === 'restaurant') {
        const customerTokens = await collectCustomerPushTokensServer(
          orderCustomerId,
          order.customerEmail,
          order.customerPushToken
        );

        if (customerTokens.length === 0) {
          return res.status(200).json({
            success: true,
            sentCount: 0,
            noTokensRegistered: true,
            orderId
          });
        }

        const restaurantName = order.restaurantName || 'Your Restaurant';
        const targetPath = `/track?orderId=${encodeURIComponent(orderId)}&openChat=1`;
        const result = await sendExpoPushNotification({
          to: customerTokens,
          title: `💬 Message from ${restaurantName}`,
          body: `Order #${shortId}: ${snippet}`,
          sound: "default",
          channelId: "order_alerts",
          priority: "high",
          data: {
            type: 'ORDER_MESSAGE',
            senderRole: 'restaurant',
            orderId,
            restaurantId: order.restaurantId || '',
            path: targetPath,
            url: targetPath,
            fullUrl: `https://thecrave.co.za${targetPath}`
          }
        });

        return res.status(result.success || (result as any).fcmCredentialsMissing ? 200 : 502).json({
          ...result,
          orderId,
          sentCount: customerTokens.length
        });
      }

      // Customer -> Restaurant reply push
      if (!order.restaurantId) {
        return res.status(200).json({ success: true, sentCount: 0, orderId });
      }
      const restTokens = await collectRestaurantPushTokens(order.restaurantId);
      if (restTokens.length === 0) {
        return res.status(200).json({
          success: true,
          sentCount: 0,
          noTokensRegistered: true,
          orderId
        });
      }

      const targetPath = `/restaurant?orderId=${encodeURIComponent(orderId)}&openChat=1`;
      const result = await sendExpoPushNotification({
        to: restTokens,
        title: `💬 Client Reply • Order #${shortId}`,
        body: `${order.customerName || 'Customer'}: ${snippet}`,
        sound: "default",
        channelId: "order_alerts",
        priority: "high",
        data: {
          type: 'ORDER_MESSAGE',
          senderRole: 'customer',
          orderId,
          restaurantId: order.restaurantId,
          path: targetPath,
          url: targetPath,
          fullUrl: `https://thecrave.co.za${targetPath}`
        }
      });

      return res.status(result.success || (result as any).fcmCredentialsMissing ? 200 : 502).json({
        ...result,
        orderId,
        sentCount: restTokens.length
      });
    } catch (error: any) {
      console.error(`[Expo Push] Order message notification failed for ${orderId}:`, error?.message || error);
      const authError = typeof error?.code === 'string' && error.code.startsWith('auth/');
      return res.status(authError ? 401 : 500).json({ success: false, error: error?.message || "Failed to send order message push" });
    }
  });

  /**
   * Notify relevant team members (owner, admins, accountants) via Expo Push Notification
   * when a new message is sent in Owner Portal Team Chat (1-on-1 DM or Group).
   */
  app.post("/api/notify-team-chat-message", async (req: express.Request, res: express.Response) => {
    const chatId = typeof req.body?.chatId === 'string' ? req.body.chatId.trim() : '';
    const messageId = typeof req.body?.messageId === 'string' ? req.body.messageId.trim() : '';
    const rawSenderName = typeof req.body?.senderName === 'string' ? req.body.senderName.trim() : '';
    const rawSenderRole = typeof req.body?.senderRole === 'string' ? req.body.senderRole.trim() : '';
    const rawText = typeof req.body?.text === 'string' ? req.body.text.trim() : '';

    if (!chatId || !rawText) {
      return res.status(400).json({ success: false, error: "chatId and text are required" });
    }
    if (!db) return res.status(503).json({ success: false, error: "Push database is unavailable" });

    const idToken = extractFirebaseIdToken(req);
    if (!idToken) return res.status(401).json({ success: false, error: "Firebase sign-in is required" });

    try {
      const decoded = await verifyFirebaseToken(idToken);
      const callerEmailRaw = (decoded.email || '').trim();
      const callerEmail = callerEmailRaw.toLowerCase();
      const callerProfileSnap = await db.collection('users').doc(decoded.uid).get();
      const callerProfile = callerProfileSnap.exists ? callerProfileSnap.data() || {} : {};
      const profileEmailRaw = (callerProfile.email || '').trim();
      const profileEmail = profileEmailRaw.toLowerCase();
      const callerEmails = Array.from(new Set([callerEmail, profileEmail].filter(Boolean)));
      const callerAuthLookupEmails = Array.from(new Set([callerEmailRaw, callerEmail, profileEmailRaw, profileEmail].filter(Boolean)));
      const callerRole = String(callerProfile.role || '').trim().toLowerCase();

      const eligibleRoles = new Set(['owner', 'admin', 'admin_senior', 'admin_junior', 'accountant']);
      const isPrimaryOwner = callerEmails.some(em => em === '236lack@gmail.com' || em.includes('thewu'));
      let hasEligibleRole = isPrimaryOwner || eligibleRoles.has(callerRole);

      if (!hasEligibleRole && callerAuthLookupEmails.length > 0) {
        for (const em of callerAuthLookupEmails) {
          const authDoc = await db.collection('authorized_users').doc(em).get();
          if (authDoc.exists && eligibleRoles.has(String(authDoc.data()?.role || '').toLowerCase())) {
            hasEligibleRole = true;
            break;
          }
          const authQuery = await db.collection('authorized_users').where('email', '==', em).limit(3).get();
          authQuery.forEach((d: any) => {
            if (eligibleRoles.has(String(d.data()?.role || '').toLowerCase())) {
              hasEligibleRole = true;
            }
          });
          if (hasEligibleRole) break;
        }
      }

      if (!hasEligibleRole) {
        return res.status(403).json({ success: false, error: "Only owner, admin roles, and accountants can send team chat notifications" });
      }

      const chatSnap = await db.collection('team_chats').doc(chatId).get();
      if (!chatSnap.exists) {
        return res.status(404).json({ success: false, error: "Chat conversation not found" });
      }
      const chat = chatSnap.data() || {};

      const participantUids: string[] = Array.isArray(chat.participantUids) ? chat.participantUids : [];
      const participantEmails: string[] = Array.isArray(chat.participantEmails)
        ? chat.participantEmails.map((em: unknown) => String(em || '').trim().toLowerCase()).filter(Boolean)
        : [];

      const isParticipant =
        participantUids.includes(decoded.uid) ||
        callerEmails.some(em => participantEmails.includes(em));

      if (!isParticipant && !isPrimaryOwner) {
        return res.status(403).json({ success: false, error: "You are not a participant in this conversation" });
      }

      const recipientUids = new Set<string>(
        participantUids.filter((uid: string) => uid && uid !== decoded.uid)
      );
      const recipientEmails = new Set<string>(
        participantEmails.filter((em: string) => em && !callerEmails.includes(em))
      );

      // Also inspect participants map in case some UIDs/emails are nested there
      if (chat.participants && typeof chat.participants === 'object') {
        Object.values(chat.participants).forEach((p: any) => {
          const pEmail = typeof p?.email === 'string' ? p.email.trim().toLowerCase() : '';
          const pUid = typeof p?.uid === 'string' ? p.uid.trim() : '';
          if (pUid && pUid !== decoded.uid) {
            recipientUids.add(pUid);
          }
          if (pEmail && !callerEmails.includes(pEmail)) {
            recipientEmails.add(pEmail);
          }
        });
      }

      const tokens = new Set<string>();
      const addToken = (t: unknown) => {
        if (isValidExpoPushToken(t)) {
          tokens.add(t.trim());
        }
      };

      for (const rUid of recipientUids) {
        const uidTokens = await collectUserExpoTokens(rUid, undefined);
        uidTokens.forEach(addToken);
      }

      for (const rEmail of recipientEmails) {
        const emailTokens = await collectUserExpoTokens(undefined, rEmail);
        emailTokens.forEach(addToken);
      }

      if (tokens.size === 0) {
        return res.status(200).json({
          success: false,
          noTokensRegistered: true,
          sentCount: 0,
          recipientCount: Math.max(recipientEmails.size, recipientUids.size),
          message: "Message saved, but no Expo push tokens are registered on the recipient devices yet."
        });
      }

      const displaySenderName =
        rawSenderName ||
        callerProfile.displayName ||
        [callerProfile.firstName, callerProfile.lastName].filter(Boolean).join(' ').trim() ||
        callerEmail ||
        'Team Member';
      const displayRole = rawSenderRole || callerRole || (isPrimaryOwner ? 'owner' : 'admin');
      const roleLabel = displayRole.replace(/_/g, ' ').replace(/\b\w/g, (l) => l.toUpperCase());

      const snippet = rawText.length > 160 ? `${rawText.slice(0, 157)}...` : rawText;
      const isGroup = chat.type === 'group';
      const title = isGroup
        ? `💬 ${chat.name || 'Team Group'} • ${displaySenderName}`
        : `💬 ${displaySenderName} (${roleLabel})`;
      const deepLinkPath = `/admin?tab=team_chat&chatId=${encodeURIComponent(chatId)}`;

      const result = await sendExpoPushNotification({
        to: Array.from(tokens),
        title,
        body: snippet,
        sound: "default",
        channelId: "team_chat",
        priority: "high",
        data: {
          type: 'TEAM_CHAT',
          chatId,
          messageId,
          chatType: chat.type || 'direct',
          chatName: chat.name || displaySenderName,
          senderName: displaySenderName,
          senderRole: displayRole,
          path: deepLinkPath,
          url: deepLinkPath,
          fullUrl: `https://thecrave.co.za${deepLinkPath}`
        }
      });

      return res.status(result.success || (result as any).fcmCredentialsMissing ? 200 : 502).json({
        ...result,
        chatId,
        sentCount: tokens.size,
        recipientCount: Math.max(recipientEmails.size, recipientUids.size)
      });
    } catch (error: any) {
      console.error(`[Expo Push] Team chat notification failed for ${chatId}:`, error?.message || error);
      const authError = typeof error?.code === 'string' && error.code.startsWith('auth/');
      return res.status(authError ? 401 : 500).json({ success: false, error: error?.message || "Failed to notify team members" });
    }
  });


  const hqEscalationInFlight = new Set<string>();
  const hqEscalationProcessed = new Set<string>();

  async function processHqOfferOneMinuteEscalation(orderId: string, orderData: any): Promise<{
    processed: boolean;
    reminderSent: boolean;
    shouldTimeoutNow: boolean;
    targetDriverName?: string;
    reason?: string;
  }> {
    if (!db || !orderId || !orderData) {
      return { processed: false, reminderSent: false, shouldTimeoutNow: false, reason: 'missing_context' };
    }
    const hqId = typeof orderData.assignmentCandidateHqId === 'string' ? orderData.assignmentCandidateHqId.trim() : '';
    const candidateId = typeof orderData.assignmentCandidateId === 'string' ? orderData.assignmentCandidateId.trim() : '';
    if (
      !hqId ||
      !candidateId ||
      orderData.assignmentStatus !== 'offered' ||
      orderData.driverId ||
      orderData.assignmentHqReminderSent ||
      orderData.assignmentHqReminderCheckedNoPeer
    ) {
      return {
        processed: false,
        reminderSent: Boolean(orderData.assignmentHqReminderSent),
        shouldTimeoutNow: Boolean(orderData.assignmentHqReminderCheckedNoPeer),
        reason: 'not_applicable'
      };
    }

    const offerKey = `${orderId}:${orderData.assignmentOfferTime || ''}`;
    if (hqEscalationProcessed.has(offerKey) || hqEscalationInFlight.has(offerKey)) {
      return { processed: false, reminderSent: false, shouldTimeoutNow: false, reason: 'already_processed' };
    }
    hqEscalationInFlight.add(offerKey);

    try {
      // Re-read fresh order doc to stay strictly atomic across concurrent callers
      const freshOrderSnap = await db.collection('orders').doc(orderId).get();
      if (!freshOrderSnap.exists) {
        return { processed: false, reminderSent: false, shouldTimeoutNow: false, reason: 'not_found' };
      }
      const fresh = freshOrderSnap.data() || {};
      if (
        fresh.assignmentStatus !== 'offered' ||
        fresh.driverId ||
        fresh.assignmentCandidateId !== candidateId ||
        fresh.assignmentCandidateHqId !== hqId ||
        fresh.assignmentHqReminderSent ||
        fresh.assignmentHqReminderCheckedNoPeer
      ) {
        return {
          processed: false,
          reminderSent: Boolean(fresh.assignmentHqReminderSent),
          shouldTimeoutNow: Boolean(fresh.assignmentHqReminderCheckedNoPeer),
          reason: 'state_changed'
        };
      }

      // Resolve all member UIDs/emails under this HQ
      const hqMemberUids = new Set<string>();
      const hqMemberEmails = new Set<string>();
      const hqDriverNamesByUid = new Map<string, string>();
      try {
        const hqRegSnap = await db.collection('driver_hq_drivers').where('hqId', '==', hqId).get();
        hqRegSnap.forEach((docSnap: any) => {
          const d = docSnap.data() || {};
          if (d.suspended) return;
          if (typeof d.uid === 'string' && d.uid) {
            hqMemberUids.add(d.uid);
            const nm = [d.firstName, d.lastName].filter(Boolean).join(' ').trim();
            if (nm) hqDriverNamesByUid.set(d.uid, nm);
          }
          if (typeof d.email === 'string' && d.email) hqMemberEmails.add(d.email.toLowerCase());
        });
      } catch {}

      try {
        const usersSnap = await db.collection('users').where('driverHqId', '==', hqId).get();
        usersSnap.forEach((docSnap: any) => {
          const u = docSnap.data() || {};
          if (u.isDriverHq || u.driverHqSuspended) return;
          hqMemberUids.add(docSnap.id);
          if (typeof u.email === 'string' && u.email) hqMemberEmails.add(u.email.toLowerCase());
          const nm = [u.firstName, u.lastName].filter(Boolean).join(' ').trim();
          if (nm) hqDriverNamesByUid.set(docSnap.id, nm);
        });
      } catch {}

      // Fetch online drivers & active out_for_delivery drivers
      const [onlineSnap, activeOutSnap] = await Promise.all([
        db.collection('driver_locations').where('status', '==', 'online').get(),
        db.collection('orders').where('status', '==', 'out_for_delivery').get()
      ]);

      const busyDriverIds = new Set<string>();
      activeOutSnap.forEach((docSnap: any) => {
        const dId = docSnap.data()?.driverId;
        if (typeof dId === 'string' && dId) busyDriverIds.add(dId);
      });

      const resolveLocMs = (d: any): number => {
        const locTs = d.locationUpdatedAt;
        const locMs = typeof locTs?.toMillis === 'function' ? locTs.toMillis() : (typeof locTs === 'number' ? locTs : Date.parse(locTs || ''));
        const lastTs = d.lastUpdated;
        const lastMs = typeof lastTs?.toMillis === 'function' ? lastTs.toMillis() : (typeof lastTs === 'number' ? lastTs : Date.parse(lastTs || ''));
        return Math.max(Number.isFinite(locMs) ? locMs : 0, Number.isFinite(lastMs) ? lastMs : 0);
      };

      const nonMovingPeers: Array<{ driverId: string; driverName: string; email: string; isBusy: boolean; speed: number }> = [];
      onlineSnap.forEach((docSnap: any) => {
        const peerId = docSnap.id;
        if (!peerId || peerId === candidateId) return;
        const d = docSnap.data() || {};
        if (d.trackingActive === false) return;
        resolveLocMs(d);

        const peerEmail = typeof d.driverEmail === 'string' ? d.driverEmail.toLowerCase() : '';
        const matchesHq =
          d.hqId === hqId ||
          hqMemberUids.has(peerId) ||
          (peerEmail && hqMemberEmails.has(peerEmail));
        if (!matchesHq) return;

        // Check non-moving threshold (<= 1.5 m/s ~ stationary / walking pace jitter)
        const speedNum = typeof d.speed === 'number' && Number.isFinite(d.speed) ? d.speed : 0;
        if (speedNum > 1.5) return;

        nonMovingPeers.push({
          driverId: peerId,
          driverName: d.driverName || hqDriverNamesByUid.get(peerId) || peerEmail || 'Fleet Driver',
          email: peerEmail,
          isBusy: busyDriverIds.has(peerId),
          speed: speedNum
        });
      });

      // Prefer non-moving idle drivers first
      nonMovingPeers.sort((a, b) => {
        if (a.isBusy !== b.isBusy) return a.isBusy ? 1 : -1;
        return a.speed - b.speed;
      });

      const candidateName =
        fresh.assignmentCandidateName ||
        hqDriverNamesByUid.get(candidateId) ||
        fresh.assignmentCandidateEmail ||
        'your driver';

      let chosenPeer: { driverId: string; driverName: string; tokens: string[] } | null = null;
      for (const peer of nonMovingPeers) {
        const peerTokens = await collectUserExpoTokens(peer.driverId, peer.email);
        if (peerTokens.length > 0) {
          chosenPeer = {
            driverId: peer.driverId,
            driverName: peer.driverName,
            tokens: peerTokens
          };
          break;
        }
      }

      if (chosenPeer) {
        const pushRes = await sendExpoPushNotification({
          to: chosenPeer.tokens,
          title: "📞 HQ Delivery Alert",
          body: `call ${candidateName} and tell them they have a delivery request`,
          sound: "default",
          channelId: "order_alerts",
          priority: "high",
          data: {
            type: 'HQ_CALL_DRIVER_REMINDER',
            orderId,
            hqId,
            candidateId,
            candidateName,
            candidatePhone: fresh.assignmentCandidatePhone || '',
            path: '/driver',
            url: '/driver',
            fullUrl: 'https://thecrave.co.za/driver'
          }
        });

        await db.collection('orders').doc(orderId).set({
          assignmentHqReminderSent: true,
          assignmentHqReminderSentAt: new Date().toISOString(),
          assignmentHqReminderTargetDriverId: chosenPeer.driverId,
          assignmentHqReminderTargetDriverName: chosenPeer.driverName,
          assignmentOfferDurationSeconds: 120
        }, { merge: true });

        hqEscalationProcessed.add(offerKey);
        console.log(`[HQ 60s Escalation] Order ${orderId}: notified non-moving peer ${chosenPeer.driverName} (${chosenPeer.driverId}) to call ${candidateName}. Sent=${(pushRes as any).sentCount || 0}`);
        return {
          processed: true,
          reminderSent: true,
          shouldTimeoutNow: false,
          targetDriverName: chosenPeer.driverName
        };
      }

      // No non-moving peer driver in the same HQ can be reached via Expo push -> cut request to 60s
      await db.collection('orders').doc(orderId).set({
        assignmentHqReminderCheckedNoPeer: true,
        assignmentOfferDurationSeconds: 60
      }, { merge: true });

      hqEscalationProcessed.add(offerKey);
      console.log(`[HQ 60s Escalation] Order ${orderId}: no non-moving peer driver with Expo push token in HQ ${hqId}; cutting offer duration to 60s.`);
      return {
        processed: true,
        reminderSent: false,
        shouldTimeoutNow: true
      };
    } catch (err: any) {
      console.warn(`[HQ 60s Escalation] Error checking order ${orderId}:`, err?.message || err);
      return { processed: false, reminderSent: false, shouldTimeoutNow: false, reason: 'error' };
    } finally {
      hqEscalationInFlight.delete(offerKey);
    }
  }

  app.post("/api/hq-driver-offer-escalation", async (req: express.Request, res: express.Response) => {
    const orderId = typeof req.body?.orderId === 'string' ? req.body.orderId.trim() : '';
    if (!orderId) return res.status(400).json({ success: false, error: "orderId is required" });
    if (!db) return res.status(503).json({ success: false, error: "Push database is unavailable" });
    const idToken = extractFirebaseIdToken(req);
    if (!idToken) return res.status(401).json({ success: false, error: "Firebase sign-in is required" });

    try {
      const decoded = await verifyFirebaseToken(idToken);
      const orderSnap = await db.collection('orders').doc(orderId).get();
      if (!orderSnap.exists) return res.status(404).json({ success: false, error: "Order not found" });
      const order = orderSnap.data() || {};

      const callerProfileSnap = await db.collection('users').doc(decoded.uid).get();
      const callerProfile = callerProfileSnap.exists ? callerProfileSnap.data() || {} : {};
      const callerEmail = (decoded.email || '').toLowerCase();
      const restaurantSnap = await db.collection('restaurants').doc(order.restaurantId).get();
      const restaurant = restaurantSnap.exists ? restaurantSnap.data() || {} : {};
      const emailAuthorized = [restaurant.ownerEmail, restaurant.assignedEmail, restaurant.email, restaurant.createdBy]
        .some((email) => typeof email === 'string' && email.toLowerCase() === callerEmail);
      const isAuthorized =
        callerProfile.restaurantId === order.restaurantId ||
        emailAuthorized ||
        ['admin', 'admin_senior', 'admin_junior', 'owner'].includes(callerProfile.role) ||
        (order.assignmentCandidateHqId && callerProfile.driverHqId === order.assignmentCandidateHqId) ||
        (Array.isArray(order.candidateDriversQueue) && order.candidateDriversQueue.includes(decoded.uid));

      if (!isAuthorized) {
        return res.status(403).json({ success: false, error: "Not authorized for this order escalation" });
      }

      const result = await processHqOfferOneMinuteEscalation(orderId, order);
      return res.status(200).json({ success: true, orderId, ...result });
    } catch (error: any) {
      const authError = typeof error?.code === 'string' && error.code.startsWith('auth/');
      return res.status(authError ? 401 : 500).json({ success: false, error: error?.message || "Failed to process HQ offer escalation" });
    }
  });

  function scheduleDriverOfferFollowUpsAndTimeout(
    orderId: string,
    driverId: string,
    order: any,
    options?: { isHqOffer?: boolean; elapsedMs?: number }
  ) {
    if (!db || !orderId || !driverId) return;
    const offerTime = typeof order?.assignmentOfferTime === 'string' && order.assignmentOfferTime
      ? order.assignmentOfferTime
      : '';

    const existing = driverOfferTimers.get(orderId);
    if (existing && offerTime && existing.offerTime === offerTime) {
      return;
    }
    clearDriverOfferTimers(orderId);

    const hqId = String(order?.assignmentCandidateHqId || '').trim();
    const isHqOffer = typeof options?.isHqOffer === 'boolean'
      ? options.isHqOffer
      : Boolean(hqId) && Number(order?.assignmentOfferDurationSeconds || 120) > 60 && !order?.assignmentHqReminderCheckedNoPeer;
    const elapsedMs = Math.max(0, Number(options?.elapsedMs || 0));

    const verifyStillActiveOffer = async (): Promise<any | null> => {
      if (!db) return null;
      const snap = await db.collection('orders').doc(orderId).get();
      if (!snap.exists) {
        clearDriverOfferTimers(orderId);
        return null;
      }
      const fresh = { id: snap.id, ...(snap.data() || {}) } as any;
      const st = String(fresh.status || '').toLowerCase();
      const freshOfferTime = typeof fresh.assignmentOfferTime === 'string' ? fresh.assignmentOfferTime : '';
      if (
        fresh.assignmentStatus !== 'offered' ||
        Boolean(fresh.driverId) ||
        fresh.assignmentCandidateId !== driverId ||
        !['preparing', 'ready_for_collection'].includes(st) ||
        (offerTime && freshOfferTime && freshOfferTime !== offerTime)
      ) {
        clearDriverOfferTimers(orderId);
        return null;
      }
      return fresh;
    };

    const timers: NodeJS.Timeout[] = [];

    if (!isHqOffer) {
      // Standard 60s Driver Offer: follow-up ring at 30s (2 total rings in the minute), auto-rotate at 61s
      if (30_000 - elapsedMs > 1000) {
        timers.push(setTimeout(async () => {
          if (offerTime && driverOfferTimers.get(orderId)?.offerTime !== offerTime) return;
          try {
            const fresh = await verifyStillActiveOffer();
            if (!fresh) return;
            console.log(`[Expo Push] Sending 30s follow-up ring for driver offer ${orderId} (candidate ${driverId}).`);
            await dispatchDriverOfferNotification(orderId, driverId, fresh, undefined, {
              isFollowUp: true,
              followUpNumber: 1,
              elapsedOffsetSeconds: 30
            });
          } catch (err: any) {
            console.warn(`[Expo Push] Driver 30s follow-up error for ${orderId}:`, err?.message || err);
          }
        }, 30_000 - elapsedMs));
      }

      timers.push(setTimeout(async () => {
        if (offerTime && driverOfferTimers.get(orderId)?.offerTime !== offerTime) return;
        try {
          const fresh = await verifyStillActiveOffer();
          if (!fresh) return;
          clearDriverOfferTimers(orderId);
          console.log(`[Driver Timeout] 60s expired for order ${orderId} (candidate ${driverId}); rotating on server.`);
          await rotateOrQueueOfferServer(orderId, {
            reason: 'timeout',
            declinedDriverId: driverId,
            expectedOfferTime: offerTime || fresh.assignmentOfferTime
          });
        } catch (err: any) {
          console.warn(`[Driver Timeout] Rotation error for ${orderId}:`, err?.message || err);
        }
      }, Math.max(1000, 61_000 - elapsedMs)));
    } else {
      // 2-Minute HQ Offer: follow-up rings at 30s, 60s (+ peer escalation), and 90s; auto-rotate at 121s (or 60s if no peer)
      if (30_000 - elapsedMs > 1000) {
        timers.push(setTimeout(async () => {
          if (offerTime && driverOfferTimers.get(orderId)?.offerTime !== offerTime) return;
          try {
            const fresh = await verifyStillActiveOffer();
            if (!fresh) return;
            console.log(`[Expo Push] Sending 30s follow-up ring (#1) for HQ offer ${orderId} (candidate ${driverId}).`);
            await dispatchDriverOfferNotification(orderId, driverId, fresh, undefined, {
              isFollowUp: true,
              followUpNumber: 1,
              elapsedOffsetSeconds: 30
            });
          } catch (err: any) {
            console.warn(`[Expo Push] HQ 30s follow-up error for ${orderId}:`, err?.message || err);
          }
        }, 30_000 - elapsedMs));
      }

      if (60_000 - elapsedMs > 1000) {
        timers.push(setTimeout(async () => {
          if (offerTime && driverOfferTimers.get(orderId)?.offerTime !== offerTime) return;
          try {
            const fresh = await verifyStillActiveOffer();
            if (!fresh) return;
            const escalation = await processHqOfferOneMinuteEscalation(orderId, fresh);
            if (escalation.shouldTimeoutNow) {
              clearDriverOfferTimers(orderId);
              console.log(`[Driver HQ Timeout] Cut to 60s (no reachable peer) for order ${orderId}; rotating on server.`);
              await rotateOrQueueOfferServer(orderId, {
                reason: 'timeout',
                declinedDriverId: driverId,
                expectedOfferTime: offerTime || fresh.assignmentOfferTime
              });
              return;
            }
            if (offerTime && driverOfferTimers.get(orderId)?.offerTime !== offerTime) return;
            console.log(`[Expo Push] Sending 60s follow-up ring (#2) for HQ offer ${orderId} (candidate ${driverId}).`);
            await dispatchDriverOfferNotification(orderId, driverId, fresh, undefined, {
              isFollowUp: true,
              followUpNumber: 2,
              elapsedOffsetSeconds: 60
            });
          } catch (err: any) {
            console.warn(`[Expo Push] HQ 60s follow-up/escalation error for ${orderId}:`, err?.message || err);
          }
        }, 60_000 - elapsedMs));
      }

      if (90_000 - elapsedMs > 1000) {
        timers.push(setTimeout(async () => {
          if (offerTime && driverOfferTimers.get(orderId)?.offerTime !== offerTime) return;
          try {
            const fresh = await verifyStillActiveOffer();
            if (!fresh) return;
            if (
              Boolean(fresh.assignmentHqReminderCheckedNoPeer) ||
              Number(fresh.assignmentOfferDurationSeconds || 120) <= 60
            ) {
              return;
            }
            console.log(`[Expo Push] Sending 90s follow-up ring (#3) for HQ offer ${orderId} (candidate ${driverId}).`);
            await dispatchDriverOfferNotification(orderId, driverId, fresh, undefined, {
              isFollowUp: true,
              followUpNumber: 3,
              elapsedOffsetSeconds: 90
            });
          } catch (err: any) {
            console.warn(`[Expo Push] HQ 90s follow-up error for ${orderId}:`, err?.message || err);
          }
        }, 90_000 - elapsedMs));
      }

      timers.push(setTimeout(async () => {
        if (offerTime && driverOfferTimers.get(orderId)?.offerTime !== offerTime) return;
        try {
          const fresh = await verifyStillActiveOffer();
          if (!fresh) return;
          clearDriverOfferTimers(orderId);
          console.log(`[Driver HQ Timeout] 120s expired for order ${orderId} (candidate ${driverId}); rotating on server.`);
          await rotateOrQueueOfferServer(orderId, {
            reason: 'timeout',
            declinedDriverId: driverId,
            expectedOfferTime: offerTime || fresh.assignmentOfferTime
          });
        } catch (err: any) {
          console.warn(`[Driver HQ Timeout] Rotation error for ${orderId}:`, err?.message || err);
        }
      }, Math.max(1000, 121_000 - elapsedMs)));
    }

    driverOfferTimers.set(orderId, { offerTime, timers });
  }

  async function dispatchDriverOfferNotification(
    orderId: string,
    driverId: string,
    existingOrder?: any,
    existingRestaurant?: any,
    options?: { isFollowUp?: boolean; followUpNumber?: number; elapsedOffsetSeconds?: number }
  ) {
    if (!db || !orderId || !driverId) {
      return { success: false, statusCode: 400, error: "orderId and driverId are required" };
    }
    const order = existingOrder || (await db.collection('orders').doc(orderId).get()).data();
    if (!order) {
      return { success: false, statusCode: 404, error: "Order not found" };
    }
    const restaurant = existingRestaurant || (
      order.restaurantId ? ((await db.collection('restaurants').doc(order.restaurantId).get()).data() || {}) : {}
    );

    const driverLocSnap = await db.collection('driver_locations').doc(driverId).get();
    const driverLoc = driverLocSnap.exists ? driverLocSnap.data() || {} : {};
    const driverSnap = await db.collection('users').doc(driverId).get();
    const driver = driverSnap.exists ? driverSnap.data() || {} : {};
    const driverEmailLower = String(driverLoc.driverEmail || driver.email || order.assignmentCandidateEmail || '').trim().toLowerCase();
    const restIdLower = String(order.restaurantId || '').trim().toLowerCase();
    const restNameLower = String(restaurant.name || order.restaurantName || '').trim().toLowerCase();
    const isCraveOrder = restIdLower === 'the-crave' || restNameLower === 'the crave';
    if (!isCraveOrder && driverEmailLower === '236lack@gmail.com') {
      return {
        success: false,
        statusCode: 200,
        skipped: true,
        reason: "Owner account 236lack@gmail.com only receives delivery offers from The Crave"
      };
    }

    // Target the exact phone currently broadcasting GPS via driver_locations.activePushToken or driver_live route
    const locationTriggeredToken =
      driverLoc.status !== 'offline' && isValidExpoPushToken(driverLoc.activePushToken)
        ? driverLoc.activePushToken.trim()
        : '';
    let driverTokens: string[] = locationTriggeredToken ? [locationTriggeredToken] : [];
    if (driverTokens.length === 0 && driverLoc.status !== 'offline') {
      const liveRouteTokens = await readPushRouteTokens(buildPushRouteDocId('driver_live', driverId));
      if (liveRouteTokens.length > 0) {
        driverTokens = liveRouteTokens;
      } else if (driverLoc.status === 'online') {
        driverTokens = await collectUserExpoTokens(driverId, driverEmailLower);
      }
    }

    const hqId = String(order.assignmentCandidateHqId || driver.driverHqId || driverLoc.hqId || '').trim();
    let hqTokens: string[] = [];
    let hqDocData: any = null;
    if (hqId) {
      try {
        const hqSnap = await db.collection('driver_hqs').doc(hqId).get();
        if (hqSnap.exists) hqDocData = hqSnap.data() || {};
      } catch {}
      hqTokens = await collectUserExpoTokens(
        hqDocData?.adminUid,
        hqDocData?.adminEmail || order.assignmentCandidateHqEmail || driver.driverHqEmail
      );
    }

    const rawTtlSeconds = Number(order.assignmentOfferDurationSeconds || (hqId ? 120 : 60));
    const isHqOffer = Boolean(hqId) && rawTtlSeconds > 60 && !order.assignmentHqReminderCheckedNoPeer;

    if (!options?.isFollowUp) {
      scheduleDriverOfferFollowUpsAndTimeout(orderId, driverId, order, { isHqOffer });
    }

    if (driverTokens.length === 0 && hqTokens.length === 0) {
      return {
        success: false,
        statusCode: 404,
        error: "No push token is registered for the selected driver or HQ"
      };
    }

    const shortId = orderId.slice(-6).toUpperCase();
    const restaurantLabel = order.restaurantName || restaurant.name || 'a restaurant';
    const isBreakdownRescueOffer = Boolean(
      order.handoffType === 'mechanical_breakdown' && order.handoffStatus === 'searching'
    );
    const statusPhrase = order.status === 'preparing' ? 'is being prepared and needs a driver' : 'is ready for collection';
    const candidateDisplayName =
      order.assignmentCandidateName ||
      (driver.firstName ? `${driver.firstName} ${driver.lastName || ''}`.trim() : '') ||
      driverLoc.driverName ||
      driverEmailLower ||
      'Fleet Driver';
    const pickupAddress = isBreakdownRescueOffer
      ? (order.handoffPickupLocation?.address || 'Roadside Breakdown Spot')
      : (restaurant.address || order.pickupAddress || '');
    const dropoffAddress = order.location?.address || order.deliveryAddress || '';
    const ttlSeconds = Math.max(15, rawTtlSeconds - Math.floor(options?.elapsedOffsetSeconds || 0));
    const isFollowUp = Boolean(options?.isFollowUp);
    const followUpNumber = Number(options?.followUpNumber || 1);
    const reminderPrefix = isFollowUp ? `[Ring #${followUpNumber + 1}] ` : '';
    const stuckDriverLabel = order.handoffFromDriverName || 'Breakdown Driver';

    let driverPushResult: any = { success: true, skipped: true };
    if (driverTokens.length > 0) {
      const driverPath = `/driver?orderId=${encodeURIComponent(orderId)}`;
      driverPushResult = await sendExpoPushNotification({
        to: driverTokens,
        title: isBreakdownRescueOffer
          ? (isFollowUp ? `🛟 REMINDER: Rescue Pickup (#${followUpNumber + 1})` : "🛟 Roadside Rescue Pickup Request")
          : (isFollowUp ? `🛵 REMINDER: Delivery Offer (#${followUpNumber + 1})` : "🛵 New Delivery Offer"),
        body: isBreakdownRescueOffer
          ? `${reminderPrefix}${stuckDriverLabel} broke down near ${pickupAddress}. Pick up Order #${shortId} and deliver to earn the delivery fee.`
          : `${reminderPrefix}A nearby order from ${restaurantLabel} ${statusPhrase}. Tap Accept or Reject for Order #${shortId}.`,
        sound: "driver_offer_ring.wav",
        channelId: "driver_offer_ring",
        priority: "high",
        categoryId: "DRIVER_OFFER",
        _contentAvailable: true,
        interruptionLevel: "time-sensitive",
        ttl: ttlSeconds,
        data: {
          type: 'DRIVER_OFFER',
          orderId,
          restaurantId: order.restaurantId,
          restaurantName: restaurantLabel,
          actorType: 'driver',
          candidateId: driverId,
          candidateName: candidateDisplayName,
          hqId: hqId || undefined,
          pickupAddress,
          dropoffAddress,
          handoffType: isBreakdownRescueOffer ? 'mechanical_breakdown' : undefined,
          ringtone: 'driver_offer_ring.wav',
          ...(isFollowUp ? { isFollowUp: true, followUpNumber } : {}),
          path: driverPath,
          url: driverPath,
          fullUrl: `https://thecrave.co.za${driverPath}`
        }
      });
    }

    let hqPushResult: any = { success: true, skipped: true };
    if (hqTokens.length > 0) {
      const hqPath = `/driver-hq?orderId=${encodeURIComponent(orderId)}`;
      hqPushResult = await sendExpoPushNotification({
        to: hqTokens,
        title: isBreakdownRescueOffer
          ? (isFollowUp ? `🛟 REMINDER: HQ Rescue Pickup (#${followUpNumber + 1})` : "🛟 HQ Roadside Rescue Request (2 Min)")
          : (isFollowUp ? `🏢 REMINDER: HQ Delivery Request (#${followUpNumber + 1})` : "🏢 HQ Delivery Request (2 Min)"),
        body: isBreakdownRescueOffer
          ? `${reminderPrefix}Rescue needed for Order #${shortId} (${stuckDriverLabel} broke down near ${pickupAddress}) matched ${candidateDisplayName}.`
          : `${reminderPrefix}Order #${shortId} from ${restaurantLabel} matched ${candidateDisplayName}. Tap Accept or Reject from HQ.`,
        sound: "driver_offer_ring.wav",
        channelId: "driver_offer_ring",
        priority: "high",
        categoryId: "DRIVER_OFFER",
        _contentAvailable: true,
        interruptionLevel: "time-sensitive",
        ttl: ttlSeconds,
        data: {
          type: 'DRIVER_HQ_OFFER',
          orderId,
          restaurantId: order.restaurantId,
          restaurantName: restaurantLabel,
          actorType: 'hq',
          hqId,
          candidateId: driverId,
          candidateName: candidateDisplayName,
          pickupAddress,
          dropoffAddress,
          handoffType: isBreakdownRescueOffer ? 'mechanical_breakdown' : undefined,
          ringtone: 'driver_offer_ring.wav',
          ...(isFollowUp ? { isFollowUp: true, followUpNumber } : {}),
          path: hqPath,
          url: hqPath,
          fullUrl: `https://thecrave.co.za${hqPath}`
        }
      });
    }

    const anySuccess = Boolean(driverPushResult?.success || hqPushResult?.success || driverPushResult?.fcmCredentialsMissing || hqPushResult?.fcmCredentialsMissing);
    return {
      success: anySuccess,
      statusCode: anySuccess ? 200 : 502,
      orderId,
      driverId,
      hqId: hqId || undefined,
      driverPushResult,
      hqPushResult
    };
  }

  const serverIsValidCoords = (lat: any, lng: any): boolean =>
    typeof lat === 'number' &&
    typeof lng === 'number' &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    (lat !== 0 || lng !== 0);

  const serverHaversineKm = (a: { lat: number; lng: number }, b: { lat: number; lng: number }): number => {
    const R = 6371;
    const dLat = ((b.lat - a.lat) * Math.PI) / 180;
    const dLng = ((b.lng - a.lng) * Math.PI) / 180;
    const sinLat = Math.sin(dLat / 2);
    const sinLng = Math.sin(dLng / 2);
    const h = sinLat * sinLat + Math.cos((a.lat * Math.PI) / 180) * Math.cos((b.lat * Math.PI) / 180) * sinLng * sinLng;
    return 2 * R * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
  };

  const serverBearingDeg = (start: { lat: number; lng: number }, dest: { lat: number; lng: number }): number => {
    const lat1 = (start.lat * Math.PI) / 180;
    const lat2 = (dest.lat * Math.PI) / 180;
    const dLng = ((dest.lng - start.lng) * Math.PI) / 180;
    const y = Math.sin(dLng) * Math.cos(lat2);
    const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLng);
    return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
  };

  const serverBearingDiffDeg = (b1: number, b2: number): number => {
    let diff = Math.abs(b1 - b2) % 360;
    if (diff > 180) diff = 360 - diff;
    return diff;
  };

  const serverNormalizeVehicle = (v: unknown): 'bicycle' | 'scooter' | 'motorcycle' | 'car' => {
    const s = typeof v === 'string' ? v.trim().toLowerCase() : '';
    if (s === 'bicycle' || s === 'bike') return 'bicycle';
    if (s === 'scooter') return 'scooter';
    if (s === 'car' || s === 'sedan' || s === 'suv' || s === 'bakki' || s === 'bakkie' || s === 'van') return 'car';
    return 'motorcycle';
  };

  const SERVER_MAX_RUN_CAR = 4;
  const SERVER_MAX_RUN_TWO_WHEELER = 3;
  const SERVER_MAX_RUN_BICYCLE = 2;
  const SERVER_STACK_CONE_DEG = 45;
  const SERVER_STACK_BYPASS_CONE_DEG = 85;
  const SERVER_STACK_OSRM_DETOUR_KM = 2.5;
  const SERVER_STACK_DETOUR_MINUTES = 7;
  const SERVER_STACK_FAST_BYPASS_MINUTES = 5;
  const SERVER_STACK_STORE_GAP_KM = 1.0;
  const SERVER_STACK_READY_GAP_MS = 5 * 60_000;

  const serverGetMaxOrdersForVehicle = (vehicleType: unknown): number => {
    const v = serverNormalizeVehicle(vehicleType);
    if (v === 'car') return SERVER_MAX_RUN_CAR;
    if (v === 'bicycle') return SERVER_MAX_RUN_BICYCLE;
    return SERVER_MAX_RUN_TWO_WHEELER;
  };

  const serverOrderOriginLoc = (o: any, fallback?: { lat: number; lng: number }): { lat: number; lng: number } | null => {
    if (o?.pickupLocation && serverIsValidCoords(o.pickupLocation.lat, o.pickupLocation.lng)) {
      return { lat: Number(o.pickupLocation.lat), lng: Number(o.pickupLocation.lng) };
    }
    if (fallback && serverIsValidCoords(fallback.lat, fallback.lng)) {
      return fallback;
    }
    return null;
  };

  const serverOrderReadyTimestampMs = (o: any, nowMs = Date.now()): number | null => {
    if (o?.status === 'ready_for_collection') return nowMs;
    if (o?.estimatedReadyAt) {
      const parsed = Date.parse(o.estimatedReadyAt);
      if (Number.isFinite(parsed)) return parsed;
    }
    return null;
  };

  async function serverFetchOsrmMultiLegKm(
    waypoints: Array<{ lat: number; lng: number }>
  ): Promise<{ distanceKm: number; durationSeconds: number; usedOsrm: boolean }> {
    const clean = waypoints.filter((p) => serverIsValidCoords(p?.lat, p?.lng));
    if (clean.length < 2) return { distanceKm: 0, durationSeconds: 0, usedOsrm: false };

    let haversineTotal = 0;
    for (let i = 0; i < clean.length - 1; i++) {
      haversineTotal += serverHaversineKm(clean[i], clean[i + 1]);
    }
    const fallbackKm = Math.round(haversineTotal * 1.3 * 100) / 100;
    const fallbackDur = Math.round((fallbackKm / 30) * 3600);

    try {
      const coords = clean.map((p) => `${p.lng},${p.lat}`).join(';');
      const resp = await fetch(
        `https://router.project-osrm.org/route/v1/driving/${coords}?overview=false`,
        { signal: AbortSignal.timeout(2500) }
      );
      if (resp.ok) {
        const json = await resp.json();
        const route = json?.routes?.[0];
        if (json?.code === 'Ok' && route && typeof route.distance === 'number' && Number.isFinite(route.distance)) {
          return {
            distanceKm: Math.round((route.distance / 1000) * 100) / 100,
            durationSeconds: typeof route.duration === 'number' && Number.isFinite(route.duration) ? Math.round(route.duration) : fallbackDur,
            usedOsrm: true
          };
        }
      }
    } catch {}

    return { distanceKm: fallbackKm, durationSeconds: fallbackDur, usedOsrm: false };
  }

  async function serverFetchOsrmDurationMatrix(
    points: Array<{ lat: number; lng: number }>
  ): Promise<number[][]> {
    const n = points.length;
    const buildFallback = () =>
      points.map((a, i) =>
        points.map((b, j) => {
          if (i === j) return 0;
          const distKm = serverHaversineKm(a, b) * 1.3;
          return Math.round((distKm / 30) * 3600);
        })
      );

    if (n < 2) return [[0]];

    try {
      const coords = points.map((p) => `${p.lng},${p.lat}`).join(';');
      const resp = await fetch(
        `https://router.project-osrm.org/table/v1/driving/${coords}?annotations=duration`,
        { signal: AbortSignal.timeout(2500) }
      );
      if (resp.ok) {
        const json = await resp.json();
        if (json?.code === 'Ok' && Array.isArray(json.durations) && json.durations.length === n) {
          const fallback = buildFallback();
          return json.durations.map((row: any[], i: number) =>
            Array.isArray(row) && row.length === n
              ? row.map((val, j) => (typeof val === 'number' && Number.isFinite(val) ? val : fallback[i][j]))
              : fallback[i]
          );
        }
      }
    } catch {}

    return buildFallback();
  }

  type ServerStopCandidate = {
    id: string;
    kind: 'pickup' | 'dropoff';
    lat: number;
    lng: number;
    pickupKey?: string;
    batchId?: string | null;
    batchStopOrder?: number | null;
  };

  async function serverOptimizeStopsByOsrmDuration(
    startPos: { lat: number; lng: number },
    pickupStops: ServerStopCandidate[],
    dropoffStops: ServerStopCandidate[]
  ): Promise<{ orderedStops: ServerStopCandidate[]; orderedPoints: Array<{ lat: number; lng: number }> }> {
    const allStops = [...pickupStops, ...dropoffStops];
    if (allStops.length === 0) {
      return { orderedStops: [], orderedPoints: [startPos] };
    }

    const durations = await serverFetchOsrmDurationMatrix([
      startPos,
      ...allStops.map((s) => ({ lat: s.lat, lng: s.lng }))
    ]);
    const pickupKeySet = new Set(pickupStops.map((p) => p.pickupKey || p.id));

    const isUnlocked = (cand: ServerStopCandidate, visitedIndices: Set<number>): boolean => {
      if (cand.kind === 'dropoff' && cand.pickupKey && pickupKeySet.has(cand.pickupKey)) {
        const pIdx = allStops.findIndex((s) => s.kind === 'pickup' && (s.pickupKey || s.id) === cand.pickupKey);
        if (pIdx >= 0 && !visitedIndices.has(pIdx)) return false;
      }
      if (cand.kind === 'dropoff' && cand.batchId && typeof cand.batchStopOrder === 'number') {
        const blocked = allStops.some(
          (other, otherIdx) =>
            other.kind === 'dropoff' &&
            other.batchId === cand.batchId &&
            typeof other.batchStopOrder === 'number' &&
            other.batchStopOrder < cand.batchStopOrder! &&
            !visitedIndices.has(otherIdx)
        );
        if (blocked) return false;
      }
      return true;
    };

    if (allStops.length <= 7) {
      let bestCost = Infinity;
      let bestPath: number[] = [];
      const visited = new Set<number>();
      const path: number[] = [];

      const search = (prevIdx: number, accCost: number) => {
        if (accCost >= bestCost) return;
        if (path.length === allStops.length) {
          bestCost = accCost;
          bestPath = [...path];
          return;
        }
        for (let i = 0; i < allStops.length; i++) {
          if (visited.has(i) || !isUnlocked(allStops[i], visited)) continue;
          visited.add(i);
          path.push(i);
          search(i + 1, accCost + (durations[prevIdx]?.[i + 1] ?? 0));
          path.pop();
          visited.delete(i);
        }
      };

      search(0, 0);

      if (bestPath.length === allStops.length) {
        const orderedStops = bestPath.map((i) => allStops[i]);
        return {
          orderedStops,
          orderedPoints: [startPos, ...orderedStops.map((s) => ({ lat: s.lat, lng: s.lng }))]
        };
      }
    }

    const visited = new Set<number>();
    const orderedStops: ServerStopCandidate[] = [];
    let prevIdx = 0;
    while (visited.size < allStops.length) {
      let bestIdx = -1;
      let bestLeg = Infinity;
      for (let i = 0; i < allStops.length; i++) {
        if (visited.has(i) || !isUnlocked(allStops[i], visited)) continue;
        const d = durations[prevIdx]?.[i + 1] ?? Infinity;
        if (d < bestLeg) {
          bestLeg = d;
          bestIdx = i;
        }
      }
      if (bestIdx === -1) break;
      visited.add(bestIdx);
      orderedStops.push(allStops[bestIdx]);
      prevIdx = bestIdx + 1;
    }

    return {
      orderedStops,
      orderedPoints: [startPos, ...orderedStops.map((s) => ({ lat: s.lat, lng: s.lng }))]
    };
  }

  async function serverEvaluateMultiRestaurantStackOsrmFit(
    startPos: { lat: number; lng: number },
    existingOrders: any[],
    incomingOrders: any[],
    incomingRestaurantLoc: { lat: number; lng: number }
  ): Promise<{ valid: boolean; detourKm: number; detourMinutes: number; maxBearingSpreadDeg: number; orderedOrderIds?: string[] }> {
    const allOrders = [...existingOrders, ...incomingOrders];
    if (allOrders.length < 2) {
      return { valid: true, detourKm: 0, detourMinutes: 0, maxBearingSpreadDeg: 0 };
    }

    const bearings: number[] = [];
    for (const o of allOrders) {
      if (!o?.location || !serverIsValidCoords(o.location.lat, o.location.lng)) {
        return { valid: false, detourKm: 99, detourMinutes: 99, maxBearingSpreadDeg: 180 };
      }
      const origin = serverOrderOriginLoc(o, incomingRestaurantLoc) || startPos;
      bearings.push(serverBearingDeg(origin, { lat: Number(o.location.lat), lng: Number(o.location.lng) }));
    }

    let maxSpread = 0;
    for (let i = 0; i < bearings.length; i++) {
      for (let j = i + 1; j < bearings.length; j++) {
        const diff = serverBearingDiffDeg(bearings[i], bearings[j]);
        if (diff > maxSpread) maxSpread = diff;
      }
    }
    if (maxSpread > SERVER_STACK_BYPASS_CONE_DEG) {
      return { valid: false, detourKm: 0, detourMinutes: 0, maxBearingSpreadDeg: Math.round(maxSpread) };
    }

    const pickupCandidates: ServerStopCandidate[] = [];
    const seenKeys = new Set<string>();
    const orderPickupKeys = new Map<string, string>();
    for (const o of allOrders) {
      const pLoc = o.status === 'out_for_delivery' ? null : serverOrderOriginLoc(o, incomingRestaurantLoc);
      if (!pLoc) continue;
      const key = `${pLoc.lat.toFixed(4)},${pLoc.lng.toFixed(4)}`;
      orderPickupKeys.set(o.id, key);
      if (!seenKeys.has(key)) {
        seenKeys.add(key);
        pickupCandidates.push({
          id: `pickup-${key}`,
          kind: 'pickup',
          lat: pLoc.lat,
          lng: pLoc.lng,
          pickupKey: key
        });
      }
    }

    const dropoffCandidates: ServerStopCandidate[] = allOrders.map((o) => ({
      id: o.id,
      kind: 'dropoff',
      lat: Number(o.location.lat),
      lng: Number(o.location.lng),
      pickupKey: orderPickupKeys.get(o.id),
      batchId: o.batchId || null,
      batchStopOrder: typeof o.batchStopOrder === 'number' ? o.batchStopOrder : null
    }));

    const optimized = await serverOptimizeStopsByOsrmDuration(startPos, pickupCandidates, dropoffCandidates);
    const orderedOrderIds = optimized.orderedStops.filter((s) => s.kind === 'dropoff').map((s) => s.id);

    const [combinedRoute, ...baselines] = await Promise.all([
      serverFetchOsrmMultiLegKm(optimized.orderedPoints),
      ...allOrders.map((o) => {
        const pLoc = o.status === 'out_for_delivery' ? null : serverOrderOriginLoc(o, incomingRestaurantLoc);
        const drop = { lat: Number(o.location.lat), lng: Number(o.location.lng) };
        return serverFetchOsrmMultiLegKm(pLoc ? [startPos, pLoc, drop] : [startPos, drop]);
      })
    ]);

    const longestDirectKm = Math.max(0, ...baselines.map((b) => b.distanceKm));
    const longestDirectSec = Math.max(0, ...baselines.map((b) => b.durationSeconds));
    const detourKm = Math.max(0, Number((combinedRoute.distanceKm - longestDirectKm).toFixed(2)));
    const detourMinutes = Math.max(0, Number(((combinedRoute.durationSeconds - longestDirectSec) / 60).toFixed(1)));

    if (detourKm > SERVER_STACK_OSRM_DETOUR_KM) {
      return { valid: false, detourKm, detourMinutes, maxBearingSpreadDeg: Math.round(maxSpread), orderedOrderIds };
    }

    const maxAllowedMinutes =
      maxSpread <= SERVER_STACK_CONE_DEG ? SERVER_STACK_DETOUR_MINUTES : SERVER_STACK_FAST_BYPASS_MINUTES;
    if (detourMinutes > maxAllowedMinutes) {
      return { valid: false, detourKm, detourMinutes, maxBearingSpreadDeg: Math.round(maxSpread), orderedOrderIds };
    }

    return { valid: true, detourKm, detourMinutes, maxBearingSpreadDeg: Math.round(maxSpread), orderedOrderIds };
  }

  async function tryPrePairCrossRestaurantOrdersServer(
    anchorOrder: any,
    anchorRestaurant: any
  ): Promise<any> {
    if (!db || !anchorOrder?.id) return anchorOrder;
    try {
      if (
        anchorOrder.driverId ||
        anchorOrder.batchId ||
        anchorOrder.stackRunId ||
        anchorOrder.isCollection ||
        anchorOrder.orderType === 'collection' ||
        (anchorOrder.status !== 'preparing' && anchorOrder.status !== 'ready_for_collection') ||
        anchorRestaurant?.isBatchingDisabled
      ) {
        return anchorOrder;
      }

      const anchorRestLoc = serverOrderOriginLoc(
        anchorOrder,
        serverIsValidCoords(anchorRestaurant?.lat, anchorRestaurant?.lng)
          ? { lat: Number(anchorRestaurant.lat), lng: Number(anchorRestaurant.lng) }
          : undefined
      );
      if (!anchorRestLoc || !anchorOrder.location || !serverIsValidCoords(anchorOrder.location.lat, anchorOrder.location.lng)) {
        return anchorOrder;
      }

      const nowMs = Date.now();
      const anchorReadyMs = serverOrderReadyTimestampMs(anchorOrder, nowMs);
      if (anchorReadyMs === null) return anchorOrder;

      const snap = await db.collection('orders').where('status', 'in', ['preparing', 'ready_for_collection']).get();
      const candidates = snap.docs
        .map((d: any) => ({ id: d.id, ...(d.data() || {}) }))
        .filter((o: any) => {
          if (!o?.id || o.id === anchorOrder.id) return false;
          if (o.restaurantId === anchorOrder.restaurantId) return false;
          if (o.isCollection || o.orderType === 'collection') return false;
          if (o.driverId || o.batchId || o.stackRunId) return false;
          if (['offered', 'accepted', 'awaiting_prep_time'].includes(o.assignmentStatus || '')) return false;
          if (!o.location || !serverIsValidCoords(o.location.lat, o.location.lng)) return false;

          const cRestLoc = serverOrderOriginLoc(o);
          if (!cRestLoc) return false;
          if (serverHaversineKm(anchorRestLoc, cRestLoc) > SERVER_STACK_STORE_GAP_KM) return false;

          const cReadyMs = serverOrderReadyTimestampMs(o, nowMs);
          if (cReadyMs === null || Math.abs(cReadyMs - anchorReadyMs) > SERVER_STACK_READY_GAP_MS) {
            return false;
          }

          const aBear = serverBearingDeg(anchorRestLoc, { lat: Number(anchorOrder.location.lat), lng: Number(anchorOrder.location.lng) });
          const cBear = serverBearingDeg(cRestLoc, { lat: Number(o.location.lat), lng: Number(o.location.lng) });
          return serverBearingDiffDeg(aBear, cBear) <= SERVER_STACK_BYPASS_CONE_DEG;
        });

      if (candidates.length === 0) return anchorOrder;

      const matchedPartners: Array<{ order: any; detourKm: number; detourMinutes: number; spreadDeg: number }> = [];
      for (const cand of candidates) {
        if (matchedPartners.length >= 2) break;
        let cRest: any = {};
        if (cand.restaurantId) {
          try {
            const cSnap = await db.collection('restaurants').doc(cand.restaurantId).get();
            if (cSnap.exists) cRest = cSnap.data() || {};
          } catch {}
        }
        if (cRest.isBatchingDisabled) continue;
        const cRoster = Array.isArray(cRest.inHouseDrivers) ? cRest.inHouseDrivers : [];
        if (cRoster.length > 0 && cRoster.every((ih: any) => serverNormalizeVehicle(ih.vehicleType) !== 'bicycle')) {
          continue; // Uses dedicated in-house drivers
        }

        const fit = await serverEvaluateMultiRestaurantStackOsrmFit(
          anchorRestLoc,
          [anchorOrder, ...matchedPartners.map((m) => m.order)],
          [cand],
          serverOrderOriginLoc(cand, anchorRestLoc) || anchorRestLoc
        );
        if (fit.valid) {
          matchedPartners.push({ order: cand, detourKm: fit.detourKm, detourMinutes: fit.detourMinutes, spreadDeg: fit.maxBearingSpreadDeg });
        }
      }

      if (matchedPartners.length === 0) return anchorOrder;

      const stackRunId = `stack_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      const lastFit = matchedPartners[matchedPartners.length - 1];
      const sharedStackFields = {
        stackRunId,
        is_batched: true,
        stackedFromMultiRestaurant: true,
        stackDetourKm: lastFit.detourKm,
        stackDetourMinutes: lastFit.detourMinutes,
        stackBearingSpreadDeg: lastFit.spreadDeg
      };

      await db.collection('orders').doc(anchorOrder.id).update({
        ...sharedStackFields,
        isFirstInBatch: true,
        batchAddedOrder: false
      });
      await Promise.allSettled(
        matchedPartners.map((p) =>
          db.collection('orders').doc(p.order.id).update({
            ...sharedStackFields,
            isFirstInBatch: false,
            batchAddedOrder: true
          })
        )
      );

      return {
        ...anchorOrder,
        ...sharedStackFields,
        isFirstInBatch: true,
        batchAddedOrder: false
      };
    } catch (err: any) {
      console.warn('[Server Cross-Store Pre-Pairing] Non-fatal:', err?.message || err);
      return anchorOrder;
    }
  }

  async function rotateOrQueueOfferServer(
    orderId: string,
    options: { reason: 'declined' | 'queue_new' | 'timeout'; declinedDriverId?: string; expectedOfferTime?: string }
  ): Promise<{
    nextDriverId: string | null;
    nextDriverName: string | null;
    noDriversAvailable: boolean;
    notifiedNext: boolean;
  }> {
    if (!db || !orderId) {
      return { nextDriverId: null, nextDriverName: null, noDriversAvailable: true, notifiedNext: false };
    }
    if (serverOfferRotationInFlight.has(orderId)) {
      return { nextDriverId: null, nextDriverName: null, noDriversAvailable: false, notifiedNext: false };
    }
    serverOfferRotationInFlight.add(orderId);
    try {

    const orderRef = db.collection('orders').doc(orderId);
    const orderSnap = await orderRef.get();
    if (!orderSnap.exists) {
      clearDriverOfferTimers(orderId);
      return { nextDriverId: null, nextDriverName: null, noDriversAvailable: true, notifiedNext: false };
    }
    const freshOrder = { id: orderSnap.id, ...(orderSnap.data() || {}) } as any;
    const isBreakdownRescueOffer = Boolean(
      freshOrder.status === 'out_for_delivery' &&
      freshOrder.handoffType === 'mechanical_breakdown' &&
      freshOrder.handoffStatus === 'searching'
    );

    if (!isBreakdownRescueOffer && (freshOrder.driverId || (freshOrder.status !== 'preparing' && freshOrder.status !== 'ready_for_collection'))) {
      clearDriverOfferTimers(orderId);
      return { nextDriverId: null, nextDriverName: null, noDriversAvailable: false, notifiedNext: false };
    }
    if (options.reason === 'declined' || options.reason === 'timeout') {
      if (freshOrder.assignmentStatus !== 'offered') {
        clearDriverOfferTimers(orderId);
        return { nextDriverId: null, nextDriverName: null, noDriversAvailable: false, notifiedNext: false };
      }
      if (options.expectedOfferTime && freshOrder.assignmentOfferTime && options.expectedOfferTime !== freshOrder.assignmentOfferTime) {
        return { nextDriverId: null, nextDriverName: null, noDriversAvailable: false, notifiedNext: false };
      }
    }

    clearDriverOfferTimers(orderId);

    const currentCandidateId = options.declinedDriverId || freshOrder.assignmentCandidateId || '';
    const declinedSet = new Set<string>(
      Array.isArray(freshOrder.declinedDriverIds) ? freshOrder.declinedDriverIds : []
    );
    if (isBreakdownRescueOffer && freshOrder.handoffFromDriverId) {
      declinedSet.add(String(freshOrder.handoffFromDriverId));
    }
    if (options.reason === 'declined' && currentCandidateId) {
      declinedSet.add(currentCandidateId);
    }
    const declinedDriverIds = Array.from(declinedSet);

    let restaurant: any = {};
    if (freshOrder.restaurantId) {
      try {
        const restSnap = await db.collection('restaurants').doc(freshOrder.restaurantId).get();
        if (restSnap.exists) restaurant = { id: restSnap.id, ...(restSnap.data() || {}) };
      } catch {}
    }

    const activeOrder =
      options.reason === 'queue_new' && !isBreakdownRescueOffer
        ? await tryPrePairCrossRestaurantOrdersServer(freshOrder, restaurant)
        : freshOrder;

    const restId = restaurant.id || freshOrder.restaurantId || '';
    const restIdLower = String(restId).trim().toLowerCase();
    const restNameLower = String(restaurant.name || freshOrder.restaurantName || '').trim().toLowerCase();
    const isCraveTestOrder = restIdLower === 'the-crave' || restNameLower === 'the crave';
    const isEmergencyCarsOnly = Boolean(restaurant.weatherEmergencyCarsOnly);

    const breakdownPickupValid =
      isBreakdownRescueOffer &&
      freshOrder.handoffPickupLocation &&
      serverIsValidCoords(freshOrder.handoffPickupLocation.lat, freshOrder.handoffPickupLocation.lng);

    const restaurantLoc = breakdownPickupValid
      ? {
          lat: Number(freshOrder.handoffPickupLocation.lat),
          lng: Number(freshOrder.handoffPickupLocation.lng),
          address: freshOrder.handoffPickupLocation.address || 'Breakdown Spot'
        }
      : (freshOrder.pickupLocation && serverIsValidCoords(freshOrder.pickupLocation.lat, freshOrder.pickupLocation.lng)
        ? freshOrder.pickupLocation
        : {
            lat: Number(restaurant.lat || freshOrder.location?.lat || 0),
            lng: Number(restaurant.lng || freshOrder.location?.lng || 0)
          });

    const dropoffLoc = freshOrder.location && serverIsValidCoords(freshOrder.location.lat, freshOrder.location.lng)
      ? { lat: Number(freshOrder.location.lat), lng: Number(freshOrder.location.lng) }
      : restaurantLoc;

    let deliveryDistanceKm = typeof freshOrder.osmDistance === 'number' && Number.isFinite(freshOrder.osmDistance) && freshOrder.osmDistance > 0
      ? freshOrder.osmDistance
      : (serverIsValidCoords(restaurantLoc.lat, restaurantLoc.lng) && serverIsValidCoords(dropoffLoc.lat, dropoffLoc.lng)
        ? serverHaversineKm(restaurantLoc, dropoffLoc)
        : 0);
    const isShortDelivery = deliveryDistanceKm <= 3;

    const handoffGroupOrderIds: string[] = [orderId];
    if (isBreakdownRescueOffer && activeOrder.handoffGroupId) {
      try {
        const gSnap = await db.collection('orders').where('handoffGroupId', '==', activeOrder.handoffGroupId).get();
        gSnap.forEach((d: any) => {
          const data = d.data() || {};
          if (d.id !== orderId && data.status === 'out_for_delivery' && data.handoffStatus === 'searching') {
            handoffGroupOrderIds.push(d.id);
          }
        });
      } catch {}
    } else if (!isBreakdownRescueOffer && activeOrder.stackRunId) {
      try {
        const sSnap = await db.collection('orders').where('stackRunId', '==', activeOrder.stackRunId).get();
        sSnap.forEach((d: any) => {
          const data = d.data() || {};
          if (d.id !== orderId && !data.driverId && data.status !== 'cancelled' && data.status !== 'delivered') {
            handoffGroupOrderIds.push(d.id);
          }
        });
      } catch {}
    }

    const syncOrderFieldsAcrossGroup = async (payload: Record<string, any>) => {
      await orderRef.update(payload);
      const siblingIds = handoffGroupOrderIds.filter((id) => id !== orderId);
      if (siblingIds.length > 0) {
        await Promise.allSettled(siblingIds.map((id) => db.collection('orders').doc(id).update(payload)));
      }
    };

    const driversSnap = await db.collection('driver_locations').where('status', '==', 'online').get();
    const onlineDrivers = driversSnap.docs.map((d: any) => ({ driverId: d.id, ...(d.data() || {}) }));

    const inHouseRoster = Array.isArray(restaurant.inHouseDrivers) ? restaurant.inHouseDrivers : [];
    const hasInHouse = inHouseRoster.length > 0;
    const onlyInHouseBicycles = hasInHouse && inHouseRoster.every((ih: any) => serverNormalizeVehicle(ih.vehicleType) === 'bicycle');
    const isRestInHouseDoc = (d: any) => {
      const dId = String(d.driverId || '');
      return Boolean(
        (d.inHouseRestaurantId && restId && d.inHouseRestaurantId === restId) ||
        (restId && dId.startsWith(`inhouse_${restId}_`))
      );
    };
    const isOtherRestInHouseDoc = (d: any) => {
      const dId = String(d.driverId || '');
      return Boolean(
        (d.inHouseRestaurantId && restId && d.inHouseRestaurantId !== restId) ||
        (dId.startsWith('inhouse_') && restId && !dId.startsWith(`inhouse_${restId}_`))
      );
    };
    const isMarkedInHouse = (d: any) => Boolean(d.isInHouseDriver || d.inHouseRestaurantId || String(d.driverId || '').startsWith('inhouse_'));
    const hasOnlineRestInHouse = hasInHouse && onlineDrivers.some(isRestInHouseDoc);
    const routeToPlatformDrivers = !hasInHouse || !hasOnlineRestInHouse || (!isShortDelivery && onlyInHouseBicycles);

    const activeOrdersSnap = await db
      .collection('orders')
      .where('status', 'in', ['preparing', 'ready_for_collection', 'out_for_delivery'])
      .get();
    const activeOrders = activeOrdersSnap.docs
      .map((d: any) => ({ id: d.id, ...(d.data() || {}) }))
      .filter((o: any) =>
        !o.isCollection &&
        o.orderType !== 'collection' &&
        !(o.handoffType === 'mechanical_breakdown' && o.handoffStatus === 'searching')
      );

    let incomingRunOrderCount = 1;
    let isFourOrderBatch = false;
    if (activeOrder.batchId || activeOrder.stackRunId) {
      try {
        const groupField = activeOrder.batchId ? 'batchId' : 'stackRunId';
        const groupValue = activeOrder.batchId || activeOrder.stackRunId;
        const batchSnap = await db.collection('orders').where(groupField, '==', groupValue).get();
        const activeCount = batchSnap.docs.filter((d: any) => {
          const data = d.data() || {};
          return data.status !== 'cancelled' && data.status !== 'delivered';
        }).length;
        if (activeCount > 1) incomingRunOrderCount = activeCount;
        if (activeCount >= 4) isFourOrderBatch = true;
      } catch {}
    }
    const isOrderAlreadyBatched = Boolean(
      activeOrder.batchId ||
      activeOrder.stackRunId ||
      activeOrder.is_batched === true ||
      incomingRunOrderCount > 1
    );

    const driverProfiles: Record<string, any> = {};
    type ServerCandidate = {
      driverId: string;
      driverName: string;
      driverEmail?: string;
      driverPhone?: string;
      hqId?: string;
      hqName?: string;
      hqEmail?: string;
      vehicleType: 'bicycle' | 'scooter' | 'motorcycle' | 'car';
      lat: number;
      lng: number;
      distance: number;
      durationSeconds: number;
      inHouseDriverId?: string;
      isInHouse: boolean;
      isBusyDelivering?: boolean;
    };

    const hydratePool = async (pool: ServerCandidate[]) => {
      for (const c of pool) {
        if (!c.driverId.startsWith('inhouse_') && !driverProfiles[c.driverId]) {
          try {
            const uDoc = await db.collection('users').doc(c.driverId).get();
            if (uDoc.exists) driverProfiles[c.driverId] = uDoc.data() || {};
          } catch {}
        }
        const prof = driverProfiles[c.driverId] || {};
        const resolvedEmail = String(c.driverEmail || prof.email || '').trim().toLowerCase();
        if (resolvedEmail && !c.driverEmail) c.driverEmail = resolvedEmail;

        const matchedInHouse = inHouseRoster.find((ih: any) =>
          ih.id === c.driverId ||
          (c.inHouseDriverId && ih.id === c.inHouseDriverId) ||
          (resolvedEmail && typeof ih.email === 'string' && ih.email.toLowerCase() === resolvedEmail)
        );
        if (matchedInHouse || prof.role === 'in_house_driver') c.isInHouse = true;
        if (prof.firstName && (!c.driverName || c.driverName === 'Courier' || c.driverName === 'Platform Driver')) {
          c.driverName = `${prof.firstName} ${prof.lastName || ''}`.trim();
        }
        if (!c.driverPhone && (prof.phone || matchedInHouse?.phone)) c.driverPhone = prof.phone || matchedInHouse?.phone;
        if (!c.hqId && prof.driverHqId) c.hqId = prof.driverHqId;
        if (!c.hqName && prof.driverHqName) c.hqName = prof.driverHqName;
        if (!c.hqEmail && prof.driverHqEmail) c.hqEmail = prof.driverHqEmail;
        if (matchedInHouse?.vehicleType) c.vehicleType = serverNormalizeVehicle(matchedInHouse.vehicleType);
        else if (prof.vehicleType) c.vehicleType = serverNormalizeVehicle(prof.vehicleType);
      }
    };

    const incomingGroupOrders: any[] = activeOrder.stackRunId
      ? activeOrders.filter((o: any) => o.stackRunId === activeOrder.stackRunId && o.status !== 'cancelled' && o.status !== 'delivered')
      : activeOrder.batchId
        ? activeOrders.filter((o: any) => o.batchId === activeOrder.batchId && o.status !== 'cancelled' && o.status !== 'delivered')
        : [activeOrder];
    if (!incomingGroupOrders.some((o: any) => o.id === activeOrder.id)) {
      incomingGroupOrders.unshift(activeOrder);
    }

    const filterEligible = async (pool: ServerCandidate[]): Promise<ServerCandidate[]> => {
      const results: ServerCandidate[] = [];
      const nowMs = Date.now();
      for (const d of pool) {
        if (declinedSet.has(d.driverId)) continue;
        const emailLower = String(d.driverEmail || driverProfiles[d.driverId]?.email || '').toLowerCase();
        if (!isCraveTestOrder && emailLower === '236lack@gmail.com') continue;
        if (routeToPlatformDrivers && d.isInHouse) continue;

        const dProfile = driverProfiles[d.driverId] || {};
        if (dProfile.isDriverHq || dProfile.driverHqSuspended) continue;

        if (isEmergencyCarsOnly) {
          if (d.vehicleType !== 'car') continue;
        } else if (!isShortDelivery && d.vehicleType === 'bicycle') {
          continue;
        }

        const activeDeliveries = activeOrders.filter((o: any) =>
          o.driverId === d.driverId || (emailLower && String(o.driverEmail || '').toLowerCase() === emailLower)
        );
        const maxForVehicle = serverGetMaxOrdersForVehicle(d.vehicleType);
        if (activeDeliveries.length + incomingRunOrderCount > maxForVehicle) continue;

        d.isBusyDelivering = activeDeliveries.length > 0;

        if (activeDeliveries.length > 0) {
          if (d.distance > SERVER_STACK_STORE_GAP_KM) continue;

          // Cold-food freshness guard: if driver already carries food out for delivery, incoming food must be ready within 5 min
          const driverAlreadyHasHotFood = activeDeliveries.some((o: any) => o.status === 'out_for_delivery');
          if (driverAlreadyHasHotFood) {
            const unreadyTooFar = incomingGroupOrders.some((inc: any) => {
              if (inc.status === 'ready_for_collection') return false;
              const readyMs = serverOrderReadyTimestampMs(inc, nowMs);
              return readyMs === null || readyMs - nowMs > SERVER_STACK_READY_GAP_MS;
            });
            if (unreadyTooFar) continue;
          }

          const stackFit = await serverEvaluateMultiRestaurantStackOsrmFit(
            { lat: d.lat, lng: d.lng },
            activeDeliveries,
            incomingGroupOrders,
            restaurantLoc
          );
          if (!stackFit.valid) continue;
          results.push(d);
        } else if (d.vehicleType === 'car') {
          const op1 = Boolean(dProfile.prefOption1);
          const op2 = Boolean(dProfile.prefOption2);
          const op3 = Boolean(dProfile.prefOption3);
          const orderSubtotal = Array.isArray(activeOrder.items)
            ? activeOrder.items.reduce((sum: number, item: any) => sum + Number(item.price || 0) * Number(item.quantity || 1), 0)
            : 0;
          if (op1) results.push(d);
          else if (op2) {
            if (orderSubtotal >= 150 || isOrderAlreadyBatched) results.push(d);
          } else if (op3) {
            // Option 3 receives single-store batches AND pre-paired multi-restaurant stacks
            if (isOrderAlreadyBatched) results.push(d);
          } else {
            results.push(d);
          }
        } else {
          results.push(d);
        }
      }
      return results;
    };

    const nearbyPool: ServerCandidate[] = [];
    for (const d of onlineDrivers) {
      const dId = String(d.driverId || '');
      if (!dId || declinedSet.has(dId)) continue;
      if (!isCraveTestOrder && String(d.driverEmail || '').toLowerCase() === '236lack@gmail.com') continue;
      if (isOtherRestInHouseDoc(d)) continue;
      const dIsInHouse = isMarkedInHouse(d);
      if (routeToPlatformDrivers && dIsInHouse) continue;
      if (!serverIsValidCoords(d.lat, d.lng) || d.trackingActive === false) continue;

      const dist = serverHaversineKm(restaurantLoc, { lat: Number(d.lat), lng: Number(d.lng) });
      if (dist <= 5) {
        nearbyPool.push({
          driverId: dId,
          driverName: d.driverName || 'Courier',
          driverEmail: typeof d.driverEmail === 'string' ? d.driverEmail.toLowerCase() : undefined,
          driverPhone: typeof d.driverPhone === 'string' ? d.driverPhone : undefined,
          hqId: typeof d.hqId === 'string' ? d.hqId : undefined,
          hqName: typeof d.hqName === 'string' ? d.hqName : undefined,
          hqEmail: typeof d.hqEmail === 'string' ? d.hqEmail : undefined,
          vehicleType: serverNormalizeVehicle(d.vehicleType),
          lat: Number(d.lat),
          lng: Number(d.lng),
          distance: dist,
          durationSeconds: (dist / 30) * 3600,
          inHouseDriverId: typeof d.inHouseDriverId === 'string' ? d.inHouseDriverId : undefined,
          isInHouse: dIsInHouse
        });
      }
    }

    await hydratePool(nearbyPool);
    let eligibleCandidates = await filterEligible(nearbyPool);

    // Mid-range 5–8km idle pool if nearby candidates are busy
    if (eligibleCandidates.length > 0 && eligibleCandidates.every((c) => c.isBusyDelivering)) {
      const seen = new Set(nearbyPool.map((c) => c.driverId));
      const midPool: ServerCandidate[] = [];
      for (const d of onlineDrivers) {
        const dId = String(d.driverId || '');
        if (!dId || seen.has(dId) || declinedSet.has(dId)) continue;
        if (!isCraveTestOrder && String(d.driverEmail || '').toLowerCase() === '236lack@gmail.com') continue;
        if (isOtherRestInHouseDoc(d)) continue;
        const dIsInHouse = isMarkedInHouse(d);
        if (routeToPlatformDrivers && dIsInHouse) continue;
        if (!serverIsValidCoords(d.lat, d.lng) || d.trackingActive === false) continue;
        const dist = serverHaversineKm(restaurantLoc, { lat: Number(d.lat), lng: Number(d.lng) });
        if (dist > 5 && dist <= 8) {
          midPool.push({
            driverId: dId,
            driverName: d.driverName || 'Courier',
            driverEmail: typeof d.driverEmail === 'string' ? d.driverEmail.toLowerCase() : undefined,
            driverPhone: typeof d.driverPhone === 'string' ? d.driverPhone : undefined,
            hqId: typeof d.hqId === 'string' ? d.hqId : undefined,
            hqName: typeof d.hqName === 'string' ? d.hqName : undefined,
            hqEmail: typeof d.hqEmail === 'string' ? d.hqEmail : undefined,
            vehicleType: serverNormalizeVehicle(d.vehicleType),
            lat: Number(d.lat),
            lng: Number(d.lng),
            distance: dist,
            durationSeconds: (dist / 30) * 3600,
            inHouseDriverId: typeof d.inHouseDriverId === 'string' ? d.inHouseDriverId : undefined,
            isInHouse: dIsInHouse
          });
        }
      }
      if (midPool.length > 0) {
        await hydratePool(midPool);
        const midEligible = (await filterEligible(midPool)).filter((c) => !c.isBusyDelivering && c.durationSeconds <= 600);
        if (midEligible.length > 0) eligibleCandidates = [...eligibleCandidates, ...midEligible];
      }
    }

    // Extended 25km platform pool if still empty
    if (routeToPlatformDrivers && eligibleCandidates.length === 0) {
      const seen = new Set(nearbyPool.map((c) => c.driverId));
      const extPool: ServerCandidate[] = [];
      for (const d of onlineDrivers) {
        const dId = String(d.driverId || '');
        if (!dId || seen.has(dId) || declinedSet.has(dId)) continue;
        if (isOtherRestInHouseDoc(d) || isMarkedInHouse(d)) continue;
        if (!dId.startsWith('inhouse_') && !driverProfiles[dId]) {
          try {
            const uDoc = await db.collection('users').doc(dId).get();
            if (uDoc.exists) driverProfiles[dId] = uDoc.data() || {};
          } catch {}
        }
        const prof = driverProfiles[dId] || {};
        if (prof.role && prof.role !== 'driver') continue;
        if (!isCraveTestOrder && String(d.driverEmail || prof.email || '').toLowerCase() === '236lack@gmail.com') continue;

        const lat = serverIsValidCoords(d.lat, d.lng) ? Number(d.lat) : (serverIsValidCoords(prof.location?.lat, prof.location?.lng) ? Number(prof.location.lat) : 0);
        const lng = serverIsValidCoords(d.lat, d.lng) ? Number(d.lng) : (serverIsValidCoords(prof.location?.lat, prof.location?.lng) ? Number(prof.location.lng) : 0);
        const hasCoords = serverIsValidCoords(lat, lng);
        const dist = hasCoords ? serverHaversineKm(restaurantLoc, { lat, lng }) : 25;
        if (hasCoords && dist > 25) continue;

        extPool.push({
          driverId: dId,
          driverName: d.driverName || (prof.firstName ? `${prof.firstName} ${prof.lastName || ''}`.trim() : 'Platform Driver'),
          driverEmail: String(d.driverEmail || prof.email || '').toLowerCase() || undefined,
          driverPhone: typeof (d.driverPhone || prof.phone) === 'string' ? String(d.driverPhone || prof.phone) : undefined,
          hqId: typeof (prof.driverHqId || d.hqId) === 'string' ? String(prof.driverHqId || d.hqId) : undefined,
          hqName: typeof (prof.driverHqName || d.hqName) === 'string' ? String(prof.driverHqName || d.hqName) : undefined,
          hqEmail: typeof (prof.driverHqEmail || d.hqEmail) === 'string' ? String(prof.driverHqEmail || d.hqEmail) : undefined,
          vehicleType: serverNormalizeVehicle(prof.vehicleType || d.vehicleType),
          lat,
          lng,
          distance: dist,
          durationSeconds: (dist / 30) * 3600,
          isInHouse: false
        });
      }
      if (extPool.length > 0) {
        await hydratePool(extPool);
        eligibleCandidates = await filterEligible(extPool);
      }
    }

    const hasIdleWithinTen = eligibleCandidates.some((c) => !c.isBusyDelivering && c.durationSeconds <= 600);
    eligibleCandidates.sort((a, b) => {
      if (hasIdleWithinTen) {
        const aIdle = !a.isBusyDelivering && a.durationSeconds <= 600;
        const bIdle = !b.isBusyDelivering && b.durationSeconds <= 600;
        if (aIdle !== bIdle) return aIdle ? -1 : 1;
        if (Boolean(a.isBusyDelivering) !== Boolean(b.isBusyDelivering)) return a.isBusyDelivering ? 1 : -1;
      }
      if (isFourOrderBatch) {
        const aCar = a.vehicleType === 'car';
        const bCar = b.vehicleType === 'car';
        if (aCar !== bCar) return aCar ? -1 : 1;
      }
      return a.distance - b.distance;
    });

    const otherCandidates = eligibleCandidates.filter((c) => c.driverId !== currentCandidateId);
    const currentStillEligible = options.reason === 'timeout'
      ? eligibleCandidates.find((c) => c.driverId === currentCandidateId)
      : undefined;

    if (otherCandidates.length > 0) {
      const prevQueue = Array.isArray(activeOrder.candidateDriversQueue) ? activeOrder.candidateDriversQueue : [];
      const prevIdx = Number(activeOrder.candidateDriversIndex ?? 0);
      const laterQueuedIds = new Set(prevQueue.slice(prevIdx + 1));
      const prioritizedOthers = [
        ...otherCandidates.filter((c) => laterQueuedIds.has(c.driverId)),
        ...otherCandidates.filter((c) => !laterQueuedIds.has(c.driverId))
      ];
      const reordered = currentStillEligible
        ? [...prioritizedOthers, currentStillEligible]
        : prioritizedOthers;
      const nextCandidate = reordered[0];
      const offerDurationSeconds = nextCandidate.hqId ? 120 : 60;
      const offerUpdates: Record<string, any> = {
        assignmentCandidateId: nextCandidate.driverId,
        assignmentCandidateEmail: nextCandidate.driverEmail || null,
        assignmentCandidateName: nextCandidate.driverName || null,
        assignmentCandidatePhone: nextCandidate.driverPhone || null,
        assignmentCandidateVehicleType: nextCandidate.vehicleType || null,
        assignmentCandidateHqId: nextCandidate.hqId || null,
        assignmentCandidateHqName: nextCandidate.hqName || null,
        assignmentCandidateHqEmail: nextCandidate.hqEmail || null,
        assignmentCandidateDistanceKm: Number(nextCandidate.distance.toFixed(2)),
        assignmentOfferDurationSeconds: offerDurationSeconds,
        assignmentHqReminderSent: false,
        assignmentHqReminderSentAt: null,
        assignmentHqReminderTargetDriverId: null,
        assignmentHqReminderTargetDriverName: null,
        assignmentHqReminderCheckedNoPeer: false,
        assignmentAcceptedByHq: false,
        assignmentStatus: 'offered',
        assignmentOfferTime: new Date().toISOString(),
        candidateDriversQueue: reordered.map((c) => c.driverId),
        candidateDriversIndex: 0,
        declinedDriverIds,
        assignmentRetryCount: 0,
        ...(routeToPlatformDrivers ? { dispatchedToPlatformDriver: true, driverType: 'platform_fleet' } : {})
      };
      await syncOrderFieldsAcrossGroup(offerUpdates);
      const pushRes = await dispatchDriverOfferNotification(orderId, nextCandidate.driverId, { ...activeOrder, ...offerUpdates }, restaurant);
      return {
        nextDriverId: nextCandidate.driverId,
        nextDriverName: nextCandidate.driverName || null,
        noDriversAvailable: false,
        notifiedNext: Boolean(pushRes.success)
      };
    }

    if (currentStillEligible) {
      const offerDurationSeconds = currentStillEligible.hqId ? 120 : 60;
      const retryUpdates: Record<string, any> = {
        assignmentCandidateId: currentStillEligible.driverId,
        assignmentCandidateEmail: currentStillEligible.driverEmail || null,
        assignmentCandidateName: currentStillEligible.driverName || null,
        assignmentCandidatePhone: currentStillEligible.driverPhone || null,
        assignmentCandidateVehicleType: currentStillEligible.vehicleType || null,
        assignmentCandidateHqId: currentStillEligible.hqId || null,
        assignmentCandidateHqName: currentStillEligible.hqName || null,
        assignmentCandidateHqEmail: currentStillEligible.hqEmail || null,
        assignmentCandidateDistanceKm: Number(currentStillEligible.distance.toFixed(2)),
        assignmentOfferDurationSeconds: offerDurationSeconds,
        assignmentHqReminderSent: false,
        assignmentHqReminderSentAt: null,
        assignmentHqReminderTargetDriverId: null,
        assignmentHqReminderTargetDriverName: null,
        assignmentHqReminderCheckedNoPeer: false,
        assignmentAcceptedByHq: false,
        assignmentStatus: 'offered',
        assignmentOfferTime: new Date().toISOString(),
        candidateDriversQueue: [currentStillEligible.driverId],
        candidateDriversIndex: 0,
        declinedDriverIds,
        assignmentRetryCount: (activeOrder.assignmentRetryCount || 0) + 1,
        ...(routeToPlatformDrivers ? { dispatchedToPlatformDriver: true, driverType: 'platform_fleet' } : {})
      };
      await syncOrderFieldsAcrossGroup(retryUpdates);
      const pushRes = await dispatchDriverOfferNotification(orderId, currentStillEligible.driverId, { ...activeOrder, ...retryUpdates }, restaurant);
      return {
        nextDriverId: currentStillEligible.driverId,
        nextDriverName: currentStillEligible.driverName || null,
        noDriversAvailable: false,
        notifiedNext: Boolean(pushRes.success)
      };
    }

    clearDriverOfferTimers(orderId);
    await syncOrderFieldsAcrossGroup({
      assignmentCandidateId: null,
      assignmentCandidateEmail: null,
      assignmentCandidateName: null,
      assignmentCandidatePhone: null,
      assignmentCandidateVehicleType: null,
      assignmentCandidateHqId: null,
      assignmentCandidateHqName: null,
      assignmentCandidateHqEmail: null,
      assignmentCandidateDistanceKm: null,
      assignmentOfferDurationSeconds: null,
      assignmentHqReminderSent: false,
      assignmentHqReminderSentAt: null,
      assignmentHqReminderTargetDriverId: null,
      assignmentHqReminderTargetDriverName: null,
      assignmentHqReminderCheckedNoPeer: false,
      assignmentAcceptedByHq: false,
      assignmentStatus: 'no_drivers_available',
      candidateDriversQueue: [],
      candidateDriversIndex: 0,
      declinedDriverIds,
      assignmentRetryCount: 0
    });

    if (isBreakdownRescueOffer) {
      await dispatchBreakdownNoDriverAdminAlert(handoffGroupOrderIds, {
        driverId: String(freshOrder.handoffFromDriverId || freshOrder.driverId || ''),
        driverName: String(freshOrder.handoffFromDriverName || freshOrder.driverName || 'Driver'),
        driverPhone: String(freshOrder.handoffFromDriverPhone || freshOrder.driverPhone || 'No phone'),
        driverEmail: String(freshOrder.handoffFromDriverEmail || freshOrder.driverEmail || 'No email'),
        groupKey: String(freshOrder.handoffGroupId || orderId),
        address: freshOrder.handoffPickupLocation?.address || 'Breakdown Spot'
      });
    }

    return { nextDriverId: null, nextDriverName: null, noDriversAvailable: true, notifiedNext: false };
    } finally {
      serverOfferRotationInFlight.delete(orderId);
    }
  }

  async function dispatchBreakdownNoDriverAdminAlert(
    orderIds: string[],
    info: {
      driverId: string;
      driverName: string;
      driverPhone: string;
      driverEmail: string;
      groupKey: string;
      address?: string;
    }
  ) {
    if (!db || !info.driverId || !info.groupKey) return;
    const nowMs = Date.now();
    const prevSent = breakdownNoDriverAlertSentAtMs.get(info.groupKey) || 0;
    if (prevSent > 0 && nowMs - prevSent < 3 * 60_000) {
      return;
    }
    breakdownNoDriverAlertSentAtMs.set(info.groupKey, nowMs);

    try {
      const adminTokens = await collectAdminPushTokens();
      if (adminTokens.length === 0) return;

      const shortIds = orderIds.map((id) => `#${String(id).slice(-6).toUpperCase()}`).join(', ');
      const driverInfoPath = `/admin?tab=drivers&driverId=${encodeURIComponent(info.driverId)}`;

      await sendExpoPushNotification({
        to: adminTokens,
        title: `🚨 BREAKDOWN: NO RESCUE DRIVER NEARBY`,
        body: `${info.driverName} (${info.driverPhone || 'No phone'} • ${info.driverEmail || 'No email'}) needs rescue pickup for ${shortIds}${info.address ? ` near ${info.address}` : ''}. System keeps searching automatically.`,
        sound: 'default',
        channelId: 'admin_alerts',
        priority: 'high',
        _contentAvailable: true,
        interruptionLevel: 'time-sensitive',
        data: {
          type: 'DRIVER_BREAKDOWN_NO_DRIVER',
          driverId: info.driverId,
          driverName: info.driverName,
          driverPhone: info.driverPhone,
          driverEmail: info.driverEmail,
          orderId: orderIds[0] || '',
          orderIds,
          path: driverInfoPath,
          url: driverInfoPath,
          fullUrl: `https://thecrave.co.za${driverInfoPath}`,
        },
      });
    } catch (err: any) {
      console.warn('[Breakdown Admin Alert] Failed:', err?.message || err);
    }
  }

  const SERVER_DRIVER_DISPATCH_BUFFER_SECONDS = 300; // 5 minutes before food is ready

  async function findBestServerDriverEtaSeconds(freshOrder: any): Promise<number | null> {
    if (!db || !freshOrder) return null;
    let restaurant: any = {};
    if (freshOrder.restaurantId) {
      try {
        const restSnap = await db.collection('restaurants').doc(freshOrder.restaurantId).get();
        if (restSnap.exists) restaurant = { id: restSnap.id, ...(restSnap.data() || {}) };
      } catch {}
    }

    const restId = restaurant.id || freshOrder.restaurantId || '';
    const restIdLower = String(restId).trim().toLowerCase();
    const restNameLower = String(restaurant.name || freshOrder.restaurantName || '').trim().toLowerCase();
    const isCraveTestOrder = restIdLower === 'the-crave' || restNameLower === 'the crave';
    const isEmergencyCarsOnly = Boolean(restaurant.weatherEmergencyCarsOnly);

    const restaurantLoc = freshOrder.pickupLocation && serverIsValidCoords(freshOrder.pickupLocation.lat, freshOrder.pickupLocation.lng)
      ? freshOrder.pickupLocation
      : {
          lat: Number(restaurant.lat || freshOrder.location?.lat || 0),
          lng: Number(restaurant.lng || freshOrder.location?.lng || 0)
        };
    const dropoffLoc = freshOrder.location && serverIsValidCoords(freshOrder.location.lat, freshOrder.location.lng)
      ? { lat: Number(freshOrder.location.lat), lng: Number(freshOrder.location.lng) }
      : restaurantLoc;

    if (!serverIsValidCoords(restaurantLoc.lat, restaurantLoc.lng)) return null;

    const deliveryDistanceKm = typeof freshOrder.osmDistance === 'number' && Number.isFinite(freshOrder.osmDistance) && freshOrder.osmDistance > 0
      ? freshOrder.osmDistance
      : (serverIsValidCoords(dropoffLoc.lat, dropoffLoc.lng) ? serverHaversineKm(restaurantLoc, dropoffLoc) : 0);
    const isShortDelivery = deliveryDistanceKm <= 3;

    const driversSnap = await db.collection('driver_locations').where('status', '==', 'online').get();
    const onlineDrivers = driversSnap.docs.map((d: any) => ({ driverId: d.id, ...(d.data() || {}) }));

    const inHouseRoster = Array.isArray(restaurant.inHouseDrivers) ? restaurant.inHouseDrivers : [];
    const hasInHouse = inHouseRoster.length > 0;
    const onlyInHouseBicycles = hasInHouse && inHouseRoster.every((ih: any) => serverNormalizeVehicle(ih.vehicleType) === 'bicycle');
    const isRestInHouseDoc = (d: any) => {
      const dId = String(d.driverId || '');
      return Boolean(
        (d.inHouseRestaurantId && restId && d.inHouseRestaurantId === restId) ||
        (restId && dId.startsWith(`inhouse_${restId}_`))
      );
    };
    const isOtherRestInHouseDoc = (d: any) => {
      const dId = String(d.driverId || '');
      return Boolean(
        (d.inHouseRestaurantId && restId && d.inHouseRestaurantId !== restId) ||
        (dId.startsWith('inhouse_') && restId && !dId.startsWith(`inhouse_${restId}_`))
      );
    };
    const isMarkedInHouse = (d: any) => Boolean(d.isInHouseDriver || d.inHouseRestaurantId || String(d.driverId || '').startsWith('inhouse_'));
    const hasOnlineRestInHouse = hasInHouse && onlineDrivers.some(isRestInHouseDoc);
    const routeToPlatformDrivers = !hasInHouse || !hasOnlineRestInHouse || (!isShortDelivery && onlyInHouseBicycles);

    const activeOrdersSnap = await db
      .collection('orders')
      .where('status', 'in', ['preparing', 'ready_for_collection', 'out_for_delivery'])
      .get();
    const activeOrders = activeOrdersSnap.docs
      .map((d: any) => ({ id: d.id, ...(d.data() || {}) }))
      .filter((o: any) =>
        !o.isCollection &&
        o.orderType !== 'collection' &&
        !(o.handoffType === 'mechanical_breakdown' && o.handoffStatus === 'searching')
      );

    const incomingGroupOrders: any[] = freshOrder.stackRunId
      ? activeOrders.filter((o: any) => o.stackRunId === freshOrder.stackRunId && o.status !== 'cancelled' && o.status !== 'delivered')
      : freshOrder.batchId
        ? activeOrders.filter((o: any) => o.batchId === freshOrder.batchId && o.status !== 'cancelled' && o.status !== 'delivered')
        : [freshOrder];
    if (freshOrder.id && !incomingGroupOrders.some((o: any) => o.id === freshOrder.id)) {
      incomingGroupOrders.unshift(freshOrder);
    }
    const incomingRunOrderCount = Math.max(1, incomingGroupOrders.length);
    const isOrderAlreadyBatched = Boolean(
      freshOrder.batchId ||
      freshOrder.stackRunId ||
      freshOrder.is_batched === true ||
      incomingRunOrderCount > 1
    );

    const declinedSet = new Set<string>(Array.isArray(freshOrder.declinedDriverIds) ? freshOrder.declinedDriverIds : []);
    const eligible: Array<{ lat: number; lng: number; distance: number; durationSeconds: number; isBusy: boolean }> = [];
    const nowMs = Date.now();

    for (const d of onlineDrivers) {
      const dId = String(d.driverId || '');
      if (!dId || declinedSet.has(dId)) continue;
      if (isOtherRestInHouseDoc(d)) continue;
      const dIsInHouse = isMarkedInHouse(d);
      if (routeToPlatformDrivers && dIsInHouse) continue;
      if (!serverIsValidCoords(d.lat, d.lng) || d.trackingActive === false) continue;

      let prof: any = {};
      if (!dId.startsWith('inhouse_')) {
        try {
          const uDoc = await db.collection('users').doc(dId).get();
          if (uDoc.exists) prof = uDoc.data() || {};
        } catch {}
      }
      if (prof.isDriverHq || prof.driverHqSuspended) continue;
      const emailLower = String(d.driverEmail || prof.email || '').trim().toLowerCase();
      if (!isCraveTestOrder && emailLower === '236lack@gmail.com') continue;

      const vehicleType = serverNormalizeVehicle(prof.vehicleType || d.vehicleType);
      if (isEmergencyCarsOnly && vehicleType !== 'car') continue;
      if (!isEmergencyCarsOnly && !isShortDelivery && vehicleType === 'bicycle') continue;

      const dist = serverHaversineKm(restaurantLoc, { lat: Number(d.lat), lng: Number(d.lng) });
      if (dist > 25) continue;

      const activeDeliveries = activeOrders.filter((o: any) =>
        o.driverId === dId || (emailLower && String(o.driverEmail || '').toLowerCase() === emailLower)
      );
      const maxForVehicle = serverGetMaxOrdersForVehicle(vehicleType);
      if (activeDeliveries.length + incomingRunOrderCount > maxForVehicle) continue;

      if (activeDeliveries.length > 0) {
        if (dist > SERVER_STACK_STORE_GAP_KM) continue;
        const driverAlreadyHasHotFood = activeDeliveries.some((o: any) => o.status === 'out_for_delivery');
        if (driverAlreadyHasHotFood) {
          const unreadyTooFar = incomingGroupOrders.some((inc: any) => {
            if (inc.status === 'ready_for_collection') return false;
            const readyMs = serverOrderReadyTimestampMs(inc, nowMs);
            return readyMs === null || readyMs - nowMs > SERVER_STACK_READY_GAP_MS;
          });
          if (unreadyTooFar) continue;
        }
        const stackFit = await serverEvaluateMultiRestaurantStackOsrmFit(
          { lat: Number(d.lat), lng: Number(d.lng) },
          activeDeliveries,
          incomingGroupOrders,
          restaurantLoc
        );
        if (!stackFit.valid) continue;
      } else if (vehicleType === 'car') {
        const op1 = Boolean(prof.prefOption1);
        const op2 = Boolean(prof.prefOption2);
        const op3 = Boolean(prof.prefOption3);
        const orderSubtotal = Array.isArray(freshOrder.items)
          ? freshOrder.items.reduce((sum: number, item: any) => sum + Number(item.price || 0) * Number(item.quantity || 1), 0)
          : 0;
        if (!op1 && op2 && orderSubtotal < 150 && !isOrderAlreadyBatched) continue;
        if (!op1 && !op2 && op3 && !isOrderAlreadyBatched) continue;
      }

      eligible.push({
        lat: Number(d.lat),
        lng: Number(d.lng),
        distance: dist,
        durationSeconds: Math.max(60, Math.round((dist / 30) * 3600)),
        isBusy: activeDeliveries.length > 0
      });
    }

    if (eligible.length === 0) return null;

    eligible.sort((a, b) => {
      if (a.isBusy !== b.isBusy) return a.isBusy ? 1 : -1;
      return a.distance - b.distance;
    });

    const best = eligible[0];
    let bestEtaSeconds = best.durationSeconds;
    try {
      const osrmRes = await fetch(
        `https://router.project-osrm.org/route/v1/driving/${best.lng},${best.lat};${restaurantLoc.lng},${restaurantLoc.lat}?overview=false`,
        { signal: AbortSignal.timeout(2500) }
      );
      if (osrmRes.ok) {
        const osrmJson = await osrmRes.json();
        const dur = osrmJson?.routes?.[0]?.duration;
        if (typeof dur === 'number' && Number.isFinite(dur) && dur > 0) {
          bestEtaSeconds = Math.max(60, Math.round(dur));
        }
      }
    } catch {}

    return bestEtaSeconds;
  }

  async function evaluateScheduledPrepOrderServer(orderId: string): Promise<{ dispatchedImmediately: boolean }> {
    if (!db || !orderId) return { dispatchedImmediately: false };
    const orderRef = db.collection('orders').doc(orderId);
    const snap = await orderRef.get();
    if (!snap.exists) return { dispatchedImmediately: false };

    const freshOrder = { id: snap.id, ...(snap.data() || {}) } as any;
    if (
      freshOrder.isCollection ||
      freshOrder.orderType === 'collection' ||
      freshOrder.driverId ||
      freshOrder.assignmentStatus === 'offered' ||
      freshOrder.assignmentStatus === 'accepted' ||
      (freshOrder.status !== 'preparing' && freshOrder.status !== 'ready_for_collection')
    ) {
      return { dispatchedImmediately: false };
    }

    if (freshOrder.status === 'ready_for_collection' || !freshOrder.estimatedReadyAt) {
      await rotateOrQueueOfferServer(orderId, { reason: 'queue_new' });
      return { dispatchedImmediately: true };
    }

    const readyMs = Date.parse(freshOrder.estimatedReadyAt);
    if (!Number.isFinite(readyMs)) {
      await rotateOrQueueOfferServer(orderId, { reason: 'queue_new' });
      return { dispatchedImmediately: true };
    }

    const bestDriverEtaSeconds = await findBestServerDriverEtaSeconds(freshOrder);
    const remainingSeconds = Math.max(0, (readyMs - Date.now()) / 1000);
    const leadWindowSeconds = bestDriverEtaSeconds !== null ? bestDriverEtaSeconds + SERVER_DRIVER_DISPATCH_BUFFER_SECONDS : null;

    if (leadWindowSeconds === null || remainingSeconds <= leadWindowSeconds) {
      await rotateOrQueueOfferServer(orderId, { reason: 'queue_new' });
      return { dispatchedImmediately: true };
    }

    const scheduledDispatchAt = new Date(readyMs - leadWindowSeconds * 1000).toISOString();
    const schedulePayload = {
      assignmentStatus: 'scheduled_prep',
      scheduledDispatchAt,
      lastEstimatedDriverEtaSeconds: bestDriverEtaSeconds
    };

    if (freshOrder.batchId) {
      const batchSnap = await db.collection('orders').where('batchId', '==', freshOrder.batchId).get();
      for (const bDoc of batchSnap.docs) {
        const bd = bDoc.data() || {};
        if (bd.status !== 'cancelled' && bd.status !== 'delivered' && !bd.driverId) {
          await db.collection('orders').doc(bDoc.id).update(schedulePayload);
        }
      }
    } else {
      await orderRef.update(schedulePayload);
    }

    return { dispatchedImmediately: false };
  }

  app.post("/api/notify-driver-offer", async (req: express.Request, res: express.Response) => {
    const orderId = typeof req.body?.orderId === 'string' ? req.body.orderId.trim() : '';
    const driverId = typeof req.body?.driverId === 'string' ? req.body.driverId.trim() : '';
    if (!orderId || !driverId) return res.status(400).json({ success: false, error: "orderId and driverId are required" });
    if (!db) return res.status(503).json({ success: false, error: "Push database is unavailable" });
    const idToken = extractFirebaseIdToken(req);
    if (!idToken) return res.status(401).json({ success: false, error: "Firebase sign-in is required" });

    try {
      const decoded = await verifyFirebaseToken(idToken);
      const orderSnap = await db.collection('orders').doc(orderId).get();
      if (!orderSnap.exists) return res.status(404).json({ success: false, error: "Order not found" });
      const order = orderSnap.data() || {};
      if (order.assignmentStatus !== 'offered' || order.assignmentCandidateId !== driverId) {
        return res.status(409).json({ success: false, error: "This driver is no longer the active offer candidate" });
      }

      const callerProfileSnap = await db.collection('users').doc(decoded.uid).get();
      const callerProfile = callerProfileSnap.exists ? callerProfileSnap.data() || {} : {};
      const callerEmail = (decoded.email || '').toLowerCase();
      const restaurantSnap = await db.collection('restaurants').doc(order.restaurantId).get();
      const restaurant = restaurantSnap.exists ? restaurantSnap.data() || {} : {};
      const emailAuthorized = [restaurant.ownerEmail, restaurant.assignedEmail, restaurant.email, restaurant.createdBy]
        .some((email) => typeof email === 'string' && email.toLowerCase() === callerEmail);
      const authorizedDoc = callerEmail
        ? await db.collection('authorized_users').doc(callerEmail).get()
        : null;
      const authRestaurantId = authorizedDoc?.exists ? authorizedDoc.data()?.restaurantId : null;
      const isRestaurantAccount = callerProfile.restaurantId === order.restaurantId ||
        authRestaurantId === order.restaurantId || emailAuthorized ||
        ['admin', 'admin_senior', 'owner'].includes(callerProfile.role);
      const isDriverInOfferQueue =
        (Array.isArray(order.candidateDriversQueue) && order.candidateDriversQueue.includes(decoded.uid)) ||
        (Array.isArray(order.declinedDriverIds) && order.declinedDriverIds.includes(decoded.uid));
      const isHqAdmin = Boolean(
        order.assignmentCandidateHqId &&
        callerProfile.driverHqId === order.assignmentCandidateHqId &&
        callerProfile.isDriverHq
      );
      if (!isRestaurantAccount && !isDriverInOfferQueue && !isHqAdmin) {
        return res.status(403).json({ success: false, error: "You are not authorized to dispatch this offer" });
      }

      const dispatchOutcome = await dispatchDriverOfferNotification(orderId, driverId, order, restaurant);
      return res.status(dispatchOutcome.statusCode).json(dispatchOutcome);
    } catch (error: any) {
      console.error(`[Expo Push] Driver offer notification failed for ${orderId}:`, error?.message || error);
      const authError = typeof error?.code === 'string' && error.code.startsWith('auth/');
      return res.status(authError ? 401 : 500).json({ success: false, error: error?.message || "Failed to notify driver" });
    }
  });

  app.post("/api/driver-offer/respond", async (req: express.Request, res: express.Response) => {
    const orderId = typeof req.body?.orderId === 'string' ? req.body.orderId.trim() : '';
    const rawAction = String(req.body?.action || req.body?.actionIdentifier || '').trim().toLowerCase();
    const action = ['accept', 'accept_order', 'driver_accept', 'hq_accept'].includes(rawAction)
      ? 'accept'
      : (['reject', 'decline', 'reject_order', 'decline_order', 'driver_reject', 'hq_reject'].includes(rawAction) ? 'reject' : '');
    const requestedActor = typeof req.body?.actorType === 'string' ? req.body.actorType.trim().toLowerCase() : '';
    const rawExpoToken = typeof req.body?.expoPushToken === 'string'
      ? req.body.expoPushToken.trim()
      : (typeof req.body?.pushToken === 'string' ? req.body.pushToken.trim() : '');
    const requestedDriverId = typeof req.body?.driverId === 'string' ? req.body.driverId.trim() : '';

    if (!orderId || !action) {
      return res.status(400).json({ success: false, error: "orderId and action ('accept' | 'reject') are required" });
    }
    if (!db) {
      return res.status(503).json({ success: false, error: "Database is unavailable" });
    }

    try {
      if (orderId.startsWith('test_driver_offer_')) {
        let testAuthMethod: 'firebase_id_token' | 'expo_push_token' | null = null;
        const idToken = extractFirebaseIdToken(req);
        if (idToken) {
          try {
            await verifyFirebaseToken(idToken);
            testAuthMethod = 'firebase_id_token';
          } catch {}
        }
        if (!testAuthMethod && rawExpoToken && isValidExpoPushToken(rawExpoToken)) {
          const tokenDocSnap = await db.collection('push_tokens').doc(encodeURIComponent(rawExpoToken)).get();
          const tokenDoc = tokenDocSnap.exists ? tokenDocSnap.data() || {} : null;
          if (tokenDoc && !tokenDoc.loggedOutAt) {
            testAuthMethod = 'expo_push_token';
          }
        }
        if (!testAuthMethod) {
          return res.status(401).json({ success: false, error: "Valid Firebase token or active Expo push token required" });
        }
        return res.status(200).json({
          success: true,
          testMode: true,
          action,
          orderId,
          actorType: requestedActor === 'hq' ? 'hq' : 'driver',
          authMethod: testAuthMethod,
          message: `Test driver offer ${action === 'accept' ? 'accepted' : 'rejected'} cleanly.`
        });
      }

      const orderRef = db.collection('orders').doc(orderId);
      const orderSnap = await orderRef.get();
      if (!orderSnap.exists) {
        return res.status(404).json({ success: false, error: "Order not found" });
      }
      const order = orderSnap.data() || {};

      const candidateId = typeof order.assignmentCandidateId === 'string' ? order.assignmentCandidateId.trim() : '';
      const candidateEmailLower = typeof order.assignmentCandidateEmail === 'string' ? order.assignmentCandidateEmail.trim().toLowerCase() : '';
      const hqId = typeof order.assignmentCandidateHqId === 'string' ? order.assignmentCandidateHqId.trim() : '';
      let hqDocData: any = null;
      if (hqId) {
        try {
          const hqSnap = await db.collection('driver_hqs').doc(hqId).get();
          if (hqSnap.exists) hqDocData = hqSnap.data() || {};
        } catch {}
      }

      // Authenticate caller via strict Firebase ID token OR verified active Expo push token fallback
      let resolvedActor: 'driver' | 'hq' | null = null;
      let authMethod: 'firebase_id_token' | 'expo_push_token' | null = null;
      const idToken = extractFirebaseIdToken(req);

      if (idToken) {
        try {
          const decoded = await verifyFirebaseToken(idToken);
          const callerUid = decoded.uid;
          const callerEmail = String(decoded.email || '').trim().toLowerCase();
          const callerSnap = await db.collection('users').doc(callerUid).get();
          const callerProfile = callerSnap.exists ? callerSnap.data() || {} : {};

          const matchesDriver = Boolean(
            (candidateId && callerUid === candidateId) ||
            (candidateEmailLower && callerEmail && callerEmail === candidateEmailLower)
          );
          const matchesHq = Boolean(
            hqId && (
              (callerProfile.isDriverHq && callerProfile.driverHqId === hqId) ||
              (hqDocData?.adminUid && hqDocData.adminUid === callerUid) ||
              (hqDocData?.adminEmail && callerEmail && String(hqDocData.adminEmail).toLowerCase() === callerEmail) ||
              ['admin', 'admin_senior', 'owner'].includes(callerProfile.role)
            )
          );

          if (requestedActor === 'hq' && matchesHq) {
            resolvedActor = 'hq';
            authMethod = 'firebase_id_token';
          } else if (requestedActor === 'driver' && matchesDriver) {
            resolvedActor = 'driver';
            authMethod = 'firebase_id_token';
          } else if (!requestedActor && matchesDriver) {
            resolvedActor = 'driver';
            authMethod = 'firebase_id_token';
          } else if (!requestedActor && matchesHq) {
            resolvedActor = 'hq';
            authMethod = 'firebase_id_token';
          }
        } catch (tokenErr: any) {
          console.log(`[Driver Offer Respond] Firebase ID token failed/expired for ${orderId}; trying Expo push token fallback.`, tokenErr?.message || tokenErr);
        }
      }

      if (!resolvedActor && rawExpoToken && isValidExpoPushToken(rawExpoToken)) {
        const tokenDocSnap = await db.collection('push_tokens').doc(encodeURIComponent(rawExpoToken)).get();
        const tokenDoc = tokenDocSnap.exists ? tokenDocSnap.data() || {} : null;
        if (tokenDoc && tokenDoc.loggedOutAt) {
          return res.status(401).json({ success: false, error: "Push token has been logged out. Please sign in again." });
        }

        const driverTokens = candidateId || candidateEmailLower
          ? await collectUserExpoTokens(candidateId || undefined, candidateEmailLower || undefined)
          : [];
        const hqTokens = hqId
          ? await collectUserExpoTokens(
              hqDocData?.adminUid,
              hqDocData?.adminEmail || order.assignmentCandidateHqEmail
            )
          : [];

        const tokenUid = typeof tokenDoc?.userId === 'string' ? tokenDoc.userId.trim() : '';
        const tokenEmailLower = String(tokenDoc?.userEmailLower || tokenDoc?.userEmail || '').trim().toLowerCase();

        const tokenMatchesDriver = Boolean(
          driverTokens.includes(rawExpoToken) ||
          (tokenDoc && !tokenDoc.loggedOutAt && (
            (candidateId && tokenUid === candidateId) ||
            (candidateEmailLower && tokenEmailLower === candidateEmailLower)
          ))
        );
        const hqAdminEmailLower = String(hqDocData?.adminEmail || order.assignmentCandidateHqEmail || '').trim().toLowerCase();
        const tokenMatchesHq = Boolean(
          hqId && (
            hqTokens.includes(rawExpoToken) ||
            (tokenDoc && !tokenDoc.loggedOutAt && (
              (hqDocData?.adminUid && tokenUid === hqDocData.adminUid) ||
              (hqAdminEmailLower && tokenEmailLower === hqAdminEmailLower)
            ))
          )
        );

        if (requestedActor === 'hq' && tokenMatchesHq) {
          resolvedActor = 'hq';
          authMethod = 'expo_push_token';
        } else if (requestedActor === 'driver' && tokenMatchesDriver) {
          resolvedActor = 'driver';
          authMethod = 'expo_push_token';
        } else if (!requestedActor && tokenMatchesDriver) {
          resolvedActor = 'driver';
          authMethod = 'expo_push_token';
        } else if (!requestedActor && tokenMatchesHq) {
          resolvedActor = 'hq';
          authMethod = 'expo_push_token';
        } else if (!tokenMatchesDriver && !tokenMatchesHq) {
          return res.status(403).json({ success: false, error: "This device token is not authorized for the active delivery offer" });
        }
      }

      if (!resolvedActor && req.body?.isInHouseDriver && req.body?.inHouseRestaurantId && req.body?.driverEmail && req.body?.inHouseAccessCode) {
        try {
          const cleanEmail = String(req.body.driverEmail).trim().toLowerCase();
          const restId = String(req.body.inHouseRestaurantId).trim();
          const expectedInHouseId = `inhouse_${restId}_${cleanEmail.replace(/[^a-z0-9]/g, '_')}`;
          const ihSnap = await db.collection('in_house_drivers').doc(`${restId}_${cleanEmail}`).get();
          const ihData = ihSnap.exists ? ihSnap.data() || {} : null;
          if (ihData && ihData.status !== 'revoked' && String(ihData.accessCode || '').trim() === String(req.body.inHouseAccessCode).trim()) {
            const matchesCandidate = Boolean(
              (candidateId && (candidateId === expectedInHouseId || candidateId === cleanEmail || candidateId === ihData.uid || candidateId === ihSnap.id)) ||
              (candidateEmailLower && candidateEmailLower === cleanEmail)
            );
            if (matchesCandidate) {
              resolvedActor = 'driver';
            }
          }
        } catch {}
      }

      if (!resolvedActor) {
        return res.status(401).json({ success: false, error: "Valid authentication (Firebase token or registered Expo push token) is required" });
      }

      if (requestedDriverId && candidateId && requestedDriverId !== candidateId && resolvedActor === 'driver') {
        return res.status(409).json({ success: false, error: "This delivery offer has moved to another driver" });
      }

      const isBreakdownRescueOffer = Boolean(
        order.status === 'out_for_delivery' &&
        order.handoffType === 'mechanical_breakdown' &&
        (order.handoffStatus === 'searching' || order.handoffStatus === 'rescue_en_route')
      );

      // Idempotent guard if the exact same candidate driver already accepted
      if (
        action === 'accept' &&
        (
          (order.assignmentStatus === 'accepted' && order.driverId && candidateId && order.driverId === candidateId) ||
          (isBreakdownRescueOffer && order.handoffStatus === 'rescue_en_route' && candidateId && order.rescueDriverId === candidateId)
        )
      ) {
        clearDriverOfferTimers(orderId);
        return res.status(200).json({
          success: true,
          alreadyAccepted: true,
          action: 'accept',
          orderId,
          actorType: resolvedActor,
          authMethod,
          driverId: candidateId
        });
      }

      if (order.assignmentStatus !== 'offered' || (!isBreakdownRescueOffer && order.driverId) || !candidateId) {
        clearDriverOfferTimers(orderId);
        return res.status(409).json({
          success: false,
          error: "This delivery offer has expired or was already claimed"
        });
      }

      if (action === 'reject') {
        clearDriverOfferTimers(orderId);
        const rotation = await rotateOrQueueOfferServer(orderId, {
          reason: 'declined',
          declinedDriverId: candidateId,
          expectedOfferTime: order.assignmentOfferTime
        });
        return res.status(200).json({
          success: true,
          action: 'reject',
          orderId,
          actorType: resolvedActor,
          authMethod,
          declinedDriverId: candidateId,
          nextDriverId: rotation.nextDriverId,
          nextDriverName: rotation.nextDriverName,
          noDriversAvailable: rotation.noDriversAvailable,
          notifiedNext: rotation.notifiedNext
        });
      }

      // action === 'accept'
      const driverSnap = !candidateId.startsWith('inhouse_') ? await db.collection('users').doc(candidateId).get() : null;
      const driverProfile = driverSnap?.exists ? driverSnap.data() || {} : {};
      const driverLocSnap = await db.collection('driver_locations').doc(candidateId).get();
      const driverLoc = driverLocSnap.exists ? driverLocSnap.data() || {} : {};

      const resolvedDriverEmail = String(
        order.assignmentCandidateEmail || driverProfile.email || driverLoc.driverEmail || ''
      ).trim().toLowerCase();
      const resolvedDriverName =
        order.assignmentCandidateName ||
        (driverProfile.firstName ? `${driverProfile.firstName} ${driverProfile.lastName || ''}`.trim() : '') ||
        driverLoc.driverName ||
        (resolvedActor === 'hq' ? 'HQ Driver' : 'Driver');
      const resolvedDriverPhone = order.assignmentCandidatePhone || driverProfile.phone || driverLoc.driverPhone || '';
      const resolvedVehicle = serverNormalizeVehicle(
        driverProfile.vehicleType || driverLoc.vehicleType || order.assignmentCandidateVehicleType
      );
      const isInHouseDriver = Boolean(
        driverLoc.isInHouseDriver ||
        driverLoc.inHouseRestaurantId ||
        candidateId.startsWith('inhouse_') ||
        driverProfile.role === 'in_house_driver'
      );
      const resolvedHqId = !isInHouseDriver ? (hqId || driverProfile.driverHqId || driverLoc.hqId || '') : '';
      const resolvedHqName = resolvedHqId
        ? (hqDocData?.name || order.assignmentCandidateHqName || driverProfile.driverHqName || driverLoc.hqName || 'Transport HQ')
        : '';

      if (isBreakdownRescueOffer) {
        const groupIds: string[] = [orderId];
        if (order.handoffGroupId) {
          const gSnap = await db.collection('orders').where('handoffGroupId', '==', order.handoffGroupId).get();
          gSnap.forEach((d: any) => {
            const gd = d.data() || {};
            if (d.id !== orderId && gd.status === 'out_for_delivery' && gd.handoffStatus === 'searching') {
              groupIds.push(d.id);
            }
          });
        }

        const rescueLat = serverIsValidCoords(driverLoc.lat, driverLoc.lng) ? Number(driverLoc.lat) : null;
        const rescueLng = serverIsValidCoords(driverLoc.lat, driverLoc.lng) ? Number(driverLoc.lng) : null;
        const breakdownLoc = order.handoffPickupLocation;
        const distKm =
          rescueLat !== null && rescueLng !== null && breakdownLoc && serverIsValidCoords(breakdownLoc.lat, breakdownLoc.lng)
            ? Number(serverHaversineKm({ lat: rescueLat, lng: rescueLng }, { lat: Number(breakdownLoc.lat), lng: Number(breakdownLoc.lng) }).toFixed(2))
            : (typeof order.assignmentCandidateDistanceKm === 'number' ? Number(order.assignmentCandidateDistanceKm) : null);
        const etaMins = distKm !== null ? Math.max(1, Math.ceil((distKm / 28) * 60)) : 5;
        const acceptedAtIso = new Date().toISOString();

        await db.runTransaction(async (tx: any) => {
          const primarySnap = await tx.get(orderRef);
          if (!primarySnap.exists) throw new Error('ORDER_NOT_FOUND');
          const primaryData = primarySnap.data() || {};
          if (
            primaryData.assignmentStatus !== 'offered' ||
            primaryData.handoffStatus !== 'searching' ||
            primaryData.assignmentCandidateId !== candidateId
          ) {
            throw new Error('OFFER_STALE');
          }

          groupIds.forEach((id) => {
            tx.update(db.collection('orders').doc(id), {
              handoffStatus: 'rescue_en_route',
              assignmentStatus: 'accepted',
              assignmentAcceptedAt: acceptedAtIso,
              assignmentAcceptedByHq: resolvedActor === 'hq',
              rescueDriverId: candidateId,
              rescueDriverName: resolvedDriverName,
              ...(resolvedDriverPhone ? { rescueDriverPhone: resolvedDriverPhone } : {}),
              ...(resolvedDriverEmail ? { rescueDriverEmail: resolvedDriverEmail } : {}),
              rescueDriverVehicleType: resolvedVehicle,
              ...(rescueLat !== null && rescueLng !== null ? { rescueDriverLat: rescueLat, rescueDriverLng: rescueLng } : {}),
              ...(distKm !== null ? { rescueDistanceKm: distKm } : {}),
              rescueEtaMinutes: etaMins,
              rescueAssignedAt: acceptedAtIso
            });
          });
        });

        clearDriverOfferTimers(orderId);
        groupIds.forEach((id) => clearDriverOfferTimers(id));

        const stuckDriverId = String(order.handoffFromDriverId || order.driverId || '').trim();
        const stuckDriverEmail = String(order.handoffFromDriverEmail || order.driverEmail || '').trim().toLowerCase();
        if (stuckDriverId || stuckDriverEmail) {
          const stuckTokens = await collectUserExpoTokens(stuckDriverId || undefined, stuckDriverEmail || undefined);
          if (stuckTokens.length > 0) {
            const countLabel = groupIds.length > 1 ? `${groupIds.length} orders` : `Order #${orderId.slice(-6).toUpperCase()}`;
            await sendExpoPushNotification({
              to: stuckTokens,
              title: `🛟 Rescue Driver On The Way!`,
              body: `${resolvedDriverName}${resolvedDriverPhone ? ` (${resolvedDriverPhone})` : ''} is coming to pick up your ${countLabel} · ETA ~${etaMins} min.`,
              sound: 'default',
              channelId: 'admin_alerts',
              priority: 'high',
              _contentAvailable: true,
              interruptionLevel: 'time-sensitive',
              data: {
                type: 'RESCUE_DRIVER_ASSIGNED',
                orderId,
                orderIds: groupIds,
                rescueDriverId: candidateId,
                rescueDriverName: resolvedDriverName,
                rescueEtaMinutes: etaMins,
                path: '/driver',
                url: '/driver',
                fullUrl: 'https://thecrave.co.za/driver'
              }
            }).catch(() => {});
          }
        }

        return res.status(200).json({
          success: true,
          action: 'accept',
          rescueAccepted: true,
          orderId,
          acceptedOrderIds: groupIds,
          actorType: resolvedActor,
          authMethod,
          driverId: candidateId,
          driverName: resolvedDriverName,
          rescueEtaMinutes: etaMins
        });
      }

      const batchOrderDocs: any[] = [];
      if (order.batchId || order.stackRunId) {
        const groupField = order.batchId ? 'batchId' : 'stackRunId';
        const groupValue = order.batchId || order.stackRunId;
        const batchSnap = await db.collection('orders').where(groupField, '==', groupValue).get();
        const activeBatchDocs = batchSnap.docs
          .map((d: any) => ({ id: d.id, ...(d.data() || {}) }))
          .filter((o: any) => o.status !== 'cancelled' && o.status !== 'delivered' && !o.driverId)
          .sort((a: any, b: any) => {
            const tA = a.createdAt ? new Date(a.createdAt).getTime() : 0;
            const tB = b.createdAt ? new Date(b.createdAt).getTime() : 0;
            return tA - tB;
          });
        activeBatchDocs.forEach((b: any) => batchOrderDocs.push(b));
      }
      if (!batchOrderDocs.some((b: any) => b.id === orderId)) {
        batchOrderDocs.unshift({ id: orderId, ...order });
      }
      const batchOrderIdsToCheck: string[] = batchOrderDocs.map((b: any) => b.id);

      const existingActiveSnap = await db
        .collection('orders')
        .where('driverId', '==', candidateId)
        .where('status', 'in', ['preparing', 'ready_for_collection', 'out_for_delivery'])
        .get();
      const existingDriverOrders = existingActiveSnap.docs
        .map((d: any) => ({ id: d.id, ...(d.data() || {}) }))
        .filter((o: any) =>
          !batchOrderIdsToCheck.includes(o.id) &&
          !o.isCollection &&
          o.orderType !== 'collection' &&
          !(o.handoffType === 'mechanical_breakdown' && o.handoffStatus === 'searching')
        );

      const maxAllowed = serverGetMaxOrdersForVehicle(resolvedVehicle);
      const remainingSlots = Math.max(0, maxAllowed - existingDriverOrders.length);
      if (remainingSlots <= 0) {
        return res.status(409).json({
          success: false,
          error: `Vehicle limit reached (${maxAllowed} active orders max for ${resolvedVehicle}).`
        });
      }

      const targetAcceptIds = batchOrderIdsToCheck.slice(0, remainingSlots);
      const targetOverflowIds = batchOrderIdsToCheck.slice(remainingSlots);
      const acceptedIncomingDocs = batchOrderDocs.filter((b: any) => targetAcceptIds.includes(b.id));

      const totalOrdersInRun = existingDriverOrders.length + targetAcceptIds.length;
      const isBatchedRun = totalOrdersInRun >= 2;
      const restIdsInRun = new Set<string>(
        [...existingDriverOrders, ...acceptedIncomingDocs]
          .map((o: any) => String(o.restaurantId || '').trim())
          .filter(Boolean)
      );
      const isMultiRestaurantRun = restIdsInRun.size > 1;
      const sharedStackRunId = isBatchedRun
        ? (order.stackRunId ||
            existingDriverOrders.find((o: any) => o.stackRunId)?.stackRunId ||
            (!order.batchId || isMultiRestaurantRun ? `stack_${Date.now()}_${orderId.slice(-4)}` : null))
        : null;

      const acceptedAtIso = new Date().toISOString();
      await db.runTransaction(async (tx: any) => {
        const primarySnap = await tx.get(orderRef);
        if (!primarySnap.exists) {
          throw new Error('ORDER_NOT_FOUND');
        }
        const primaryData = primarySnap.data() || {};
        if (primaryData.assignmentStatus !== 'offered' || primaryData.driverId || primaryData.assignmentCandidateId !== candidateId) {
          throw new Error('OFFER_STALE');
        }
        if (primaryData.status === 'cancelled' || primaryData.status === 'delivered') {
          throw new Error('OFFER_STALE');
        }

        targetAcceptIds.forEach((id, idx) => {
          const ref = db.collection('orders').doc(id);
          tx.update(ref, {
            driverId: candidateId,
            driverName: resolvedDriverName,
            ...(resolvedDriverEmail ? { driverEmail: resolvedDriverEmail } : {}),
            ...(resolvedDriverPhone ? { driverPhone: resolvedDriverPhone } : {}),
            ...(resolvedHqId ? { driverHqId: resolvedHqId, driverHqName: resolvedHqName } : {}),
            driverType: isInHouseDriver ? 'in_house' : 'platform_fleet',
            driverVehicleType: resolvedVehicle,
            assignmentStatus: 'accepted',
            assignmentAcceptedAt: acceptedAtIso,
            assignmentAcceptedByHq: resolvedActor === 'hq',
            ...(resolvedActor === 'driver' ? {
              driverPrefOption1: Boolean(driverProfile.prefOption1),
              driverPrefOption2: Boolean(driverProfile.prefOption2),
              driverPrefOption3: Boolean(driverProfile.prefOption3)
            } : {}),
            ...(isBatchedRun ? {
              is_batched: true,
              ...(sharedStackRunId ? { stackRunId: sharedStackRunId } : {}),
              ...(isMultiRestaurantRun ? { stackedFromMultiRestaurant: true } : {}),
              isFirstInBatch: existingDriverOrders.length === 0 && idx === 0,
              batchAddedOrder: existingDriverOrders.length > 0 || idx > 0
            } : {})
          });
        });

        // Retroactively apply is_batched + shared stackRunId across the driver's existing active orders in this run so R5 base split applies to all orders
        if (isBatchedRun && existingDriverOrders.length > 0) {
          existingDriverOrders.forEach((ex: any) => {
            const exRef = db.collection('orders').doc(ex.id);
            tx.update(exRef, {
              is_batched: true,
              ...(sharedStackRunId && !ex.stackRunId ? { stackRunId: sharedStackRunId } : {}),
              ...(isMultiRestaurantRun ? { stackedFromMultiRestaurant: true } : {})
            });
          });
        }

        targetOverflowIds.forEach((id) => {
          const ref = db.collection('orders').doc(id);
          tx.update(ref, {
            batchId: null,
            stackRunId: null,
            stackedFromMultiRestaurant: null,
            is_batched: false,
            batchStatus: null,
            isFirstInBatch: null,
            batchAddedOrder: null,
            appliedCommissionPercentage: null,
            driverId: null,
            assignmentStatus: 'pending',
            splitFromThreeOrderBatchDueToNoCar: true
          });
        });
      });

      clearDriverOfferTimers(orderId);
      targetAcceptIds.forEach((acceptedId) => clearDriverOfferTimers(acceptedId));

      if (targetOverflowIds.length > 0) {
        await Promise.allSettled(
          targetOverflowIds.map((overflowId) => rotateOrQueueOfferServer(overflowId, { reason: 'queue_new' }))
        );
      }

      return res.status(200).json({
        success: true,
        action: 'accept',
        orderId,
        acceptedOrderIds: targetAcceptIds,
        overflowOrderIds: targetOverflowIds,
        actorType: resolvedActor,
        authMethod,
        driverId: candidateId,
        driverName: resolvedDriverName
      });
    } catch (err: any) {
      if (err?.message === 'ORDER_NOT_FOUND') {
        return res.status(404).json({ success: false, error: "Order not found" });
      }
      if (err?.message === 'OFFER_STALE') {
        return res.status(409).json({ success: false, error: "This delivery offer has expired or was already claimed" });
      }
      console.error(`[Driver Offer Respond] Failed for order ${orderId}:`, err?.message || err);
      return res.status(500).json({ success: false, error: err?.message || "Failed to process delivery offer response" });
    }
  });

  app.post("/api/restaurant-order/respond", async (req: express.Request, res: express.Response) => {
    const orderId = typeof req.body?.orderId === 'string' ? req.body.orderId.trim() : '';
    const rawAction = String(req.body?.action || req.body?.actionIdentifier || '').trim().toLowerCase();
    const action = ['accept', 'accept_order', 'restaurant_accept'].includes(rawAction)
      ? 'accept'
      : (['reject', 'cancel', 'decline', 'reject_order', 'cancel_order', 'decline_order', 'restaurant_reject', 'restaurant_cancel'].includes(rawAction) ? 'reject' : '');
    const rawExpoToken = typeof req.body?.expoPushToken === 'string'
      ? req.body.expoPushToken.trim()
      : (typeof req.body?.pushToken === 'string' ? req.body.pushToken.trim() : '');

    if (!orderId || !action) {
      return res.status(400).json({ success: false, error: "orderId and action ('accept' | 'reject' | 'cancel') are required" });
    }
    if (!db) {
      return res.status(503).json({ success: false, error: "Database is unavailable" });
    }

    try {
      if (orderId.startsWith('test_restaurant_order_')) {
        let testAuthMethod: 'firebase_id_token' | 'expo_push_token' | null = null;
        const idToken = extractFirebaseIdToken(req);
        if (idToken) {
          try {
            await verifyFirebaseToken(idToken);
            testAuthMethod = 'firebase_id_token';
          } catch {}
        }
        if (!testAuthMethod && rawExpoToken && isValidExpoPushToken(rawExpoToken)) {
          const tokenDocSnap = await db.collection('push_tokens').doc(encodeURIComponent(rawExpoToken)).get();
          const tokenDoc = tokenDocSnap.exists ? tokenDocSnap.data() || {} : null;
          if (tokenDoc && !tokenDoc.loggedOutAt) {
            testAuthMethod = 'expo_push_token';
          }
        }
        if (!testAuthMethod) {
          return res.status(401).json({ success: false, error: "Valid Firebase token or active Expo push token required" });
        }
        return res.status(200).json({
          success: true,
          testMode: true,
          action,
          orderId,
          status: action === 'accept' ? 'preparing' : 'cancelled',
          authMethod: testAuthMethod,
          message: `Test restaurant order ${action === 'accept' ? 'accepted' : 'rejected / cancelled'} cleanly.`
        });
      }

      const orderRef = db.collection('orders').doc(orderId);
      const orderSnap = await orderRef.get();
      if (!orderSnap.exists) {
        return res.status(404).json({ success: false, error: "Order not found" });
      }
      const order = orderSnap.data() || {};
      const restaurantId = typeof order.restaurantId === 'string' ? order.restaurantId.trim() : '';
      if (!restaurantId) {
        return res.status(400).json({ success: false, error: "Order is missing a restaurantId" });
      }

      // Strictly resolve emails, UIDs, and active push tokens assigned to this specific restaurant
      const recipients = await resolveRestaurantRecipients(restaurantId, { includeFranchiseHq: false });

      let authorized = false;
      let authMethod: 'firebase_id_token' | 'expo_push_token' | null = null;
      const idToken = extractFirebaseIdToken(req);

      if (idToken) {
        try {
          const decoded = await verifyFirebaseToken(idToken);
          const callerUid = decoded.uid;
          const callerEmail = String(decoded.email || '').trim().toLowerCase();
          if (recipients.userIds.has(callerUid) || (callerEmail && recipients.emailsLower.has(callerEmail))) {
            authorized = true;
            authMethod = 'firebase_id_token';
          }
        } catch (tokenErr: any) {
          console.log(`[Restaurant Order Respond] Firebase ID token failed/expired for ${orderId}; trying Expo push token fallback.`, tokenErr?.message || tokenErr);
        }
      }

      if (!authorized && rawExpoToken && isValidExpoPushToken(rawExpoToken)) {
        const tokenDocSnap = await db.collection('push_tokens').doc(encodeURIComponent(rawExpoToken)).get();
        const tokenDoc = tokenDocSnap.exists ? tokenDocSnap.data() || {} : null;
        if (tokenDoc && tokenDoc.loggedOutAt) {
          return res.status(401).json({ success: false, error: "Push token has been logged out. Please sign in again." });
        }

        const tokenUid = typeof tokenDoc?.userId === 'string' ? tokenDoc.userId.trim() : '';
        const tokenEmailLower = String(tokenDoc?.userEmailLower || tokenDoc?.userEmail || '').trim().toLowerCase();

        const matchesAssignedToken = Boolean(
          recipients.tokens.includes(rawExpoToken) ||
          (tokenDoc && !tokenDoc.loggedOutAt && (
            (tokenUid && recipients.userIds.has(tokenUid)) ||
            (tokenEmailLower && recipients.emailsLower.has(tokenEmailLower))
          ))
        );

        if (matchesAssignedToken) {
          authorized = true;
          authMethod = 'expo_push_token';
        } else {
          return res.status(403).json({ success: false, error: "This device token is not assigned to this restaurant" });
        }
      }

      if (!authorized) {
        return res.status(401).json({
          success: false,
          error: "Valid restaurant authentication (assigned Firebase token or registered Expo push token) is required"
        });
      }

      const currentStatus = String(order.status || '').toLowerCase();
      if (action === 'accept' && ['preparing', 'ready_for_collection', 'out_for_delivery', 'ready_for_pickup'].includes(currentStatus)) {
        clearRestaurantOrderTimers(orderId);
        return res.status(200).json({
          success: true,
          alreadyAccepted: true,
          action: 'accept',
          orderId,
          restaurantId,
          status: order.status,
          authMethod
        });
      }
      if (action === 'reject' && currentStatus === 'cancelled') {
        clearRestaurantOrderTimers(orderId);
        return res.status(200).json({
          success: true,
          alreadyCancelled: true,
          action: 'reject',
          orderId,
          restaurantId,
          status: 'cancelled',
          authMethod
        });
      }
      if (!['pending', 'paid'].includes(currentStatus)) {
        clearRestaurantOrderTimers(orderId);
        return res.status(409).json({
          success: false,
          error: `This order has already been handled (${order.status || 'unknown'}).`
        });
      }

      const nowIso = new Date().toISOString();
      if (action === 'accept') {
        const isPickupOrder = Boolean(
          order.isCollection ||
          order.orderType === 'collection' ||
          /\[(CUSTOMER PICK UP|IN-STORE COLLECTION)/i.test(String(order.specialInstructions || ''))
        );

        let batchHasDriverOrOffer = false;
        if (order.batchId) {
          try {
            const batchSnap = await db.collection('orders').where('batchId', '==', order.batchId).get();
            batchHasDriverOrOffer = batchSnap.docs.some((d: any) => {
              const bd = d.data() || {};
              return bd.status !== 'cancelled' && (bd.driverId || bd.assignmentStatus === 'offered');
            });
          } catch {}
        }

        const shouldAwaitPrepTime = Boolean(
          !isPickupOrder &&
          !order.driverId &&
          order.assignmentStatus !== 'offered' &&
          !batchHasDriverOrOffer &&
          !order.estimatedPrepMinutes
        );

        await db.runTransaction(async (tx: any) => {
          const snap = await tx.get(orderRef);
          if (!snap.exists) throw new Error('ORDER_NOT_FOUND');
          const fresh = snap.data() || {};
          const st = String(fresh.status || '').toLowerCase();
          if (!['pending', 'paid'].includes(st)) {
            throw new Error('ORDER_ALREADY_HANDLED');
          }
          tx.update(orderRef, {
            status: 'preparing',
            restaurantAcceptedAt: nowIso,
            ...(shouldAwaitPrepTime ? { assignmentStatus: 'awaiting_prep_time' } : {})
          });
        });
        clearRestaurantOrderTimers(orderId);

        let driverDispatch: any = { triggered: false, awaitingPrepTime: shouldAwaitPrepTime };
        if (!isPickupOrder && !shouldAwaitPrepTime && !order.driverId && order.assignmentStatus !== 'offered' && !batchHasDriverOrOffer) {
          const evalRes = await evaluateScheduledPrepOrderServer(orderId);
          driverDispatch = { triggered: evalRes.dispatchedImmediately, awaitingPrepTime: false };
        }

        return res.status(200).json({
          success: true,
          action: 'accept',
          orderId,
          restaurantId,
          status: 'preparing',
          authMethod,
          driverDispatch
        });
      }

      // action === 'reject' -> cancel order & log admin cancellation alert
      await db.runTransaction(async (tx: any) => {
        const snap = await tx.get(orderRef);
        if (!snap.exists) throw new Error('ORDER_NOT_FOUND');
        const fresh = snap.data() || {};
        const st = String(fresh.status || '').toLowerCase();
        if (!['pending', 'paid'].includes(st)) {
          throw new Error('ORDER_ALREADY_HANDLED');
        }
        tx.update(orderRef, {
          status: 'cancelled',
          cancelledAt: nowIso,
          cancelledBy: 'restaurant_notification'
        });
      });
      clearRestaurantOrderTimers(orderId);

      const restSnap = await db.collection('restaurants').doc(restaurantId).get().catch(() => null);
      const restName = (restSnap?.exists ? restSnap.data()?.name : null) || order.restaurantName || 'Restaurant';
      const alertId = `alert_${Date.now()}`;
      await db.collection('cancellation_alerts').doc(alertId).set({
        id: alertId,
        orderId,
        restaurantId,
        restaurantName: restName,
        customerName: order.customerName || 'Customer',
        totalAmount: order.totalAmount || 0,
        paystackReference: order.paystackReference || '',
        status: 'pending',
        source: 'restaurant_notification',
        createdAt: nowIso
      });

      return res.status(200).json({
        success: true,
        action: 'reject',
        orderId,
        restaurantId,
        status: 'cancelled',
        cancellationAlertId: alertId,
        authMethod
      });
    } catch (err: any) {
      if (err?.message === 'ORDER_NOT_FOUND') {
        return res.status(404).json({ success: false, error: "Order not found" });
      }
      if (err?.message === 'ORDER_ALREADY_HANDLED') {
        return res.status(409).json({ success: false, error: "This order has already been handled." });
      }
      console.error(`[Restaurant Order Respond] Failed for order ${orderId}:`, err?.message || err);
      return res.status(500).json({ success: false, error: err?.message || "Failed to process restaurant order response" });
    }
  });

  /** Send an approved banner announcement to customers inside the restaurant visibility radius. */
  app.post("/api/send-approved-banner-push", async (req: express.Request, res: express.Response) => {
    const { bannerId, restaurantId } = req.body;

    if (!restaurantId || !bannerId) {
      return res.status(400).json({ success: false, error: "restaurantId and bannerId are required" });
    }

    try {
      if (!db) {
        return res.status(500).json({ success: false, error: "Database not initialized" });
      }
      const idToken = extractFirebaseIdToken(req);
      if (!idToken) return res.status(401).json({ success: false, error: "Admin sign-in is required" });
      const decoded = await verifyFirebaseToken(idToken);
      const adminProfileSnap = await db.collection('users').doc(decoded.uid).get();
      const adminProfile = adminProfileSnap.exists ? adminProfileSnap.data() || {} : {};
      const adminEmail = decoded.email || '';
      const authorizedAdminSnap = adminEmail
        ? await db.collection('authorized_users').doc(adminEmail).get()
        : null;
      const adminRole = adminProfile.role || (authorizedAdminSnap?.exists ? authorizedAdminSnap.data()?.role : '');
      if (!['admin', 'admin_senior', 'admin_junior', 'owner'].includes(adminRole) &&
          adminEmail.toLowerCase() !== '236lack@gmail.com') {
        return res.status(403).json({ success: false, error: "Admin access is required" });
      }

      // Approval is persisted by the owner portal before this endpoint is called.
      // Read the stored banner so clients cannot announce a pending/rejected banner
      // or supply a different restaurant/message/image in the push request.
      const bannerRef = db.collection('ad_images').doc(bannerId);
      const bannerSnap = await bannerRef.get();
      if (!bannerSnap.exists) {
        return res.status(404).json({ success: false, error: "Banner not found" });
      }
      const bannerData = bannerSnap.data() || {};
      if (bannerData.status !== 'approved') {
        return res.status(409).json({ success: false, error: "The banner must be approved before customers can be notified." });
      }
      if (bannerData.restaurantId !== restaurantId) {
        return res.status(400).json({ success: false, error: "Banner does not belong to the specified restaurant." });
      }

      const restDoc = await db.collection("restaurants").doc(restaurantId).get();
      const restData = restDoc.exists ? restDoc.data() : {};
      const restaurantLat = Number(restData?.lat);
      const restaurantLng = Number(restData?.lng);
      const radiusKm = Number(restData?.visibilityPerimeter ?? 6);
      if (!Number.isFinite(restaurantLat) || !Number.isFinite(restaurantLng) ||
          restaurantLat < -90 || restaurantLat > 90 || restaurantLng < -180 || restaurantLng > 180 ||
          restaurantLat === 0 || restaurantLng === 0) {
        return res.status(422).json({
          success: false,
          message: "The restaurant needs a valid map location before nearby customers can be notified.",
          recipientCount: 0
        });
      }
      if (!Number.isFinite(radiusKm) || radiusKm <= 0) {
        return res.status(422).json({ success: false, message: "The restaurant visibility radius is invalid.", recipientCount: 0 });
      }
      const distanceKm = (lat: number, lng: number) => {
        const toRadians = (degrees: number) => degrees * Math.PI / 180;
        const dLat = toRadians(lat - restaurantLat);
        const dLng = toRadians(lng - restaurantLng);
        const a = Math.sin(dLat / 2) ** 2 +
          Math.cos(toRadians(restaurantLat)) * Math.cos(toRadians(lat)) * Math.sin(dLng / 2) ** 2;
        return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
      };
      const excludedRoles = new Set([
        'driver', 'restaurant', 'restaurant_owner', 'restaurant_staff', 'franchise',
        'admin', 'admin_senior', 'admin_junior', 'owner', 'accountant', 'kitchen', 'staff'
      ]);
      const customerIds = new Set<string>();
      const customerEmails = new Set<string>();
      const targetPushTokens = new Set<string>();
      let customersWithoutLocation = 0;
      let customersOutsideRadius = 0;
      const usersSnap = await db.collection("users").get();

      usersSnap.forEach((userDoc: any) => {
        const u = userDoc.data();
        if (!u) return;
        const role = typeof u.role === 'string' ? u.role.toLowerCase() : '';
        if (excludedRoles.has(role) || role.startsWith('admin') || role.startsWith('driver') || role.startsWith('restaurant')) return;
        const customerLat = Number(u.location?.lat ?? u.location?.latitude);
        const customerLng = Number(u.location?.lng ?? u.location?.longitude);
        if (!Number.isFinite(customerLat) || !Number.isFinite(customerLng) ||
            customerLat < -90 || customerLat > 90 || customerLng < -180 || customerLng > 180 ||
            customerLat === 0 || customerLng === 0) {
          customersWithoutLocation++;
          return;
        }
        if (distanceKm(customerLat, customerLng) > radiusKm) {
          customersOutsideRadius++;
          return;
        }
        customerIds.add(userDoc.id);
        if (typeof u.email === 'string') customerEmails.add(u.email.toLowerCase());
        if (typeof u.pushToken === 'string') targetPushTokens.add(u.pushToken);
        if (Array.isArray(u.pushTokens)) u.pushTokens.forEach((token: unknown) => {
          if (typeof token === 'string') targetPushTokens.add(token);
        });
      });

      // Also include eligible customer tokens stored in the central token index.
      const registeredTokens = await db.collection('push_tokens').get();
      registeredTokens.forEach((tokenDoc: any) => {
        const tokenData = tokenDoc.data() || {};
        const linkedUserId = tokenData.userId;
        const linkedEmail = typeof tokenData.userEmail === 'string' ? tokenData.userEmail.toLowerCase() : '';
        if ((linkedUserId && customerIds.has(linkedUserId)) || (linkedEmail && customerEmails.has(linkedEmail))) {
          if (typeof tokenData.pushToken === 'string') targetPushTokens.add(tokenData.pushToken);
        }
      });

      const uniqueTokens = Array.from(targetPushTokens).filter(token => token.trim().length > 0);

      const storedRestaurantName = bannerData.restaurantName || restData?.name || 'New Special Promotion';
      console.log(`[Approved Banner Push] Banner "${bannerId}" for "${storedRestaurantName}": ${radiusKm} km visibility radius; ${uniqueTokens.length} devices for in-radius customers (${customersOutsideRadius} outside, ${customersWithoutLocation} without saved coordinates).`);

      if (uniqueTokens.length === 0) {
        await bannerRef.update({
          pushNotificationStatus: 'failed',
          pushNotificationError: "No push-enabled customers with saved locations inside the restaurant visibility radius were found.",
          pushNotificationRecipientCount: 0,
          pushNotificationUpdatedAt: new Date().toISOString()
        });
        return res.status(404).json({
          success: false,
          message: "No push-enabled customers with saved locations inside the restaurant visibility radius were found.",
          recipientCount: 0,
          eligibleCustomerCount: customerIds.size,
          radiusKm
        });
      }

      // 3. Dispatch Expo Push Notification
      const pushTitle = `🔥 ${storedRestaurantName}`;
      const pushBody = bannerData.message || `Special offer posted on our ad banner! Tap to view full menu and order.`;
      const bannerImg = bannerData.imageUrl || restData?.imageUrl || '';

      const result = await sendExpoPushNotification({
        to: uniqueTokens,
        title: pushTitle,
        body: pushBody,
        sound: 'default',
        channelId: 'default',
        priority: 'high',
        mutableContent: true,
        imageUrl: bannerImg,
        data: {
          type: 'AD_BANNER',
          bannerId,
          restaurantId,
          restaurantName: storedRestaurantName,
          message: pushBody,
          imageUrl: bannerImg,
          image: bannerImg,
          url: `/order?restaurantId=${restaurantId}`,
          path: `/order?restaurantId=${restaurantId}`
        }
      });

      const updateBannerDoc = async (data: any) => {
        if (typeof bannerRef.update === 'function') {
          return await bannerRef.update(data);
        } else if (typeof bannerRef.set === 'function') {
          return await bannerRef.set(data, { merge: true });
        }
      };

      await updateBannerDoc({
        pushNotificationStatus: result.success ? 'sent' : 'failed',
        pushNotificationError: result.success ? null : (result.error || 'Expo did not accept the notification.'),
        pushNotificationRecipientCount: result.success ? uniqueTokens.length : 0,
        pushNotificationUpdatedAt: new Date().toISOString()
      });

      return res.status(result.success ? 200 : 502).json({
        success: result.success,
        recipientCount: uniqueTokens.length,
        eligibleCustomerCount: customerIds.size,
        radiusKm,
        result
      });
    } catch (err: any) {
      console.error("[Approved Banner Push] Error sending banner push notifications:", err);
      const authError = typeof err?.code === 'string' && err.code.startsWith('auth/');
      return res.status(authError ? 401 : 500).json({ success: false, error: err?.message || "Failed to send approved banner push" });
    }
  });


  // API Routes

  app.post("/api/driver/location", async (req: express.Request, res: express.Response) => {
    if (!db) return res.status(503).json({ success: false, error: "Location database is unavailable" });

    const body = req.body || {};
    const driverId = typeof body.driverId === 'string' ? body.driverId.trim() : '';
    const lat = Number(body.lat);
    const lng = Number(body.lng);
    const heading = typeof body.heading === 'number' && Number.isFinite(body.heading) ? body.heading : 0;
    const speed = typeof body.speed === 'number' && Number.isFinite(body.speed) ? body.speed : 0;
    const status = body.status === 'offline' ? 'offline' : 'online';
    const trackingActive = status === 'online' && body.trackingActive !== false;

    if (!driverId) {
      return res.status(400).json({ success: false, error: "driverId is required" });
    }

    const hasValidCoords =
      Number.isFinite(lat) &&
      Number.isFinite(lng) &&
      Math.abs(lat) <= 90 &&
      Math.abs(lng) <= 180 &&
      !(lat === 0 && lng === 0);

    if (status === 'online' && trackingActive && !hasValidCoords && !body.heartbeatOnly) {
      return res.status(400).json({ success: false, error: "Valid lat and lng coordinates are required" });
    }

    try {
      let authorized = false;
      let callerUid: string | null = null;
      const idToken = extractFirebaseIdToken(req);

      if (idToken) {
        try {
          const decoded = await verifyFirebaseToken(idToken);
          callerUid = decoded.uid || null;
          const callerEmail = String(decoded.email || '').toLowerCase();
          if (decoded.uid === driverId) {
            authorized = true;
          } else {
            const callerSnap = await db.collection('users').doc(decoded.uid).get();
            const callerProfile = callerSnap.exists ? callerSnap.data() || {} : {};
            const expectedInHouseId = callerProfile.inHouseRestaurantId && (callerProfile.inHouseDriverEmail || callerEmail)
              ? `inhouse_${callerProfile.inHouseRestaurantId}_${String(callerProfile.inHouseDriverEmail || callerEmail).toLowerCase().replace(/[^a-z0-9]/g, '_')}`
              : '';
            if (
              ['admin', 'admin_senior', 'admin_junior', 'owner'].includes(callerProfile.role) ||
              (expectedInHouseId && driverId === expectedInHouseId)
            ) {
              authorized = true;
            }
          }
        } catch {
          // Fall through to in-house credential check if provided
        }
      }

      if (!authorized && body.isInHouseDriver && body.inHouseRestaurantId && body.driverEmail && body.inHouseAccessCode) {
        const cleanEmail = String(body.driverEmail).trim().toLowerCase();
        const restId = String(body.inHouseRestaurantId).trim();
        const expectedInHouseId = `inhouse_${restId}_${cleanEmail.replace(/[^a-z0-9]/g, '_')}`;
        if (driverId === expectedInHouseId) {
          const ihSnap = await db.collection('in_house_drivers').doc(`${restId}_${cleanEmail}`).get();
          const ihData = ihSnap.exists ? ihSnap.data() || {} : null;
          if (ihData && ihData.status !== 'revoked' && String(ihData.accessCode || '').trim() === String(body.inHouseAccessCode).trim()) {
            authorized = true;
          } else {
            const restSnap = await db.collection('restaurants').doc(restId).get();
            const restList = restSnap.exists && Array.isArray(restSnap.data()?.inHouseDrivers) ? restSnap.data().inHouseDrivers : [];
            const matched = restList.find(
              (d: any) =>
                d?.status !== 'revoked' &&
                String(d?.email || '').trim().toLowerCase() === cleanEmail &&
                String(d?.accessCode || '').trim() === String(body.inHouseAccessCode).trim()
            );
            if (matched) authorized = true;
          }
        }
      }

      if (!authorized) {
        return res.status(401).json({ success: false, error: "Unauthorized driver location update" });
      }

      const payload: Record<string, any> = {
        driverId,
        status,
        trackingActive,
        lastUpdated: FieldValue.serverTimestamp(),
        lastPingIso: new Date().toISOString(),
      };

      if (typeof body.driverName === 'string' && body.driverName.trim()) {
        payload.driverName = body.driverName.trim();
      }
      if (typeof body.driverEmail === 'string' && body.driverEmail.trim()) {
        payload.driverEmail = body.driverEmail.trim().toLowerCase();
      }
      if (typeof body.driverPhone === 'string' && body.driverPhone.trim()) {
        payload.driverPhone = body.driverPhone.trim();
      }
      if (typeof body.vehicleType === 'string' && body.vehicleType.trim()) {
        payload.vehicleType = body.vehicleType.trim();
      }
      if (body.isInHouseDriver) {
        payload.isInHouseDriver = true;
        if (typeof body.inHouseRestaurantId === 'string') payload.inHouseRestaurantId = body.inHouseRestaurantId;
        if (typeof body.inHouseDriverId === 'string') payload.inHouseDriverId = body.inHouseDriverId;
      } else if (typeof body.hqId === 'string' && body.hqId.trim()) {
        payload.hqId = body.hqId.trim();
        payload.hqName = typeof body.hqName === 'string' ? body.hqName : '';
        payload.hqEmail = typeof body.hqEmail === 'string' ? body.hqEmail : '';
      }

      if (hasValidCoords && status === 'online' && trackingActive) {
        const nowIso = new Date().toISOString();
        payload.lat = lat;
        payload.lng = lng;
        payload.heading = heading;
        payload.speed = speed;
        payload.locationUpdatedAt = FieldValue.serverTimestamp();
        payload.locationUpdatedIso = nowIso;

        // Track meaningful displacement (>= 45 meters) so GPS jitter never resets the 5-minute stationary timer
        const existingLocSnap = await db.collection('driver_locations').doc(driverId).get().catch(() => null);
        const existingLoc = existingLocSnap?.exists ? (existingLocSnap.data() || {}) : {};
        const prevAnchorValid = serverIsValidCoords(existingLoc.lastMoveLat, existingLoc.lastMoveLng);
        const movedMeters = prevAnchorValid
          ? serverHaversineKm({ lat: Number(existingLoc.lastMoveLat), lng: Number(existingLoc.lastMoveLng) }, { lat, lng }) * 1000
          : Infinity;
        if (!prevAnchorValid || movedMeters >= 45 || !existingLoc.lastMovedAtIso) {
          payload.lastMoveLat = lat;
          payload.lastMoveLng = lng;
          payload.lastMovedAtIso = nowIso;
        }
      }

      if (status === 'online' && trackingActive) {
        if (isValidExpoPushToken(body.activePushToken)) {
          payload.activePushToken = body.activePushToken.trim();
          payload.activePushTokenUpdatedAt = new Date().toISOString();
          void upsertPushRouteToken({
            routeType: 'driver_live',
            key: driverId,
            driverId,
            ownerUid: callerUid || (!driverId.startsWith('inhouse_') ? driverId : null),
            token: payload.activePushToken,
            exclusive: true
          });
        }
      } else {
        payload.activePushToken = null;
        payload.activePushTokenUpdatedAt = null;
        void clearDriverLivePushRoute(driverId, callerUid || (!driverId.startsWith('inhouse_') ? driverId : null));
      }

      await db.collection('driver_locations').doc(driverId).set(payload, { merge: true });

      // Update live ETA & distance on any active roadside breakdown rescue orders assigned to this rescue driver
      if (hasValidCoords && status === 'online' && trackingActive) {
        try {
          const rescueSnap = await db
            .collection('orders')
            .where('rescueDriverId', '==', driverId)
            .where('handoffStatus', '==', 'rescue_en_route')
            .get();
          for (const rDoc of rescueSnap.docs) {
            const rData = rDoc.data() || {};
            const pLoc = rData.handoffPickupLocation;
            if (pLoc && serverIsValidCoords(pLoc.lat, pLoc.lng)) {
              const distKm = Number(
                serverHaversineKm({ lat, lng }, { lat: Number(pLoc.lat), lng: Number(pLoc.lng) }).toFixed(2)
              );
              const etaMins = Math.max(1, Math.ceil((distKm / 28) * 60));
              await db.collection('orders').doc(rDoc.id).update({
                rescueDriverLat: lat,
                rescueDriverLng: lng,
                rescueDistanceKm: distKm,
                rescueEtaMinutes: etaMins
              }).catch(() => {});
            }
          }
        } catch {}
      }

      return res.status(200).json({ success: true, driverId, status, hasCoords: hasValidCoords });
    } catch (err: any) {
      console.error('[Driver Location Relay] Failed:', err?.message || err);
      return res.status(500).json({ success: false, error: err?.message || 'Failed to update driver location' });
    }
  });

  // Mechanical breakdown cancellation & rescue handoff endpoint
  app.post("/api/driver/mechanical-cancel", async (req: express.Request, res: express.Response) => {
    if (!db) return res.status(503).json({ success: false, error: "Database is unavailable" });

    const body = req.body || {};
    const driverId = typeof body.driverId === 'string' ? body.driverId.trim() : '';
    const orderIds: string[] = Array.isArray(body.orderIds)
      ? body.orderIds.filter((id: any) => typeof id === 'string' && id.trim()).map((id: string) => id.trim())
      : (typeof body.orderId === 'string' && body.orderId.trim() ? [body.orderId.trim()] : []);
    const goOffline = Boolean(body.goOffline);
    const reqLat = Number(body.lat);
    const reqLng = Number(body.lng);
    const reqAddress = typeof body.address === 'string' ? body.address.trim() : '';

    if (!driverId || orderIds.length === 0) {
      return res.status(400).json({ success: false, error: "driverId and at least one orderId are required" });
    }

    try {
      let authorized = false;
      const idToken = extractFirebaseIdToken(req);
      if (idToken) {
        try {
          const decoded = await verifyFirebaseToken(idToken);
          const callerEmail = String(decoded.email || '').toLowerCase();
          if (decoded.uid === driverId) {
            authorized = true;
          } else {
            const callerSnap = await db.collection('users').doc(decoded.uid).get();
            const callerProfile = callerSnap.exists ? callerSnap.data() || {} : {};
            const expectedInHouseId = callerProfile.inHouseRestaurantId && (callerProfile.inHouseDriverEmail || callerEmail)
              ? `inhouse_${callerProfile.inHouseRestaurantId}_${String(callerProfile.inHouseDriverEmail || callerEmail).toLowerCase().replace(/[^a-z0-9]/g, '_')}`
              : '';
            if (
              ['admin', 'admin_senior', 'admin_junior', 'owner'].includes(callerProfile.role) ||
              (expectedInHouseId && driverId === expectedInHouseId)
            ) {
              authorized = true;
            }
          }
        } catch {}
      }

      if (!authorized && body.isInHouseDriver && body.inHouseRestaurantId && body.driverEmail && body.inHouseAccessCode) {
        const cleanEmail = String(body.driverEmail).trim().toLowerCase();
        const restId = String(body.inHouseRestaurantId).trim();
        const expectedInHouseId = `inhouse_${restId}_${cleanEmail.replace(/[^a-z0-9]/g, '_')}`;
        if (driverId === expectedInHouseId) {
          const ihSnap = await db.collection('in_house_drivers').doc(`${restId}_${cleanEmail}`).get();
          const ihData = ihSnap.exists ? ihSnap.data() || {} : null;
          if (ihData && ihData.status !== 'revoked' && String(ihData.accessCode || '').trim() === String(body.inHouseAccessCode).trim()) {
            authorized = true;
          }
        }
      }

      if (!authorized) {
        return res.status(401).json({ success: false, error: "Unauthorized breakdown cancellation request" });
      }

      const driverUserSnap = !driverId.startsWith('inhouse_') ? await db.collection('users').doc(driverId).get().catch(() => null) : null;
      const driverUser = driverUserSnap?.exists ? driverUserSnap.data() || {} : {};
      const driverLocSnap = await db.collection('driver_locations').doc(driverId).get().catch(() => null);
      const driverLoc = driverLocSnap?.exists ? driverLocSnap.data() || {} : {};

      const driverName =
        (driverUser.firstName ? `${driverUser.firstName} ${driverUser.lastName || ''}`.trim() : '') ||
        driverUser.displayName ||
        driverLoc.driverName ||
        'Driver';
      const driverPhone = String(driverUser.phone || driverLoc.driverPhone || '').trim();
      const driverEmail = String(driverUser.email || driverLoc.driverEmail || '').trim().toLowerCase();

      const prePickupIds: string[] = [];
      const postPickupOrders: Array<{ id: string; data: any }> = [];

      for (const oid of orderIds) {
        const oSnap = await db.collection('orders').doc(oid).get();
        if (!oSnap.exists) continue;
        const oData = oSnap.data() || {};
        if (oData.status === 'cancelled' || oData.status === 'delivered') continue;
        const belongsToDriver =
          oData.driverId === driverId ||
          (driverEmail && String(oData.driverEmail || '').toLowerCase() === driverEmail);
        if (!belongsToDriver) continue;

        if (oData.status === 'preparing' || oData.status === 'ready_for_collection') {
          prePickupIds.push(oid);
        } else if (oData.status === 'out_for_delivery') {
          postPickupOrders.push({ id: oid, data: oData });
        }
      }

      const nowIso = new Date().toISOString();

      // 1. Pre-pickup orders: unassign from broken-down driver and re-offer normally from restaurant
      for (const preId of prePickupIds) {
        clearDriverOfferTimers(preId);
        const oSnap = await db.collection('orders').doc(preId).get();
        const oData = oSnap.data() || {};
        const prevDeclined = Array.isArray(oData.declinedDriverIds) ? oData.declinedDriverIds : [];
        const nextDeclined = Array.from(new Set([...prevDeclined, driverId]));

        await db.collection('orders').doc(preId).update({
          driverId: null,
          driverName: null,
          driverEmail: null,
          driverPhone: null,
          driverHqId: null,
          driverHqName: null,
          assignmentCandidateId: null,
          assignmentCandidateEmail: null,
          assignmentCandidateName: null,
          assignmentCandidatePhone: null,
          assignmentCandidateHqId: null,
          assignmentStatus: 'pending',
          declinedDriverIds: nextDeclined,
          handoffType: 'mechanical_breakdown',
          handoffRequestedAt: nowIso,
          breakdownOriginalDriverId: driverId
        });
        await rotateOrQueueOfferServer(preId, { reason: 'queue_new' });
      }

      // 2. Post-pickup orders: keep status out_for_delivery and initiate roadside breakdown rescue pickup
      let postPickupResult: {
        handoffGroupId?: string;
        nextDriverName?: string | null;
        noDriversAvailable?: boolean;
      } = {};

      if (postPickupOrders.length > 0) {
        const primaryPost = postPickupOrders[0];
        const fallbackLoc = primaryPost.data.pickupLocation || primaryPost.data.location || {};
        const resolvedLat = serverIsValidCoords(reqLat, reqLng)
          ? reqLat
          : (serverIsValidCoords(driverLoc.lat, driverLoc.lng) ? Number(driverLoc.lat) : Number(fallbackLoc.lat || 0));
        const resolvedLng = serverIsValidCoords(reqLat, reqLng)
          ? reqLng
          : (serverIsValidCoords(driverLoc.lat, driverLoc.lng) ? Number(driverLoc.lng) : Number(fallbackLoc.lng || 0));
        const resolvedAddress =
          reqAddress ||
          `Roadside Breakdown Location (${resolvedLat.toFixed(4)}, ${resolvedLng.toFixed(4)})`;

        const handoffGroupId = `handoff_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
        const postIds = postPickupOrders.map((p) => p.id);

        for (const p of postPickupOrders) {
          clearDriverOfferTimers(p.id);
          await db.collection('orders').doc(p.id).update({
            handoffStatus: 'searching',
            handoffType: 'mechanical_breakdown',
            handoffGroupId,
            handoffReason: 'mechanical_issue',
            handoffRequestedAt: nowIso,
            handoffFromDriverId: driverId,
            handoffFromDriverName: driverName,
            ...(driverPhone ? { handoffFromDriverPhone: driverPhone } : {}),
            ...(driverEmail ? { handoffFromDriverEmail: driverEmail } : {}),
            handoffPickupLocation: {
              lat: resolvedLat,
              lng: resolvedLng,
              address: resolvedAddress,
              capturedAt: nowIso
            },
            handoffDriverGoOffline: goOffline,
            breakdownOriginalDriverId: driverId,
            rescueDriverId: null,
            rescueDriverName: null,
            rescueDriverPhone: null,
            rescueDriverEmail: null,
            rescueEtaMinutes: null,
            rescueDistanceKm: null,
            assignmentCandidateId: null,
            assignmentCandidateEmail: null,
            assignmentCandidateName: null,
            assignmentCandidatePhone: null,
            assignmentCandidateHqId: null,
            assignmentStatus: 'pending',
            declinedDriverIds: [driverId]
          });
        }

        const rot = await rotateOrQueueOfferServer(primaryPost.id, { reason: 'queue_new' });
        postPickupResult = {
          handoffGroupId,
          nextDriverName: rot.nextDriverName,
          noDriversAvailable: rot.noDriversAvailable
        };
      }

      if (goOffline) {
        await db.collection('driver_locations').doc(driverId).set(
          {
            status: 'offline',
            trackingActive: false,
            lastUpdated: FieldValue.serverTimestamp(),
            lastPingIso: nowIso
          },
          { merge: true }
        ).catch(() => {});
      }

      return res.status(200).json({
        success: true,
        driverId,
        prePickupCancelledIds: prePickupIds,
        postPickupHandoffIds: postPickupOrders.map((p) => p.id),
        goOfflineApplied: goOffline,
        ...postPickupResult
      });
    } catch (err: any) {
      console.error('[Mechanical Cancel] Failed:', err?.message || err);
      return res.status(500).json({ success: false, error: err?.message || 'Failed to cancel orders for mechanical breakdown' });
    }
  });

  // Rescue driver confirms physical pickup from the broken-down driver -> transfers order ownership & delivery fee
  app.post("/api/driver/rescue-pickup", async (req: express.Request, res: express.Response) => {
    if (!db) return res.status(503).json({ success: false, error: "Database is unavailable" });

    const body = req.body || {};
    const rescueDriverId = typeof body.rescueDriverId === 'string' ? body.rescueDriverId.trim() : '';
    const orderIds: string[] = Array.isArray(body.orderIds)
      ? body.orderIds.filter((id: any) => typeof id === 'string' && id.trim()).map((id: string) => id.trim())
      : (typeof body.orderId === 'string' && body.orderId.trim() ? [body.orderId.trim()] : []);

    if (!rescueDriverId || orderIds.length === 0) {
      return res.status(400).json({ success: false, error: "rescueDriverId and orderIds are required" });
    }

    try {
      let authorized = false;
      const idToken = extractFirebaseIdToken(req);
      if (idToken) {
        try {
          const decoded = await verifyFirebaseToken(idToken);
          const callerEmail = String(decoded.email || '').toLowerCase();
          if (decoded.uid === rescueDriverId) {
            authorized = true;
          } else {
            const callerSnap = await db.collection('users').doc(decoded.uid).get();
            const callerProfile = callerSnap.exists ? callerSnap.data() || {} : {};
            const expectedInHouseId = callerProfile.inHouseRestaurantId && (callerProfile.inHouseDriverEmail || callerEmail)
              ? `inhouse_${callerProfile.inHouseRestaurantId}_${String(callerProfile.inHouseDriverEmail || callerEmail).toLowerCase().replace(/[^a-z0-9]/g, '_')}`
              : '';
            if (
              ['admin', 'admin_senior', 'admin_junior', 'owner'].includes(callerProfile.role) ||
              (expectedInHouseId && rescueDriverId === expectedInHouseId)
            ) {
              authorized = true;
            }
          }
        } catch {}
      }

      if (!authorized && body.isInHouseDriver && body.inHouseRestaurantId && body.driverEmail && body.inHouseAccessCode) {
        try {
          const cleanEmail = String(body.driverEmail).trim().toLowerCase();
          const restId = String(body.inHouseRestaurantId).trim();
          const expectedInHouseId = `inhouse_${restId}_${cleanEmail.replace(/[^a-z0-9]/g, '_')}`;
          if (rescueDriverId === expectedInHouseId || rescueDriverId === cleanEmail) {
            const ihSnap = await db.collection('in_house_drivers').doc(`${restId}_${cleanEmail}`).get();
            const ihData = ihSnap.exists ? ihSnap.data() || {} : null;
            if (ihData && ihData.status !== 'revoked' && String(ihData.accessCode || '').trim() === String(body.inHouseAccessCode).trim()) {
              authorized = true;
            }
          }
        } catch {}
      }

      if (!authorized) {
        return res.status(401).json({ success: false, error: "Unauthorized rescue pickup confirmation" });
      }

      const driverUserSnap = !rescueDriverId.startsWith('inhouse_') ? await db.collection('users').doc(rescueDriverId).get().catch(() => null) : null;
      const driverUser = driverUserSnap?.exists ? driverUserSnap.data() || {} : {};
      const driverLocSnap = await db.collection('driver_locations').doc(rescueDriverId).get().catch(() => null);
      const driverLoc = driverLocSnap?.exists ? driverLocSnap.data() || {} : {};

      const rescueDriverName =
        (driverUser.firstName ? `${driverUser.firstName} ${driverUser.lastName || ''}`.trim() : '') ||
        driverUser.displayName ||
        driverLoc.driverName ||
        'Rescue Driver';
      const rescueDriverPhone = String(driverUser.phone || driverLoc.driverPhone || '').trim();
      const rescueDriverEmail = String(driverUser.email || driverLoc.driverEmail || '').trim().toLowerCase();
      const rescueVehicle = serverNormalizeVehicle(driverUser.vehicleType || driverLoc.vehicleType);
      const isInHouse = Boolean(
        driverLoc.isInHouseDriver ||
        driverLoc.inHouseRestaurantId ||
        rescueDriverId.startsWith('inhouse_') ||
        driverUser.role === 'in_house_driver'
      );

      const handedOverAt = new Date().toISOString();
      const transferredIds: string[] = [];
      let stuckDriverIdToNotify = '';
      let stuckDriverEmailToNotify = '';

      await db.runTransaction(async (tx: any) => {
        const orderSnaps = await Promise.all(orderIds.map((id) => tx.get(db.collection('orders').doc(id))));
        orderSnaps.forEach((snap, idx) => {
          if (!snap.exists) return;
          const data = snap.data() || {};
          if (data.handoffStatus !== 'rescue_en_route' || data.rescueDriverId !== rescueDriverId) {
            return;
          }
          if (!stuckDriverIdToNotify && data.handoffFromDriverId) {
            stuckDriverIdToNotify = String(data.handoffFromDriverId);
          }
          if (!stuckDriverEmailToNotify && data.handoffFromDriverEmail) {
            stuckDriverEmailToNotify = String(data.handoffFromDriverEmail).toLowerCase();
          }
          const oid = orderIds[idx];
          transferredIds.push(oid);
          tx.update(db.collection('orders').doc(oid), {
            driverId: rescueDriverId,
            driverName: rescueDriverName,
            ...(rescueDriverPhone ? { driverPhone: rescueDriverPhone } : { driverPhone: null }),
            ...(rescueDriverEmail ? { driverEmail: rescueDriverEmail } : { driverEmail: null }),
            ...(driverUser.driverHqId ? { driverHqId: driverUser.driverHqId, driverHqName: driverUser.driverHqName || '' } : { driverHqId: null, driverHqName: null }),
            driverType: isInHouse ? 'in_house' : 'platform_fleet',
            driverVehicleType: rescueVehicle,
            handoffStatus: 'handed_over',
            handedOverAt,
            breakdownOriginalDriverId: data.handoffFromDriverId || data.breakdownOriginalDriverId || data.driverId,
            breakdownFeeTransferredToDriverId: rescueDriverId
          });
        });
      });

      if (transferredIds.length === 0) {
        return res.status(409).json({ success: false, error: "No active rescue handoff orders found for this driver" });
      }

      if (stuckDriverIdToNotify || stuckDriverEmailToNotify) {
        const stuckTokens = await collectUserExpoTokens(stuckDriverIdToNotify || undefined, stuckDriverEmailToNotify || undefined);
        if (stuckTokens.length > 0) {
          await sendExpoPushNotification({
            to: stuckTokens,
            title: `✅ Rescue Pickup Confirmed`,
            body: `${rescueDriverName} has picked up ${transferredIds.length > 1 ? `${transferredIds.length} orders` : 'your order'}. Delivery fee has been transferred to ${rescueDriverName}.`,
            sound: 'default',
            channelId: 'admin_alerts',
            priority: 'high',
            data: {
              type: 'RESCUE_HANDOVER_COMPLETED',
              orderIds: transferredIds,
              rescueDriverId,
              rescueDriverName,
              path: '/driver',
              url: '/driver',
              fullUrl: 'https://thecrave.co.za/driver'
            }
          }).catch(() => {});
        }
      }

      return res.status(200).json({
        success: true,
        transferredOrderIds: transferredIds,
        rescueDriverId,
        rescueDriverName,
        handedOverAt
      });
    } catch (err: any) {
      console.error('[Rescue Pickup] Failed:', err?.message || err);
      return res.status(500).json({ success: false, error: err?.message || 'Failed to confirm rescue pickup' });
    }
  });


  if (isUsingAdminSdkBackend()) {
    // Server-side 15-second sweeper for HQ Driver Portal 60-second peer call reminder push
    setInterval(async () => {
      try {
        if (!db) return;
        const offeredSnap = await db.collection('orders').where('assignmentStatus', '==', 'offered').get();
        if (offeredSnap.empty) return;
        for (const docSnap of offeredSnap.docs) {
          const oData = docSnap.data() || {};
          if (
            !oData.driverId &&
            oData.assignmentCandidateHqId &&
            oData.assignmentOfferTime &&
            !oData.assignmentHqReminderSent &&
            !oData.assignmentHqReminderCheckedNoPeer
          ) {
            const offerMs = Date.parse(oData.assignmentOfferTime);
            if (Number.isFinite(offerMs) && (Date.now() - offerMs) >= 60000) {
              await processHqOfferOneMinuteEscalation(docSnap.id, oData);
            }
          }
        }
      } catch {
        // Quietly ignore transient background sweep read errors
      }
    }, 15_000);

    // Server-side 20-second sweeper for ETA-aware delayed driver dispatch (prep time vs closest driver ETA + 5m buffer)
    setInterval(async () => {
      try {
        if (!db) return;
        const scheduledSnap = await db.collection('orders').where('assignmentStatus', '==', 'scheduled_prep').get();
        if (scheduledSnap.empty) return;
        const evaluatedBatches = new Set<string>();
        for (const docSnap of scheduledSnap.docs) {
          const oData = docSnap.data() || {};
          if (oData.driverId || (oData.status !== 'preparing' && oData.status !== 'ready_for_collection')) continue;
          if (oData.batchId) {
            if (evaluatedBatches.has(oData.batchId)) continue;
            if (oData.isFirstInBatch === false) continue;
            evaluatedBatches.add(oData.batchId);
          }
          await evaluateScheduledPrepOrderServer(docSnap.id);
        }
      } catch {
        // Quietly ignore transient scheduled prep sweep errors
      }
    }, 20_000);
  }

  return {
    dispatchRestaurantNewOrderPush,
    startServerOrderPushWatcher
  };
}
