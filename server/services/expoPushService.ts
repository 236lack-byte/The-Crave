import crypto from "crypto";
import { getDb, getFieldValue } from "../firebaseBackend.js";

export const EXPO_TOKEN_REGEX = /^(ExponentPushToken|ExpoPushToken)\[[^\]]+\]$/;

export const isValidExpoPushToken = (token: unknown): token is string => {
  return typeof token === "string" && EXPO_TOKEN_REGEX.test(token.trim());
};

export const ADMIN_PUSH_ROLES = ["admin", "admin_senior", "admin_junior", "owner"] as const;
export const STAFF_ROUTE_ROLES = ["admin", "admin_senior", "admin_junior", "owner", "accountant"] as const;

export const hashPushEmail = (email?: unknown): string => {
  if (typeof email !== "string") return "";
  const normalized = email.trim().toLowerCase();
  if (!normalized || !normalized.includes("@")) return "";
  return crypto.createHash("sha256").update(normalized).digest("hex");
};

export const pushRouteTokenKey = (token: string): string => {
  return `t_${crypto.createHash("sha256").update(token.trim()).digest("hex").slice(0, 24)}`;
};

export type PushRouteType = "user" | "email_hash" | "restaurant" | "role" | "driver_live";

export const buildPushRouteDocId = (
  routeType: PushRouteType,
  key: string
): string => {
  const cleanKey = key.trim();
  if (routeType === "user") return `uid_${cleanKey}`;
  if (routeType === "email_hash") return `em_${cleanKey}`;
  if (routeType === "restaurant") return `rest_${cleanKey}`;
  if (routeType === "driver_live") return `drv_${cleanKey}`;
  return `role_${cleanKey}`;
};

const memoryPushRoutes = new Map<string, Set<string>>();
// Tracks live GPS-active token for drv_<driverId>: string = active token, null = explicitly offline/cleared
const memoryDriverLiveState = new Map<string, string | null>();

const addMemoryRouteToken = (routeId: string, token: string) => {
  const clean = token.trim();
  if (!routeId || !isValidExpoPushToken(clean)) return;
  const existing = memoryPushRoutes.get(routeId) || new Set<string>();
  existing.add(clean);
  memoryPushRoutes.set(routeId, existing);
};

const removeMemoryRouteToken = (routeId: string, token: string) => {
  const clean = token.trim();
  const existing = memoryPushRoutes.get(routeId);
  if (!existing) return;
  existing.delete(clean);
  if (existing.size === 0) {
    memoryPushRoutes.delete(routeId);
  }
};

export interface UpsertPushRouteResult {
  ok: boolean;
  routeId: string;
  error?: string;
}

export async function upsertPushRouteTokenDetailed(params: {
  routeType: PushRouteType;
  key: string;
  token: string;
  ownerUid?: string | null;
  emailHash?: string | null;
  restaurantId?: string | null;
  role?: string | null;
  driverId?: string | null;
  experienceId?: string | null;
  exclusive?: boolean;
}): Promise<UpsertPushRouteResult> {
  const db = getDb();
  const cleanKey = params.key.trim();
  const cleanToken = params.token.trim();
  if (!cleanKey || !isValidExpoPushToken(cleanToken)) {
    return {
      ok: false,
      routeId: cleanKey ? buildPushRouteDocId(params.routeType, cleanKey) : params.routeType,
      error: "Invalid push route key or Expo push token"
    };
  }

  const routeId = buildPushRouteDocId(params.routeType, cleanKey);
  if (params.experienceId) {
    expoTokenProjectCache.set(cleanToken, params.experienceId);
  }
  if (params.routeType === "driver_live" || params.exclusive) {
    memoryPushRoutes.set(routeId, new Set([cleanToken]));
    if (params.routeType === "driver_live") {
      memoryDriverLiveState.set(routeId, cleanToken);
    }
  } else {
    addMemoryRouteToken(routeId, cleanToken);
  }

  if (!db) {
    return { ok: false, routeId, error: "Firestore instance unavailable" };
  }

  const nowIso = new Date().toISOString();
  const tokenMapKey = pushRouteTokenKey(cleanToken);

  try {
    const docRef = db.collection("push_routes").doc(routeId);
    let prevMap: Record<string, any> = {};
    if (!params.exclusive) {
      const snap = await docRef.get();
      const existing = snap.exists ? snap.data() || {} : {};
      if (existing.tokensByKey && typeof existing.tokensByKey === "object" && !Array.isArray(existing.tokensByKey)) {
        prevMap = { ...existing.tokensByKey };
      }
    }

    prevMap[tokenMapKey] = {
      token: cleanToken,
      ...(params.ownerUid ? { uid: params.ownerUid } : {}),
      ...(params.emailHash ? { emailHash: params.emailHash } : {}),
      ...(params.experienceId ? { experienceId: params.experienceId } : {}),
      updatedAt: nowIso
    };

    const sortedEntries = Object.entries(prevMap)
      .filter(([, entry]: [string, any]) => isValidExpoPushToken(entry?.token))
      .sort((a: [string, any], b: [string, any]) =>
        String(b[1]?.updatedAt || "").localeCompare(String(a[1]?.updatedAt || ""))
      )
      .slice(0, 45);

    const nextMap: Record<string, any> = {};
    const nextTokensSet = new Set<string>();
    for (const [k, entry] of sortedEntries) {
      nextMap[k] = entry;
      nextTokensSet.add(String((entry as any).token).trim());
    }

    const payload: Record<string, any> = {
      routeType: params.routeType,
      tokens: Array.from(nextTokensSet),
      tokensByKey: nextMap,
      updatedAt: nowIso
    };
    if (params.ownerUid) payload.ownerUid = params.ownerUid;
    if (params.emailHash) payload.emailHash = params.emailHash;
    if (params.restaurantId) payload.restaurantId = params.restaurantId;
    if (params.role) payload.role = params.role;
    if (params.driverId) payload.driverId = params.driverId;

    await docRef.set(payload);
    return { ok: true, routeId };
  } catch (err: any) {
    const errMsg = err?.message || String(err);
    console.error(
      `[PushRoute] Upsert failed for ${routeId} (type=${params.routeType}, uid=${params.ownerUid || "none"}):`,
      errMsg
    );
    return { ok: false, routeId, error: errMsg };
  }
}

export async function upsertPushRouteToken(params: {
  routeType: PushRouteType;
  key: string;
  token: string;
  ownerUid?: string | null;
  emailHash?: string | null;
  restaurantId?: string | null;
  role?: string | null;
  driverId?: string | null;
  experienceId?: string | null;
  exclusive?: boolean;
}): Promise<boolean> {
  const result = await upsertPushRouteTokenDetailed(params);
  return result.ok;
}

export async function clearDriverLivePushRoute(driverId: string, ownerUid?: string | null): Promise<boolean> {
  const cleanDriverId = driverId.trim();
  if (!cleanDriverId) return false;
  const routeId = buildPushRouteDocId("driver_live", cleanDriverId);
  memoryPushRoutes.delete(routeId);
  memoryDriverLiveState.set(routeId, null);

  const db = getDb();
  if (!db) return false;
  try {
    const payload: Record<string, any> = {
      routeType: "driver_live",
      driverId: cleanDriverId,
      tokens: [],
      tokensByKey: {},
      updatedAt: new Date().toISOString()
    };
    if (ownerUid) payload.ownerUid = ownerUid;
    await db.collection("push_routes").doc(routeId).set(payload);
    return true;
  } catch (err: any) {
    console.warn(`[PushRoute] Clear driver_live failed for ${routeId}:`, err?.message || err);
    return false;
  }
}

export async function removePushRouteToken(params: {
  routeType: PushRouteType;
  key: string;
  token: string;
  ownerUid?: string | null;
  emailHash?: string | null;
  restaurantId?: string | null;
  role?: string | null;
  driverId?: string | null;
}): Promise<boolean> {
  const db = getDb();
  const cleanKey = params.key.trim();
  const cleanToken = params.token.trim();
  if (!cleanKey || !isValidExpoPushToken(cleanToken)) return false;

  const routeId = buildPushRouteDocId(params.routeType, cleanKey);
  removeMemoryRouteToken(routeId, cleanToken);
  if (params.routeType === "driver_live" && memoryDriverLiveState.get(routeId) === cleanToken) {
    memoryDriverLiveState.set(routeId, null);
  }
  if (!db) return false;

  const nowIso = new Date().toISOString();
  const tokenMapKey = pushRouteTokenKey(cleanToken);

  try {
    const docRef = db.collection("push_routes").doc(routeId);
    const snap = await docRef.get();
    if (!snap.exists) return true;
    const existing = snap.data() || {};
    const prevMap =
      existing.tokensByKey && typeof existing.tokensByKey === "object" && !Array.isArray(existing.tokensByKey)
        ? { ...existing.tokensByKey }
        : {};

    delete prevMap[tokenMapKey];
    const nextMap: Record<string, any> = {};
    const nextTokensSet = new Set<string>();
    for (const [k, entry] of Object.entries(prevMap)) {
      const tok = typeof (entry as any)?.token === "string" ? (entry as any).token.trim() : "";
      if (!tok || tok === cleanToken || !isValidExpoPushToken(tok)) continue;
      nextMap[k] = entry;
      nextTokensSet.add(tok);
    }

    const resolvedOwnerUid = params.ownerUid || existing.ownerUid || null;
    const resolvedEmailHash = params.emailHash || existing.emailHash || null;
    const resolvedRestaurantId = params.restaurantId || existing.restaurantId || null;
    const resolvedRole = params.role || existing.role || null;
    const resolvedDriverId = params.driverId || existing.driverId || null;

    const payload: Record<string, any> = {
      routeType: params.routeType,
      tokens: Array.from(nextTokensSet),
      tokensByKey: nextMap,
      updatedAt: nowIso
    };
    if (resolvedOwnerUid) payload.ownerUid = resolvedOwnerUid;
    if (resolvedEmailHash) payload.emailHash = resolvedEmailHash;
    if (resolvedRestaurantId) payload.restaurantId = resolvedRestaurantId;
    if (resolvedRole) payload.role = resolvedRole;
    if (resolvedDriverId) payload.driverId = resolvedDriverId;

    await docRef.set(payload);
    return true;
  } catch (err: any) {
    console.warn(`[PushRoute] Remove failed for ${routeId}:`, err?.message || err);
    return false;
  }
}

export async function readPushRouteTokens(routeId: string): Promise<string[]> {
  const db = getDb();
  if (!routeId) return [];

  if (routeId.startsWith("drv_") && memoryDriverLiveState.has(routeId)) {
    const liveToken = memoryDriverLiveState.get(routeId);
    if (liveToken === null) return [];
    if (isValidExpoPushToken(liveToken)) return [liveToken];
  }

  const tokens = new Set<string>();
  const addToken = (val: unknown) => {
    if (isValidExpoPushToken(val)) tokens.add(val.trim());
  };

  const memTokens = memoryPushRoutes.get(routeId);
  if (memTokens) {
    memTokens.forEach(addToken);
  }

  if (db) {
    try {
      const snap = await db.collection("push_routes").doc(routeId).get();
      if (snap.exists) {
        const data = snap.data() || {};
        if (Array.isArray(data.tokens)) {
          data.tokens.forEach(addToken);
        }
        if (data.tokensByKey && typeof data.tokensByKey === "object" && !Array.isArray(data.tokensByKey)) {
          Object.values(data.tokensByKey).forEach((entry: any) => {
            addToken(entry?.token);
            if (
              isValidExpoPushToken(entry?.token) &&
              typeof entry?.experienceId === "string" &&
              entry.experienceId.trim() &&
              !expoTokenProjectCache.has(entry.token.trim())
            ) {
              expoTokenProjectCache.set(entry.token.trim(), entry.experienceId.trim());
            }
          });
        }
      }
    } catch {}
  }
  return Array.from(tokens);
}

export const isSystemOwnerEmailServer = (email?: unknown): boolean => {
  if (typeof email !== "string") return false;
  const lower = email.trim().toLowerCase();
  return lower === "236lack@gmail.com" || lower.includes("thewu");
};

export const toMillisSafe = (val: unknown): number => {
  if (typeof val === "number" && Number.isFinite(val)) return val;
  if (typeof val === "string" && val.trim()) {
    const parsed = Date.parse(val);
    return Number.isFinite(parsed) ? parsed : NaN;
  }
  if (val && typeof (val as any).toMillis === "function") {
    try {
      const ms = (val as any).toMillis();
      return Number.isFinite(ms) ? ms : NaN;
    } catch {
      return NaN;
    }
  }
  return NaN;
};

export const expoTokenProjectCache = new Map<string, string>();

export async function pruneUnregisteredExpoTokens(deadTokens: string[]) {
  const db = getDb();
  if (!db || deadTokens.length === 0) return;
  const uniqueDead = Array.from(new Set(deadTokens.filter(isValidExpoPushToken)));
  if (uniqueDead.length === 0) return;

  console.log(`[Expo Push] Pruning ${uniqueDead.length} inactive/unregistered device token(s)...`);
  for (const deadToken of uniqueDead) {
    expoTokenProjectCache.delete(deadToken);
    for (const [rId, set] of memoryPushRoutes.entries()) {
      set.delete(deadToken);
      if (set.size === 0) memoryPushRoutes.delete(rId);
    }
    for (const [drvId, liveTok] of memoryDriverLiveState.entries()) {
      if (liveTok === deadToken) memoryDriverLiveState.set(drvId, null);
    }
    try {
      await db.collection("push_tokens").doc(encodeURIComponent(deadToken)).delete();
    } catch {}
    try {
      const usersByArray = await db.collection("users").where("pushTokens", "array-contains", deadToken).limit(20).get();
      for (const uDoc of usersByArray.docs) {
        const uData = uDoc.data() || {};
        const nextTokens = (Array.isArray(uData.pushTokens) ? uData.pushTokens : []).filter(
          (t: unknown) => typeof t === "string" && t.trim() !== deadToken
        );
        const nextPrimary = uData.pushToken === deadToken ? nextTokens[0] || null : uData.pushToken || null;
        await db.collection("users").doc(uDoc.id).set(
          {
            pushTokens: nextTokens,
            pushToken: nextPrimary
          },
          { merge: true }
        );
      }
    } catch {}
    try {
      const usersByPrimary = await db.collection("users").where("pushToken", "==", deadToken).limit(20).get();
      for (const uDoc of usersByPrimary.docs) {
        const uData = uDoc.data() || {};
        const nextTokens = (Array.isArray(uData.pushTokens) ? uData.pushTokens : []).filter(
          (t: unknown) => typeof t === "string" && t.trim() !== deadToken
        );
        await db.collection("users").doc(uDoc.id).set(
          {
            pushTokens: nextTokens,
            pushToken: nextTokens[0] || null
          },
          { merge: true }
        );
      }
    } catch {}
  }
}

export async function persistTokenProjectMapping(token: string, experienceId: string) {
  const db = getDb();
  const FieldValue = getFieldValue();
  if (!token || !experienceId) return;
  expoTokenProjectCache.set(token, experienceId);
  if (!db) return;
  try {
    await db.collection("push_tokens").doc(encodeURIComponent(token)).set(
      {
        pushToken: token,
        expoExperienceId: experienceId,
        updatedAt: FieldValue.serverTimestamp()
      },
      { merge: true }
    );
  } catch {}
}

export async function sendExpoPushNotification(params: {
  to: string | string[];
  title: string;
  body: string;
  sound?: string;
  channelId?: string;
  priority?: "default" | "normal" | "high";
  mutableContent?: boolean;
  categoryId?: string;
  _contentAvailable?: boolean;
  interruptionLevel?: "active" | "critical" | "passive" | "time-sensitive";
  ttl?: number;
  imageUrl?: string;
  image?: string;
  data?: Record<string, any>;
}) {
  const db = getDb();
  if (!params.to || (Array.isArray(params.to) && params.to.length === 0)) {
    console.log("[Expo Push] No target tokens provided for push notification.");
    return { success: false, error: "No push tokens provided" };
  }

  try {
    const rawCandidates = Array.from(
      new Set(
        (Array.isArray(params.to) ? params.to : [params.to])
          .map((token) => (typeof token === "string" ? token.trim() : ""))
          .filter((token) => token.length > 0)
      )
    );
    const tokens = rawCandidates.filter((token) => isValidExpoPushToken(token));
    if (tokens.length === 0) {
      return { success: false, error: "No valid Expo push tokens provided" };
    }

    if (tokens.length > 1 && db) {
      const uncached = tokens.filter((t) => !expoTokenProjectCache.has(t));
      if (uncached.length > 0) {
        await Promise.allSettled(
          uncached.map(async (tok) => {
            try {
              const snap = await db.collection("push_tokens").doc(encodeURIComponent(tok)).get();
              const expId = snap.exists ? snap.data()?.expoExperienceId : null;
              if (typeof expId === "string" && expId.trim()) {
                expoTokenProjectCache.set(tok, expId.trim());
              }
            } catch {}
          })
        );
      }
    }

    const img = params.imageUrl || params.image || params.data?.imageUrl || params.data?.image || undefined;
    const messages = tokens.map((to) => ({
      to,
      title: params.title,
      body: params.body,
      sound: params.sound || "default",
      channelId: params.channelId || "order_alerts",
      priority: params.priority || "high",
      ttl: params.ttl ?? 3600,
      mutableContent: params.mutableContent ?? true,
      _displayInForeground: true,
      ...(params.categoryId ? { categoryId: params.categoryId } : {}),
      ...(params._contentAvailable !== undefined ? { _contentAvailable: params._contentAvailable } : {}),
      ...(params.interruptionLevel ? { interruptionLevel: params.interruptionLevel } : {}),
      ...(img ? { imageUrl: img, image: img } : {}),
      data: {
        ...(params.data || {}),
        ...(img ? { imageUrl: img, image: img } : {})
      }
    }));

    const ticketData: any[] = [];
    const errors: any[] = [];
    const acceptedTokens: string[] = [];
    const unregisteredTokens: string[] = [];
    const invalidCredentialTokens: string[] = [];
    const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

    const sendBatch = async (messagesToSend: any[]) => {
      let lastErr: any = null;
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          const response = await fetch("https://exp.host/--/api/v2/push/send", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Accept: "application/json",
              "Accept-Encoding": "gzip, deflate"
            },
            body: JSON.stringify(messagesToSend)
          });
          const responseData: any = await response.json().catch(() => ({}));
          const responseErrors = Array.isArray(responseData.errors) ? responseData.errors : [];
          if ((response.status === 429 || response.status >= 500) && attempt < 2) {
            await sleep(attempt === 0 ? 400 : 1000);
            continue;
          }
          return { response, responseData, responseErrors };
        } catch (fetchErr: any) {
          lastErr = fetchErr;
          if (attempt < 2) {
            await sleep(attempt === 0 ? 400 : 1000);
            continue;
          }
        }
      }
      return {
        response: { ok: false, status: 503 } as Response,
        responseData: { error: lastErr?.message || "Network failure contacting Expo Push API" },
        responseErrors: []
      };
    };

    const recordTickets = (
      sentMessages: any[],
      outcome: { response: Response; responseData: any; responseErrors: any[] }
    ) => {
      const tickets = Array.isArray(outcome.responseData.data)
        ? outcome.responseData.data
        : outcome.responseData.data
          ? [outcome.responseData.data]
          : [];
      ticketData.push(...tickets);
      errors.push(...outcome.responseErrors);
      tickets.forEach((ticket: any, idx: number) => {
        const targetToken = sentMessages[idx]?.to;
        if (ticket?.status === "ok") {
          if (targetToken) acceptedTokens.push(targetToken);
        } else {
          errors.push(ticket);
          if (ticket?.details?.error === "DeviceNotRegistered" && targetToken) {
            unregisteredTokens.push(targetToken);
          } else if (ticket?.details?.error === "InvalidCredentials" && targetToken) {
            invalidCredentialTokens.push(targetToken);
          }
        }
      });
    };

    const messagesByProject = new Map<string, any[]>();
    for (const msg of messages) {
      const projectKey = expoTokenProjectCache.get(msg.to) || "__unknown__";
      const bucket = messagesByProject.get(projectKey) || [];
      bucket.push(msg);
      messagesByProject.set(projectKey, bucket);
    }

    for (const [, projectMessages] of messagesByProject.entries()) {
      for (let offset = 0; offset < projectMessages.length; offset += 100) {
        const batch = projectMessages.slice(offset, offset + 100);
        const outcome = await sendBatch(batch);
        const mixedProjectsErr = outcome.responseErrors.find(
          (error: any) => error?.code === "PUSH_TOO_MANY_EXPERIENCE_IDS"
        );

        if ((mixedProjectsErr || (!outcome.response.ok && outcome.response.status === 400)) && batch.length > 1) {
          const subBatches: any[][] = [];
          const mappedTokens = new Set<string>();
          const details = mixedProjectsErr?.details;

          if (details && typeof details === "object" && !Array.isArray(details)) {
            for (const [expId, expTokens] of Object.entries(details)) {
              if (!Array.isArray(expTokens)) continue;
              const expTokenSet = new Set(
                expTokens.filter((t): t is string => typeof t === "string").map((t) => t.trim())
              );
              const matchingMsgs = batch.filter((m) => expTokenSet.has(m.to));
              if (matchingMsgs.length > 0) {
                subBatches.push(matchingMsgs);
                matchingMsgs.forEach((m) => {
                  mappedTokens.add(m.to);
                  void persistTokenProjectMapping(m.to, expId);
                });
              }
            }
          }

          for (const m of batch) {
            if (!mappedTokens.has(m.to)) {
              subBatches.push([m]);
            }
          }

          for (const subBatch of subBatches) {
            const subOutcome = await sendBatch(subBatch);
            if (!subOutcome.response.ok) {
              if (subBatch.length > 1 && subOutcome.response.status === 400) {
                for (const message of subBatch) {
                  const singleOutcome = await sendBatch([message]);
                  if (!singleOutcome.response.ok) {
                    errors.push({ status: singleOutcome.response.status, response: singleOutcome.responseData });
                    continue;
                  }
                  recordTickets([message], singleOutcome);
                }
              } else {
                errors.push({ status: subOutcome.response.status, response: subOutcome.responseData });
              }
              continue;
            }
            recordTickets(subBatch, subOutcome);
          }
          continue;
        }

        if (!outcome.response.ok) {
          errors.push({ status: outcome.response.status, response: outcome.responseData });
          continue;
        }
        recordTickets(batch, outcome);
      }
    }

    const acceptedCount = acceptedTokens.length;
    const tokensToPrune = [...unregisteredTokens, ...(acceptedCount > 0 ? invalidCredentialTokens : [])];
    if (tokensToPrune.length > 0) {
      void pruneUnregisteredExpoTokens(tokensToPrune);
    } else if (acceptedCount === 0 && invalidCredentialTokens.length > 0 && db) {
      void Promise.allSettled(
        Array.from(new Set(invalidCredentialTokens)).map((tok) =>
          db.collection("push_tokens").doc(encodeURIComponent(tok)).set(
            {
              fcmInvalidCredentials: true,
              lastPushError: "InvalidCredentials",
              lastPushErrorAt: new Date().toISOString()
            },
            { merge: true }
          )
        )
      );
    }

    const fcmCredentialsMissing = invalidCredentialTokens.length > 0;
    const success = acceptedCount > 0;
    return {
      success,
      acceptedCount,
      requestedCount: messages.length,
      fcmCredentialsMissing: fcmCredentialsMissing && !success,
      unregisteredCount: tokensToPrune.length,
      acceptedTokens,
      data: ticketData,
      errors,
      ...(fcmCredentialsMissing && !success
        ? { error: "Expo project is missing Android FCM V1 credentials on expo.dev." }
        : {})
    };
  } catch (err: any) {
    console.error("[Expo Push] Failed to dispatch push notification:", err?.message || err);
    return { success: false, error: err?.message || String(err) };
  }
}

export async function collectUserExpoTokens(userId?: string, email?: string): Promise<string[]> {
  const db = getDb();
  const tokens = new Set<string>();
  if (!db) return [];

  const addToken = (val: unknown) => {
    if (isValidExpoPushToken(val)) tokens.add(val.trim());
  };

  const cleanUid = typeof userId === "string" ? userId.trim() : "";
  if (cleanUid) {
    try {
      const routeTokens = await readPushRouteTokens(buildPushRouteDocId("user", cleanUid));
      routeTokens.forEach(addToken);
    } catch {}
    try {
      const uSnap = await db.collection("users").doc(cleanUid).get();
      if (uSnap.exists) {
        const uData = uSnap.data() || {};
        addToken(uData.pushToken);
        if (Array.isArray(uData.pushTokens)) uData.pushTokens.forEach(addToken);
      }
    } catch {}
    try {
      const ptSnap = await db.collection("push_tokens").where("userId", "==", cleanUid).get();
      ptSnap.forEach((docSnap: any) => {
        const d = docSnap.data();
        if (d?.loggedOutAt) return;
        addToken(d?.pushToken);
      });
    } catch {}
  }

  const cleanEmail = typeof email === "string" ? email.trim().toLowerCase() : "";
  if (cleanEmail) {
    const emailHash = hashPushEmail(cleanEmail);
    if (emailHash) {
      try {
        const routeTokens = await readPushRouteTokens(buildPushRouteDocId("email_hash", emailHash));
        routeTokens.forEach(addToken);
      } catch {}
    }
    try {
      const uByEmailSnap = await db.collection("users").where("email", "==", cleanEmail).get();
      uByEmailSnap.forEach((docSnap: any) => {
        const uData = docSnap.data() || {};
        addToken(uData.pushToken);
        if (Array.isArray(uData.pushTokens)) uData.pushTokens.forEach(addToken);
      });
    } catch {}
    try {
      const ptByEmailSnap = await db.collection("push_tokens").where("userEmail", "==", cleanEmail).get();
      ptByEmailSnap.forEach((docSnap: any) => {
        const d = docSnap.data();
        if (d?.loggedOutAt) return;
        addToken(d?.pushToken);
      });
    } catch {}
    try {
      const ptByLowerSnap = await db.collection("push_tokens").where("userEmailLower", "==", cleanEmail).get();
      ptByLowerSnap.forEach((docSnap: any) => {
        const d = docSnap.data();
        if (d?.loggedOutAt) return;
        addToken(d?.pushToken);
      });
    } catch {}
  }

  return Array.from(tokens);
}

export async function collectAdminPushTokens(): Promise<string[]> {
  const db = getDb();
  if (!db) return [];
  const tokens = new Set<string>();
  const adminUserIds = new Set<string>();
  const adminEmails = new Set<string>(["236lack@gmail.com"]);

  const addToken = (val: unknown) => {
    if (isValidExpoPushToken(val)) tokens.add(val.trim());
  };

  await Promise.allSettled(
    ADMIN_PUSH_ROLES.map(async (r) => {
      try {
        const routeTokens = await readPushRouteTokens(buildPushRouteDocId("role", r));
        routeTokens.forEach(addToken);
      } catch {}
    })
  );

  try {
    for (const r of ADMIN_PUSH_ROLES) {
      const usersSnap = await db.collection("users").where("role", "==", r).get();
      usersSnap.forEach((docSnap: any) => {
        const u = docSnap.data() || {};
        if (docSnap.id) adminUserIds.add(docSnap.id);
        if (typeof u.email === "string" && u.email.trim()) {
          adminEmails.add(u.email.trim().toLowerCase());
        }
        addToken(u.pushToken);
        if (Array.isArray(u.pushTokens)) u.pushTokens.forEach(addToken);
      });

      const authSnap = await db.collection("authorized_users").where("role", "==", r).get();
      authSnap.forEach((docSnap: any) => {
        const a = docSnap.data() || {};
        if (typeof a.accessCodeVerifiedUid === "string" && a.accessCodeVerifiedUid.trim()) {
          adminUserIds.add(a.accessCodeVerifiedUid.trim());
        }
        const rawEmail =
          typeof a.email === "string" && a.email.includes("@")
            ? a.email
            : typeof docSnap.id === "string" && docSnap.id.includes("@")
              ? docSnap.id
              : "";
        if (rawEmail) adminEmails.add(rawEmail.trim().toLowerCase());
      });

      const ptRoleSnap = await db.collection("push_tokens").where("role", "==", r).get();
      ptRoleSnap.forEach((docSnap: any) => {
        const d = docSnap.data();
        if (d?.loggedOutAt) return;
        addToken(d?.pushToken);
      });
    }
  } catch (err: any) {
    console.warn("[Admin Push] Role lookup notice:", err?.message || err);
  }

  await Promise.allSettled([
    ...Array.from(adminUserIds).map(async (uid) => {
      try {
        const resolved = await collectUserExpoTokens(uid, undefined);
        resolved.forEach(addToken);
      } catch {}
    }),
    ...Array.from(adminEmails).map(async (emailLower) => {
      try {
        const resolved = await collectUserExpoTokens(undefined, emailLower);
        resolved.forEach(addToken);
      } catch {}
    })
  ]);

  return Array.from(tokens);
}

export async function collectCustomerPushTokensServer(
  customerId?: string,
  customerEmail?: string,
  fallbackToken?: string
): Promise<string[]> {
  const db = getDb();
  const tokens = new Set<string>();
  const addToken = (t: unknown) => {
    if (isValidExpoPushToken(t)) tokens.add(t.trim());
  };

  addToken(fallbackToken);
  if (!db) return Array.from(tokens);

  let resolvedEmail = typeof customerEmail === "string" ? customerEmail.trim() : "";
  const cleanUid = typeof customerId === "string" ? customerId.trim() : "";

  if (cleanUid) {
    try {
      const routeTokens = await readPushRouteTokens(buildPushRouteDocId("user", cleanUid));
      routeTokens.forEach(addToken);
    } catch {}
    try {
      const userSnap = await db.collection("users").doc(cleanUid).get();
      if (userSnap.exists) {
        const u = userSnap.data() || {};
        addToken(u.pushToken);
        if (Array.isArray(u.pushTokens)) u.pushTokens.forEach(addToken);
        if (!resolvedEmail && typeof u.email === "string") {
          resolvedEmail = u.email.trim();
        }
      }
    } catch {}

    try {
      const regSnap = await db.collection("push_tokens").where("userId", "==", cleanUid).get();
      regSnap.forEach((docSnap: any) => {
        const d = docSnap.data();
        if (d?.loggedOutAt) return;
        addToken(d?.pushToken);
      });
    } catch {}
  }

  if (resolvedEmail && resolvedEmail.includes("@")) {
    const emailHash = hashPushEmail(resolvedEmail);
    if (emailHash) {
      try {
        const routeTokens = await readPushRouteTokens(buildPushRouteDocId("email_hash", emailHash));
        routeTokens.forEach(addToken);
      } catch {}
    }

    const variants = Array.from(new Set([resolvedEmail, resolvedEmail.toLowerCase()]));
    for (const em of variants) {
      try {
        const uByEmail = await db.collection("users").where("email", "==", em).limit(5).get();
        uByEmail.forEach((docSnap: any) => {
          const u = docSnap.data() || {};
          addToken(u.pushToken);
          if (Array.isArray(u.pushTokens)) u.pushTokens.forEach(addToken);
        });
      } catch {}

      try {
        const tByEmail = await db.collection("push_tokens").where("userEmail", "==", em).get();
        tByEmail.forEach((docSnap: any) => {
          const d = docSnap.data();
          if (d?.loggedOutAt) return;
          addToken(d?.pushToken);
        });
      } catch {}

      try {
        const tByLower = await db.collection("push_tokens").where("userEmailLower", "==", em.toLowerCase()).get();
        tByLower.forEach((docSnap: any) => {
          const d = docSnap.data();
          if (d?.loggedOutAt) return;
          addToken(d?.pushToken);
        });
      } catch {}
    }
  }

  return Array.from(tokens);
}
