import { doc, getDoc, setDoc, arrayUnion } from 'firebase/firestore';
import { db, auth } from '../firebase';

export const AUTO_LOGOUT_REASON_KEY = 'crave_auto_logout_reason';
export const PENDING_AUTO_LOGOUT_KEY = 'crave_pending_auto_logout';
export const AUTO_LOGOUT_REASON_MISSING_PUSH_TOKEN = 'missing_push_token';

interface ConfirmedPushScope {
  syncedAt: number;
  restaurantId: string | null;
  role: string | null;
}

let currentActiveRestaurantId: string | null = null;
const confirmedSyncMap = new Map<string, ConfirmedPushScope>();
const confirmedUserProfileTokens = new Set<string>();
const inFlightSaves = new Map<string, Promise<boolean>>();
let lastFailedSaveAtMs = 0;
let consecutiveSaveFailures = 0;

const EXPO_TOKEN_REGEX = /^(ExponentPushToken|ExpoPushToken)\[[^\]]+\]$/;

export function isValidExpoPushToken(token: unknown): token is string {
  return typeof token === 'string' && EXPO_TOKEN_REGEX.test(token.trim());
}

export function getActiveExpoPlatform(): string {
  if (typeof window === 'undefined') return 'unknown';
  const win = window as any;
  const cachedHint =
    win.NATIVE_PUSH_PLATFORM ||
    (() => {
      try {
        return localStorage.getItem('crave_native_push_platform');
      } catch {
        return '';
      }
    })();
  if (typeof cachedHint === 'string' && cachedHint.trim()) {
    return cachedHint.trim().toLowerCase();
  }
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent || '' : '';
  if (/Android/i.test(ua)) return 'android';
  if (/iPhone|iPad|iPod/i.test(ua)) return 'ios';
  return 'unknown';
}

export function getActiveExpoPushToken(): string | null {
  if (typeof window === 'undefined') return null;
  const win = window as any;
  const candidates = [
    win.NATIVE_PUSH_TOKEN,
    win.expoPushToken,
    (() => {
      try {
        return localStorage.getItem('crave_native_push_token');
      } catch {
        return null;
      }
    })(),
    (() => {
      try {
        return localStorage.getItem('native_expo_push_token');
      } catch {
        return null;
      }
    })(),
  ];

  for (const candidate of candidates) {
    if (isValidExpoPushToken(candidate)) {
      return candidate.trim();
    }
  }
  return null;
}

function isScopeConfirmed(
  userId: string,
  token: string,
  restaurantId?: string | null,
  role?: string | null
): boolean {
  const entry = confirmedSyncMap.get(`${userId}|${token}`);
  if (!entry) return false;
  const cleanRestId = typeof restaurantId === 'string' && restaurantId.trim() ? restaurantId.trim() : null;
  const cleanRole = typeof role === 'string' && role.trim() ? role.trim().toLowerCase() : null;
  if (cleanRestId && entry.restaurantId !== cleanRestId) return false;
  if (cleanRole && entry.role !== cleanRole) return false;
  return true;
}

function markScopeConfirmed(
  userId: string,
  token: string,
  restaurantId?: string | null,
  role?: string | null
) {
  const key = `${userId}|${token}`;
  const prev = confirmedSyncMap.get(key);
  const cleanRestId = typeof restaurantId === 'string' && restaurantId.trim() ? restaurantId.trim() : null;
  const cleanRole = typeof role === 'string' && role.trim() ? role.trim().toLowerCase() : null;
  confirmedSyncMap.set(key, {
    syncedAt: Date.now(),
    restaurantId: cleanRestId || prev?.restaurantId || null,
    role: cleanRole || prev?.role || null,
  });
}

export function hasConfirmedPushTokenForUser(
  userId?: string | null,
  restaurantId?: string | null,
  role?: string | null
): boolean {
  if (!userId) return false;
  const activeToken = getActiveExpoPushToken();
  if (!activeToken) return false;
  return isScopeConfirmed(userId, activeToken, restaurantId, role);
}

export function setActivePushRestaurantId(restaurantId?: string | null) {
  currentActiveRestaurantId = typeof restaurantId === 'string' && restaurantId.trim()
    ? restaurantId.trim()
    : null;
}

export function resetPushTokenSyncState() {
  currentActiveRestaurantId = null;
  confirmedSyncMap.clear();
  confirmedUserProfileTokens.clear();
  inFlightSaves.clear();
  lastFailedSaveAtMs = 0;
  consecutiveSaveFailures = 0;
}

export function clearNativePushTokens() {
  resetPushTokenSyncState();
  if (typeof window !== 'undefined') {
    const win = window as any;
    try {
      delete win.NATIVE_PUSH_TOKEN;
      delete win.expoPushToken;
      delete win.NATIVE_PUSH_PLATFORM;
    } catch {
      win.NATIVE_PUSH_TOKEN = undefined;
      win.expoPushToken = undefined;
      win.NATIVE_PUSH_PLATFORM = undefined;
    }
    try {
      localStorage.removeItem('crave_native_push_token');
      localStorage.removeItem('native_expo_push_token');
      localStorage.removeItem('crave_native_push_platform');
    } catch {}
  }
}

const CLIENT_STAFF_ROUTE_ROLES = new Set(['owner', 'admin', 'admin_senior', 'admin_junior', 'accountant']);

async function sha256HexClient(input: string): Promise<string> {
  try {
    if (typeof window !== 'undefined' && window.crypto?.subtle) {
      const encoded = new TextEncoder().encode(input);
      const digest = await window.crypto.subtle.digest('SHA-256', encoded);
      return Array.from(new Uint8Array(digest))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
    }
  } catch {}
  return '';
}

async function upsertClientPushRoute(params: {
  routeType: 'user' | 'email_hash' | 'restaurant' | 'role';
  key: string;
  token: string;
  ownerUid?: string | null;
  emailHash?: string | null;
  restaurantId?: string | null;
  role?: string | null;
}): Promise<boolean> {
  const cleanKey = params.key.trim();
  const cleanToken = params.token.trim();
  if (!cleanKey || !isValidExpoPushToken(cleanToken)) return false;

  const prefix =
    params.routeType === 'user'
      ? 'uid_'
      : params.routeType === 'email_hash'
        ? 'em_'
        : params.routeType === 'restaurant'
          ? 'rest_'
          : 'role_';
  const routeId = `${prefix}${cleanKey}`;
  const tokenHash = (await sha256HexClient(cleanToken)).slice(0, 24) || cleanToken.replace(/[^A-Za-z0-9]/g, '').slice(-24);
  const tokenMapKey = `t_${tokenHash}`;
  const nowIso = new Date().toISOString();

  try {
    const routeRef = doc(db, 'push_routes', routeId);
    const snap = await getDoc(routeRef).catch(() => null);
    const existing = snap && snap.exists() ? snap.data() || {} : {};
    const prevMap =
      existing.tokensByKey && typeof existing.tokensByKey === 'object' && !Array.isArray(existing.tokensByKey)
        ? { ...existing.tokensByKey }
        : {};

    prevMap[tokenMapKey] = {
      token: cleanToken,
      ...(params.ownerUid ? { uid: params.ownerUid } : {}),
      ...(params.emailHash ? { emailHash: params.emailHash } : {}),
      updatedAt: nowIso,
    };

    const sortedEntries = Object.entries(prevMap)
      .filter(([, entry]: [string, any]) => isValidExpoPushToken(entry?.token))
      .sort((a: [string, any], b: [string, any]) =>
        String(b[1]?.updatedAt || '').localeCompare(String(a[1]?.updatedAt || ''))
      )
      .slice(0, 45);

    const nextMap: Record<string, any> = {};
    const nextTokens = new Set<string>();
    for (const [k, entry] of sortedEntries) {
      nextMap[k] = entry;
      nextTokens.add(String((entry as any).token).trim());
    }

    const payload: Record<string, any> = {
      routeType: params.routeType,
      tokens: Array.from(nextTokens),
      tokensByKey: nextMap,
      updatedAt: nowIso,
    };
    if (params.ownerUid) payload.ownerUid = params.ownerUid;
    if (params.emailHash) payload.emailHash = params.emailHash;
    if (params.restaurantId) payload.restaurantId = params.restaurantId;
    if (params.role) payload.role = params.role;

    await setDoc(routeRef, payload);
    return true;
  } catch {
    return false;
  }
}

/**
 * Registers an Expo Push Token with the backend database and updates the user's Firestore document.
 */
export async function savePushTokenToUserAccount(
  token: string,
  userId?: string,
  restaurantId?: string,
  userRole?: string,
  options?: { platform?: string; syncLocalCache?: boolean }
): Promise<boolean> {
  if (!token || typeof token !== 'string' || !token.trim()) return false;

  const trimmedToken = token.trim();
  if (!EXPO_TOKEN_REGEX.test(trimmedToken)) {
    console.warn('[Expo Push] Ignoring non-Expo push token string:', trimmedToken.slice(0, 30));
    return false;
  }

  const activeUserId = userId || auth.currentUser?.uid || null;
  const activeEmail = auth.currentUser?.email ? auth.currentUser.email.trim().toLowerCase() : null;
  const activeRestaurantId = restaurantId?.trim() || currentActiveRestaurantId || null;
  const cleanInputRole = typeof userRole === 'string' && userRole.trim() ? userRole.trim().toLowerCase() : null;
  const resolvedPlatform =
    (typeof options?.platform === 'string' && options.platform.trim()
      ? options.platform.trim().toLowerCase()
      : null) || getActiveExpoPlatform();

  // Only persist into current-device local cache for this device's own token
  if (options?.syncLocalCache !== false && typeof window !== 'undefined') {
    try {
      localStorage.setItem('crave_native_push_token', trimmedToken);
      localStorage.setItem('native_expo_push_token', trimmedToken);
      if (resolvedPlatform && resolvedPlatform !== 'unknown') {
        localStorage.setItem('crave_native_push_platform', resolvedPlatform);
        (window as any).NATIVE_PUSH_PLATFORM = resolvedPlatform;
      }
      (window as any).NATIVE_PUSH_TOKEN = trimmedToken;
      (window as any).expoPushToken = trimmedToken;
    } catch {}
  }

  const currentUser = auth.currentUser;
  const idToken = currentUser ? await currentUser.getIdToken().catch(() => '') : '';

  // Wait until Firebase sign-in has an ID token before syncing to the authenticated backend
  if (!activeUserId || !idToken) {
    return false;
  }

  // If already confirmed for this exact user/token/restaurant/role, skip duplicate network/Firestore call
  if (isScopeConfirmed(activeUserId, trimmedToken, activeRestaurantId, cleanInputRole)) {
    return true;
  }

  const saveKey = `${trimmedToken}|${activeUserId}|${activeRestaurantId || ''}|${cleanInputRole || ''}`;
  const existingPromise = inFlightSaves.get(saveKey);
  if (existingPromise) {
    return existingPromise;
  }

  const runSave = (async (): Promise<boolean> => {
    console.log(
      '[Expo Push] Registering push token:',
      trimmedToken,
      'platform:',
      resolvedPlatform,
      'userId:',
      activeUserId
    );

    const postTokenToEndpoint = async (
      endpoint: string,
      payload: string
    ): Promise<{ ok: boolean; shouldTryAlias: boolean; error?: string }> => {
      try {
        const response = await fetch(endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Firebase-Auth': idToken,
            'Authorization': `Bearer ${idToken}`
          },
          body: payload,
        });
        const contentType = response.headers.get('content-type') || '';
        const data = contentType.includes('application/json') ? await response.json().catch(() => null) : null;
        if (!response.ok || response.status === 202 || !contentType.includes('application/json')) {
          return {
            ok: false,
            shouldTryAlias: response.status === 404 || response.status === 405 || !contentType.includes('application/json'),
            error: data?.error || `HTTP ${response.status}`,
          };
        }
        return {
          ok: Boolean(data?.success),
          shouldTryAlias: false,
          error: data?.error,
        };
      } catch (netErr: any) {
        return {
          ok: false,
          shouldTryAlias: true,
          error: netErr?.message || 'Network failure',
        };
      }
    };

    // 1. Send token to backend database endpoint
    let backendSaved = false;
    try {
      const payload = JSON.stringify({
        expoPushToken: trimmedToken, // e.g. "ExponentPushToken[xxxxxxxxxxxx]"
        pushToken: trimmedToken,
        userId: activeUserId,
        userEmail: activeEmail,
        platform: resolvedPlatform,
        userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : undefined,
        ...(cleanInputRole ? { userRole: cleanInputRole } : {}),
        firebaseIdToken: idToken,
        ...(activeRestaurantId ? { restaurantId: activeRestaurantId } : {}),
        timestamp: new Date().toISOString()
      });

      const primaryRes = await postTokenToEndpoint('/api/save-push-token', payload);
      backendSaved = primaryRes.ok;
      if (backendSaved) {
        console.log('[Expo Push] Push token saved successfully to /api/save-push-token!');
      } else {
        if (primaryRes.shouldTryAlias) {
          const aliasRes = await postTokenToEndpoint('/api/save-token', payload);
          backendSaved = aliasRes.ok;
          if (backendSaved) {
            console.log('[Expo Push] Push token saved successfully to /api/save-token!');
          } else {
            console.warn('[Expo Push] Backend push token sync failed:', aliasRes.error || primaryRes.error);
          }
        } else {
          console.warn('[Expo Push] Backend push token sync failed, triggering Firestore fallback:', primaryRes.error);
        }
      }
    } catch (error) {
      console.error('[Expo Push] Error saving push token to backend API:', error);
    }

    // 2. Direct Firestore sync fallback + one-time user doc array merge per session
    let firestoreSaved = false;
    let clientRouteSaved = false;
    const profileTokenKey = `${activeUserId}|${trimmedToken}`;
    const shouldMergeUserProfile = !confirmedUserProfileTokens.has(profileTokenKey) || !backendSaved;

    if (shouldMergeUserProfile) {
      try {
        const userRef = doc(db, 'users', activeUserId);
        await setDoc(
          userRef,
          {
            pushToken: trimmedToken,
            expoPushToken: trimmedToken,
            pushTokens: arrayUnion(trimmedToken),
            updatedAt: new Date().toISOString()
          },
          { merge: true }
        );
        firestoreSaved = true;
        confirmedUserProfileTokens.add(profileTokenKey);
        console.log('[Expo Push] Updated user document in Firestore with push token.');
      } catch (fsErr) {
        console.warn('[Expo Push] Non-fatal user document push token sync notice:', fsErr);
      }
    }

    if (backendSaved) {
      markScopeConfirmed(activeUserId, trimmedToken, activeRestaurantId, cleanInputRole);
      lastFailedSaveAtMs = 0;
      consecutiveSaveFailures = 0;
      return true;
    }

    // Backend did not confirm route persistence -> execute direct Firestore route & push_tokens fallback
    try {
      const emailHash = activeEmail ? await sha256HexClient(activeEmail) : '';
      const userRoutePromise = upsertClientPushRoute({
        routeType: 'user',
        key: activeUserId,
        ownerUid: activeUserId,
        token: trimmedToken,
      });
      const emailRoutePromise = emailHash
        ? upsertClientPushRoute({
            routeType: 'email_hash',
            key: emailHash,
            ownerUid: activeUserId,
            emailHash,
            token: trimmedToken,
          })
        : Promise.resolve(true);
      const restRoutePromise = activeRestaurantId
        ? upsertClientPushRoute({
            routeType: 'restaurant',
            key: activeRestaurantId,
            restaurantId: activeRestaurantId,
            ownerUid: activeUserId,
            emailHash: emailHash || null,
            token: trimmedToken,
          })
        : Promise.resolve(true);
      const roleRoutePromise =
        cleanInputRole && CLIENT_STAFF_ROUTE_ROLES.has(cleanInputRole)
          ? upsertClientPushRoute({
              routeType: 'role',
              key: cleanInputRole,
              role: cleanInputRole,
              ownerUid: activeUserId,
              token: trimmedToken,
            })
          : Promise.resolve(true);

      const tokenDocPromise = setDoc(
        doc(db, 'push_tokens', encodeURIComponent(trimmedToken)),
        {
          pushToken: trimmedToken,
          userId: activeUserId,
          platform: resolvedPlatform,
          ...(activeEmail ? { userEmail: activeEmail, userEmailLower: activeEmail } : {}),
          ...(activeRestaurantId ? { restaurantId: activeRestaurantId } : {}),
          ...(cleanInputRole ? { role: cleanInputRole } : {}),
          loggedOutAt: null,
          updatedAt: new Date().toISOString(),
        },
        { merge: true }
      )
        .then(() => true)
        .catch(() => false);

      const [userRouteOk, emailRouteOk, restRouteOk, , tokenDocOk] = await Promise.all([
        userRoutePromise,
        emailRoutePromise,
        restRoutePromise,
        roleRoutePromise,
        tokenDocPromise,
      ]);

      clientRouteSaved = userRouteOk === true && emailRouteOk === true && restRouteOk === true && tokenDocOk === true;
      if (clientRouteSaved) {
        markScopeConfirmed(activeUserId, trimmedToken, activeRestaurantId, cleanInputRole);
        lastFailedSaveAtMs = 0;
        consecutiveSaveFailures = 0;
        console.log('[Expo Push] Direct Firestore fallback confirmed push routes.');
      } else {
        lastFailedSaveAtMs = Date.now();
        consecutiveSaveFailures = Math.min(consecutiveSaveFailures + 1, 6);
        console.warn('[Expo Push] Direct Firestore fallback incomplete:', {
          userRouteOk,
          emailRouteOk,
          restRouteOk,
          tokenDocOk,
        });
      }
    } catch (fallbackErr) {
      lastFailedSaveAtMs = Date.now();
      consecutiveSaveFailures = Math.min(consecutiveSaveFailures + 1, 6);
      console.warn('[Expo Push] Direct Firestore fallback failed:', fallbackErr);
    }

    return backendSaved || clientRouteSaved || firestoreSaved;
  })().finally(() => {
    inFlightSaves.delete(saveKey);
  });

  inFlightSaves.set(saveKey, runSave);
  return runSave;
}

/**
 * Disassociates an Expo push token cleanly from the user, email, restaurant, and driver routes on logout.
 */
export async function disassociatePushTokenOnLogout(params: {
  userId: string;
  pushToken: string;
  idToken?: string;
  userEmail?: string | null;
  restaurantId?: string | null;
}): Promise<boolean> {
  const cleanToken = typeof params.pushToken === 'string' ? params.pushToken.trim() : '';
  if (!params.userId || !isValidExpoPushToken(cleanToken)) return false;

  const resolvedIdToken =
    params.idToken ||
    (auth.currentUser ? await auth.currentUser.getIdToken().catch(() => '') : '');
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (resolvedIdToken) {
    headers['X-Firebase-Auth'] = resolvedIdToken;
    headers['Authorization'] = `Bearer ${resolvedIdToken}`;
  }

  try {
    const response = await fetch('/api/save-push-token', {
      method: 'POST',
      headers,
      keepalive: true,
      body: JSON.stringify({
        userId: params.userId,
        userEmail: params.userEmail || auth.currentUser?.email || undefined,
        ...(params.restaurantId ? { restaurantId: params.restaurantId } : {}),
        expoPushToken: cleanToken,
        pushToken: cleanToken,
        action: 'logout',
        ...(resolvedIdToken ? { firebaseIdToken: resolvedIdToken } : {})
      })
    });
    return response.ok;
  } catch {
    return false;
  }
}

/**
 * Re-associates the cached native push token when an authenticated session becomes available.
 */
export function relinkPushTokenToUser(user: { uid: string; email?: string | null }, restaurantId?: string) {
  if (!user?.uid) return;
  try {
    const token = getActiveExpoPushToken();
    if (token) {
      void savePushTokenToUserAccount(token, user.uid, restaurantId, undefined, {
        platform: getActiveExpoPlatform(),
      });
    }
  } catch {}
}

/**
 * Dispatches an Expo Push Notification to a restaurant's signed-in devices when an order is created.
 */
export async function dispatchNewOrderPush(payload: {
  orderId: string;
  restaurantId: string;
  restaurantName?: string;
  customerName?: string;
  totalAmount: number;
  itemsCount?: number;
}) {
  try {
    const currentUser = auth.currentUser;
    const idToken = currentUser ? await currentUser.getIdToken() : '';
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (idToken) {
      headers['X-Firebase-Auth'] = idToken;
    }
    const response = await fetch('/api/notify-new-order', {
      method: 'POST',
      headers,
      body: JSON.stringify({ ...payload, ...(idToken ? { firebaseIdToken: idToken } : {}) })
    });
    const data = await response.json().catch(() => ({}));
    console.log('[Expo Push] New order push dispatch result:', data);
    return data;
  } catch (err) {
    console.warn('[Expo Push] Error triggering new order push:', err);
    return null;
  }
}

/**
 * Dispatches an Expo Push Notification to the candidate driver when an order is offered.
 */
export async function dispatchDriverOfferPush(payload: {
  orderId: string;
  driverId: string;
  restaurantName?: string;
  distanceKm?: number;
  earnings?: number;
}) {
  try {
    const currentUser = auth.currentUser;
    const idToken = currentUser ? await currentUser.getIdToken().catch(() => '') : '';
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (idToken) {
      headers['X-Firebase-Auth'] = idToken;
      headers['Authorization'] = `Bearer ${idToken}`;
    }
    const response = await fetch('/api/notify-driver-offer', {
      method: 'POST',
      headers,
      body: JSON.stringify({ ...payload, ...(idToken ? { firebaseIdToken: idToken } : {}) })
    });
    const data = await response.json().catch(() => ({}));
    console.log('[Expo Push] Driver offer push dispatch result:', data);
    return data;
  } catch (err) {
    console.warn('[Expo Push] Error triggering driver offer push:', err);
    return null;
  }
}

/**
 * Dispatches an Expo Push Notification to the customer when the driver arrives outside.
 */
export async function dispatchDriverArrivedPush(payload: {
  orderId: string;
  customerId?: string;
  customerName?: string;
  driverName?: string;
  deliveryPin?: string;
  restaurantName?: string;
}) {
  try {
    const currentUser = auth.currentUser;
    const idToken = currentUser ? await currentUser.getIdToken().catch(() => '') : '';
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (idToken) {
      headers['X-Firebase-Auth'] = idToken;
      headers['Authorization'] = `Bearer ${idToken}`;
    }
    const response = await fetch('/api/notify-customer-driver-arrival', {
      method: 'POST',
      headers,
      body: JSON.stringify({ ...payload, ...(idToken ? { firebaseIdToken: idToken } : {}) })
    });
    const data = await response.json().catch(() => ({}));
    console.log('[Expo Push] Driver arrival push dispatch result:', data);
    return data;
  } catch (err) {
    console.warn('[Expo Push] Error triggering customer arrival push:', err);
    return null;
  }
}

/**
 * Dispatches an Expo Push Notification to the customer's phone when their pickup order is ready at the restaurant.
 */
export async function dispatchCustomerReadyForPickupPush(payload: {
  orderId: string;
}): Promise<{ success: boolean; sentCount?: number; error?: string }> {
  try {
    const currentUser = auth.currentUser;
    const idToken = currentUser ? await currentUser.getIdToken() : '';
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (idToken) {
      headers['X-Firebase-Auth'] = idToken;
    }
    const response = await fetch('/api/notify-customer-ready-for-pickup', {
      method: 'POST',
      headers,
      body: JSON.stringify({ orderId: payload.orderId, ...(idToken ? { firebaseIdToken: idToken } : {}) })
    });
    const data = await response.json().catch(() => ({}));
    console.log('[Expo Push] Customer ready-for-pickup push result:', data);
    if (!response.ok) {
      return { success: false, error: data?.error || `HTTP ${response.status}` };
    }
    return data;
  } catch (err: any) {
    console.warn('[Expo Push] Error triggering customer ready-for-pickup push:', err);
    return { success: false, error: err?.message || 'Network error dispatching push notification' };
  }
}

/**
 * Dispatches an Expo Push Notification for an order-specific message between restaurant and customer.
 */
export async function dispatchOrderMessagePush(payload: {
  orderId: string;
  text: string;
  senderRole: 'restaurant' | 'customer';
}): Promise<{ success: boolean; sentCount?: number; noTokensRegistered?: boolean; error?: string }> {
  try {
    const currentUser = auth.currentUser;
    const idToken = currentUser ? await currentUser.getIdToken() : '';
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (idToken) {
      headers['X-Firebase-Auth'] = idToken;
    }
    const response = await fetch('/api/notify-order-message', {
      method: 'POST',
      headers,
      keepalive: true,
      body: JSON.stringify({ ...payload, ...(idToken ? { firebaseIdToken: idToken } : {}) })
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      return { success: false, error: data?.error || `HTTP ${response.status}` };
    }
    return data;
  } catch (err: any) {
    console.warn('[Expo Push] Error dispatching order message push:', err);
    return { success: false, error: err?.message || 'Network error dispatching order message push' };
  }
}

/**
 * Initializes listeners for Expo native push tokens via window injection, callbacks, and postMessage.
 */
export function initExpoPushTokenListeners() {
  if (typeof window === 'undefined') return () => {};

  const win = window as any;

  const acceptIncomingToken = (rawToken: string, platformHint?: string) => {
    if (!rawToken || typeof rawToken !== 'string') return;
    const cleanToken = rawToken.trim();
    if (!isValidExpoPushToken(cleanToken)) return;
    const resolvedPlatform =
      (typeof platformHint === 'string' && platformHint.trim() ? platformHint.trim().toLowerCase() : null) ||
      getActiveExpoPlatform();

    win.NATIVE_PUSH_TOKEN = cleanToken;
    win.expoPushToken = cleanToken;
    if (resolvedPlatform && resolvedPlatform !== 'unknown') {
      win.NATIVE_PUSH_PLATFORM = resolvedPlatform;
    }
    try {
      localStorage.setItem('crave_native_push_token', cleanToken);
      localStorage.setItem('native_expo_push_token', cleanToken);
      if (resolvedPlatform && resolvedPlatform !== 'unknown') {
        localStorage.setItem('crave_native_push_platform', resolvedPlatform);
      }
    } catch {}

    const currentUid = auth.currentUser?.uid || undefined;
    if (currentUid) {
      void savePushTokenToUserAccount(cleanToken, currentUid, currentActiveRestaurantId || undefined, undefined, {
        platform: resolvedPlatform,
      });
    }
  };

  // Expose synchronous hook for pre-boot index.html bridge
  win.__craveSyncQueuedExpoToken = (token: string, platform?: string) => {
    acceptIncomingToken(token, platform);
  };

  // 1. Check if token was passed via URL params or cached in localStorage / window
  try {
    const searchParams = new URLSearchParams(window.location.search);
    const urlPushToken = searchParams.get('pushToken') || searchParams.get('expoPushToken') || searchParams.get('nativePushToken');
    const urlPlatform = searchParams.get('platform') || undefined;
    const initialToken =
      (isValidExpoPushToken(urlPushToken) ? urlPushToken.trim() : null) || getActiveExpoPushToken();
    if (initialToken) {
      acceptIncomingToken(initialToken, urlPlatform);
    }
  } catch {}

  // 2. Callback functions called by TestFlight / Expo iOS & Android wrapper
  win.receiveExpoToken = function(token: string, platform?: string) {
    if (!token || typeof token !== 'string') return;
    console.log('[Expo Push] receiveExpoToken invoked with token:', token.trim(), 'platform:', platform);
    acceptIncomingToken(token, platform);
  };

  win.handleNativePushToken = function(token: string, platform?: string) {
    if (!token || typeof token !== 'string') return;
    console.log('[Expo Push] handleNativePushToken called with token:', token.trim(), 'platform:', platform);
    acceptIncomingToken(token, platform);
  };

  const handleQueuedEvent = (event: any) => {
    const detail = event?.detail;
    if (detail?.token) {
      acceptIncomingToken(String(detail.token), detail.platform);
    }
  };

  // 3. Request push token actively from native Expo React Native WebView wrapper
  if (win.ReactNativeWebView?.postMessage) {
    try {
      win.ReactNativeWebView.postMessage(JSON.stringify({ type: 'GET_PUSH_TOKEN' }));
      win.ReactNativeWebView.postMessage(JSON.stringify({ type: 'REQUEST_PUSH_TOKEN' }));
    } catch {}
  }

  // 4. Listen for postMessage from React Native WebView (window & document for Android/iOS parity)
  const handleMessage = (event: MessageEvent) => {
    try {
      if (typeof event.data === 'string' && isValidExpoPushToken(event.data)) {
        const rawTok = event.data.trim();
        console.log('[Expo Push] Received raw Expo token string via postMessage:', rawTok);
        acceptIncomingToken(rawTok);
        return;
      }
      const data = typeof event.data === 'string' ? JSON.parse(event.data) : event.data;
      const incomingToken =
        data?.token ||
        data?.pushToken ||
        data?.expoPushToken ||
        data?.data?.token ||
        data?.data?.pushToken ||
        data?.data?.expoPushToken;
      const incomingPlatform = data?.platform || data?.data?.platform;
      if (
        data &&
        (
          data.type === 'NATIVE_PUSH_TOKEN' ||
          data.type === 'EXPO_PUSH_TOKEN' ||
          data.type === 'PUSH_TOKEN' ||
          data.type === 'REGISTER_PUSH_TOKEN' ||
          isValidExpoPushToken(incomingToken)
        ) &&
        isValidExpoPushToken(incomingToken)
      ) {
        const cleanIncoming = String(incomingToken).trim();
        console.log('[Expo Push] Received NATIVE_PUSH_TOKEN via postMessage:', cleanIncoming, 'platform:', incomingPlatform);
        acceptIncomingToken(cleanIncoming, incomingPlatform);
      }
    } catch {
      // Ignore non-JSON postMessage events
    }
  };

  window.addEventListener('message', handleMessage);
  document.addEventListener('message' as any, handleMessage as any);
  window.addEventListener('craveExpoTokenReceived', handleQueuedEvent as any);

  // Periodically check for late token injection / queued localStorage token once authenticated
  let lastBridgeRequestMs = 0;
  const interval = setInterval(() => {
    const validToken = getActiveExpoPushToken();
    const currentUid = auth.currentUser?.uid || null;
    if (!validToken && currentUid && win.ReactNativeWebView?.postMessage) {
      const now = Date.now();
      if (now - lastBridgeRequestMs >= 5000) {
        lastBridgeRequestMs = now;
        try {
          win.ReactNativeWebView.postMessage(JSON.stringify({ type: 'GET_PUSH_TOKEN' }));
          win.ReactNativeWebView.postMessage(JSON.stringify({ type: 'REQUEST_PUSH_TOKEN' }));
        } catch {}
      }
      return;
    }
    if (
      validToken &&
      currentUid &&
      !hasConfirmedPushTokenForUser(currentUid, currentActiveRestaurantId)
    ) {
      const backoffMs = Math.min(4000 * Math.pow(2, Math.max(0, consecutiveSaveFailures - 1)), 30000);
      if (lastFailedSaveAtMs && Date.now() - lastFailedSaveAtMs < backoffMs) {
        return;
      }
      void savePushTokenToUserAccount(validToken, currentUid, currentActiveRestaurantId || undefined, undefined, {
        platform: getActiveExpoPlatform(),
      });
    }
  }, 2000);

  return () => {
    window.removeEventListener('message', handleMessage);
    document.removeEventListener('message' as any, handleMessage as any);
    window.removeEventListener('craveExpoTokenReceived', handleQueuedEvent as any);
    if (win.__craveSyncQueuedExpoToken) {
      delete win.__craveSyncQueuedExpoToken;
    }
    clearInterval(interval);
  };
}
