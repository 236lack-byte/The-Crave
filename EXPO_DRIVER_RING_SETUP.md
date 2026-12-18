# Expo Ringing Notifications & Lock-Screen Accept / Reject Setup (Drivers, HQ & Restaurants)

This backend & WebView app dispatches high-priority ringing push notifications (`channelId: "driver_offer_ring"`, `sound: "driver_offer_ring.wav"`, `_contentAvailable: true`, `interruptionLevel: "time-sensitive"`) for:

1. **Driver Delivery Offers** (`type: "DRIVER_OFFER"`, `categoryId: "DRIVER_OFFER"`)
2. **Transport HQ Delivery Requests** (`type: "DRIVER_HQ_OFFER"`, `categoryId: "DRIVER_OFFER"`)
3. **New Restaurant Orders** (`type: "NEW_ORDER"`, `categoryId: "RESTAURANT_ORDER"`, sent strictly to phones signed in with that restaurant's assigned email or authorized staff accounts)

And exposes two background-safe endpoints so tapping **Accept** or **Reject / Cancel** directly on the lock screen works even when the app is completely closed:
- `POST /api/driver-offer/respond`
- `POST /api/restaurant-order/respond`

---

## 1. Bundle the Custom Ringtone Audio File

Copy `public/sounds/driver_offer_ring.wav` from this project into your Expo repo at:

```text
assets/sounds/driver_offer_ring.wav
```

Update `app.json` (or `app.config.js`):

```json
{
  "expo": {
    "plugins": [
      [
        "expo-notifications",
        {
          "icon": "./assets/notification-icon.png",
          "color": "#005f73",
          "sounds": ["./assets/sounds/driver_offer_ring.wav"]
        }
      ]
    ],
    "android": {
      "permissions": [
        "RECEIVE_BOOT_COMPLETED",
        "VIBRATE",
        "WAKE_LOCK",
        "POST_NOTIFICATIONS",
        "USE_FULL_SCREEN_INTENT"
      ]
    },
    "ios": {
      "infoPlist": {
        "UIBackgroundModes": ["remote-notification", "audio"]
      }
    }
  }
}
```

> **Important:** Custom notification sounds and background tasks require a native EAS Development Build or Production Build (`npx expo prebuild` / `eas build`), **not** Expo Go.

---

## 2. Install Required Expo Packages

```bash
npx expo install expo-notifications expo-task-manager expo-secure-store @react-native-async-storage/async-storage
```

---

## 3. Configure the Ringing Channel, Action Categories, and Unified Background Handler

Create `src/driverOfferNotifications.ts` in your Expo app and import it at the **top level of `App.tsx` / `index.ts`**:

```ts
import { Platform } from 'react-native';
import * as Notifications from 'expo-notifications';
import * as TaskManager from 'expo-task-manager';
import * as SecureStore from 'expo-secure-store';
import AsyncStorage from '@react-native-async-storage/async-storage';

export const APP_BASE_URL = 'https://thecrave.co.za';
export const DRIVER_OFFER_CATEGORY = 'DRIVER_OFFER';
export const RESTAURANT_ORDER_CATEGORY = 'RESTAURANT_ORDER';
export const RING_CHANNEL_ID = 'driver_offer_ring';
export const BACKGROUND_NOTIFICATION_TASK = 'CRAVE_BACKGROUND_ORDER_ACTION_TASK';

const AUTH_TOKEN_KEY = 'crave_firebase_id_token';
const PUSH_TOKEN_KEY = 'crave_expo_push_token';

export async function saveExpoPushTokenLocally(token: string) {
  if (!token) return;
  await AsyncStorage.setItem(PUSH_TOKEN_KEY, token);
}

export async function saveFirebaseIdTokenLocally(token: string) {
  if (!token) return;
  await SecureStore.setItemAsync(AUTH_TOKEN_KEY, token);
}

export async function clearFirebaseIdTokenLocally() {
  await SecureStore.deleteItemAsync(AUTH_TOKEN_KEY).catch(() => {});
}

export async function setupRingingNotificationChannelsAndCategories() {
  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync(RING_CHANNEL_ID, {
      name: 'Order & Delivery Ringtone',
      importance: Notifications.AndroidImportance.MAX,
      sound: 'driver_offer_ring.wav',
      vibrationPattern: [0, 500, 300, 500, 300, 500],
      enableLights: true,
      lightColor: '#005f73',
      lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
      bypassDnd: true,
      audioAttributes: {
        usage: Notifications.AndroidAudioUsage.ALARM,
        contentType: Notifications.AndroidAudioContentType.SONIFICATION,
        flags: {
          enforceAudibility: true,
          requestHardwareAudioVideoSynchronization: false,
        },
      },
    });
  }

  // Category 1: Driver & HQ Offer Actions
  await Notifications.setNotificationCategoryAsync(DRIVER_OFFER_CATEGORY, [
    {
      identifier: 'ACCEPT_ORDER',
      buttonTitle: 'Accept',
      options: { opensAppToForeground: false },
    },
    {
      identifier: 'REJECT_ORDER',
      buttonTitle: 'Reject',
      options: { isDestructive: true, opensAppToForeground: false },
    },
  ]);

  // Category 2: Restaurant New Order Actions
  await Notifications.setNotificationCategoryAsync(RESTAURANT_ORDER_CATEGORY, [
    {
      identifier: 'ACCEPT_ORDER',
      buttonTitle: 'Accept',
      options: { opensAppToForeground: false },
    },
    {
      identifier: 'REJECT_ORDER',
      buttonTitle: 'Reject / Cancel',
      options: { isDestructive: true, opensAppToForeground: false },
    },
  ]);
}

export async function handleOrderNotificationResponse(
  response: Notifications.NotificationResponse
): Promise<{ handled: boolean; navigatePath?: string; message?: string }> {
  const actionId = response.actionIdentifier;
  const data = (response.notification.request.content.data || {}) as Record<string, any>;
  const orderId = typeof data.orderId === 'string' ? data.orderId : '';

  const isDriverOffer = data.type === 'DRIVER_OFFER' || data.type === 'DRIVER_HQ_OFFER';
  const isRestaurantOrder = data.type === 'NEW_ORDER' || data.actorType === 'restaurant';

  if (!orderId || (!isDriverOffer && !isRestaurantOrder)) {
    return { handled: false };
  }

  // Tapping the notification banner itself opens the matching portal in the WebView
  if (actionId === Notifications.DEFAULT_ACTION_IDENTIFIER) {
    const fallbackPath = isRestaurantOrder
      ? `/restaurant?orderId=${encodeURIComponent(orderId)}`
      : data.type === 'DRIVER_HQ_OFFER'
        ? `/driver-hq?orderId=${encodeURIComponent(orderId)}`
        : `/driver?orderId=${encodeURIComponent(orderId)}`;
    return { handled: true, navigatePath: typeof data.path === 'string' ? data.path : fallbackPath };
  }

  if (actionId !== 'ACCEPT_ORDER' && actionId !== 'REJECT_ORDER') {
    return { handled: false };
  }

  const action = actionId === 'ACCEPT_ORDER' ? 'accept' : 'reject';
  const [firebaseIdToken, expoPushToken] = await Promise.all([
    SecureStore.getItemAsync(AUTH_TOKEN_KEY).catch(() => null),
    AsyncStorage.getItem(PUSH_TOKEN_KEY).catch(() => null),
  ]);

  const endpoint = isRestaurantOrder
    ? `${APP_BASE_URL}/api/restaurant-order/respond`
    : `${APP_BASE_URL}/api/driver-offer/respond`;

  const payload = isRestaurantOrder
    ? {
        orderId,
        action,
        expoPushToken: expoPushToken || undefined,
        firebaseIdToken: firebaseIdToken || undefined,
      }
    : {
        orderId,
        action,
        actorType: data.actorType === 'hq' || data.type === 'DRIVER_HQ_OFFER' ? 'hq' : 'driver',
        driverId: data.candidateId || undefined,
        expoPushToken: expoPushToken || undefined,
        firebaseIdToken: firebaseIdToken || undefined,
      };

  const res = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(firebaseIdToken ? { Authorization: `Bearer ${firebaseIdToken}` } : {}),
    },
    body: JSON.stringify(payload),
  });

  await Notifications.dismissNotificationAsync(response.notification.request.identifier).catch(() => {});

  const result = await res.json().catch(() => ({}));
  if (!res.ok) {
    return { handled: true, message: result?.error || 'This order has already been handled.' };
  }

  return {
    handled: true,
    message:
      action === 'accept'
        ? `Order #${orderId.slice(-6).toUpperCase()} accepted.`
        : isRestaurantOrder
          ? `Order #${orderId.slice(-6).toUpperCase()} cancelled.`
          : `Order #${orderId.slice(-6).toUpperCase()} declined.`,
  };
}

TaskManager.defineTask(BACKGROUND_NOTIFICATION_TASK, async ({ data, error }) => {
  if (error || !data) return;
  const payload = data as { notification?: Notifications.Notification; actionIdentifier?: string };
  if (payload?.actionIdentifier && payload?.notification) {
    await handleOrderNotificationResponse({
      notification: payload.notification,
      actionIdentifier: payload.actionIdentifier,
    });
  }
});

Notifications.registerTaskAsync(BACKGROUND_NOTIFICATION_TASK).catch(() => {});
```

---

## 4. Wire WebView Token Sync & Listeners in Your Expo App Screen

```tsx
import { useEffect, useState } from 'react';
import { Alert } from 'react-native';
import { WebView, WebViewMessageEvent } from 'react-native-webview';
import * as Notifications from 'expo-notifications';
import {
  APP_BASE_URL,
  setupRingingNotificationChannelsAndCategories,
  saveExpoPushTokenLocally,
  saveFirebaseIdTokenLocally,
  clearFirebaseIdTokenLocally,
  handleOrderNotificationResponse,
} from './src/driverOfferNotifications';

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowAlert: true,
    shouldPlaySound: true,
    shouldSetBadge: true,
  }),
});

export function useOrderNotificationBridge(webViewRef: React.RefObject<WebView | null>) {
  const [expoPushToken, setExpoPushToken] = useState<string>('');

  useEffect(() => {
    void setupRingingNotificationChannelsAndCategories();

    Notifications.getExpoPushTokenAsync()
      .then((res) => {
        setExpoPushToken(res.data);
        return saveExpoPushTokenLocally(res.data);
      })
      .catch(() => {});

    const sub = Notifications.addNotificationResponseReceivedListener(async (response) => {
      const outcome = await handleOrderNotificationResponse(response);
      if (outcome.navigatePath && webViewRef.current) {
        const target = `${APP_BASE_URL}${outcome.navigatePath}`;
        webViewRef.current.injectJavaScript(`window.location.href = ${JSON.stringify(target)}; true;`);
      } else if (outcome.message && response.actionIdentifier !== Notifications.DEFAULT_ACTION_IDENTIFIER) {
        Alert.alert('Order Update', outcome.message);
      }
    });

    Notifications.getLastNotificationResponseAsync()
      .then(async (lastResponse) => {
        if (!lastResponse) return;
        const outcome = await handleOrderNotificationResponse(lastResponse);
        if (outcome.navigatePath && webViewRef.current) {
          const target = `${APP_BASE_URL}${outcome.navigatePath}`;
          webViewRef.current.injectJavaScript(`window.location.href = ${JSON.stringify(target)}; true;`);
        }
      })
      .catch(() => {});

    return () => sub.remove();
  }, [webViewRef]);

  const handleWebViewMessage = async (event: WebViewMessageEvent) => {
    try {
      const msg = JSON.parse(event.nativeEvent.data);
      if (msg?.type === 'AUTH_TOKEN_SYNC' && msg.firebaseIdToken) {
        await saveFirebaseIdTokenLocally(msg.firebaseIdToken);
      } else if (msg?.type === 'AUTH_TOKEN_LOGOUT') {
        await clearFirebaseIdTokenLocally();
      }
    } catch {
      // Ignore non-JSON messages
    }
  };

  return { expoPushToken, handleWebViewMessage };
}
```
