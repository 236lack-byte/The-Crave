import { doc, setDoc, arrayUnion } from 'firebase/firestore';
import { db, auth } from '../firebase';

export const AUTO_LOGOUT_REASON_KEY = 'crave_auto_logout_reason';
export const PENDING_AUTO_LOGOUT_KEY = 'crave_pending_auto_logout';
export const AUTO_LOGOUT_REASON_MISSING_PUSH_TOKEN = 'missing_push_token';

let lastSavedToken: string | null = null;
let lastSavedUserId: string | null = null;
let lastSavedEmail: string | null = null;
let lastSavedRestaurantId: string | null = null;
let currentActiveRestaurantId: string | null = null;

// Tracks confirmed backend persistence during the active session
let lastConfirmedToken: string | null = null;
let lastConfirmedUserId: string | null = null;
let lastConfirmedRestaurantId: string | null = null;
let inFlightSaveKey: string | null = null;
let lastFailedSaveAtMs = 0;

const EXPO_TOKEN_REGEX = /^(ExponentPushToken|ExpoPushToken)\[[^\]]+\]$/;

export function isValidExpoPushToken(token: unknown): token is string {
  return typeof token === 'string' && EXPO_TOKEN_REGEX.test(token.trim());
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

export function hasConfirmedPushTokenForUser(userId?: string | null, restaurantId?: string | null): boolean {
  if (!userId) return false;
  const activeToken = getActiveExpoPushToken();
  if (!activeToken) return false;
  if (lastConfirmedToken !== activeToken) return false;
  if (lastConfirmedUserId !== userId) return false;
  const cleanRestId = typeof restaurantId === 'string' && restaurantId.trim() ? restaurantId.trim() : null;
  if (cleanRestId && lastConfirmedRestaurantId !== cleanRestId) return false;
  return true;
}

export function setActivePushRestaurantId(restaurantId?: string | null) {
  currentActiveRestaurantId = typeof restaurantId === 'string' && restaurantId.trim()
    ? restaurantId.trim()
    : null;
}

export function resetPushTokenSyncState() {
  lastSavedToken = null;
  lastSavedUserId = null;
  lastSavedEmail = null;
  lastSavedRestaurantId = null;
  currentActiveRestaurantId = null;
  lastConfirmedToken = null;
  lastConfirmedUserId = null;
  lastConfirmedRestaurantId = null;
  inFlightSaveKey = null;
  lastFailedSaveAtMs = 0;
}

export function clearNativePushTokens() {
  resetPushTokenSyncState();
  if (typeof window !== 'undefined') {
    const win = window as any;
    try {
      delete win.NATIVE_PUSH_TOKEN;
      delete win.expoPushToken;
    } catch {
      win.NATIVE_PUSH_TOKEN = undefined;
      win.expoPushToken = undefined;
    }
    try {
      localStorage.removeItem('crave_native_push_token');
      localStorage.removeItem('native_expo_push_token');
    } catch {}
  }
}

/**
 * Registers an Expo Push Token with the backend database and updates the user's Firestore document.
 */
export async function savePushTokenToUserAccount(token: string, userId?: string, restaurantId?: string): Promise<boolean> {
  if (!token || typeof token !== 'string' || !token.trim()) return false;

  const trimmedToken = token.trim();
  if (!EXPO_TOKEN_REGEX.test(trimmedToken)) {
    console.warn('[Expo Push] Ignoring non-Expo push token string:', trimmedToken.slice(0, 30));
    return false;
  }

  const activeUserId = userId || auth.currentUser?.uid || null;
  const activeEmail = auth.currentUser?.email ? auth.currentUser.email.trim().toLowerCase() : null;
  const activeRestaurantId = restaurantId?.trim() || currentActiveRestaurantId || null;

  // Persist locally so we never lose it if user logs in later
  try {
    localStorage.setItem('crave_native_push_token', trimmedToken);
    localStorage.setItem('native_expo_push_token', trimmedToken);
    (window as any).NATIVE_PUSH_TOKEN = trimmedToken;
    (window as any).expoPushToken = trimmedToken;
  } catch {}

  // If already registered for this exact user/email/restaurant, skip duplicate network call
  if (
    lastSavedToken === trimmedToken &&
    lastSavedUserId === activeUserId &&
    lastSavedEmail === activeEmail &&
    (!activeRestaurantId || lastSavedRestaurantId === activeRestaurantId)
  ) {
    return Boolean(
      activeUserId &&
      lastConfirmedToken === trimmedToken &&
      lastConfirmedUserId === activeUserId &&
      (!activeRestaurantId || lastConfirmedRestaurantId === activeRestaurantId)
    );
  }

  const saveKey = `${trimmedToken}|${activeUserId || 'anon'}|${activeRestaurantId || ''}`;
  if (inFlightSaveKey === saveKey) {
    return false;
  }
  inFlightSaveKey = saveKey;

  console.log('[Expo Push] Registering push token:', trimmedToken, 'userId:', activeUserId || 'anonymous');

  const postTokenToEndpoint = async (endpoint: string, payload: string): Promise<boolean> => {
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: payload,
      });
      const contentType = response.headers.get('content-type') || '';
      if (!response.ok || !contentType.includes('application/json')) {
        return false;
      }
      const data = await response.json().catch(() => null);
      return Boolean(data?.success);
    } catch {
      return false;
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
      ...(activeRestaurantId ? { restaurantId: activeRestaurantId } : {}),
      timestamp: new Date().toISOString()
    });

    backendSaved = await postTokenToEndpoint('/api/save-push-token', payload);
    if (backendSaved) {
      console.log('[Expo Push] Push token saved successfully to /api/save-push-token!');
    } else {
      backendSaved = await postTokenToEndpoint('/api/save-token', payload);
      if (backendSaved) {
        console.log('[Expo Push] Push token saved successfully to /api/save-token!');
      }
    }

    if (backendSaved) {
      lastSavedToken = trimmedToken;
      lastSavedUserId = activeUserId;
      lastSavedEmail = activeEmail;
      if (activeRestaurantId) lastSavedRestaurantId = activeRestaurantId;
      if (activeUserId) {
        lastConfirmedToken = trimmedToken;
        lastConfirmedUserId = activeUserId;
        lastConfirmedRestaurantId = activeRestaurantId;
      }
      lastFailedSaveAtMs = 0;
    } else {
      lastFailedSaveAtMs = Date.now();
    }
  } catch (error) {
    lastFailedSaveAtMs = Date.now();
    console.error('[Expo Push] Error saving push token to backend API:', error);
  } finally {
    if (inFlightSaveKey === saveKey) {
      inFlightSaveKey = null;
    }
  }

  // 2. Direct Firestore account update if user is signed in
  let firestoreSaved = false;
  if (activeUserId) {
    try {
      const userRef = doc(db, 'users', activeUserId);
      await setDoc(userRef, {
        expoPushToken: trimmedToken,
        pushTokens: arrayUnion(trimmedToken),
        updatedAt: new Date().toISOString()
      }, { merge: true });
      firestoreSaved = true;
      if (!backendSaved) {
        lastSavedToken = trimmedToken;
        lastSavedUserId = activeUserId;
        lastSavedEmail = activeEmail;
        if (activeRestaurantId) lastSavedRestaurantId = activeRestaurantId;
        lastConfirmedToken = trimmedToken;
        lastConfirmedUserId = activeUserId;
        lastConfirmedRestaurantId = activeRestaurantId;
        lastFailedSaveAtMs = 0;
      }
      console.log('[Expo Push] Updated user document in Firestore with push token.');
    } catch (fsErr) {
      console.warn('[Expo Push] Non-fatal user document push token sync notice:', fsErr);
    }
  }

  return backendSaved || firestoreSaved;
}

/**
 * Re-associates the cached native push token when an authenticated session becomes available.
 */
export function relinkPushTokenToUser(user: { uid: string; email?: string | null }, restaurantId?: string) {
  if (!user?.uid) return;
  try {
    const token =
      (window as any).NATIVE_PUSH_TOKEN ||
      (window as any).expoPushToken ||
      localStorage.getItem('crave_native_push_token') ||
      localStorage.getItem('native_expo_push_token');
    if (token) {
      void savePushTokenToUserAccount(token, user.uid, restaurantId);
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
    const response = await fetch('/api/notify-driver-offer', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const data = await response.json();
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
    const response = await fetch('/api/notify-driver-arrived', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const data = await response.json();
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

  // 1. Check if token was cached in localStorage
  try {
    const cached = localStorage.getItem('crave_native_push_token') || localStorage.getItem('native_expo_push_token');
    if (cached) {
      win.NATIVE_PUSH_TOKEN = cached;
      win.expoPushToken = cached;
      savePushTokenToUserAccount(cached);
    }
  } catch {}

  // 2. Check if token was already injected by the app prior to JS execution
  if (win.NATIVE_PUSH_TOKEN || win.expoPushToken) {
    savePushTokenToUserAccount(win.NATIVE_PUSH_TOKEN || win.expoPushToken);
  }

  // 3. Callback function called by TestFlight / Expo iOS & Android wrapper
  win.receiveExpoToken = function(token: string) {
    if (!token || typeof token !== 'string') return;
    const cleanToken = token.trim();
    console.log('[Expo Push] receiveExpoToken invoked with token:', cleanToken);
    win.NATIVE_PUSH_TOKEN = cleanToken;
    win.expoPushToken = cleanToken;
    savePushTokenToUserAccount(cleanToken);
  };

  win.handleNativePushToken = function(token: string, platform?: string) {
    if (!token || typeof token !== 'string') return;
    const cleanToken = token.trim();
    console.log('[Expo Push] handleNativePushToken called with token:', cleanToken, 'platform:', platform);
    win.NATIVE_PUSH_TOKEN = cleanToken;
    win.expoPushToken = cleanToken;
    savePushTokenToUserAccount(cleanToken);
  };

  // 4. Request push token actively from native Expo React Native WebView wrapper
  if (win.ReactNativeWebView?.postMessage) {
    try {
      win.ReactNativeWebView.postMessage(JSON.stringify({ type: 'GET_PUSH_TOKEN' }));
      win.ReactNativeWebView.postMessage(JSON.stringify({ type: 'REQUEST_PUSH_TOKEN' }));
    } catch {}
  }

  // 5. Listen for postMessage from React Native WebView
  const handleMessage = (event: MessageEvent) => {
    try {
      const data = typeof event.data === 'string' ? JSON.parse(event.data) : event.data;
      if (data && (data.type === 'NATIVE_PUSH_TOKEN' || data.type === 'EXPO_PUSH_TOKEN') && data.token) {
        console.log('[Expo Push] Received NATIVE_PUSH_TOKEN via postMessage:', data.token);
        savePushTokenToUserAccount(data.token);
      }
    } catch (err) {
      // Ignore non-JSON postMessage events
    }
  };

  window.addEventListener('message', handleMessage);
  document.addEventListener('message' as any, handleMessage as any);

  // Periodically re-check for late window.NATIVE_PUSH_TOKEN / expoPushToken injection or post-boot login
  let lastBridgeRequestMs = 0;
  const interval = setInterval(() => {
    const activeToken = (win.NATIVE_PUSH_TOKEN || win.expoPushToken || '').trim();
    const validToken = isValidExpoPushToken(activeToken) ? activeToken : '';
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
      (
        validToken !== lastSavedToken ||
        currentUid !== lastSavedUserId ||
        (currentActiveRestaurantId && currentActiveRestaurantId !== lastSavedRestaurantId) ||
        (currentUid && !hasConfirmedPushTokenForUser(currentUid, currentActiveRestaurantId))
      )
    ) {
      if (lastFailedSaveAtMs && Date.now() - lastFailedSaveAtMs < 4000) {
        return;
      }
      void savePushTokenToUserAccount(validToken, currentUid || undefined, currentActiveRestaurantId || undefined);
    }
  }, 2000);

  return () => {
    window.removeEventListener('message', handleMessage);
    document.removeEventListener('message' as any, handleMessage as any);
    clearInterval(interval);
  };
}
