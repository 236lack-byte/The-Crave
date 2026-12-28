import React, { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useNativeAppResume } from '../hooks/useNativeAppResume';
import {
  initExpoPushTokenListeners,
  relinkPushTokenToUser,
  savePushTokenToUserAccount,
  setActivePushRestaurantId,
  hasConfirmedPushTokenForUser,
  clearNativePushTokens,
  AUTO_LOGOUT_REASON_KEY,
  PENDING_AUTO_LOGOUT_KEY,
  AUTO_LOGOUT_REASON_MISSING_PUSH_TOKEN,
} from '../services/pushNotificationService';
import { useAuth, isMobileAppWebView } from '../firebase';
import { X } from 'lucide-react';

const EXPO_TOKEN_GRACE_PERIOD_MS = 15000;

export const GlobalExpoBridgeListener: React.FC = () => {
  const { user, profile, isOwner, logout, nativeAuthBusy } = useAuth();
  const navigate = useNavigate();
  const [showReturnBanner, setShowReturnBanner] = useState(false);
  const [isDismissed, setIsDismissed] = useState<boolean>(() => {
    if (typeof window !== 'undefined') {
      return sessionStorage.getItem('crave_app_banner_dismissed') === 'true';
    }
    return false;
  });

  const armedDeadlineRef = useRef<number>(0);
  const lastArmedKeyRef = useRef<string | null>(null);
  const autoLogoutFiredRef = useRef<boolean>(false);

  const handleDismiss = () => {
    setIsDismissed(true);
    try {
      sessionStorage.setItem('crave_app_banner_dismissed', 'true');
    } catch {}
  };

  // Initialize global Expo Push Token listeners
  useEffect(() => {
    const cleanup = initExpoPushTokenListeners();
    return () => {
      if (cleanup) cleanup();
    };
  }, []);

  // A native token can arrive before Firebase finishes restoring the signed-in
  // account. Re-associate it once the user's UID/email/restaurantId is known so restaurant orders
  // can resolve the correct account token instead of leaving it anonymous.
  useEffect(() => {
    setActivePushRestaurantId(profile?.restaurantId || null);
    if (!user?.uid || typeof window === 'undefined') return;
    const win = window as any;
    const token = win.NATIVE_PUSH_TOKEN ||
                  win.expoPushToken ||
                  localStorage.getItem('crave_native_push_token') ||
                  localStorage.getItem('native_expo_push_token');
    if (typeof token === 'string' && token.trim()) {
      void savePushTokenToUserAccount(token, user.uid, profile?.restaurantId || undefined);
    }
    relinkPushTokenToUser(user, profile?.restaurantId || undefined);
    if (win.ReactNativeWebView?.postMessage) {
      try {
        win.ReactNativeWebView.postMessage(JSON.stringify({ type: 'GET_PUSH_TOKEN' }));
        win.ReactNativeWebView.postMessage(JSON.stringify({ type: 'REQUEST_PUSH_TOKEN' }));
      } catch {}
    }
  }, [user?.uid, user?.email, profile?.restaurantId]);

  const role = profile?.role;
  const targetRoleKey = (() => {
    if (!user?.uid) return null;
    const isOperationalRole = Boolean(
      isOwner ||
      role === 'restaurant' ||
      role === 'driver' ||
      role === 'admin' ||
      role === 'admin_junior' ||
      role === 'admin_senior' ||
      role === 'owner'
    );
    return isOperationalRole ? `${user.uid}:${role || (isOwner ? 'owner' : '')}` : null;
  })();

  // Start the 15-second post-sign-in grace period whenever a target operational account becomes active
  useEffect(() => {
    if (!targetRoleKey) {
      lastArmedKeyRef.current = null;
      armedDeadlineRef.current = 0;
      autoLogoutFiredRef.current = false;
      return;
    }
    if (lastArmedKeyRef.current !== targetRoleKey) {
      lastArmedKeyRef.current = targetRoleKey;
      armedDeadlineRef.current = Date.now() + EXPO_TOKEN_GRACE_PERIOD_MS;
      autoLogoutFiredRef.current = false;
    }
  }, [targetRoleKey]);

  // Inside the Expo wrapper, if a restaurant, driver, or admin account still lacks a confirmed
  // Expo push token registration after the 15s grace period, automatically sign out on minimize/close
  // so they can sign back in and trigger a fresh native token handshake.
  useEffect(() => {
    if (typeof window === 'undefined' || !user?.uid || !targetRoleKey) return;

    const evaluateAndSignOutIfMissingTokens = () => {
      if (autoLogoutFiredRef.current) return;
      if (!isMobileAppWebView()) return;
      if (nativeAuthBusy) return;
      if (armedDeadlineRef.current <= 0 || Date.now() < armedDeadlineRef.current) return;
      if (hasConfirmedPushTokenForUser(user.uid, profile?.restaurantId)) return;

      autoLogoutFiredRef.current = true;
      console.warn(
        '[Expo Push Guard] Required Expo push token missing or failed to save; auto-signing out on minimize/close:',
        user.email || user.uid
      );

      try {
        localStorage.setItem(PENDING_AUTO_LOGOUT_KEY, 'true');
        localStorage.setItem(AUTO_LOGOUT_REASON_KEY, AUTO_LOGOUT_REASON_MISSING_PUSH_TOKEN);
        localStorage.removeItem('crave_has_session');
        localStorage.removeItem('crave_last_uid');
        localStorage.removeItem('crave_last_email');
        localStorage.removeItem('crave_last_role');
        localStorage.removeItem('crave_last_active_route');
        localStorage.removeItem('driver_is_online');
        localStorage.removeItem('driver_tracking_active');
      } catch {}

      clearNativePushTokens();
      window.dispatchEvent(new CustomEvent('crave_auto_logout_triggered'));

      void logout({ clearCachedPushToken: true, preserveAutoLogoutReason: true });
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        evaluateAndSignOutIfMissingTokens();
      }
    };

    const handlePageExit = () => {
      evaluateAndSignOutIfMissingTokens();
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('pagehide', handlePageExit);
    window.addEventListener('beforeunload', handlePageExit);
    window.addEventListener('nativeAppBackground', handlePageExit);
    window.addEventListener('nativeAppPause', handlePageExit);

    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('pagehide', handlePageExit);
      window.removeEventListener('beforeunload', handlePageExit);
      window.removeEventListener('nativeAppBackground', handlePageExit);
      window.removeEventListener('nativeAppPause', handlePageExit);
    };
  }, [user?.uid, user?.email, profile?.restaurantId, targetRoleKey, nativeAuthBusy, logout]);

  // Detect if user logged in on external mobile browser (outside app wrapper) and trigger return to app
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const isMobileBrowser = /Android|iPhone|iPad/i.test(navigator.userAgent || '');
    const isWebView = Boolean((window as any).ReactNativeWebView);

    if (user && isMobileBrowser && !isWebView) {
      setShowReturnBanner(true);
    } else {
      setShowReturnBanner(false);
    }
  }, [user]);

  // Handle background -> foreground resume from Expo wrapper
  useNativeAppResume(() => {
    // Refresh active DOM states if needed when returning from background
    document.body.dispatchEvent(new Event('scroll'));
  });

  // Deep-link routing for all tapped/clicked Expo Push Notifications
  useEffect(() => {
    const resolveNotificationRoute = (payload: any): string | null => {
      if (!payload) return null;

      // 1. Direct url or path from notification payload
      const rawUrl =
        payload.path ||
        payload.url ||
        payload.data?.path ||
        payload.data?.url ||
        payload.targetRoute ||
        payload.openRoute;

      if (typeof rawUrl === 'string' && rawUrl.trim()) {
        const clean = rawUrl.trim();
        // If it's a full URL (http:// or https://), extract pathname + search + hash
        if (/^https?:\/\//i.test(clean)) {
          try {
            const urlObj = new URL(clean);
            return `${urlObj.pathname}${urlObj.search}${urlObj.hash}`;
          } catch (e) {
            // fallback if URL constructor fails
          }
        }
        return clean.startsWith('/') ? clean : `/${clean}`;
      }

      // 2. Resolve by semantic notification type
      const type = (payload.type || payload.data?.type || '').toUpperCase();
      const orderId = payload.orderId || payload.data?.orderId;
      const restaurantId = payload.restaurantId || payload.data?.restaurantId;

      switch (type) {
        case 'NEW_ORDER':
        case 'ORDER':
        case 'ORDER_NOTIFICATION':
        case 'ORDER_ALERT':
          return orderId ? `/restaurant?orderId=${encodeURIComponent(orderId)}` : '/restaurant';
        case 'DRIVER_HQ_OFFER':
          return '/driver-hq';
        case 'DRIVER_OFFER':
        case 'OFFER':
        case 'DELIVERY_OFFER':
        case 'HQ_CALL_DRIVER_REMINDER':
          return '/driver';
        case 'DRIVER_ARRIVED':
        case 'DRIVER_ARRIVAL':
        case 'READY_FOR_PICKUP':
        case 'LATE_PAYMENT_CONFIRMED':
        case 'DUPLICATE_PAYMENT_DETECTED':
        case 'DUPLICATE_REFUND_ISSUED':
          return orderId ? `/track?orderId=${encodeURIComponent(orderId)}` : '/track';
        case 'ORDER_MESSAGE': {
          const senderRole = String(payload.senderRole || payload.data?.senderRole || '').toLowerCase();
          if (senderRole === 'customer') {
            return orderId ? `/restaurant?orderId=${encodeURIComponent(orderId)}&openChat=1` : '/restaurant';
          }
          return orderId ? `/track?orderId=${encodeURIComponent(orderId)}&openChat=1` : '/track';
        }
        case 'BANNER_APPROVAL':
          return '/admin?tab=banners';
        case 'DRIVER_STUCK_ALERT':
        case 'DRIVER_BREAKDOWN_NO_DRIVER': {
          const targetDriverId = payload.driverId || payload.data?.driverId;
          return targetDriverId
            ? `/admin?tab=drivers&driverId=${encodeURIComponent(String(targetDriverId))}`
            : '/admin?tab=drivers';
        }
        case 'RESCUE_DRIVER_ASSIGNED':
        case 'RESCUE_HANDOVER_COMPLETED':
          return '/driver';
        case 'TEAM_CHAT': {
          const chatId = payload.chatId || payload.data?.chatId;
          return chatId ? `/admin?tab=team_chat&chatId=${encodeURIComponent(chatId)}` : '/admin?tab=team_chat';
        }
        case 'PROMO_BANNER':
        case 'AD_BANNER':
        case 'BANNER':
          return restaurantId ? `/order?restaurantId=${encodeURIComponent(restaurantId)}` : '/order';
        default:
          return null;
      }
    };

    const handlePushNavigation = (rawPayload: any) => {
      try {
        let payload = rawPayload;
        if (typeof payload === 'string') {
          try {
            payload = JSON.parse(payload);
          } catch {}
        }

        const unwrapped =
          payload?.notification?.request?.content?.data ||
          payload?.data ||
          payload;

        const targetRoute = resolveNotificationRoute(unwrapped) || resolveNotificationRoute(payload);

        if (targetRoute) {
          console.log('[Expo Push Navigation] Navigating to target route on push notification tap:', targetRoute);
          navigate(targetRoute);
        }
      } catch (err) {
        console.warn('[Expo Push Navigation] Error handling notification tap route:', err);
      }
    };

    // Expose global callback methods for native React Native / Expo wrapper calls
    (window as any).handleExpoPushNotificationClick = handlePushNavigation;
    (window as any).handleNotificationClick = handlePushNavigation;
    (window as any).onNotificationOpened = handlePushNavigation;

    // Listen for postMessage from React Native WebView
    const handleWindowMessage = (event: MessageEvent) => {
      try {
        const data = event.data;
        if (!data) return;
        let parsed = data;
        if (typeof data === 'string' && data.startsWith('{') && data.endsWith('}')) {
          try {
            parsed = JSON.parse(data);
          } catch {}
        }

        if (typeof parsed === 'object' && parsed !== null) {
          const type = parsed.type;
          if (
            type === 'NOTIFICATION_RESPONSE' ||
            type === 'NOTIFICATION_CLICK' ||
            type === 'EXPO_PUSH_CLICKED' ||
            type === 'NAVIGATE' ||
            type === 'OPEN_URL' ||
            type === 'NEW_ORDER' ||
            type === 'DRIVER_OFFER' ||
            type === 'DRIVER_HQ_OFFER' ||
            type === 'HQ_CALL_DRIVER_REMINDER' ||
            type === 'DRIVER_ARRIVED' ||
            type === 'READY_FOR_PICKUP' ||
            type === 'ORDER_MESSAGE' ||
            type === 'PROMO_BANNER' ||
            type === 'AD_BANNER' ||
            type === 'BANNER_APPROVAL' ||
            type === 'TEAM_CHAT' ||
            type === 'DRIVER_STUCK_ALERT' ||
            type === 'DRIVER_BREAKDOWN_NO_DRIVER' ||
            type === 'RESCUE_DRIVER_ASSIGNED' ||
            type === 'RESCUE_HANDOVER_COMPLETED'
          ) {
            handlePushNavigation(parsed);
          }
        }
      } catch (err) {}
    };

    // Listen for custom events dispatched by the bridge
    const handleCustomEvent = (event: any) => {
      handlePushNavigation(event?.detail);
    };

    window.addEventListener('message', handleWindowMessage);
    document.addEventListener('message', handleWindowMessage as any);
    window.addEventListener('craveNotificationClicked', handleCustomEvent);
    window.addEventListener('craveExpoPushClicked', handleCustomEvent);

    // Check URL query parameters for notification redirect on app launch
    if (typeof window !== 'undefined') {
      const searchParams = new URLSearchParams(window.location.search);
      const openRoute =
        searchParams.get('openRoute') ||
        searchParams.get('targetRoute') ||
        searchParams.get('notificationUrl');

      if (openRoute) {
        const cleanRoute = openRoute.startsWith('/') ? openRoute : `/${openRoute}`;
        navigate(cleanRoute);
      }
    }

    return () => {
      window.removeEventListener('message', handleWindowMessage);
      document.removeEventListener('message', handleWindowMessage as any);
      window.removeEventListener('craveNotificationClicked', handleCustomEvent);
      window.removeEventListener('craveExpoPushClicked', handleCustomEvent);
      delete (window as any).handleExpoPushNotificationClick;
      delete (window as any).handleNotificationClick;
      delete (window as any).onNotificationOpened;
    };
  }, [navigate]);

  useEffect(() => {
    const updateExpoLayout = () => {
      if (typeof window === 'undefined') return;

      const win = window as any;
      const isExpoWebView = Boolean(
        win.NATIVE_STATUS_BAR_PADDING !== undefined ||
        win.ReactNativeWebView ||
        /(iPhone|iPod|iPad).*AppleWebKit(?!.*Safari)/i.test(navigator.userAgent || '') ||
        navigator.userAgent.includes('wv') ||
        navigator.userAgent.includes('Expo')
      );

      if (isExpoWebView) {
        document.documentElement.classList.add('in-expo-webview');
        
        // Since Expo WebView container has marginTop: insets.top (44px),
        // we set web top padding to 0px inside the WebView so there is zero double padding!
        if (win.NATIVE_STATUS_BAR_PADDING !== undefined || win.ReactNativeWebView) {
          document.documentElement.style.setProperty('--admin-top-padding', '0px');
          document.documentElement.style.setProperty('--app-top-safe-area', '0px');
        } else {
          document.documentElement.style.setProperty('--admin-top-padding', 'env(safe-area-inset-top, 0px)');
          document.documentElement.style.setProperty('--app-top-safe-area', 'env(safe-area-inset-top, 0px)');
        }
      } else {
        document.documentElement.style.setProperty('--admin-top-padding', '0px');
        document.documentElement.style.setProperty('--app-top-safe-area', '0px');
      }
    };

    updateExpoLayout();

    // Check periodically for delayed JS injection from Expo wrapper (e.g., NATIVE_STATUS_BAR_PADDING)
    const timer1 = setTimeout(updateExpoLayout, 100);
    const timer2 = setTimeout(updateExpoLayout, 500);
    const timer3 = setTimeout(updateExpoLayout, 1500);

    window.addEventListener('resize', updateExpoLayout);

    return () => {
      clearTimeout(timer1);
      clearTimeout(timer2);
      clearTimeout(timer3);
      window.removeEventListener('resize', updateExpoLayout);
    };
  }, []);

  return (
    <>
      {showReturnBanner && !isDismissed && (
        <div className="fixed top-0 left-0 right-0 z-[9999] bg-stone-900/95 backdrop-blur-md text-white p-2.5 sm:p-3 shadow-2xl border-b-2 border-amber-500 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2.5">
          <div className="flex items-center justify-between sm:justify-start gap-2.5 overflow-hidden">
            <div className="flex items-center gap-2.5 overflow-hidden min-w-0">
              <div className="w-8 h-8 bg-amber-500/20 text-amber-400 rounded-full flex items-center justify-center shrink-0 font-black text-sm">
                🔑
              </div>
              <div className="truncate text-xs">
                <p className="font-extrabold text-amber-400 truncate">Signed in as {user?.email}</p>
                <p className="text-stone-300 text-[11px]">continue on the app</p>
              </div>
            </div>

            {/* Close button on mobile top-right */}
            <button
              type="button"
              onClick={handleDismiss}
              className="sm:hidden p-1.5 text-stone-400 hover:text-white rounded-lg hover:bg-stone-800 transition-colors shrink-0"
              aria-label="Close banner"
            >
              <X size={18} />
            </button>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <a
              href="https://apps.apple.com/us/app/the-crave-app/id6814268121"
              target="_blank"
              rel="noopener noreferrer"
              className="flex-1 sm:flex-none px-3.5 py-2 bg-amber-500 hover:bg-amber-600 text-stone-950 font-black text-xs rounded-xl shadow-md transition-transform active:scale-95 flex items-center justify-center gap-1.5 text-center"
            >
              <svg viewBox="0 0 24 24" className="w-4 h-4 shrink-0" aria-hidden="true">
                <rect width="24" height="24" rx="5.5" fill="#0D96F6" />
                <line x1="13.2" y1="5.4" x2="6.4" y2="17.2" stroke="#FFFFFF" strokeWidth="1.9" strokeLinecap="round" />
                <line x1="10.8" y1="5.4" x2="17.6" y2="17.2" stroke="#FFFFFF" strokeWidth="1.9" strokeLinecap="round" />
                <line x1="5.2" y1="14.0" x2="18.8" y2="14.0" stroke="#FFFFFF" strokeWidth="1.9" strokeLinecap="round" />
              </svg>
              <span>iOS app</span>
            </a>

            <a
              href="https://play.google.com/store/apps/details?id=thecrave.co.za&pcampaignid=web_share"
              target="_blank"
              rel="noopener noreferrer"
              className="flex-1 sm:flex-none px-3 py-2 bg-white/10 hover:bg-white/20 text-white font-bold text-xs rounded-xl border border-white/20 shadow-sm transition-transform active:scale-95 flex items-center justify-center gap-1.5 text-center"
            >
              <svg viewBox="0 0 24 24" className="w-4 h-4 shrink-0" aria-hidden="true">
                <polygon points="3.5,2.5 11.4,12 3.5,21.5" fill="#4285F4" />
                <polygon points="3.5,2.5 14.8,8.8 11.4,12" fill="#34A853" />
                <polygon points="3.5,21.5 11.4,12 14.8,15.2" fill="#EA4335" />
                <polygon points="11.4,12 14.8,8.8 20.5,12 14.8,15.2" fill="#FBBC05" />
              </svg>
              <span>Download Android App</span>
            </a>

            {/* Close button for desktop / tablet */}
            <button
              type="button"
              onClick={handleDismiss}
              className="hidden sm:flex p-1.5 text-stone-400 hover:text-white rounded-lg hover:bg-stone-800 transition-colors shrink-0"
              aria-label="Close banner"
            >
              <X size={18} />
            </button>
          </div>
        </div>
      )}
    </>
  );
};

export default GlobalExpoBridgeListener;
