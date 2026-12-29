/**
 * Admin Notification Service
 * Dispatches push notifications to all admin devices when restaurants upload promotional banners
 * and manages real-time admin alert triggers.
 */

import { auth } from '../firebase';

export interface PendingBannerNotificationPayload {
  bannerId: string;
  restaurantName: string;
  imageUrl?: string;
  pricePaid?: number;
}

export interface AdminSupportActivityPayload {
  ticketId: string;
  activityType: 'created' | 'reply' | 'updated';
  summary?: string;
  actorRole?: 'customer' | 'admin';
}

/**
 * Notifies all admin accounts (junior, senior, admin, owner) via Expo Push
 * whenever there is activity on a support ticket. Non-blocking so UI flows stay fast.
 */
export async function dispatchAdminSupportActivityPush(
  payload: AdminSupportActivityPayload
): Promise<{ success: boolean; sentCount?: number; error?: string }> {
  try {
    const idToken = auth.currentUser ? await auth.currentUser.getIdToken() : '';
    if (!idToken) {
      return { success: false, error: 'Missing Firebase auth token' };
    }

    const response = await fetch('/api/notify-admin-support-activity', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Firebase-Auth': idToken,
      },
      body: JSON.stringify({
        ...payload,
        firebaseIdToken: idToken,
      }),
    });

    const data = await response.json().catch(() => ({}));
    return {
      success: Boolean(response.ok && data?.success),
      sentCount: typeof data?.sentCount === 'number' ? data.sentCount : 0,
      error: data?.error,
    };
  } catch (err: any) {
    console.warn('[Admin Support Push] Dispatch notice:', err?.message || err);
    return { success: false, error: err?.message || 'Network error' };
  }
}

/**
 * Requests browser Web Push Notification permissions for Admin accounts.
 */
export async function requestAdminPushNotificationPermission(): Promise<boolean> {
  if (typeof window === 'undefined' || !('Notification' in window)) return false;
  
  if (Notification.permission === 'granted') return true;

  if (Notification.permission !== 'denied') {
    try {
      const permission = await Notification.requestPermission();
      return permission === 'granted';
    } catch (e) {
      console.warn('[Admin Notification] Permission request notice:', e);
      return false;
    }
  }

  return false;
}

/**
 * Dispatches push notifications to all admin user devices (Expo native push + browser push).
 */
export async function notifyAdminsForPendingBanner(payload: PendingBannerNotificationPayload): Promise<boolean> {
  const { bannerId, restaurantName, imageUrl, pricePaid } = payload;
  const title = '📢 NEW AD BANNER APPROVAL REQUIRED!';
  const priceText = pricePaid && pricePaid > 0 ? ` (R${pricePaid} Paid)` : ' (Free Tier)';
  const body = `Restaurant "${restaurantName}" uploaded a promotional ad banner${priceText} waiting for your approval. Tap to review.`;

  let success = false;

  // 1. Send Expo Push Notification to all registered Admin & Owner devices via backend
  try {
    const postBody = JSON.stringify({
      role: 'admin',
      bannerId,
      restaurantName,
      imageUrl: imageUrl || '',
      pricePaid: pricePaid || 0,
      title,
      body,
      sound: 'default',
      channelId: 'admin_alerts',
      priority: 'high',
      data: {
        type: 'BANNER_APPROVAL',
        bannerId,
        restaurantName,
        imageUrl: imageUrl || '',
        url: '/admin?tab=banners'
      }
    });

    const bannerToken = auth.currentUser ? await auth.currentUser.getIdToken().catch(() => '') : '';
    const authHeaders: Record<string, string> = {
      'Content-Type': 'application/json',
      ...(bannerToken ? { Authorization: `Bearer ${bannerToken}`, 'X-Firebase-Auth': bannerToken } : {})
    };

    const response = await fetch('/api/notify-admin-pending-banner', {
      method: 'POST',
      headers: authHeaders,
      body: postBody
    });

    if (response.ok) {
      const resData = await response.json();
      console.log('[Admin Notification] Push notification successfully sent to admin devices via /api/notify-admin-pending-banner:', resData);
      success = true;
    } else {
      // Fallback to /api/send-push-notification
      const fbResp = await fetch('/api/send-push-notification', {
        method: 'POST',
        headers: authHeaders,
        body: postBody
      });
      if (fbResp.ok) {
        console.log('[Admin Notification] Push notification dispatched via fallback endpoint');
        success = true;
      }
    }
  } catch (err) {
    console.error('[Admin Notification] Error triggering backend push notification:', err);
  }

  // 2. Trigger local web browser push notification if active in browser
  if (typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'granted') {
    try {
      const notif = new Notification(title, {
        body,
        icon: imageUrl || '/pwa-192x192.png',
        tag: `banner_pending_${bannerId}`,
        requireInteraction: true
      });

      notif.onclick = () => {
        window.focus();
        if (window.location.pathname !== '/admin') {
          window.location.href = '/admin?tab=banners';
        }
        notif.close();
      };
    } catch (e) {
      console.warn('[Admin Notification] Local browser notification error:', e);
    }
  }

  return success;
}

/**
 * Dispatches an approved banner push to customers inside the restaurant visibility radius.
 */
export async function notifyCustomersInRestaurantRadiusForApprovedBanner(
  payload: {
    bannerId: string;
    restaurantId: string;
    restaurantName?: string;
    message?: string;
    imageUrl?: string;
  },
  idToken: string
): Promise<{ success: boolean; recipientCount: number; error?: string }> {
  if (!idToken) return { success: false, recipientCount: 0, error: 'Admin sign-in is required.' };

  try {
    const response = await fetch('/api/send-approved-banner-push', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Firebase-Auth': idToken,
      },
      body: JSON.stringify({ ...payload, firebaseIdToken: idToken })
    });

    const resData = await response.json().catch(() => ({}));
    if (response.ok && resData.success) {
      console.log(`[Approved Banner Push] Expo accepted notifications for ${resData.recipientCount || 0} devices in the restaurant visibility radius.`);
      return { success: true, recipientCount: resData.recipientCount || 0 };
    } else {
      console.warn('[Approved Banner Push] Response notice:', resData);
      return {
        success: false,
        recipientCount: resData.recipientCount || 0,
        error: resData.error || resData.message || `Request failed (${response.status})`
      };
    }
  } catch (err) {
    console.error('[Approved Banner Push] Error triggering nearby customer push notification:', err);
    return {
      success: false,
      recipientCount: 0,
      error: err instanceof Error ? err.message : 'Request failed'
    };
  }
}

/**
 * Backward compatibility alias for notifyCustomersInRestaurantRadiusForApprovedBanner
 */
export async function notifyNearbyCustomersForApprovedBanner(payload: {
  bannerId: string;
  restaurantId: string;
  restaurantName?: string;
  message?: string;
  imageUrl?: string;
}, idToken?: string): Promise<boolean> {
  const result = await notifyCustomersInRestaurantRadiusForApprovedBanner(payload, idToken || '');
  return result.success;
}

/**
 * Plays an audio chime alert for new pending admin notifications.
 */
export function playAdminAlertSound() {
  if (typeof window === 'undefined') return;
  try {
    const audioCtx = new (window.AudioContext || (window as any).webkitAudioContext)();
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();

    osc.type = 'sine';
    osc.frequency.setValueAtTime(587.33, audioCtx.currentTime); // D5
    osc.frequency.exponentialRampToValueAtTime(880, audioCtx.currentTime + 0.15); // A5

    gain.gain.setValueAtTime(0.2, audioCtx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.01, audioCtx.currentTime + 0.4);

    osc.connect(gain);
    gain.connect(audioCtx.destination);

    osc.start();
    osc.stop(audioCtx.currentTime + 0.4);
  } catch (e) {
    // Audio Context blocked or not allowed prior to user interaction
  }
}
