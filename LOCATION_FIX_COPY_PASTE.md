# The Crave location fix — complete copy-ready source files

Copy each complete fenced block into the matching path in your project. These are full files, not excerpts. `App.tsx` is the Expo iOS wrapper source; the other files are website sources. The website ZIP contains all website files with the updates applied.

Order Now uses the original location chooser with a single map. The website updates are included here. The matching native iOS wrapper change is in the project App.tsx and requires a new iOS build.

## `App.tsx`

```tsx
import React, { useEffect, useRef, useState } from 'react';
import { StyleSheet, ActivityIndicator, View, Image, StatusBar as RNStatusBar, AppState, AppStateStatus, Platform } from 'react-native';
import { WebView } from 'react-native-webview';
import * as WebBrowser from 'expo-web-browser';
import * as Google from 'expo-auth-session/providers/google';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import * as SplashScreen from 'expo-splash-screen';
import * as Location from 'expo-location';
import { StatusBar } from 'expo-status-bar';
import * as Notifications from 'expo-notifications';
import * as Device from 'expo-device';
import * as TaskManager from 'expo-task-manager';
import * as AppleAuthentication from 'expo-apple-authentication';
import * as AgeRange from 'expo-age-range';


const BACKGROUND_LOCATION_TASK = 'BACKGROUND_LOCATION_TASK';
const appGlobal = globalThis as typeof globalThis & {
  webViewRef?: { current: WebView | null };
};

try {
  TaskManager.defineTask(BACKGROUND_LOCATION_TASK, async ({ data, error }: any) => {
    if (error) {
      console.error('[Background GPS] Task error:', error);
      return;
    }
    if (data) {
      const { locations } = data;
      if (locations && locations.length > 0) {
        const location = locations[locations.length - 1];
        const { latitude, longitude, heading, speed, accuracy } = location.coords;

        console.log('[Background GPS] Live coordinate update:', latitude, longitude);

        // 🌟 Post coordinates payload to WebView if available or store for active delivery
        if (appGlobal.webViewRef && appGlobal.webViewRef.current) {
          const injectScript = `
            if (typeof window.handleNativeLocationUpdate === 'function') {
              window.handleNativeLocationUpdate(${latitude}, ${longitude}, ${heading || 0}, ${speed || 0});
            }
            true;
          `;
          appGlobal.webViewRef.current.injectJavaScript(injectScript);
        }
      }
    }
  });
} catch (e) {
  console.warn('TaskManager defineTask caught gracefully:', e);
}

async function startBackgroundLocationTracking(): Promise<boolean> {
  try {
    // The website calls this only when the driver switches to online.
    // Check existing access first so iOS only shows permission UI at that moment.
    let foregroundPermission = await Location.getForegroundPermissionsAsync();
    if (!foregroundPermission.granted) {
      foregroundPermission = await Location.requestForegroundPermissionsAsync();
    }
    if (!foregroundPermission.granted) {
      console.warn('[GPS] Foreground location permission denied.');
      return false;
    }

    // Request Always access only after the driver explicitly chooses online.
    let backgroundPermission = await Location.getBackgroundPermissionsAsync();
    if (!backgroundPermission.granted) {
      backgroundPermission = await Location.requestBackgroundPermissionsAsync();
    }
    if (!backgroundPermission.granted) {
      console.warn('[GPS] Background location permission was not granted by user.');
      return false;
    }

    // 3. Check if already tracking
    const isRegistered = await Location.hasStartedLocationUpdatesAsync(BACKGROUND_LOCATION_TASK);
    if (!isRegistered) {
      const locationOptions: any = {
        accuracy: Location.Accuracy.High, // High accuracy for accurate South African delivery navigation
        timeInterval: 5000,               // Update every 5 seconds for smooth route movement
        distanceInterval: 5,              // Update every 5 meters
        deferredUpdatesInterval: 5000,
        showsBackgroundLocationIndicator: true,
        foregroundService: {
          notificationTitle: "The Crave Live Tracking",
          notificationBody: "Your live GPS is active for your food delivery order.",
          notificationColor: "#005f73",  // The Crave theme color
        },
      };

      if (Platform.OS === 'ios') {
        locationOptions.showsBackgroundLocationIndicator = true;
        locationOptions.pausesUpdatesAutomatically = false;
      }

      await Location.startLocationUpdatesAsync(BACKGROUND_LOCATION_TASK, locationOptions);
      console.log('[GPS] Background location tracking started successfully.');
    }
    return true;
  } catch (err) {
    console.error('Failed to start background location:', err);
    return false;
  }
}

async function stopBackgroundLocationTracking(): Promise<boolean> {
  try {
    const isRegistered = await Location.hasStartedLocationUpdatesAsync(BACKGROUND_LOCATION_TASK);
    if (isRegistered) {
      await Location.stopLocationUpdatesAsync(BACKGROUND_LOCATION_TASK);
      console.log('[GPS] Background location tracking stopped.');
    }
    return true;
  } catch (err) {
    console.error('Failed to stop background location:', err);
    return false;
  }
}

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowAlert: true,
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: true,
    shouldSetBadge: true,
  }),
});

async function registerForPushNotificationsAsync(): Promise<string | null> {
  let token: string | null = null;
  try {
    if (Platform.OS === 'android') {
      // 🔔 High-Priority Channel for Kitchen Alarms & Driver Order Rings
      await Notifications.setNotificationChannelAsync('order_alerts', {
        name: 'Restaurant & Driver Order Ringing Alerts',
        importance: Notifications.AndroidImportance.MAX,
        lightColor: '#005f73',
        sound: 'default',
        enableVibrate: true,
        vibrationPattern: [0, 500, 250, 500], // Repeating ring vibration pattern for loud order alerts
        showBadge: true,
        lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
      });

      // 📢 Standard Channel for Promotions & General Updates
      await Notifications.setNotificationChannelAsync('default', {
        name: 'General Updates & Offers',
        importance: Notifications.AndroidImportance.HIGH,
        lightColor: '#005f73',
        sound: 'default',
      });
    }

    if (Device.isDevice) {
      const { status: existingStatus } = await Notifications.getPermissionsAsync();
      let finalStatus = existingStatus;
      if (existingStatus !== 'granted') {
        const { status } = await Notifications.requestPermissionsAsync();
        finalStatus = status;
      }
      if (finalStatus === 'granted') {
        const pushTokenData = await Notifications.getExpoPushTokenAsync({
          projectId: '35aa20fc-b1be-4359-b5bd-09980445dcb9',
        });
        token = pushTokenData.data;
        console.log('[Push] Native Expo Push Token generated:', token);

        // 🌟 Send Push Token to WebView so website saves it to Firestore
        if (token && appGlobal.webViewRef && appGlobal.webViewRef.current) {
          const injectScript = `
            if (typeof window.handleNativePushToken === 'function') {
              window.handleNativePushToken("${token}");
            } else {
              localStorage.setItem("native_expo_push_token", "${token}");
            }
            true;
          `;
          appGlobal.webViewRef.current.injectJavaScript(injectScript);
        }
      } else {
        console.warn('[Push] Push notification permissions were denied by user.');
      }
    } else {
      console.log('[Push] Push notifications require a physical device.');
    }
  } catch (e) {
    console.warn('[Push] Notification setup caught gracefully:', e);
  }
  return token;
}

SplashScreen.preventAutoHideAsync().catch(() => { });

WebBrowser.maybeCompleteAuthSession();

function MainAppContent() {
  const webViewRef = useRef<WebView>(null);
  const insets = useSafeAreaInsets();

  // 🌟 Accurate Status Bar Height for both Android and iOS Notch/Dynamic Island
  const statusBarHeight = insets.top || RNStatusBar.currentHeight || 0;
  // On iOS the native container already applies paddingTop = insets.top,
  // so we send 0 to the website to prevent double-padding the header.
  // Android still needs the real value because the WebView is full-screen there.
  const webStatusBarPadding = Platform.OS === 'ios' ? 0 : statusBarHeight;
  const injectPaddingScript = `
    window.NATIVE_STATUS_BAR_PADDING = ${webStatusBarPadding}; 
    if (document.documentElement) {
      document.documentElement.style.setProperty('--admin-top-padding', '${webStatusBarPadding}px');
    }
    true;
  `;

  const [isWebLoading, setIsWebLoading] = useState(true);
  const [webViewKey, setWebViewKey] = useState(0);
  const [hasProcessTerminated, setHasProcessTerminated] = useState(false);
  const [pushToken, setPushToken] = useState<string | null>(null);
  const appState = useRef(AppState.currentState);
  const isLocationRequestInProgress = useRef(false);
  const isBackgroundStartInProgress = useRef(false);

  // 🌟 Attach global webViewRef so background GPS and push tokens can send updates to website
  useEffect(() => {
    appGlobal.webViewRef = webViewRef;
  }, []);
  // 🌟 Google Auth Request Setup
  const [request, response, promptAsync] = Google.useAuthRequest({
    iosClientId: '563358854296-m4uen0j6aio971v0q8n8thekfn44hqg4.apps.googleusercontent.com',
    androidClientId: '563358854296-2qk4bs750tv8s4u60pre5msruifmupgk.apps.googleusercontent.com',
    webClientId: '563358854296-f1t1gavbb51a7n2u2q286oour7r81152.apps.googleusercontent.com',
  });

  useEffect(() => {
    if (response?.type === 'success' && response.authentication) {
      const accessToken = response.authentication.accessToken || '';
      const idToken = response.authentication.idToken || '';

      const injectScript = `
        (function() {
          if (typeof window.handleNativeGoogleLogin === 'function') {
            window.handleNativeGoogleLogin("${idToken}", "${accessToken}");
          } else {
            localStorage.setItem("native_google_id_token", "${idToken}");
            localStorage.setItem("native_oauth_token", "${accessToken}");
            window.location.reload();
          }
        })();
        true;
      `;
      webViewRef.current?.injectJavaScript(injectScript);

      // 🛡️ After Google sign-in, check if this account belongs to a minor
      checkMinorAndLockProducts();
    } else if (response?.type === 'dismiss' || response?.type === 'cancel') {
      console.log('[Native Google Auth] User dismissed or cancelled login.');
    }
  }, [response]);

  // 🌟 Apple Auth Native Handler
  const handleAppleSignIn = async () => {
    try {
      const isAvailable = await AppleAuthentication.isAvailableAsync();
      if (!isAvailable) {
        console.warn('[Apple Auth] Apple Authentication is not available on this device.');
        return;
      }

      const credential = await AppleAuthentication.signInAsync({
        requestedScopes: [
          AppleAuthentication.AppleAuthenticationScope.FULL_NAME,
          AppleAuthentication.AppleAuthenticationScope.EMAIL,
        ],
      });

      const { identityToken, authorizationCode, fullName, email, user } = credential;

      if (!identityToken) {
        throw new Error('No identity token returned from Apple Auth.');
      }

      const formattedName = fullName
        ? [fullName.givenName, fullName.familyName].filter(Boolean).join(' ')
        : '';

      console.log('[Native Apple Auth] Authentication successful for user:', user);

      const applePayload = JSON.stringify({
        identityToken,
        authorizationCode: authorizationCode || '',
        fullName: formattedName,
        email: email || '',
        user,
      });

      // Inject Apple credentials back into web app (matching Google login pattern)
      const injectScript = `
        (function() {
          if (typeof window.handleNativeAppleLogin === 'function') {
            window.handleNativeAppleLogin(${applePayload});
          } else {
            localStorage.setItem("native_apple_id_token", "${identityToken}");
            localStorage.setItem("native_apple_user_id", "${user}");
            if (${Boolean(email)}) localStorage.setItem("native_apple_email", "${email || ''}");
            if (${Boolean(formattedName)}) localStorage.setItem("native_apple_name", "${formattedName}");
            window.location.reload();
          }
        })();
        true;
      `;
      webViewRef.current?.injectJavaScript(injectScript);

      // 🛡️ After Apple sign-in, check if this account belongs to a minor
      await checkMinorAndLockProducts();
    } catch (error: any) {
      if (error?.code === 'ERR_REQUEST_CANCELED') {
        console.log('[Native Apple Auth] User cancelled Sign in with Apple.');
      } else {
        console.error('[Native Apple Auth] Error signing in with Apple:', error);
      }
    }
  };

  // 🛡️ iOS Age Range Detection — runs after sign-in to lock adult products for minors
  const checkMinorAndLockProducts = async () => {
    if (Platform.OS !== 'ios') return;
    try {
      // Step 1: Is this user in a jurisdiction covered by age-assurance law?
      let eligible: boolean | null = null;
      try {
        eligible = await AgeRange.isEligibleForAgeFeaturesAsync();
      } catch {
        // API not available on this iOS version — treat as unknown, do not block
        eligible = null;
      }

      if (eligible === false) {
        // Not a regulated jurisdiction — no age gate needed, unlock everything
        console.log('[AgeRange] User is not in a regulated jurisdiction. No adult lock applied.');
        webViewRef.current?.postMessage(
          JSON.stringify({ type: 'ADULT_PRODUCT_LOCK', locked: false, reason: 'NOT_REGULATED' })
        );
        return;
      }

      // Step 2: Ask the OS for this account's age range
      // threshold1: 18 splits users into two buckets: lowerBound < 18 (minor) or lowerBound >= 18 (adult)
      let result: { lowerBound: number | null; upperBound: number | null } | null = null;
      try {
        result = await AgeRange.requestAgeRangeAsync({ threshold1: 18 });
      } catch (e: any) {
        console.warn('[AgeRange] requestAgeRangeAsync error — cannot determine age:', e?.message);
        result = null;
      }

      // Determine if minor: lowerBound < 18 means they are in the under-18 bucket
      const isMinor: boolean | null =
        result?.lowerBound != null ? result.lowerBound < 18 : null;

      console.log('[AgeRange] isMinor:', isMinor, '| lowerBound:', result?.lowerBound, '| upperBound:', result?.upperBound);

      if (isMinor === true) {
        // ❌ Minor detected — tell the website to lock adult-only products
        const lockPayload = JSON.stringify({
          type: 'ADULT_PRODUCT_LOCK',
          locked: true,
          reason: 'MINOR_DETECTED',
          lowerBound: result?.lowerBound ?? null,
          upperBound: result?.upperBound ?? null,
        });
        webViewRef.current?.postMessage(lockPayload);
        webViewRef.current?.injectJavaScript(`
          (function() {
            window.NATIVE_IS_MINOR = true;
            if (typeof window.lockAdultProducts === 'function') {
              window.lockAdultProducts();
            }
            window.dispatchEvent(new CustomEvent('nativeAdultLock', { detail: { locked: true, reason: 'MINOR_DETECTED' } }));
          })();
          true;
        `);
      } else if (isMinor === false) {
        // ✅ Verified adult — unlock adult products
        const unlockPayload = JSON.stringify({
          type: 'ADULT_PRODUCT_LOCK',
          locked: false,
          reason: 'ADULT_VERIFIED',
          lowerBound: result?.lowerBound ?? null,
          upperBound: result?.upperBound ?? null,
        });
        webViewRef.current?.postMessage(unlockPayload);
        webViewRef.current?.injectJavaScript(`
          (function() {
            window.NATIVE_IS_MINOR = false;
            if (typeof window.unlockAdultProducts === 'function') {
              window.unlockAdultProducts();
            }
            window.dispatchEvent(new CustomEvent('nativeAdultLock', { detail: { locked: false, reason: 'ADULT_VERIFIED' } }));
          })();
          true;
        `);
      } else {
        // ⚠️ Age unknown (API unavailable or error) — treat as unknown, do not unlock
        console.log('[AgeRange] Age range unavailable — adult products remain locked by default.');
        webViewRef.current?.postMessage(
          JSON.stringify({ type: 'ADULT_PRODUCT_LOCK', locked: true, reason: 'AGE_UNKNOWN' })
        );
      }
    } catch (err) {
      console.warn('[AgeRange] checkMinorAndLockProducts caught gracefully:', err);
    }
  };

  const requestLocationAndNotifyWeb = async () => {
    if (isLocationRequestInProgress.current) return;
    isLocationRequestInProgress.current = true;

    try {
      // This function is called only in response to the website's location action.
      let permission = await Location.getForegroundPermissionsAsync();
      if (!permission.granted) {
        permission = await Location.requestForegroundPermissionsAsync();
      }

      webViewRef.current?.postMessage(JSON.stringify({
        type: 'NATIVE_LOCATION_PERMISSION',
        granted: permission.granted,
        status: permission.status,
        canAskAgain: permission.canAskAgain,
        scope: 'whenInUse',
      }));

      if (permission.granted) {
        // Prefer a fresh GPS reading. Only use a very recent, reasonably precise
        // cached reading if the device cannot get a new fix promptly.
        let loc: Location.LocationObject | null = null;
        try {
          loc = await new Promise<Location.LocationObject | null>((resolve, reject) => {
            const timeout = setTimeout(() => resolve(null), 15000);
            Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High })
              .then(resolve, reject)
              .finally(() => clearTimeout(timeout));
          });
        } catch (err) {
          console.warn('[GPS] Fresh location unavailable; checking recent cached fix.', err);
        }
        if (!loc) {
          loc = await Location.getLastKnownPositionAsync({ maxAge: 30000, requiredAccuracy: 100 });
        }

        if (loc && webViewRef.current) {
          const { latitude, longitude, accuracy } = loc.coords;

          // Dispatch native location to website
          webViewRef.current.postMessage(
            JSON.stringify({
              type: 'NATIVE_LOCATION',
              latitude,
              longitude,
              accuracy,
            })
          );

          webViewRef.current.injectJavaScript(`
            (function() {
              window.dispatchEvent(new CustomEvent('nativeLocationGranted', { 
                detail: { lat: ${latitude}, lng: ${longitude}, accuracy: ${accuracy ?? 0} } 
              }));
              if (typeof window.onNativeLocationGranted === 'function') {
                window.onNativeLocationGranted(${latitude}, ${longitude});
              }
            })();
            true;
          `);
        }

      }
    } catch (err) {
      console.warn("Location prompt extraction notice:", err);
    } finally {
      isLocationRequestInProgress.current = false;
    }
  };

  const startBackgroundLocationOnDriverRequest = async () => {
    if (isBackgroundStartInProgress.current) return;
    isBackgroundStartInProgress.current = true;
    try {
      const active = await startBackgroundLocationTracking();
      webViewRef.current?.postMessage(JSON.stringify({
        type: 'BACKGROUND_LOCATION_STATUS',
        active,
        reason: active ? undefined : 'PERMISSION_DENIED_OR_UNAVAILABLE',
      }));
    } finally {
      isBackgroundStartInProgress.current = false;
    }
  };

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (nextAppState: AppStateStatus) => {
      if (appState.current.match(/inactive|background/) && nextAppState === 'active') {
        if (hasProcessTerminated) {
          setHasProcessTerminated(false);
          setWebViewKey((prevKey) => prevKey + 1);
        } else {
          webViewRef.current?.injectJavaScript(`
            window.dispatchEvent(new CustomEvent('nativeAppResume'));
            if (typeof window.onNativeAppResume === 'function') {
              window.onNativeAppResume();
            }
            true;
          `);
        }
      }
      appState.current = nextAppState;
    });
    return () => subscription.remove();
  }, [hasProcessTerminated]);

  useEffect(() => {
    registerForPushNotificationsAsync()
      .then((token) => {
        if (token) setPushToken(token);
      })
      .catch((err) => console.warn('Push notification init caught:', err));

    const responseListener = Notifications.addNotificationResponseReceivedListener((res) => {
      const data = res.notification?.request?.content?.data || {};
      const payloadString = JSON.stringify(data);
      webViewRef.current?.injectJavaScript(`
        (function() {
          try {
            var payload = ${payloadString};
            if (typeof window.handleExpoPushNotificationClick === 'function') {
              window.handleExpoPushNotificationClick(payload);
            } else if (typeof window.handleNotificationClick === 'function') {
              window.handleNotificationClick(payload);
            } else if (payload.path || payload.url) {
              window.location.href = payload.path || payload.url;
            }
          } catch(e) {}
        })();
        true;
      `);
      webViewRef.current?.postMessage(JSON.stringify({
        type: 'NOTIFICATION_RESPONSE',
        data: data
      }));
    });
    return () => responseListener.remove();
  }, []);

  const sendPushTokenToWeb = (token: string) => {
    const injectTokenScript = `
      window.NATIVE_PUSH_TOKEN = "${token}";
      if (typeof window.handleNativePushToken === 'function') {
        window.handleNativePushToken("${token}", "${Platform.OS}");
      }
      true;
    `;
    webViewRef.current?.injectJavaScript(injectTokenScript);
    webViewRef.current?.postMessage(
      JSON.stringify({ type: 'NATIVE_PUSH_TOKEN', token: token, platform: Platform.OS })
    );
  };

  // 🌟 Auto-send push token to website whenever token is ready
  useEffect(() => {
    if (pushToken && webViewRef.current) {
      sendPushTokenToWeb(pushToken);
    }
  }, [pushToken]);

  const isSigningInRef = useRef(false);

  const handleProcessTermination = () => {
    setHasProcessTerminated(true);
    setWebViewKey((prevKey) => prevKey + 1);
  };

  const hideSplash = () => {
    setIsWebLoading(false);
    SplashScreen.hideAsync().catch(() => { });
  };

  const handleWebViewMessage = async (event: any) => {
    const rawData = event.nativeEvent?.data;
    console.log("Message received from WebView:", rawData);

    if (
      rawData === 'TRIGGER_GOOGLE_SIGN_IN' ||
      (typeof rawData === 'string' && rawData.includes('TRIGGER_GOOGLE_SIGN_IN'))
    ) {
      if (isSigningInRef.current) {
        console.warn('[Native] Google Sign-In already in progress. Suppressing duplicate trigger.');
        return;
      }

      isSigningInRef.current = true;
      try {
        await promptAsync();
      } catch (promptErr) {
        console.warn('[Native] promptAsync warning:', promptErr);
      } finally {
        setTimeout(() => {
          isSigningInRef.current = false;
        }, 3500);
      }
      return;
    }

    if (
      rawData === 'TRIGGER_APPLE_SIGN_IN' ||
      (typeof rawData === 'string' && rawData.includes('TRIGGER_APPLE_SIGN_IN'))
    ) {
      if (isSigningInRef.current) {
        console.warn('[Native] Auth already in progress. Suppressing duplicate trigger.');
        return;
      }

      isSigningInRef.current = true;
      try {
        await handleAppleSignIn();
      } catch (appleErr) {
        console.warn('[Native] handleAppleSignIn warning:', appleErr);
      } finally {
        setTimeout(() => {
          isSigningInRef.current = false;
        }, 1500);
      }
      return;
    }

    try {
      const data = JSON.parse(rawData);
      if (data.type === 'APP_READY') {
        hideSplash();
        if (pushToken) sendPushTokenToWeb(pushToken);
      } else if (data.type === 'REQUEST_PUSH_TOKEN') {
        if (pushToken) {
          sendPushTokenToWeb(pushToken);
        } else {
          const freshToken = await registerForPushNotificationsAsync();
          if (freshToken) {
            setPushToken(freshToken);
            sendPushTokenToWeb(freshToken);
          }
        }
      } else if (data.type === 'REQUEST_LOCATION') {
        await requestLocationAndNotifyWeb();
      } else if (data.type === 'START_BACKGROUND_LOCATION') {
        await startBackgroundLocationOnDriverRequest();
      } else if (data.type === 'STOP_BACKGROUND_LOCATION') {
        const stopped = await stopBackgroundLocationTracking();
        webViewRef.current?.postMessage(JSON.stringify({ type: 'BACKGROUND_LOCATION_STATUS', active: !stopped }));
      } else if (data.type === 'REQUEST_AGE_RANGE') {
        // Website explicitly requests an age/minor check (e.g. after manual login)
        await checkMinorAndLockProducts();
      } else if (data.type === 'EXPO_STATUS_BAR') {
        RNStatusBar.setBarStyle(data.style || 'dark-content');
        if (Platform.OS === 'android') {
          RNStatusBar.setBackgroundColor(data.backgroundColor || '#ffffff');
        }
      }
    } catch (err) {
      console.warn('Expo bridge message error:', err);
    }
  };

  return (
    <View style={[styles.container, { paddingTop: Platform.OS === 'ios' ? insets.top : 0 }]}>
      <StatusBar style="dark" />

      <WebView
        key={webViewKey}
        ref={webViewRef}
        source={{ uri: 'https://thecrave.co.za' }}
        cacheEnabled={true}
        domStorageEnabled={true}
        sharedCookiesEnabled={true}
        thirdPartyCookiesEnabled={true}
        javaScriptEnabled={true}
        geolocationEnabled={true}
        androidLayerType="hardware"
        overScrollMode="never"
        allowsInlineMediaPlayback={true}
        showsVerticalScrollIndicator={false}
        allowFileAccess={true}
        setSupportMultipleWindows={false}
        incognito={false}

        // 🌟 Fixed User Agent so Google Auth & GPS work on all Android brands (Pixel, Samsung, Xiaomi, Huawei, etc.)
        applicationNameForUserAgent="TheCraveApp/1.0"

        onLoadProgress={({ nativeEvent }) => {
          if (nativeEvent.progress >= 0.65) {
            hideSplash();
          }
        }}
        onLoadEnd={() => {
          hideSplash();
          if (pushToken) sendPushTokenToWeb(pushToken);
        }}
        onError={(syntheticEvent) => {
          console.warn('WebView error: ', syntheticEvent.nativeEvent);
          hideSplash();
        }}
        onHttpError={(syntheticEvent) => {
          console.warn('WebView HTTP error: ', syntheticEvent.nativeEvent?.statusCode);
          hideSplash();
        }}
        onMessage={handleWebViewMessage}
        onRenderProcessGone={handleProcessTermination}
        onContentProcessDidTerminate={handleProcessTermination}

        // 🌟 Fixed: Eliminates the ugly double-margin header gap on Android
        style={styles.webStyle}

        // 🌟 Inject padding BEFORE page renders to prevent layout shifts
        injectedJavaScriptBeforeContentLoaded={injectPaddingScript}
        injectedJavaScript={injectPaddingScript}
      />

      {isWebLoading && (
        <View style={styles.splashOverlay}>
          <Image source={require('./assets/splash.png')} style={styles.splashImage} resizeMode="cover" />
          <ActivityIndicator size="large" color="#005f73" style={styles.spinner} />
        </View>
      )}
    </View>
  );
}


export default function App() {
  return (
    <SafeAreaProvider>
      <MainAppContent />
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#ffffff' }, // paddingTop applied inline from insets.top
  webStyle: { flex: 1 },
  splashOverlay: {
    position: 'absolute',
    top: 0,   // covers full screen including status bar for the splash — intentional
    left: 0,
    right: 0,
    bottom: 0,
    width: '100%',
    height: '100%',
    backgroundColor: '#ffffff',
    justifyContent: 'center',
    alignItems: 'center',
    zIndex: 9999,
  },
  splashImage: {
    position: 'absolute',
    top: 0,
    left: 0,
    width: '100%',
    height: '100%',
  },
  spinner: { position: 'absolute', bottom: 80 }
});

```

## `website/src/utils/locationService.ts`

```tsx
/**
 * Unified Location, Geocoding & Address Service for South Africa
 * Provides accurate GPS acquisition, reverse geocoding, address formatting,
 * and place search across Profile, Order Now, Driver Tracking, and Portals.
 */

export interface StructuredAddress {
  streetNumber?: string;
  streetName?: string;
  suburb?: string;
  city?: string;
  municipality?: string;
  province?: string;
  postalCode?: string;
  country?: string;
  township?: string;
  blockOrSuburb?: string;
  isConnectedStreet?: boolean;
  descriptiveFormat?: string;
  shortFormatted: string;
  fullFormatted: string;
}

export type StructuredAddressDetails = StructuredAddress;

export interface ActiveStreetAnchor {
  lat: number;
  lng: number;
  streetName?: string;
  township?: string;
  blockOrSuburb?: string;
  isConnectedStreet?: boolean;
  fullFormatted: string;
  descriptiveFormat?: string;
  lockedAt: number;
}

export interface ReverseGeocodeResult {
  address: string;
  structured: StructuredAddress;
  postalCode: string;
  suburb?: string;
  city?: string;
  municipality?: string;
  street?: string;
  raw?: any;
}

export type GeolocationFailureReason =
  | 'permission_denied'
  | 'position_unavailable'
  | 'timeout'
  | 'unsupported'
  | 'none';

export interface DeviceLocationResult {
  lat: number;
  lng: number;
  accuracy: number;
  address: string;
  structured?: StructuredAddress;
  postalCode: string;
  source: 'gps-fresh' | 'gps-cached' | 'default' | 'native';
  failureReason?: GeolocationFailureReason;
  errorMessage?: string;
}

export type LocationData = DeviceLocationResult;
export type ResilientLocationResult = DeviceLocationResult;

export interface PlaceSearchResult {
  display_name: string;
  structured?: StructuredAddress;
  lat: string;
  lon: string;
  postalCode: string;
  address?: any;
}

// Default operational center when no user or restaurant location is available yet (Thorntree View / Soshanguve / Pretoria)
export const DEFAULT_PRETORIA_LOCATION = {
  lat: -25.559632,
  lng: 28.06413,
  address: 'Rooimelkhout Street, Thorntree View, Soshanguve, 0152',
  postalCode: '0152',
};

export const DEFAULT_OPERATIONAL_LOCATION = DEFAULT_PRETORIA_LOCATION;

const reverseGeocodeCache = new Map<string, ReverseGeocodeResult>();
let activeStreetAnchorState: ActiveStreetAnchor | null = null;

export function getActiveStreetAnchor(): ActiveStreetAnchor | null {
  return activeStreetAnchorState;
}

export function setActiveStreetAnchor(anchor: ActiveStreetAnchor | null): void {
  activeStreetAnchorState = anchor;
}

export function clearActiveStreetAnchor(): void {
  activeStreetAnchorState = null;
}

export function isNativeWebView(): boolean {
  if (typeof window === 'undefined') return false;
  return Boolean((window as any).ReactNativeWebView);
}

export function isAndroidDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /android/i.test(navigator.userAgent || '');
}

export function requestNativeDeviceLocation(): boolean {
  if (typeof window !== 'undefined' && (window as any).ReactNativeWebView?.postMessage) {
    try {
      (window as any).ReactNativeWebView.postMessage(JSON.stringify({ type: 'REQUEST_LOCATION' }));
      return true;
    } catch {
      return false;
    }
  }
  return false;
}

export interface NativeDeviceLocation {
  lat: number;
  lng: number;
  accuracy?: number;
  heading?: number;
  speed?: number;
}

/** Accept both the wrapper's latitude/longitude payload and older lat/lng payloads. */
export function parseNativeLocation(data: any): NativeDeviceLocation | null {
  if (!data || (data.type !== 'NATIVE_LOCATION' && data.type !== 'BACKGROUND_LOCATION')) return null;
  const lat = typeof data.lat === 'number' ? data.lat : data.latitude;
  const lng = typeof data.lng === 'number' ? data.lng : data.longitude;
  if (!isValidCoordinates(lat, lng)) return null;
  return {
    lat,
    lng,
    accuracy: Number.isFinite(data.accuracy) ? data.accuracy : undefined,
    heading: Number.isFinite(data.heading) ? data.heading : undefined,
    speed: Number.isFinite(data.speed) ? data.speed : undefined,
  };
}

function decodeNativeMessage(value: unknown): any {
  if (typeof value !== 'string') return value;
  try { return JSON.parse(value); } catch { return null; }
}

export function listenForNativeLocation(
  callback: (loc: NativeDeviceLocation) => void
): () => void {
  if (typeof window === 'undefined') return () => {};
  const handleValue = (value: unknown) => {
    const data = decodeNativeMessage(value);
    const location = parseNativeLocation(data);
    if (location) callback(location);
  };
  const handleMessage = (event: MessageEvent) => handleValue(event.data);
  const handleCustomEvent = (event: Event) => {
    const detail = (event as CustomEvent).detail;
    handleValue({ type: 'NATIVE_LOCATION', ...(detail || {}) });
  };
  window.addEventListener('message', handleMessage);
  // React Native WebView may dispatch native messages on document on some platforms.
  document.addEventListener('message', handleMessage as EventListener);
  window.addEventListener('nativeLocationGranted', handleCustomEvent);
  return () => {
    window.removeEventListener('message', handleMessage);
    document.removeEventListener('message', handleMessage as EventListener);
    window.removeEventListener('nativeLocationGranted', handleCustomEvent);
  };
}

function requestNativePosition(timeoutMs: number): Promise<NativeDeviceLocation> {
  return new Promise((resolve, reject) => {
    let settled = false;
    let permissionDenied = false;
    let removeLocationListener = () => {};
    const finish = (error?: Error, location?: NativeDeviceLocation) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      removeLocationListener();
      window.removeEventListener('message', handlePermissionMessage);
      document.removeEventListener('message', handlePermissionMessage as EventListener);
      if (error) reject(error);
      else if (location) resolve(location);
    };
    const handlePermissionMessage = (event: MessageEvent) => {
      const data = decodeNativeMessage(event.data);
      if (data?.type === 'NATIVE_LOCATION_PERMISSION' && data.granted === false) {
        permissionDenied = true;
        finish(Object.assign(new Error('Location permission was denied.'), { code: 1 }));
      } else if (data?.type === 'NATIVE_LOCATION_ERROR') {
        finish(Object.assign(new Error(data.message || 'The phone could not return a GPS location.'), { code: 2 }));
      }
    };
    const timer = setTimeout(() => {
      finish(Object.assign(new Error(permissionDenied ? 'Location permission was denied.' : 'Native location request timed out.'), { code: permissionDenied ? 1 : 3 }));
    }, timeoutMs);
    removeLocationListener = listenForNativeLocation(location => finish(undefined, location));
    window.addEventListener('message', handlePermissionMessage);
    document.addEventListener('message', handlePermissionMessage as EventListener);
    if (!requestNativeDeviceLocation()) finish(new Error('The app location bridge is unavailable.'));
  });
}

function getGoogleMapsApiKey(): string {
  try {
    return (import.meta as any).env?.VITE_GOOGLE_MAPS_API_KEY || '';
  } catch {
    return '';
  }
}

/**
 * Checks if coordinates are valid non-zero numbers within reasonable bounds.
 */
export function isValidCoordinates(lat?: number | null, lng?: number | null): boolean {
  if (typeof lat !== 'number' || typeof lng !== 'number') return false;
  if (isNaN(lat) || isNaN(lng)) return false;
  if (Math.abs(lat) < 0.0001 && Math.abs(lng) < 0.0001) return false;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return false;
  return true;
}

/**
 * Calculates great-circle distance between two coordinates in kilometers (Haversine formula).
 */
export function calculateDistanceKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  if (!isValidCoordinates(lat1, lon1) || !isValidCoordinates(lat2, lon2)) return 0;
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

/**
 * Provides a synchronous area fallback label from coordinates while async geocoding resolves.
 */
export function getAreaNameFromCoords(lat?: number, lng?: number): string {
  if (!isValidCoordinates(lat, lng)) return 'Select delivery location';
  const cachePrefix = `${lat!.toFixed(5)},${lng!.toFixed(5)}`;
  for (const [key, val] of reverseGeocodeCache.entries()) {
    if (key.startsWith(cachePrefix) && val.address) {
      return val.address;
    }
  }
  // Check if near Soshanguve / Thorntree View
  const distToThorntree = calculateDistanceKm(lat!, lng!, -25.559632, 28.06413);
  if (distToThorntree <= 2.5) {
    return 'Thorntree View, Soshanguve, 0152';
  }
  if (distToThorntree <= 12) {
    return 'Soshanguve, Pretoria, 0152';
  }
  return `Pinned Location (${lat!.toFixed(4)}, ${lng!.toFixed(4)})`;
}

const ADMINISTRATIVE_NOISE_PATTERNS = [
  /city of tshwane metropolitan municipality/i,
  /city of johannesburg metropolitan municipality/i,
  /city of ekurhuleni metropolitan municipality/i,
  /ethekwini metropolitan municipality/i,
  /city of cape town/i,
  /mangaung metropolitan municipality/i,
  /nelson mandela bay metropolitan municipality/i,
  /buffalo city metropolitan municipality/i,
  /metropolitan municipality/i,
  /local municipality/i,
  /district municipality/i,
  /^tshwane ward \d+$/i,
  /^ward \d+$/i,
  /^south africa$/i,
  /^za$/i,
];

function isNoiseSegment(part: string): boolean {
  const trimmed = part.trim();
  if (!trimmed) return true;
  return ADMINISTRATIVE_NOISE_PATTERNS.some((p) => p.test(trimmed));
}

/**
 * Parses and cleans a South African address into structured components without
 * overriding or fabricating street numbers/names.
 */
export function parseSouthAfricanAddress(
  rawDisplayName?: string,
  lat?: number,
  lng?: number,
  extraData?: { googleResults?: any[]; nominatimAddress?: any; bdcData?: any },
  lockedStreet?: string
): StructuredAddress {
  let streetNumber = '';
  let streetName = '';
  let suburb = '';
  let city = '';
  let municipality = '';
  let province = '';
  let postalCode = '';
  const country = 'South Africa';

  // 1. Extract from Google Geocoding results if provided
  if (extraData?.googleResults && extraData.googleResults.length > 0) {
    for (const res of extraData.googleResults) {
      const comps = res.address_components || [];
      for (const c of comps) {
        const types: string[] = c.types || [];
        if (types.includes('street_number') && !streetNumber) streetNumber = c.long_name;
        if (types.includes('route') && !streetName) streetName = c.long_name;
        if ((types.includes('sublocality') || types.includes('sublocality_level_1') || types.includes('neighborhood')) && !suburb) {
          suburb = c.long_name;
        }
        if ((types.includes('locality') || types.includes('administrative_area_level_2')) && !city) {
          if (!isNoiseSegment(c.long_name)) city = c.long_name;
        }
        if (types.includes('administrative_area_level_2') && !municipality) municipality = c.long_name;
        if (types.includes('administrative_area_level_1') && !province) province = c.long_name;
        if (types.includes('postal_code') && !postalCode) postalCode = c.long_name;
      }
    }
  }

  // 2. Extract from Nominatim address object if provided
  if (extraData?.nominatimAddress) {
    const addr = extraData.nominatimAddress;
    if (!municipality && addr.municipality) municipality = String(addr.municipality).trim();
    if (!streetNumber && addr.house_number) streetNumber = String(addr.house_number).trim();
    if (!streetName && (addr.road || addr.pedestrian || addr.street || addr.residential)) {
      streetName = String(addr.road || addr.pedestrian || addr.street || addr.residential).trim();
    }
    if (!suburb && (addr.suburb || addr.neighbourhood || addr.quarter || addr.residential || addr.village || addr.hamlet)) {
      suburb = String(addr.suburb || addr.neighbourhood || addr.quarter || addr.residential || addr.village || addr.hamlet).trim();
    }
    if (!city && (addr.city || addr.town || addr.municipality)) {
      const candidateCity = String(addr.city || addr.town || addr.municipality).trim();
      if (!isNoiseSegment(candidateCity)) {
        city = candidateCity;
      } else if (/tshwane/i.test(candidateCity)) {
        city = 'Pretoria';
      } else if (/johannesburg/i.test(candidateCity)) {
        city = 'Johannesburg';
      }
    }
    if (!province && addr.state) province = String(addr.state).trim();
    if (!postalCode && addr.postcode) postalCode = String(addr.postcode).trim();
  }

  // 3. Extract from BigDataCloud fallback object if provided
  if (extraData?.bdcData) {
    const bdc = extraData.bdcData;
    if (!suburb && bdc.locality) suburb = String(bdc.locality).trim();
    if (!city && bdc.city && !isNoiseSegment(String(bdc.city))) city = String(bdc.city).trim();
    if (!province && bdc.principalSubdivision) province = String(bdc.principalSubdivision).trim();
    if (!postalCode && bdc.postcode) postalCode = String(bdc.postcode).trim();
  }

  // 4. Parse from rawDisplayName string if fields are still missing
  if (rawDisplayName) {
    const pcMatch = rawDisplayName.match(/\b(\d{4})\b/);
    if (!postalCode && pcMatch) {
      postalCode = pcMatch[1];
    }

    const parts = rawDisplayName
      .split(',')
      .map((p) => p.trim())
      .filter((p) => p.length > 0 && !isNoiseSegment(p) && !/^\d{4}$/.test(p));

    if (parts.length > 0) {
      if (!streetName) {
        if (parts.length >= 2 && /^\d+[A-Za-z]?$/.test(parts[0])) {
          if (!streetNumber) streetNumber = parts[0];
          streetName = parts[1];
          if (!suburb && parts[2]) suburb = parts[2];
          if (!city && parts[3]) city = parts[3];
        } else {
          streetName = parts[0];
          if (!suburb && parts[1]) suburb = parts[1];
          if (!city && parts[2]) city = parts[2];
        }
      } else if (!suburb && parts.length >= 2) {
        const secondPart = parts.find((p) => p.toLowerCase() !== streetName.toLowerCase() && p !== streetNumber);
        if (secondPart) suburb = secondPart;
      }
    }
  }

  if (lockedStreet && lockedStreet.trim()) {
    streetName = lockedStreet.trim();
  }

  // Deduplicate segments to form clean address
  const segments: string[] = [];
  const addUnique = (val?: string) => {
    if (!val) return;
    const clean = val.trim();
    if (!clean || isNoiseSegment(clean)) return;
    const exists = segments.some((s) => s.toLowerCase() === clean.toLowerCase());
    if (!exists) segments.push(clean);
  };

  const fullStreet = [streetNumber, streetName].filter(Boolean).join(' ').trim();
  if (fullStreet) addUnique(fullStreet);
  if (suburb) addUnique(suburb);
  if (city) addUnique(city);
  if (postalCode) addUnique(postalCode);

  const fallbackText =
    rawDisplayName && rawDisplayName.trim()
      ? rawDisplayName
          .split(',')
          .map((p) => p.trim())
          .filter((p) => p && !isNoiseSegment(p))
          .slice(0, 4)
          .join(', ')
      : isValidCoordinates(lat, lng)
      ? `Lat ${lat!.toFixed(5)}, Lng ${lng!.toFixed(5)}`
      : 'Location not set';

  const formatted = segments.length > 0 ? segments.join(', ') : fallbackText;

  return {
    streetNumber: streetNumber || undefined,
    streetName: fullStreet || streetName || undefined,
    suburb: suburb || undefined,
    city: city || undefined,
    municipality: municipality || undefined,
    province: province || undefined,
    postalCode: postalCode || undefined,
    country,
    township: suburb || city || undefined,
    blockOrSuburb: suburb || undefined,
    // A normal named road is not necessarily a connected-street alias. Only
    // mark this when the caller can explicitly identify such a connection.
    isConnectedStreet: false,
    descriptiveFormat: formatted,
    shortFormatted: formatted,
    fullFormatted: formatted,
  };
}

/**
 * Cleans a raw display address string into a concise, readable South African address.
 */
export function cleanAreaAddress(
  rawDisplayName?: string,
  addressObj?: any,
  lat?: number,
  lng?: number,
  lockedStreet?: string
): string {
  if (!rawDisplayName && !addressObj && !isValidCoordinates(lat, lng)) {
    return '';
  }
  return parseSouthAfricanAddress(
    rawDisplayName,
    lat,
    lng,
    { nominatimAddress: addressObj },
    lockedStreet
  ).fullFormatted;
}

/**
 * Fast, resilient reverse geocoding for South African coordinates.
 * Uses in-memory caching, Google Maps Geocoding API (if configured),
 * OpenStreetMap Nominatim (zoom=18 street level), and BigDataCloud as fallback.
 */
export async function reverseGeocodeFast(
  lat: number,
  lng: number,
  timeoutMs: number = 4000,
  options?: { lockedStreet?: string }
): Promise<ReverseGeocodeResult> {
  if (!isValidCoordinates(lat, lng)) {
    const emptyStructured = parseSouthAfricanAddress('', 0, 0);
    return {
      address: '',
      structured: emptyStructured,
      postalCode: '',
    };
  }

  const cacheKey = `${lat.toFixed(5)},${lng.toFixed(5)},${options?.lockedStreet || ''}`;
  const cached = reverseGeocodeCache.get(cacheKey);
  if (cached) {
    return cached;
  }

  const googleKey = getGoogleMapsApiKey();

  // 1. Try Google Maps Geocoding API if key is available
  if (googleKey) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      const res = await fetch(
        `https://maps.googleapis.com/maps/api/geocode/json?latlng=${lat},${lng}&key=${encodeURIComponent(googleKey)}&region=za`,
        { signal: controller.signal }
      );
      clearTimeout(timer);
      if (res.ok) {
        const data = await res.json();
        if (data.status === 'OK' && Array.isArray(data.results) && data.results.length > 0) {
          const top = data.results[0];
          const structured = parseSouthAfricanAddress(
            top.formatted_address,
            lat,
            lng,
            { googleResults: data.results },
            options?.lockedStreet
          );
          const result: ReverseGeocodeResult = {
            address: structured.fullFormatted,
            structured,
            postalCode: structured.postalCode || '',
            suburb: structured.suburb,
            city: structured.city,
            municipality: structured.municipality,
            street: structured.streetName,
            raw: top,
          };
          reverseGeocodeCache.set(cacheKey, result);
          return result;
        }
      }
    } catch {
      // Fall through to Nominatim
    }
  }

  // 2. Try OpenStreetMap Nominatim (street-level zoom=18)
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const res = await fetch(
      `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat}&lon=${lng}&zoom=18&addressdetails=1`,
      {
        headers: { 'Accept-Language': 'en' },
        signal: controller.signal,
      }
    );
    clearTimeout(timer);

    if (res.ok) {
      const data = await res.json();
      if (data && (data.display_name || data.address)) {
        const structured = parseSouthAfricanAddress(
          data.display_name,
          lat,
          lng,
          { nominatimAddress: data.address },
          options?.lockedStreet
        );
        const result: ReverseGeocodeResult = {
          address: structured.fullFormatted,
          structured,
          postalCode: structured.postalCode || data.address?.postcode || '',
          suburb: structured.suburb,
          city: structured.city,
          municipality: structured.municipality,
          street: structured.streetName,
          raw: data,
        };
        reverseGeocodeCache.set(cacheKey, result);
        return result;
      }
    }
  } catch {
    // Fall through to BigDataCloud
  }

  // 3. Fallback to BigDataCloud free client reverse geocoder
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3000);
    const res = await fetch(
      `https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${lat}&longitude=${lng}&localityLanguage=en`,
      { signal: controller.signal }
    );
    clearTimeout(timer);
    if (res.ok) {
      const bdcData = await res.json();
      const rawParts = [bdcData.locality, bdcData.city, bdcData.principalSubdivision, bdcData.postcode]
        .filter(Boolean)
        .join(', ');
      const structured = parseSouthAfricanAddress(
        rawParts,
        lat,
        lng,
        { bdcData },
        options?.lockedStreet
      );
      const result: ReverseGeocodeResult = {
        address: structured.fullFormatted,
        structured,
        postalCode: structured.postalCode || bdcData.postcode || '',
        suburb: structured.suburb,
        city: structured.city,
        municipality: structured.municipality,
        raw: bdcData,
      };
      reverseGeocodeCache.set(cacheKey, result);
      return result;
    }
  } catch {
    // Ignore
  }

  // 4. Coordinate-based fallback if offline/blocked
  const fallbackLabel = getAreaNameFromCoords(lat, lng);
  const fallbackStructured = parseSouthAfricanAddress(fallbackLabel, lat, lng);
  return {
    address: fallbackStructured.fullFormatted,
    structured: fallbackStructured,
    postalCode: fallbackStructured.postalCode || '',
  };
}

/**
 * Searches South African places/addresses using Google Geocoding (if configured)
 * and OpenStreetMap Nominatim.
 */
export async function searchSouthAfricanPlaces(userQuery: string): Promise<PlaceSearchResult[]> {
  const q = userQuery.trim();
  if (q.length < 2) return [];

  const results: PlaceSearchResult[] = [];
  const googleKey = getGoogleMapsApiKey();

  // 1. Try Google Geocoding search if API key is present
  if (googleKey) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 4000);
      const res = await fetch(
        `https://maps.googleapis.com/maps/api/geocode/json?address=${encodeURIComponent(
          q + ', South Africa'
        )}&region=za&components=country:ZA&key=${encodeURIComponent(googleKey)}`,
        { signal: controller.signal }
      );
      clearTimeout(timer);
      if (res.ok) {
        const data = await res.json();
        if (data.status === 'OK' && Array.isArray(data.results)) {
          for (const item of data.results.slice(0, 6)) {
            const lat = item.geometry?.location?.lat;
            const lng = item.geometry?.location?.lng;
            if (typeof lat === 'number' && typeof lng === 'number') {
              const structured = parseSouthAfricanAddress(item.formatted_address, lat, lng, {
                googleResults: [item],
              });
              results.push({
                display_name: structured.fullFormatted,
                structured,
                lat: String(lat),
                lon: String(lng),
                postalCode: structured.postalCode || '',
                address: item,
              });
            }
          }
          if (results.length > 0) return results;
        }
      }
    } catch {
      // Fall through to Nominatim
    }
  }

  // 2. OpenStreetMap Nominatim search restricted to South Africa (countrycodes=za)
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    const res = await fetch(
      `https://nominatim.openstreetmap.org/search?format=jsonv2&q=${encodeURIComponent(
        q
      )}&countrycodes=za&limit=6&addressdetails=1`,
      {
        headers: { 'Accept-Language': 'en' },
        signal: controller.signal,
      }
    );
    clearTimeout(timer);
    if (res.ok) {
      const data = await res.json();
      if (Array.isArray(data)) {
        for (const item of data) {
          const latNum = parseFloat(item.lat);
          const lonNum = parseFloat(item.lon);
          if (!isNaN(latNum) && !isNaN(lonNum)) {
            const structured = parseSouthAfricanAddress(item.display_name, latNum, lonNum, {
              nominatimAddress: item.address,
            });
            results.push({
              display_name: structured.fullFormatted,
              structured,
              lat: String(latNum),
              lon: String(lonNum),
              postalCode: structured.postalCode || item.address?.postcode || '',
              address: item.address,
            });
          }
        }
      }
    }
  } catch (err) {
    console.warn('Address search failed:', err);
  }

  return results;
}

/**
 * Acquires the user's current device location via browser Geolocation API.
 * Attempts high-accuracy GPS first, then falls back to network/low-accuracy geolocation
 * if high-accuracy times out. Never fabricates a fake street address on failure.
 */
export async function getCurrentDeviceLocation(options?: {
  timeoutMs?: number;
  enableHighAccuracy?: boolean;
  onRefinedUpdate?: (refined: DeviceLocationResult) => void;
}): Promise<DeviceLocationResult> {
  const timeoutMs = options?.timeoutMs ?? 10000;

  const makeResult = async (
    lat: number,
    lng: number,
    accuracy: number,
    source: DeviceLocationResult['source']
  ): Promise<DeviceLocationResult> => {
    const geo = await reverseGeocodeFast(lat, lng, 4000);
    return {
      lat,
      lng,
      accuracy,
      address: geo.address || `Lat ${lat.toFixed(5)}, Lng ${lng.toFixed(5)}`,
      structured: geo.structured,
      postalCode: geo.postalCode || '',
      source,
      failureReason: 'none',
    };
  };

  // In the Expo WebView, request location through the native permission/API bridge.
  // Browser geolocation inside WKWebView is inconsistent and was bypassing the
  // permission flow that the app wrapper already owns.
  if (isNativeWebView()) {
    try {
      // The Expo wrapper allows 25 seconds for a fresh GPS fix before trying a
      // recent cached reading, so leave enough time for that second attempt.
      const location = await requestNativePosition(Math.max(timeoutMs, 35000));
      return await makeResult(location.lat, location.lng, location.accuracy ?? 0, 'native');
    } catch (err: any) {
      const failureReason: GeolocationFailureReason = err?.code === 1
        ? 'permission_denied'
        : err?.code === 3
          ? 'timeout'
          : 'position_unavailable';
      return {
        ...DEFAULT_PRETORIA_LOCATION,
        accuracy: 9999,
        source: 'default',
        failureReason,
        errorMessage: failureReason === 'permission_denied'
          ? 'Location permission was denied. Allow location access in Settings or search your address below.'
          : (err?.message || 'Unable to get a fresh GPS fix. Check that Location Services are enabled, then try again or search your address.'),
      };
    }
  }

  if (typeof navigator === 'undefined' || !navigator.geolocation) {
    return {
      ...DEFAULT_PRETORIA_LOCATION,
      accuracy: 9999,
      source: 'default',
      failureReason: 'unsupported',
      errorMessage: 'Geolocation is not supported by this browser.',
    };
  }

  const acquirePosition = (highAccuracy: boolean, timeout: number): Promise<GeolocationPosition> =>
    new Promise((resolve, reject) => {
      navigator.geolocation.getCurrentPosition(resolve, reject, {
        enableHighAccuracy: highAccuracy,
        timeout,
        maximumAge: 0,
      });
    });

  let pos: GeolocationPosition | null = null;
  let lastError: GeolocationPositionError | any = null;

  try {
    pos = await acquirePosition(options?.enableHighAccuracy ?? true, Math.min(timeoutMs, 8000));
  } catch (err: any) {
    lastError = err;
    if (err?.code !== 1) {
      try {
        pos = await acquirePosition(false, 8000);
      } catch (err2: any) {
        lastError = err2;
      }
    }
  }

  if (!pos) {
    let failureReason: GeolocationFailureReason = 'position_unavailable';
    let errorMessage = 'Unable to detect your GPS location. Please search your address or tap on the map.';
    if (lastError?.code === 1) {
      failureReason = 'permission_denied';
      errorMessage = 'Location permission was denied. Please allow location access in your browser or search your address below.';
    } else if (lastError?.code === 2) {
      failureReason = 'position_unavailable';
      errorMessage = 'GPS signal is unavailable on this device. Please search your address or tap on the map.';
    } else if (lastError?.code === 3) {
      failureReason = 'timeout';
      errorMessage = 'GPS location request timed out. Please try again or tap your location on the map.';
    }

    return {
      ...DEFAULT_PRETORIA_LOCATION,
      accuracy: 9999,
      source: 'default',
      failureReason,
      errorMessage,
    };
  }

  const lat = pos.coords.latitude;
  const lng = pos.coords.longitude;
  const accuracy = pos.coords.accuracy ?? 0;
  return makeResult(lat, lng, accuracy, 'gps-fresh');
}

export const getResilientDeviceLocation = getCurrentDeviceLocation;

/**
 * Formats a location object into a human-friendly address string for UI display.
 */
export function formatDisplayAddress(
  location?: {
    address?: string;
    lat?: number;
    lng?: number;
    postalCode?: string;
    structured?: StructuredAddress;
  } | null
): string {
  if (!location) return 'Select delivery location';

  if (location.structured?.shortFormatted) {
    return location.structured.shortFormatted;
  }

  const address = location.address?.trim();
  if (!address) {
    if (isValidCoordinates(location.lat, location.lng)) {
      return getAreaNameFromCoords(location.lat, location.lng);
    }
    return 'Select delivery location';
  }

  return cleanAreaAddress(address, undefined, location.lat, location.lng);
}

```

## `website/src/utils/mapConfig.ts`

```tsx
export type MapStylePreset = 'osm' | 'dark' | 'bright' | 'dataviz' | 'streets' | 'hybrid';

export interface MapTileConfig {
  url: string;
  attribution: string;
  isVectorGL: boolean;
  styleJsonUrl?: string;
  sessionMode: string;
  stylePreset: MapStylePreset;
}

export const MAP_STYLE_OPTIONS: { id: MapStylePreset; name: string; description: string }[] = [
  { id: 'osm', name: 'OpenStreetMap (MapTiler)', description: 'Classic OpenStreetMap cartography hosted on MapTiler high-scale servers with API key authorization.' },
  { id: 'dark', name: 'Dark Mode (Apple/WhatsApp)', description: 'Sleek dark vector map with high-contrast roads and glow markers.' },
  { id: 'bright', name: 'Bright & Vibrant', description: 'High contrast roads and crisp light labels.' },
  { id: 'dataviz', name: 'Clean Data Viz', description: 'Minimalist neutral backdrop so pins and routes stand out.' },
  { id: 'streets', name: 'Classic Streets', description: 'Detailed MapTiler street layout.' },
  { id: 'hybrid', name: 'Satellite Hybrid', description: 'High-resolution aerial satellite imagery with street labels.' }
];

export function getMapTileConfig(requestedStyle?: MapStylePreset): MapTileConfig {
  // Default to preferred or requested map style
  const savedStyle = typeof window !== 'undefined' ? (localStorage.getItem('crave_preferred_map_style') as MapStylePreset) : null;
  const style: MapStylePreset = requestedStyle || savedStyle || 'osm';

  const googleKey = import.meta.env.VITE_GOOGLE_MAPS_API_KEY;
  const hasValidGoogleKey = googleKey && googleKey !== 'YOUR_GOOGLE_MAPS_API_KEY' && googleKey.trim() !== '';

  if (hasValidGoogleKey) {
    let lyrs = 'm'; // default roadmap
    if (style === 'hybrid') lyrs = 'y'; // hybrid satellite
    else if (style === 'bright' || style === 'streets') lyrs = 'm';
    else if (style === 'dark' || style === 'dataviz') lyrs = 'r'; // altered road rendering

    return {
      url: `https://mt1.google.com/vt/lyrs=${lyrs}&x={x}&y={y}&z={z}&key=${googleKey}`,
      attribution: '&copy; <a href="https://www.google.com/maps" target="_blank">Google Maps</a>',
      isVectorGL: false,
      sessionMode: `Google Maps (${style.toUpperCase()})`,
      stylePreset: style
    };
  }

  const maptilerKey = import.meta.env.VITE_MAPTILER_API_KEY;
  const hasValidKey = maptilerKey && maptilerKey !== 'YOUR_MAPTILER_API_KEY' && maptilerKey.trim() !== '';

  if (hasValidKey) {
    let mapPath = 'openstreetmap';
    if (style === 'osm') mapPath = 'openstreetmap';
    else if (style === 'dark') mapPath = 'streets-v2-dark';
    else if (style === 'bright') mapPath = 'bright-v2';
    else if (style === 'dataviz') mapPath = 'dataviz-dark';
    else if (style === 'streets') mapPath = 'streets-v2';
    else if (style === 'hybrid') mapPath = 'hybrid';

    return {
      url: `https://api.maptiler.com/maps/${mapPath}/{z}/{x}/{y}.png?key=${maptilerKey}`,
      styleJsonUrl: `https://api.maptiler.com/maps/${mapPath}/style.json?key=${maptilerKey}`,
      attribution: '&copy; <a href="https://www.maptiler.com/copyright/" target="_blank">MapTiler</a> &copy; <a href="https://www.openstreetmap.org/copyright" target="_blank">OpenStreetMap</a>',
      isVectorGL: true,
      sessionMode: `MapTiler (${style.toUpperCase()})`,
      stylePreset: style
    };
  }

  // Fallback options if MapTiler API Key is not set
  if (style === 'dark' || style === 'dataviz') {
    return {
      url: 'https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png',
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> &copy; <a href="https://carto.com/attributions">CARTO</a>',
      isVectorGL: false,
      sessionMode: 'Carto Dark Matter (Fallback)',
      stylePreset: style
    };
  } else if (style === 'bright') {
    return {
      url: 'https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png',
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> &copy; <a href="https://carto.com/attributions">CARTO</a>',
      isVectorGL: false,
      sessionMode: 'Carto Voyager (Fallback)',
      stylePreset: style
    };
  }

  // OpenStreetMap standard fallback
  return {
    url: 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank">OpenStreetMap</a> contributors',
    isVectorGL: false,
    sessionMode: 'OpenStreetMap Standard (Fallback)',
    stylePreset: style
  };
}

export function setPreferredMapStyle(style: MapStylePreset) {
  if (typeof window !== 'undefined') {
    localStorage.setItem('crave_preferred_map_style', style);
  }
}

export {
  DEFAULT_OPERATIONAL_LOCATION,
  isNativeWebView,
  isAndroidDevice,
  getCurrentDeviceLocation,
  getResilientDeviceLocation,
  requestNativeDeviceLocation,
  listenForNativeLocation,
  reverseGeocodeFast,
  formatDisplayAddress,
  cleanAreaAddress,
  getAreaNameFromCoords,
  searchSouthAfricanPlaces,
  parseSouthAfricanAddress,
  getActiveStreetAnchor,
  setActiveStreetAnchor,
  clearActiveStreetAnchor,
  isValidCoordinates
} from './locationService';
export type { LocationData, ResilientLocationResult, GeolocationFailureReason, PlaceSearchResult, StructuredAddressDetails, ActiveStreetAnchor } from './locationService';



```

## `website/src/components/GlobalDriverListener.tsx`

```tsx
import { useState, useEffect } from 'react';
import { db, useAuth } from '../firebase';
import { collection, query, where, onSnapshot, doc, setDoc, serverTimestamp, deleteField } from 'firebase/firestore';
import { playOrderAlarm, stopOrderAlarm } from '../lib/sound';
import { Order } from '../types';
import { isNativeWebView, listenForNativeLocation } from '../utils/locationService';

export default function GlobalDriverListener() {
  const { user, profile, isDriver } = useAuth();
  
  // Always start offline and tracking off on initial load — never auto-enable from stale localStorage
  const [isOnline, setIsOnline] = useState<boolean>(false);
  const [trackingActive, setTrackingActive] = useState<boolean>(false);

  // Clear any stale localStorage values on initial mount and listen for manual toggles from DriverPortal
  useEffect(() => {
    try {
      localStorage.removeItem('driver_is_online');
      localStorage.removeItem('driver_tracking_active');
    } catch {}
    window.__driverSessionState = { isOnline: false, trackingActive: false };

    const handleSync = () => {
      const onlineNow = Boolean(window.__driverSessionState?.isOnline);
      const trackingNow = onlineNow && Boolean(window.__driverSessionState?.trackingActive);
      setIsOnline(onlineNow);
      setTrackingActive(trackingNow);
    };

    window.addEventListener('driver_online_changed', handleSync);

    return () => {
      window.removeEventListener('driver_online_changed', handleSync);
    };
  }, []);

  // Sync driver status and heartbeat in Firestore ONLY when online/offline changes
  useEffect(() => {
    if (!user || !isDriver) return;

    const updateStatusInDb = async (status: 'online' | 'offline') => {
      try {
        const payload: any = {
          driverId: user.uid,
          driverName: user.displayName || (profile?.firstName ? `${profile.firstName} ${profile.lastName || ''}`.trim() : 'Driver'),
          status: status,
          trackingActive: status === 'online' && trackingActive,
          lastUpdated: serverTimestamp()
        };
        if (status !== 'online' || !trackingActive) {
          payload.lat = deleteField();
          payload.lng = deleteField();
          payload.heading = deleteField();
          payload.speed = deleteField();
          payload.locationUpdatedAt = deleteField();
        }
        await setDoc(doc(db, 'driver_locations', user.uid), payload, { merge: true });
      } catch (err) {
        console.error('Global driver status sync error:', err);
      }
    };

    if (isOnline) {
      updateStatusInDb('online');
      // Heartbeat every 90 seconds to ensure the driver stays online continuously while toggled on
      const heartbeat = setInterval(() => {
        updateStatusInDb('online');
      }, 90000);

      return () => {
        clearInterval(heartbeat);
      };
    } else {
      updateStatusInDb('offline');
    }
  }, [user, isDriver, isOnline, trackingActive]);

  // Background Geolocation Tracking ONLY when both Online and Tracking are explicitly toggled ON
  useEffect(() => {
    if (!user || !isDriver || !isOnline || !trackingActive) {
      if (typeof window !== 'undefined' && window.ReactNativeWebView?.postMessage) {
        try {
          window.ReactNativeWebView.postMessage(JSON.stringify({
            type: 'STOP_BACKGROUND_LOCATION',
            driverId: user?.uid || null,
            isOnline: Boolean(isOnline),
            trackingActive: false
          }));
        } catch {}
      }
      return;
    }

    let watchId: number | null = null;
    let lastUpdate = 0;
    const UPDATE_INTERVAL = 5000;
    const resolvedDriverName =
      user.displayName ||
      (profile?.firstName ? `${profile.firstName} ${profile.lastName || ''}`.trim() : 'Driver');

    const broadcastLocation = async (latitude: number, longitude: number, heading = 0, speed = 0) => {
      const now = Date.now();
      if (now - lastUpdate < UPDATE_INTERVAL) return;
      try {
        await setDoc(doc(db, 'driver_locations', user.uid), {
          driverId: user.uid,
          driverName: resolvedDriverName,
          lat: latitude,
          lng: longitude,
          heading: heading || 0,
          speed: speed || 0,
          status: 'online',
          trackingActive: true,
          locationUpdatedAt: serverTimestamp(),
          lastUpdated: serverTimestamp()
        }, { merge: true });
        lastUpdate = now;
      } catch (err) {
        console.error('Error broadcasting background location:', err);
      }
    };

    const publishForPortal = (latitude: number, longitude: number, heading = 0, speed = 0) => {
      window.dispatchEvent(new CustomEvent('driver_location_update', {
        detail: { lat: latitude, lng: longitude, heading, speed }
      }));
      void broadcastLocation(latitude, longitude, heading, speed);
    };

    // Wait for the foreground fix requested by DriverPortal. This avoids two
    // simultaneous iOS permission requests and asks for background access only
    // after the driver explicitly starts tracking.
    const startNativeBackgroundTracking = () => {
      if (!window.ReactNativeWebView?.postMessage) return;
      if (!window.__driverForegroundLocationReady) return;
      window.__driverForegroundLocationReady = false;
      try {
        window.ReactNativeWebView.postMessage(JSON.stringify({
          type: 'START_BACKGROUND_LOCATION',
          driverId: user.uid,
          driverName: resolvedDriverName,
          isOnline: true,
          trackingActive: true
        }));
      } catch {}
    };
    window.addEventListener('driver_foreground_location_ready', startNativeBackgroundTracking);
    if (window.__driverForegroundLocationReady) startNativeBackgroundTracking();

    // Expo injects background updates through this callback. Native messages
    // also support both latitude/longitude and lat/lng payloads.
    const handleNativeLocationUpdate = (latitude: number, longitude: number, heading = 0, speed = 0) => {
      if (Number.isFinite(latitude) && Number.isFinite(longitude)) {
        publishForPortal(latitude, longitude, heading, speed);
      }
    };
    window.handleNativeLocationUpdate = handleNativeLocationUpdate;
    const removeNativeListener = listenForNativeLocation(location => {
      publishForPortal(location.lat, location.lng, location.heading || 0, location.speed || 0);
    });

    // WKWebView geolocation is unreliable; the Expo wrapper owns native GPS.
    if (!isNativeWebView() && navigator.geolocation) {
      watchId = navigator.geolocation.watchPosition(
        (pos) => {
          const { latitude, longitude, heading, speed } = pos.coords;
          publishForPortal(latitude, longitude, heading || 0, speed || 0);
        },
        (err) => {
          console.warn('Background geolocation watch error:', err);
        },
        { enableHighAccuracy: true, timeout: 15000, maximumAge: 10000 }
      );
    }

    return () => {
      removeNativeListener();
      window.removeEventListener('driver_foreground_location_ready', startNativeBackgroundTracking);
      if (window.handleNativeLocationUpdate === handleNativeLocationUpdate) {
        delete window.handleNativeLocationUpdate;
      }
      window.dispatchEvent(new Event('driver_location_tracking_stopped'));
      if (watchId !== null) {
        navigator.geolocation.clearWatch(watchId);
      }
    };
  }, [user, isDriver, isOnline, trackingActive, profile]);

  // Global background listener for incoming delivery offers with sound alarm
  useEffect(() => {
    if (!user || !isDriver || !isOnline) {
      stopOrderAlarm();
      return;
    }

    const q = query(
      collection(db, 'orders'),
      where('assignmentCandidateId', '==', user.uid),
      where('assignmentStatus', '==', 'offered'),
      where('status', '==', 'ready_for_collection')
    );

    const unsubscribe = onSnapshot(q, (snapshot) => {
      const activeOffers = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as Order));
      if (activeOffers.length > 0) {
        playOrderAlarm('NEW DELIVERY OFFER AVAILABLE!');
      } else {
        stopOrderAlarm();
      }
    }, (err) => {
      console.warn('Global offer listener snapshot error:', err);
    });

    return () => {
      unsubscribe();
      stopOrderAlarm();
    };
  }, [user, isDriver, isOnline]);

  return null;
}

```

## `website/src/components/DriverPortal.tsx`

```tsx
import React, { useState, useEffect, useMemo, useRef } from 'react';
import { db, useAuth, handleFirestoreError, OperationType } from '../firebase';
import { collection, query, onSnapshot, doc, updateDoc, where, orderBy, setDoc, serverTimestamp, getDoc, getDocs } from 'firebase/firestore';
import { Order, Restaurant, UserProfile, BusinessSettings } from '../types';
import { sendOrderReceipt } from '../services/emailService';
import { formatCurrency, cn } from '../lib/utils';
import { playOrderAlarm, stopOrderAlarm } from '../lib/sound';
import { moveToNextDriver, findAndQueueDrivers } from '../utils/assignment';
import { Truck, MapPin, Phone, MessageSquare, ExternalLink, Loader2, CheckCircle, Navigation, Map as MapIcon, List, Route as RouteIcon, Store, Clock, CreditCard, RefreshCw, Award, Info, User, Landmark, Shield, FileText, Check, AlertCircle, Bike, LogOut, X, Key, BellRing, CheckCircle2, Banknote } from 'lucide-react';
import { calculateDriverDue } from '../lib/payouts';
import { motion, AnimatePresence } from 'motion/react';
import { getMapTileConfig, getCurrentDeviceLocation } from '../utils/mapConfig';
import { MapContainer, TileLayer, Marker, Popup, Polyline, useMap } from 'react-leaflet';
import { SignedStoreMarkers } from './StoreMapMarkers';
import L from 'leaflet';

// Custom Default Icon (SVG)
const defaultIcon = L.divIcon({
  className: 'custom-div-icon',
  html: `<div style="background-color: #005f73; color: white; width: 24px; height: 24px; border-radius: 50%; border: 2px solid white; box-shadow: 0 2px 5px rgba(0,0,0,0.2);"></div>`,
  iconSize: [24, 24],
  iconAnchor: [12, 12]
});

L.Marker.prototype.options.icon = defaultIcon;

// Custom Driver Icon
const driverIcon = L.divIcon({
  className: 'custom-div-icon',
  html: `<div style="background-color: #005f73; color: white; padding: 8px; border-radius: 50%; border: 3px solid white; box-shadow: 0 2px 10px rgba(0,0,0,0.2);"><svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 18V6a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v11a1 1 0 0 0 1 1h2"/><path d="M15 18H9"/><path d="M19 18h2a1 1 0 0 0 1-1v-3.65a1 1 0 0 0-.22-.624l-2.235-2.794a1 1 0 0 0-.78-.332H15V18z"/><circle cx="7" cy="18" r="2"/><circle cx="17" cy="18" r="2"/></svg></div>`,
  iconSize: [40, 40],
  iconAnchor: [20, 20]
});

// Custom Order Icon
const orderIcon = (index: number) => L.divIcon({
  className: 'custom-div-icon',
  html: `<div style="background-color: #0a9396; color: white; width: 28px; height: 28px; border-radius: 50%; display: flex; items-center; justify-content: center; font-weight: bold; border: 2px solid white; box-shadow: 0 2px 5px rgba(0,0,0,0.2); font-size: 12px;">${index + 1}</div>`,
  iconSize: [28, 28],
  iconAnchor: [14, 14]
});

// Custom Restaurant Pickup Icon
const pickupMarkerIcon = L.divIcon({
  className: 'custom-div-icon',
  html: `<div style="background-color: #bb3e03; color: white; width: 32px; height: 32px; border-radius: 10px; display: flex; items-center; justify-content: center; border: 3px solid white; box-shadow: 0 4px 10px rgba(187, 62, 3, 0.3);"><svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="m2 7 4.41-4.41A2 2 0 0 1 7.83 2h8.34a2 2 0 0 1 1.42.59L22 7"/><path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8"/><path d="M15 22v-4a2 2 0 0 0-2-2h-2a2 2 0 0 0-2 2v4"/><path d="M2 7h20"/><path d="M22 7v3a2 2 0 0 1-2 2v0a2.7 2.7 0 0 1-1.59-.63.7.7 0 0 0-.82 0A2.7 2.7 0 0 1 16 12a2.7 2.7 0 0 1-1.59-.63.7.7 0 0 0-.82 0A2.7 2.7 0 0 1 12 12a2.7 2.7 0 0 1-1.59-.63.7.7 0 0 0-.82 0A2.7 2.7 0 0 1 8 12a2.7 2.7 0 0 1-1.59-.63.7.7 0 0 0-.82 0A2.7 2.7 0 0 1 4 12v0a2 2 0 0 1-2-2V7"/></svg></div>`,
  iconSize: [32, 32],
  iconAnchor: [16, 16]
});

function ChangeView({ center, zoom }: { center: [number, number], zoom: number }) {
  const map = useMap();
  useEffect(() => {
    if (center && typeof center[0] === 'number' && typeof center[1] === 'number' && !isNaN(center[0]) && !isNaN(center[1])) {
      map.setView(center, zoom);
    }
  }, [center, zoom, map]);
  return null;
}

export default function DriverPortal() {
  const { user, profile } = useAuth();
  const [orders, setOrders] = useState<Order[]>([]);
  const [restaurants, setRestaurants] = useState<Restaurant[]>([]);
  const [restaurantProfiles, setRestaurantProfiles] = useState<UserProfile[]>([]);
  const [loading, setLoading] = useState(true);
  
  // Online and tracking state default to false and only turn on when manually toggled by the driver
  const [isOnline, setIsOnline] = useState<boolean>(() => {
    return Boolean(window.__driverSessionState?.isOnline);
  });

  const [trackingActive, setTrackingActive] = useState<boolean>(() => {
    return Boolean(window.__driverSessionState?.isOnline && window.__driverSessionState?.trackingActive);
  });

  const [confirmingOrderId, setConfirmingOrderId] = useState<string | null>(null);
  const [confirmInput, setConfirmInput] = useState('');
  const [viewMode, setViewMode] = useState<'list' | 'map' | 'earnings' | 'profile'>('list');
  const [currentPos, setCurrentPos] = useState<[number, number] | null>(null);
  const [isMounted, setIsMounted] = useState(false);
  const [offerRemainingSeconds, setOfferRemainingSeconds] = useState<number | null>(null);
  const [allDriverCompletedOrders, setAllDriverCompletedOrders] = useState<Order[]>([]);
  const [businessSettings, setBusinessSettings] = useState<BusinessSettings | null>(null);

  // Cash on Delivery (COD) Handover PIN State
  const [codHandoverPins, setCodHandoverPins] = useState<{ [orderId: string]: string }>({});
  const [verifyingCodOrderId, setVerifyingCodOrderId] = useState<string | null>(null);

  const handleConfirmCashHandover = async (order: Order) => {
    const enteredPin = (codHandoverPins[order.id] || '').trim();
    if (!enteredPin || enteredPin !== order.codHandoverPin) {
      alert("Invalid Handover PIN! Please ask the restaurant staff for the 4-digit PIN displayed on their portal screen.");
      return;
    }

    setVerifyingCodOrderId(order.id);
    try {
      await updateDoc(doc(db, 'orders', order.id), {
        cashHandedOver: true,
        cashHandedOverAt: new Date().toISOString(),
        cashHandoverPinVerifiedByDriverId: user?.uid || profile?.uid || 'driver',
        paymentStatus: 'completed'
      });
      alert("Cash handover successfully confirmed with restaurant!");
    } catch (err) {
      console.error("Error confirming cash handover:", err);
      alert("Failed to confirm cash handover.");
    } finally {
      setVerifyingCodOrderId(null);
    }
  };

  // OSRM Pickup Route State
  const [osrmPickupRoute, setOsrmPickupRoute] = useState<{
    coordinates: [number, number][];
    distanceKm: number;
    durationMins: number;
    targetRestaurantName: string;
    targetRestaurantId: string;
    restLat: number;
    restLng: number;
  } | null>(null);
  const [isLoadingOsrmRoute, setIsLoadingOsrmRoute] = useState<boolean>(false);

  // Profile & Banking form state
  const [phoneInput, setPhoneInput] = useState('');
  const [bankNameInput, setBankNameInput] = useState('');
  const [accountHolderInput, setAccountHolderInput] = useState('');
  const [accountNumberInput, setAccountNumberInput] = useState('');
  const [branchCodeInput, setBranchCodeInput] = useState('');
  const [vehicleType, setVehicleType] = useState<'car' | 'motorcycle'>('motorcycle');
  const [prefOption1, setPrefOption1] = useState(false);
  const [prefOption2, setPrefOption2] = useState(false);
  const [prefOption3, setPrefOption3] = useState(false);
  const [isSavingProfile, setIsSavingProfile] = useState(false);
  const [saveSuccess, setSaveSuccess] = useState(false);

  // Driver Agreement Form State
  const [agreementName, setAgreementName] = useState('');
  const [agreementIdNumber, setAgreementIdNumber] = useState('');
  const [agreementPhone, setAgreementPhone] = useState('');
  const [agreementChecked, setAgreementChecked] = useState(false);
  const [submittingAgreement, setSubmittingAgreement] = useState(false);
  const [agreementError, setAgreementError] = useState('');

  // Driver "I'm Here" Arrival Notification State
  const [arrivedNotifyingIds, setArrivedNotifyingIds] = useState<string[]>([]);
  const [arrivalSuccessBanner, setArrivalSuccessBanner] = useState<string | null>(null);

  // In-House Driver Session State
  const [inHouseSession, setInHouseSession] = useState<{
    restaurantId: string;
    restaurantName: string;
    driverEmail: string;
    driverName: string;
    vehicleType: string;
    accessCode: string;
  } | null>(() => {
    try {
      const saved = localStorage.getItem('in_house_driver_session');
      return saved ? JSON.parse(saved) : null;
    } catch {
      return null;
    }
  });

  const [showInHouseLoginModal, setShowInHouseLoginModal] = useState(false);
  const [inHouseLoginEmail, setInHouseLoginEmail] = useState('');
  const [inHouseLoginCode, setInHouseLoginCode] = useState('');
  const [inHouseLoginError, setInHouseLoginError] = useState<string | null>(null);
  const [isLoggingInInHouse, setIsLoggingInInHouse] = useState(false);

  const handleInHouseLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inHouseLoginEmail.trim() || !inHouseLoginCode.trim()) {
      setInHouseLoginError('Please enter both Email and Access Code.');
      return;
    }

    setIsLoggingInInHouse(true);
    setInHouseLoginError(null);

    const cleanEmail = inHouseLoginEmail.trim().toLowerCase();
    const cleanCode = inHouseLoginCode.trim();

    try {
      const qInHouse = query(
        collection(db, 'in_house_drivers'),
        where('email', '==', cleanEmail),
        where('accessCode', '==', cleanCode)
      );
      const snap = await getDocs(qInHouse);

      let matchData: any = null;
      if (!snap.empty) {
        matchData = snap.docs[0].data();
      } else {
        const qR = query(collection(db, 'restaurants'));
        const rSnap = await getDocs(qR);
        for (const rDoc of rSnap.docs) {
          const rData = rDoc.data() as Restaurant;
          if (rData.inHouseDrivers && Array.isArray(rData.inHouseDrivers)) {
            const matched = rData.inHouseDrivers.find(
              d => d.email === cleanEmail && d.accessCode === cleanCode
            );
            if (matched) {
              matchData = {
                restaurantId: rDoc.id,
                restaurantName: rData.name,
                email: matched.email,
                name: matched.name,
                vehicleType: matched.vehicleType,
                accessCode: matched.accessCode
              };
              break;
            }
          }
        }
      }

      if (matchData) {
        const session = {
          restaurantId: matchData.restaurantId,
          restaurantName: matchData.restaurantName,
          driverEmail: matchData.email,
          driverName: matchData.name || 'In-House Driver',
          vehicleType: matchData.vehicleType || 'bicycle',
          accessCode: matchData.accessCode
        };
        setInHouseSession(session);
        localStorage.setItem('in_house_driver_session', JSON.stringify(session));
        setShowInHouseLoginModal(false);
        setInHouseLoginEmail('');
        setInHouseLoginCode('');
      } else {
        setInHouseLoginError('Invalid Email or Access Code. Please verify credentials with your restaurant manager.');
      }
    } catch (err: any) {
      setInHouseLoginError(err.message || 'Login failed. Please try again.');
    } finally {
      setIsLoggingInInHouse(false);
    }
  };

  const handleInHouseLogout = () => {
    setInHouseSession(null);
    localStorage.removeItem('in_house_driver_session');
  };

  const handleToggleOption1 = (checked: boolean) => {
    if (checked) {
      setPrefOption1(true);
      setPrefOption2(true);
      setPrefOption3(true);
    } else {
      setPrefOption1(false);
    }
  };

  const handleToggleOption2 = (checked: boolean) => {
    if (checked) {
      setPrefOption1(false);
      setPrefOption2(true);
      setPrefOption3(true);
    } else {
      setPrefOption1(false);
      setPrefOption2(false);
    }
  };

  const handleToggleOption3 = (checked: boolean) => {
    if (checked) {
      setPrefOption3(true);
    } else {
      setPrefOption1(false);
      setPrefOption2(false);
      setPrefOption3(false);
    }
  };

  const handleVehicleTypeChange = (type: 'car' | 'motorcycle') => {
    setVehicleType(type);
    if (type === 'car') {
      setPrefOption1(true);
      setPrefOption2(true);
      setPrefOption3(true);
    } else {
      setPrefOption1(false);
      setPrefOption2(false);
      setPrefOption3(false);
    }
  };

  useEffect(() => {
    if (profile) {
      setPhoneInput(profile.phone || '');
      setBankNameInput(profile.bankName || '');
      setAccountHolderInput(profile.accountHolder || '');
      setAccountNumberInput(profile.accountNumber || '');
      setBranchCodeInput(profile.branchCode || '');
      setVehicleType(profile.vehicleType || 'motorcycle');
      setPrefOption1(profile.prefOption1 || false);
      setPrefOption2(profile.prefOption2 || false);
      setPrefOption3(profile.prefOption3 || false);

      // Prefill Driver Agreement fields
      setAgreementName(prev => prev || `${profile.firstName || ''} ${profile.lastName || ''}`.trim());
      setAgreementPhone(prev => prev || profile.phone || '');
    }
  }, [profile]);

  const handleSubmitAgreement = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    
    if (!agreementChecked) {
      setAgreementError('You must check the box to accept the agreement and POPI Act Compliance Policy.');
      return;
    }
    if (!agreementName.trim()) {
      setAgreementError('Driver Full Name is required.');
      return;
    }
    if (!agreementIdNumber.trim()) {
      setAgreementError('South African ID / Passport Number is required.');
      return;
    }
    if (!agreementPhone.trim()) {
      setAgreementError('Cell Phone Number is required.');
      return;
    }

    setSubmittingAgreement(true);
    setAgreementError('');

    try {
      const agreementText = `========================================================================
THE CRAVE — INDEPENDENT LOGISTICS CONTRACTOR SERVICES AGREEMENT
(WITH INTEGRATED POPI ACT COMPLIANCE & PLATFORM STANDARDS)
========================================================================

This Independent Logistics Contractor Services Agreement (the "Agreement") is entered into by and between:

1. THE PLATFORM OPERATOR: The Crave (PTY) LTD, a private company duly incorporated in accordance with the laws of the Republic of South Africa (hereinafter referred to as "The Platform").
2. THE INDEPENDENT CONTRACTOR: The individual executing this Agreement digitally via the onboarding interface of The Crave Driver Portal (hereinafter referred to as "The Driver").

Collectively, the Platform and the Driver shall be referred to as the "Parties," and individually as a "Party."

------------------------------------------------------------------------
1. LEGAL STATUS AND NATURE OF THE RELATIONSHIP
------------------------------------------------------------------------
1.1 INDEPENDENT CONTRACTOR STATUS: The Parties explicitly acknowledge and agree that this Agreement does not create an employer-employee relationship, partnership, joint venture, or agency relationship between The Platform and The Driver. The Driver is engaged strictly as an independent logistics service provider (independent contractor) in terms of South African labor laws, including the Basic Conditions of Employment Act and the Labour Relations Act.
1.2 NO CONTROL OVER HOURS: The Driver has full autonomy and sole discretion to determine their own working hours, shift duration, start/end times, and when they wish to log on or off the Platform. There is no minimum hour requirement or mandatory shift scheduling.
1.3 PROVISION OF VEHICLE & TOOLS: The Driver is solely responsible for providing, operating, and maintaining all tools and equipment necessary to perform the delivery services. This includes, but is not limited to:
    a) A fully licensed, roadworthy, and regularly serviced delivery vehicle (motorcycle, scooter, or car) suitable for the safe transport of cooked food products.
    b) A functional smartphone with active internet connectivity, GPS capabilities, and sufficient mobile data.
    c) A high-quality, insulated thermal food delivery bag.
    d) Fuel, maintenance, tolls, traffic fines, licenses, and operational costs.
1.4 TAX OBLIGATIONS: As an independent contractor, the Driver is solely responsible for their own tax obligations, including registering for and paying personal Income Tax to the South African Revenue Service (SARS). The Platform will not deduct Pay-As-You-Earn (PAYE) tax, Unemployment Insurance Fund (UIF) contributions, or any other statutory employment deductions from the Driver's earnings.

------------------------------------------------------------------------
2. COMPENSATION, PAYOUT STRUCTURE, AND LOGISTICS FEES
------------------------------------------------------------------------
2.1 TRANSPARENT TRIP FEES: The Driver will be compensated per completed delivery based on the platform's transparent dynamic payout tiers. Base delivery fees range from R25.00 to R35.00 based on basket size, food volume, or delivery zone complexity.
2.2 EXTRA DISTANCE SURCHARGE: To compensate for long-distance deliveries fairly, for every kilometer traveled beyond a 3.0-kilometer baseline from the merchant's location to the delivery address, the Driver shall earn an extra distance rate of R${(businessSettings?.deliveryPerKmRate || 6).toFixed(2)} per kilometer (calculated proportionally, e.g., an extra 1.5 km adds R${((businessSettings?.deliveryPerKmRate || 6) * 1.5).toFixed(2)}).
2.3 100% TIPS & ZERO LOGISTICS COMMISSION: The Platform operates on a pro-driver logistics philosophy. The Platform does not charge any commission or service fee on the Driver's delivery earnings. The Driver keeps 100% of the delivery fees charged to the customer and 100% of any digital or cash customer tips.
2.4 WEEKLY PAYOUT FREQUENCY: The Platform processes all completed digital delivery earnings and digital tips once a week on Tuesdays. Payouts will be remitted directly via Electronic Funds Transfer (EFT) into the Driver's verified South African bank account or cellular digital wallet. The Driver warrants that bank details provided are accurate and belong to the Driver.
2.5 CASH ON DELIVERY (COD) PROTOCOLS:
    a) The Driver may opt to accept cash-on-delivery orders, requiring them to collect cash from customers upon physical food hand-off.
    b) The Driver agrees to handle all cash collections with absolute integrity and care.
    c) The Driver must reconcile and settle all collected cash balances owed to the platform or partner restaurants at designated cut-off times.
    d) Any outstanding cash balances exceeding the daily limit of R500.00 will result in temporary suspension of the Driver's portal access until the cash is fully reconciled and deposited.

------------------------------------------------------------------------
3. POPIA COMPLIANCE & STRICT CUSTOMER DATA PROTECTION RULES
------------------------------------------------------------------------
3.1 ACCESS TO PERSONAL INFORMATION: The Driver acknowledges that in the course of performing delivery services, they will be provided with temporary, highly sensitive personal data of customers, including the customer's full name, precise delivery address, GPS coordinates, delivery landmark notes, and phone number.
3.2 COMPLIANCE WITH THE POPI ACT: In terms of the Protection of Personal Information Act (POPI Act) No. 4 of 2013, the Driver is designated as an "Operator" processing personal information on behalf of the Platform ("Responsible Party"). The Driver strictly agrees to the following statutory and platform rules:
    a) SINGLE-USE ACCESS ONLY: The customer's personal information may ONLY be processed and used for the sole, exclusive purpose of navigating to the delivery address and communicating with the customer regarding their active, live delivery order.
    b) NO RECORD-KEEPING OR RETENTION: The Driver is strictly prohibited from storing, recording, writing down, saving, or keeping any records of customer names, phone numbers, or addresses. The Driver MUST NOT save customer contact numbers to their personal phone contacts, nor are they allowed to take screenshots of customer details.
    c) NO PRIVATE OR AFTER-HOURS CONTACT: Contacting a customer via telephone call, SMS, WhatsApp, social media, or in-person in a personal capacity—whether during the delivery or after the delivery has been successfully completed—is strictly prohibited and illegal under South African privacy laws.
3.3 ZERO-TOLERANCE AND LEGAL CONSEQUENCES: Any breach of customer privacy or violation of this Section 3 will result in immediate, severe, and irreversible consequences, including:
    a) Immediate and permanent deactivation of the Driver's platform account and portal access.
    b) Full forfeiture of any outstanding platform bonuses, rewards, or incentives.
    c) Immediate referral of the incident, including the Driver's verified identity, ID number, and GPS log history, to the South African Police Service (SAPS) and the POPI Information Regulator for criminal prosecution and statutory civil liability.

------------------------------------------------------------------------
4. PROFESSIONAL CONDUCT, HYGIENE, AND ROAD SAFETY
------------------------------------------------------------------------
4.1 VEHICLE AND ROAD SAFETY: The Driver warrants that they hold a valid South African driver's license or professional driving permit (PrDP) appropriate for their vehicle type. The Driver agrees to operate their vehicle safely, wear a helmet and protective gear (if riding a motorcycle or scooter), and strictly obey all national and local traffic regulations, including speed limits, across Soshanguve blocks.
4.2 FOOD HYGIENE AND INTEGRITY: The Driver agrees to maintain a high standard of personal hygiene and present themselves professionally. Cooked food must be kept securely inside a clean, closed, insulated thermal bag at all times during transit to prevent contamination or temperature loss. Food seals and tamper-evident packaging applied by the restaurant must remain completely unbroken.
4.3 BRAND REPRESENTATION: The Driver must conduct themselves with utmost professionalism, courtesy, and integrity when interacting with customers, restaurant staff, and platform support personnel.

------------------------------------------------------------------------
5. INDEMNIFICATION, LIMITATION OF LIABILITY, AND INSURANCE
------------------------------------------------------------------------
5.1 ASSUMPTION OF RISK: The Driver acknowledges that operating a delivery vehicle involves inherent risks of road accidents, personal injury, theft, highjacking, and property damage. The Driver accepts all risks associated with performing delivery services.
5.2 INDEMNIFICATION: The Driver hereby agrees to indemnify, defend, and hold harmless The Platform, its affiliates, directors, employees, and agents from and against any and all claims, losses, civil lawsuits, damages, traffic fines, liabilities, or legal costs (including attorney fees) arising from:
    a) Any road traffic accident, collision, or property damage caused by the Driver's vehicle.
    b) Any personal injury or death of the Driver or any third party occurring during delivery services.
    c) Any criminal act, negligence, or willful misconduct by the Driver.
5.3 THIRD-PARTY INSURANCE: The Driver must maintain, at their own cost, adequate third-party liability insurance covering their vehicle, as well as any other insurance required by South African law.
5.4 LIMITATION OF LIABILITY: To the maximum extent permitted by applicable law, The Platform shall not be liable to the Driver for any indirect, incidental, special, exemplary, punitive, or consequential damages, including lost profits, lost data, personal injury, or property damage related to or arising out of the use of the platform.

------------------------------------------------------------------------
6. TERMINATION AND SUSPENSION
------------------------------------------------------------------------
6.1 TERMINATION FOR CONVENIENCE: Either Party may terminate this Agreement for convenience at any time, with or without cause, by providing written notice or by simply deactivating/deleting the driver account.
6.2 IMMEDIATE SUSPENSION FOR BREACH: The Platform reserves the right to suspend or block the Driver's access to the Driver Portal instantly and without notice if the Driver is suspected of:
    a) Misusing customer data or violating POPI Act rules.
    b) Fraudulent activities, including using multiple accounts, spoofing GPS location, or marking orders completed without physical delivery.
    c) Receiving excessive customer or merchant complaints regarding unprofessional conduct, late deliveries, or damaged food.
    d) Failing to reconcile cash-on-delivery balances.

------------------------------------------------------------------------
7. GOVERNING LAW AND RESOLUTION OF DISPUTES
------------------------------------------------------------------------
7.1 GOVERNING LAW: This Agreement shall be governed by, interpreted, and construed in accordance with the laws of the Republic of South Africa.
7.2 DISPUTE RESOLUTION: Any dispute arising out of or in connection with this Agreement shall first be referred to amicable mediation. If mediation fails, the dispute shall be referred to and finally resolved by arbitration in accordance with the Rules of the Arbitration Foundation of Southern Africa (AFSA).

------------------------------------------------------------------------
8. CLICK-WRAP ACCEPTANCE AND ELECTRONIC SIGNATURES
------------------------------------------------------------------------
8.1 ELECTRONIC CONTRACTING: The Parties agree that this Agreement is executed electronically in terms of the Electronic Communications and Transactions Act (ECT Act) No. 25 of 2002.
8.2 VALIDITY OF ACCEPTANCE: By checking the digital box labeled "I agree to the Independent Contractor Agreement and POPI Act Compliance Policy" and submitting their legal details, the Driver:
    a) Confirms they have read, understood, and agreed to be legally bound by all terms of this Agreement.
    b) Certifies that they are at least 18 years of age and hold the legal capacity to enter into binding contracts.
    c) Acknowledges that checking the box constitutes a valid, enforceable digital signature having the same legal standing as a handwritten signature.

========================================================================
DIGITAL ACCEPTANCE LOGGING & AUDIT TRAIL
========================================================================
* Driver Full Name: ${agreementName}
* South African ID / Passport Number: ${agreementIdNumber}
* Cell Phone Number: ${agreementPhone}
* Date of Digital Acceptance: ${new Date().toLocaleDateString('en-ZA')}
* Timestamp: ${new Date().toISOString()} (UTC)
* Driver User ID: ${user.uid}
========================================================================`;

      // Save the signed agreement document
      await setDoc(doc(db, 'driver_agreements', user.uid), {
        driverId: user.uid,
        fullName: agreementName,
        saIdNumber: agreementIdNumber,
        phone: agreementPhone,
        acceptedAt: new Date().toISOString(),
        agreementText: agreementText
      });

      // Update user profile
      await updateDoc(doc(db, 'users', user.uid), {
        driverAgreementAccepted: true
      });

    } catch (error) {
      console.error('Error saving agreement:', error);
      setAgreementError('Failed to save agreement. Please try again.');
    } finally {
      setSubmittingAgreement(false);
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    setIsSavingProfile(true);
    setSaveSuccess(false);
    try {
      await updateDoc(doc(db, 'users', user.uid), {
        phone: phoneInput,
        bankName: bankNameInput,
        accountHolder: accountHolderInput,
        accountNumber: accountNumberInput,
        branchCode: branchCodeInput,
        vehicleType: vehicleType,
        prefOption1: prefOption1,
        prefOption2: prefOption2,
        prefOption3: prefOption3
      });
      setSaveSuccess(true);
      setTimeout(() => setSaveSuccess(false), 4000);
    } catch (error) {
      console.error('Error saving profile/banking details:', error);
      alert('Failed to save profile details. Please try again.');
    } finally {
      setIsSavingProfile(false);
    }
  };

  const earningsInfo = useMemo(() => {
    if (!user?.uid) return { totalDue: 0, unpaidRunsCount: 0, unpaidOrdersCount: 0, allRuns: [], unpaidRuns: [], paidRuns: [] };
    const perKm = businessSettings?.deliveryPerKmRate !== undefined ? businessSettings.deliveryPerKmRate : 6;
    return calculateDriverDue(allDriverCompletedOrders, user.uid, perKm);
  }, [allDriverCompletedOrders, user?.uid, businessSettings?.deliveryPerKmRate]);

  const activeOffer = useMemo(() => {
    return orders.find(o => 
      o.status === 'ready_for_collection' && 
      o.assignmentCandidateId === user?.uid && 
      o.assignmentStatus === 'offered'
    );
  }, [orders, user]);

  useEffect(() => {
    if (activeOffer && (isOnline || trackingActive)) {
      playOrderAlarm("NEW DELIVERY OFFER AVAILABLE!");
    } else {
      stopOrderAlarm();
    }
    return () => {
      stopOrderAlarm();
    };
  }, [activeOffer, isOnline, trackingActive]);

  const handleAcceptOffer = async (orderId: string) => {
    try {
      const orderDoc = orders.find(o => o.id === orderId);
      const vehicleType = profile?.vehicleType || 'motorcycle';
      if (orderDoc && orderDoc.batchId) {
        // It's a batch! Get all active orders in this batch
        const batchOrders = orders.filter(o => o.batchId === orderDoc.batchId && o.status !== 'cancelled' && o.status !== 'delivered');
        
        // Prioritize orders that came in first (oldest first)
        batchOrders.sort((a, b) => {
          const tA = a.createdAt ? new Date(a.createdAt).getTime() : 0;
          const tB = b.createdAt ? new Date(b.createdAt).getTime() : 0;
          return tA - tB;
        });

        const maxAllowed = vehicleType === 'car' ? 3 : 2;
        const toAccept = batchOrders.slice(0, maxAllowed);
        const toRemove = batchOrders.slice(maxAllowed);

        // Update the accepted ones
        for (let idx = 0; idx < toAccept.length; idx++) {
          const bo = toAccept[idx];
          const isFirst = idx === 0;
          await updateDoc(doc(db, 'orders', bo.id), {
            driverId: user?.uid,
            assignmentStatus: 'accepted',
            driverVehicleType: vehicleType,
            driverPrefOption1: profile?.prefOption1 || false,
            driverPrefOption2: profile?.prefOption2 || false,
            driverPrefOption3: profile?.prefOption3 || false,
            isFirstInBatch: isFirst,
            batchAddedOrder: !isFirst
          });
        }

        // Remove the leftover ones from the batch
        let restaurantData: Restaurant | null = null;
        if (toRemove.length > 0 && orderDoc) {
          try {
            const restDoc = await getDoc(doc(db, 'restaurants', orderDoc.restaurantId));
            if (restDoc.exists()) {
              restaurantData = { id: restDoc.id, ...restDoc.data() } as Restaurant;
            }
          } catch (err) {
            console.error('Error fetching restaurant for auto-reassignment:', err);
          }
        }

        for (const bo of toRemove) {
          await updateDoc(doc(db, 'orders', bo.id), {
            batchId: null,
            batchStatus: null,
            isFirstInBatch: null,
            batchAddedOrder: null,
            appliedCommissionPercentage: null,
            driverId: null,
            assignmentStatus: 'pending', // Send back to pending
            splitFromThreeOrderBatchDueToNoCar: true
          });

          // Automatically send the order's request to another driver
          const boWithUpdates = {
            ...bo,
            batchId: null,
            batchStatus: null,
            isFirstInBatch: null,
            batchAddedOrder: null,
            appliedCommissionPercentage: null,
            driverId: null,
            assignmentStatus: 'pending',
            splitFromThreeOrderBatchDueToNoCar: true
          } as Order;

          await findAndQueueDrivers(db, boWithUpdates, restaurantData);
        }
      } else {
        // Standard single order accept
        await updateDoc(doc(db, 'orders', orderId), {
          driverId: user?.uid,
          assignmentStatus: 'accepted',
          driverVehicleType: vehicleType,
          driverPrefOption1: profile?.prefOption1 || false,
          driverPrefOption2: profile?.prefOption2 || false,
          driverPrefOption3: profile?.prefOption3 || false
        });
      }
    } catch (error) {
      console.error('Error accepting offer:', error);
    }
  };

  const handleRejectOffer = async (orderId: string) => {
    try {
      const orderToReject = orders.find(o => o.id === orderId);
      if (orderToReject) {
        await updateDoc(doc(db, 'orders', orderId), {
          assignmentStatus: 'rejected'
        });
        await moveToNextDriver(db, orderToReject);
      }
    } catch (error) {
      console.error('Error rejecting offer:', error);
    }
  };

  useEffect(() => {
    if (!activeOffer || !activeOffer.assignmentOfferTime) {
      setOfferRemainingSeconds(null);
      return;
    }

    const offerTime = new Date(activeOffer.assignmentOfferTime).getTime();
    const updateCountdown = () => {
      const elapsed = Math.floor((Date.now() - offerTime) / 1000);
      const remaining = Math.max(0, 60 - elapsed);
      setOfferRemainingSeconds(remaining);
      if (remaining <= 0) {
        handleRejectOffer(activeOffer.id);
      }
    };

    updateCountdown();
    const interval = setInterval(updateCountdown, 1000);
    return () => clearInterval(interval);
  }, [activeOffer]);

  useEffect(() => {
    setIsMounted(true);
  }, []);

  const trackingActiveRef = useRef(trackingActive);
  useEffect(() => {
    trackingActiveRef.current = trackingActive;
  }, [trackingActive]);

  const handleToggleOnline = () => {
    const nextOnline = !isOnline;
    setIsOnline(nextOnline);
    const nextTracking = nextOnline ? trackingActive : false;
    if (!nextOnline) {
      setTrackingActive(false);
      setCurrentPos(null);
      window.__driverForegroundLocationReady = false;
    }
    window.__driverSessionState = {
      isOnline: nextOnline,
      trackingActive: nextTracking
    };
    window.dispatchEvent(new Event('driver_online_changed'));
  };

  const handleToggleTracking = () => {
    if (!isOnline) return;
    const nextTracking = !trackingActive;
    setTrackingActive(nextTracking);
    if (!nextTracking) {
      setCurrentPos(null);
      window.__driverForegroundLocationReady = false;
    }
    window.__driverSessionState = {
      isOnline,
      trackingActive: nextTracking
    };
    window.dispatchEvent(new Event('driver_online_changed'));
  };

  // Screen Wake Lock when tracking is active
  useEffect(() => {
    if (!trackingActive || !isOnline) return;

    let wakeLock: any = null;
    const requestWakeLock = async () => {
      try {
        if ('wakeLock' in navigator) {
          wakeLock = await (navigator as any).wakeLock.request('screen');
        }
      } catch (err: any) {
        if (err.name === 'NotAllowedError') {
          console.warn('Wake Lock disallowed by policy. Ensure screen-wake-lock permission is granted.');
        } else {
          console.error('Wake Lock error:', err);
        }
      }
    };

    requestWakeLock();

    const handleVisibilityChange = () => {
      if (wakeLock !== null && document.visibilityState === 'visible') {
        requestWakeLock();
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      if (wakeLock) {
        try { wakeLock.release(); } catch (e) {}
      }
    };
  }, [trackingActive, isOnline]);

  // Sync availability status and Heartbeat
  useEffect(() => {
    if (!user) return;
    
    const updateStatus = async () => {
      try {
        const payload: any = {
          driverId: user.uid,
          driverName: user.displayName || profile?.firstName ? `${profile?.firstName || ''} ${profile?.lastName || ''}`.trim() : 'Driver',
          status: isOnline ? 'online' : 'offline',
          lastUpdated: serverTimestamp()
        };
        if (isOnline && trackingActive && currentPos && currentPos[0] !== 0 && currentPos[1] !== 0) {
          payload.lat = currentPos[0];
          payload.lng = currentPos[1];
        }
        await setDoc(doc(db, 'driver_locations', user.uid), payload, { merge: true });
      } catch (error) {
        console.error('Error updating availability:', error);
      }
    };

    updateStatus();

    // Heartbeat every 2 minutes if online to prevent status from appearing stale
    let heartbeat: any = null;
    if (isOnline) {
      heartbeat = setInterval(updateStatus, 120000);
    }

    return () => {
      if (heartbeat) clearInterval(heartbeat);
    };
  }, [user, isOnline, trackingActive]);

  // Real-time location tracking & Broadcasting ONLY when both Online and Tracking are explicitly toggled ON
  useEffect(() => {
    if (!user || !isOnline || !trackingActive) return;

    window.__driverForegroundLocationReady = false;

    // Immediate resilient location check once driver manually enables tracking
    getCurrentDeviceLocation({ enableHighAccuracy: true, timeoutMs: 8000 })
      .then(async (res) => {
        if (!trackingActiveRef.current) return;
        if (res.source !== 'default' && res.lat !== 0 && res.lng !== 0) {
          setCurrentPos([res.lat, res.lng]);
          window.dispatchEvent(new CustomEvent('driver_location_update', {
            detail: { lat: res.lat, lng: res.lng }
          }));
          if (window.ReactNativeWebView?.postMessage) {
            window.__driverForegroundLocationReady = true;
            window.dispatchEvent(new Event('driver_foreground_location_ready'));
          }
          await setDoc(doc(db, 'driver_locations', user.uid), {
            driverId: user.uid,
            driverName: user.displayName || 'Driver',
            lat: res.lat,
            lng: res.lng,
            heading: 0,
            speed: 0,
            status: 'online',
            trackingActive: true,
            locationUpdatedAt: serverTimestamp(),
            lastUpdated: serverTimestamp()
          }, { merge: true });
        } else {
          console.warn('Driver tracking has no fresh GPS fix:', res.errorMessage);
          if (res.failureReason !== 'permission_denied') {
            window.__driverForegroundLocationReady = true;
            window.dispatchEvent(new Event('driver_foreground_location_ready'));
          } else {
            window.__driverForegroundLocationReady = false;
            setTrackingActive(false);
            window.__driverSessionState = { isOnline, trackingActive: false };
            window.dispatchEvent(new Event('driver_online_changed'));
          }
        }
      })
      .catch(() => {});

    const handleDriverLocationUpdate = (event: Event) => {
      if (!trackingActiveRef.current) return;
      const location = (event as CustomEvent).detail;
      if (Number.isFinite(location?.lat) && Number.isFinite(location?.lng)) {
        setCurrentPos([location.lat, location.lng]);
      }
    };
    const handleTrackingStopped = () => setCurrentPos(null);
    window.addEventListener('driver_location_update', handleDriverLocationUpdate);
    window.addEventListener('driver_location_tracking_stopped', handleTrackingStopped);

    return () => {
      window.removeEventListener('driver_location_update', handleDriverLocationUpdate);
      window.removeEventListener('driver_location_tracking_stopped', handleTrackingStopped);
    };
  }, [user?.uid, isOnline, trackingActive]);

  useEffect(() => {
    const q = query(
      collection(db, 'orders'), 
      where('status', 'in', ['preparing', 'ready_for_collection', 'out_for_delivery']),
      orderBy('createdAt', 'desc')
    );
    
    const unsubscribe = onSnapshot(q, 
      (snapshot) => {
        setOrders(snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as Order)));
        setLoading(false);
      },
      (error) => console.error('Orders snapshot error:', error)
    );

    const qRest = query(collection(db, 'restaurants'));
    const unsubRest = onSnapshot(qRest, 
      (snapshot) => {
        setRestaurants(snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as Restaurant)));
      },
      (error) => handleFirestoreError(error, OperationType.LIST, 'restaurants')
    );

    const qProfiles = query(collection(db, 'users'), where('restaurantId', '!=', ''));
    const unsubProfiles = onSnapshot(qProfiles, 
      (snapshot) => {
        // Filter out those without a restaurantId just in case '!=' query behavior is tricky
        setRestaurantProfiles(snapshot.docs
          .map(doc => ({ uid: doc.id, ...doc.data() } as UserProfile))
          .filter(p => !!p.restaurantId)
        );
      },
      (error) => handleFirestoreError(error, OperationType.LIST, 'users')
    );

    const settingsPath = 'settings/business';
    const unsubSettings = onSnapshot(doc(db, settingsPath), 
      (snapshot) => {
        if (snapshot.exists()) {
          setBusinessSettings(snapshot.data() as BusinessSettings);
        }
      },
      (error) => console.error('Settings snapshot error:', error)
    );

    return () => {
      unsubscribe();
      unsubRest();
      unsubProfiles();
      unsubSettings();
    };
  }, []);

  useEffect(() => {
    if (!user?.uid) return;

    const qCompleted = query(
      collection(db, 'orders'),
      where('driverId', '==', user.uid),
      where('status', '==', 'delivered')
    );

    const unsubscribe = onSnapshot(qCompleted,
      (snapshot) => {
        const completedList = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as Order));
        setAllDriverCompletedOrders(completedList);
      },
      (error) => console.error('Error fetching driver completed orders:', error)
    );

    return () => unsubscribe();
  }, [user?.uid]);

  // Calculate unique restaurants to visit for pickup
  const pickUpPoints = useMemo(() => {
    const ordersToPickUp = orders.filter(o => {
      const isPreparingOrReady = (o.status === 'ready_for_collection' || o.status === 'preparing');
      if (inHouseSession) {
        return isPreparingOrReady && o.restaurantId === inHouseSession.restaurantId;
      }
      return isPreparingOrReady && o.driverId === user?.uid;
    });
    if (ordersToPickUp.length === 0) return [];
    
    const restaurantIds = [...new Set(ordersToPickUp.map(o => o.restaurantId))].filter(Boolean);
    return restaurantIds.map(id => {
      const rest = restaurants.find(r => r.id === id);
      const ordersAtRest = ordersToPickUp.filter(o => o.restaurantId === id);
      const profile = restaurantProfiles.find(p => p.restaurantId === id);
      
      // PRIORITIZE: Profile address first (what was captured during signup), 
      // then pickupLocation from order, then restaurant doc fallback
      const firstOrder = ordersAtRest[0];
      const address = profile?.location?.address || firstOrder?.pickupLocation?.address || rest?.address || 'Address not available';
      const lat = profile?.location?.lat || firstOrder?.pickupLocation?.lat || rest?.lat;
      const lng = profile?.location?.lng || firstOrder?.pickupLocation?.lng || rest?.lng;

      return {
        id,
        name: rest?.name || firstOrder.restaurantName || 'Unknown Restaurant',
        address,
        lat,
        lng,
        orderCount: ordersAtRest.length,
        readyCount: ordersAtRest.filter(o => o.status === 'ready_for_collection').length,
        orders: ordersAtRest
      };
    });
  }, [orders, restaurants, restaurantProfiles, user, inHouseSession]);

  // Active deliveries (already picked up)
  const activeDeliveries = useMemo(() => {
    return orders.filter(o => {
      if (inHouseSession) {
        return o.status === 'out_for_delivery' && o.restaurantId === inHouseSession.restaurantId;
      }
      return o.status === 'out_for_delivery' && o.driverId === user?.uid;
    });
  }, [orders, user, inHouseSession]);

  // Nearest Neighbor Route Optimization
  const optimizedOrders = useMemo(() => {
    if (!currentPos || activeDeliveries.length === 0) return activeDeliveries;

    const unvisited = [...activeDeliveries];
    const optimized: Order[] = [];
    let currentLat = currentPos[0];
    let currentLng = currentPos[1];

    while (unvisited.length > 0) {
      let closestIdx = 0;
      let minDistance = Infinity;

      unvisited.forEach((order, idx) => {
        const d = Math.sqrt(
          Math.pow(order.location.lat - currentLat, 2) + 
          Math.pow(order.location.lng - currentLng, 2)
        );
        if (d < minDistance) {
          minDistance = d;
          closestIdx = idx;
        }
      });

      const nextOrder = unvisited.splice(closestIdx, 1)[0];
      optimized.push(nextOrder);
      currentLat = nextOrder.location.lat;
      currentLng = nextOrder.location.lng;
    }

    return optimized;
  }, [activeDeliveries, currentPos]);

  const mapCenter: [number, number] = useMemo(() => {
    if (currentPos && typeof currentPos[0] === 'number' && !isNaN(currentPos[0])) return currentPos;
    if (orders.length > 0 && orders[0].location && typeof orders[0].location.lat === 'number' && !isNaN(orders[0].location.lat)) {
      return [orders[0].location.lat, orders[0].location.lng];
    }
    return [-25.7479, 28.2293]; // Default to Pretoria/Gauteng region
  }, [currentPos, orders]);

  const handleOpenDirections = () => {
    if (optimizedOrders.length === 0) return;
    
    // Create OSM routing URL
    // Format: https://www.openstreetmap.org/directions?engine=fossgis_osrm_car&route=lat1,lon1;lat2,lon2;...
    const points = [];
    if (currentPos) {
      points.push(`${currentPos[0]},${currentPos[1]}`);
    }
    
    optimizedOrders.forEach(o => {
      points.push(`${o.location.lat},${o.location.lng}`);
    });

    const route = points.join(';');
    const url = `https://www.openstreetmap.org/directions?engine=fossgis_osrm_car&route=${route}`;
    window.open(url, '_blank');
  };

  const handleOpenGoogleMaps = () => {
    if (optimizedOrders.length === 0) return;
    
    const origin = currentPos ? `${currentPos[0]},${currentPos[1]}` : '';
    const lastOrder = optimizedOrders[optimizedOrders.length - 1];
    const waypoints = optimizedOrders.slice(0, -1).map(o => `${o.location.lat},${o.location.lng}`).join('|');
    
    const url = `https://www.google.com/maps/dir/?api=1&origin=${origin}&destination=${lastOrder.location.lat},${lastOrder.location.lng}${waypoints ? `&waypoints=${waypoints}` : ''}&travelmode=driving`;
    window.open(url, '_blank');
  };

  const handleOpenSingleDestination = (lat: number, lng: number) => {
    const url = `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}&travelmode=driving`;
    window.open(url, '_blank');
  };

  const handleFetchAndShowOsrmRoute = async (restLat: number, restLng: number, restName: string, restId: string) => {
    if (!currentPos || typeof currentPos[0] !== 'number' || typeof currentPos[1] !== 'number') {
      alert("Current driver GPS coordinates are being acquired. Please verify location permissions.");
      return;
    }
    setIsLoadingOsrmRoute(true);
    try {
      const originLng = currentPos[1];
      const originLat = currentPos[0];
      const resp = await fetch(
        `https://router.project-osrm.org/route/v1/driving/${originLng},${originLat};${restLng},${restLat}?overview=full&geometries=geojson`
      );
      const data = await resp.json();
      if (data.routes && data.routes[0]) {
        const route = data.routes[0];
        const coords: [number, number][] = route.geometry.coordinates.map((pt: [number, number]) => [pt[1], pt[0]]);
        const distanceKm = +(route.distance / 1000).toFixed(2);
        const durationMins = Math.round(route.duration / 60);

        setOsrmPickupRoute({
          coordinates: coords,
          distanceKm,
          durationMins,
          targetRestaurantName: restName,
          targetRestaurantId: restId,
          restLat,
          restLng
        });
        setViewMode('map');
      } else {
        alert(`Could not calculate OSRM route to ${restName}.`);
      }
    } catch (err) {
      console.error("OSRM Route calculation error:", err);
      alert("Failed to connect to OSRM routing engine.");
    } finally {
      setIsLoadingOsrmRoute(false);
    }
  };

  const handleMarkAsPickedUp = async (orderId: string) => {
    try {
      const orderToPickUp = orders.find(o => o.id === orderId);
      const updateData: any = {
        status: 'out_for_delivery'
      };
      if (inHouseSession) {
        updateData.driverId = inHouseSession.driverEmail;
        updateData.driverName = inHouseSession.driverName;
      }

      if (orderToPickUp && orderToPickUp.splitFromThreeOrderBatchDueToNoCar === true && !orderToPickUp.batchId) {
        // Calculate the 3% discount return debt to the restaurant's ledger (no flat R5 clawback penalty)
        const subtotal = orderToPickUp.items.reduce((s, item) => s + (item.price * item.quantity), 0);
        const threePercentDebt = (subtotal * 3) / 100;
        const penaltyAmount = threePercentDebt;

        try {
          const restDoc = await getDoc(doc(db, 'restaurants', orderToPickUp.restaurantId));
          if (restDoc.exists()) {
            const restData = restDoc.data();
            const currentPenaltyDebt = restData.penaltyDebt ?? 0;
            const newPenaltyDebt = currentPenaltyDebt + penaltyAmount;
            
            await updateDoc(doc(db, 'restaurants', orderToPickUp.restaurantId), {
              penaltyDebt: newPenaltyDebt
            });
          }
        } catch (err) {
          console.error('Error updating restaurant penaltyDebt on pickup:', err);
        }

        updateData.splitFromThreeOrderBatchDueToNoCar = false;
      }

      await updateDoc(doc(db, 'orders', orderId), updateData);
    } catch (error) {
      console.error('Error marking as picked up:', error);
    }
  };

  const handleConfirmDelivery = async () => {
    if (!confirmingOrderId) return;

    const orderToConfirm = orders.find(o => o.id === confirmingOrderId);
    const expectedPin = orderToConfirm?.deliveryPin || '1234';

    if (confirmInput.trim() !== expectedPin) {
      alert("Invalid Delivery PIN! Please ask the customer for the correct 4-digit verification PIN.");
      return;
    }

    try {
      await updateDoc(doc(db, 'orders', confirmingOrderId), {
        status: 'delivered',
        deliveredAt: new Date().toISOString()
      });

      setConfirmingOrderId(null);
      setConfirmInput('');
    } catch (error) {
      console.error('Error confirming delivery:', error);
    }
  };

  const openWhatsApp = (phone: string, name: string) => {
    // Clean phone number and ensure it has the SA country code (27)
    let cleanPhone = phone.replace(/\D/g, '');
    if (cleanPhone.startsWith('0')) {
      cleanPhone = '27' + cleanPhone.substring(1);
    } else if (!cleanPhone.startsWith('27') && cleanPhone.length === 9) {
      cleanPhone = '27' + cleanPhone;
    }
    
    const message = encodeURIComponent(`Hi ${name}, I'm from The Crave. I'm on my way with your order!`);
    window.open(`https://wa.me/${cleanPhone}?text=${message}`, '_blank');
  };

  const callCustomer = (phone: string) => {
    window.location.href = `tel:${phone}`;
  };

  const handleDriverArrived = async (order: Order) => {
    if (arrivedNotifyingIds.includes(order.id)) return;
    setArrivedNotifyingIds(prev => [...prev, order.id]);

    try {
      const driverDisplayName = inHouseSession?.driverName || profile?.fullName || user?.displayName || 'Your Crave Driver';
      const driverContact = inHouseSession?.driverPhone || profile?.phoneNumber || profile?.phone || '';
      const nowIso = new Date().toISOString();

      await updateDoc(doc(db, 'orders', order.id), {
        driverArrivedAt: nowIso,
        driverArrivedNotified: true,
        driverArrivedCount: (order.driverArrivedCount || 0) + 1,
        driverName: driverDisplayName,
        ...(driverContact ? { driverPhone: driverContact } : {})
      });

      setArrivalSuccessBanner(`Arrival alert sent! Customer ${order.customerName} has been notified on their phone.`);
      setTimeout(() => {
        setArrivalSuccessBanner(null);
      }, 6000);
    } catch (error) {
      console.error('Error notifying arrival:', error);
      alert('Could not send arrival push notification. Please WhatsApp or call customer directly.');
    } finally {
      setArrivedNotifyingIds(prev => prev.filter(id => id !== order.id));
    }
  };

  const sendArrivalWhatsApp = (phone: string, name: string, orderId: string, deliveryPin?: string) => {
    let cleanPhone = phone.replace(/\D/g, '');
    if (cleanPhone.startsWith('0')) {
      cleanPhone = '27' + cleanPhone.substring(1);
    } else if (!cleanPhone.startsWith('27') && cleanPhone.length === 9) {
      cleanPhone = '27' + cleanPhone;
    }
    
    const pinSnippet = deliveryPin ? `\n\n🔑 *Your 4-Digit Delivery PIN:* ${deliveryPin}` : '';
    const message = encodeURIComponent(`🚗 *Hi ${name}! I'm outside with your Crave order #${orderId.slice(-6).toUpperCase()}!* 🍽️\n\nPlease come outside to meet me.${pinSnippet}`);
    window.open(`https://wa.me/${cleanPhone}?text=${message}`, '_blank');
  };

  if (loading) return <div className="flex justify-center items-center h-screen bg-[#0a0a0a] text-white"><Loader2 className="animate-spin text-primary" size={40} /></div>;

  if (!inHouseSession && profile && !profile.driverAgreementAccepted) {
    return (
      <div className="relative min-h-screen text-white font-sans overflow-x-hidden bg-[#0a0a0a] flex flex-col justify-center py-12 px-4 sm:px-6 lg:px-8">
        {/* Background Layer */}
        <div className="fixed inset-0 z-0 bg-[#0a0a0a] pointer-events-none">
          <div 
            className="absolute inset-0 bg-cover bg-center bg-no-repeat opacity-25"
            style={{ backgroundImage: `url('https://images.unsplash.com/photo-1555396273-367ea4eb4db5?auto=format&fit=crop&q=80&w=2074')` }}
          />
          <div className="absolute inset-0 bg-gradient-to-b from-black/75 via-stone-950/85 to-black/95" />
        </div>

        <div className="relative z-10 sm:mx-auto sm:w-full sm:max-w-4xl">
          <div className="text-center mb-8">
            <div className="inline-flex p-3 bg-primary/10 text-primary rounded-2xl border border-primary/20 mb-4">
              <Shield size={36} />
            </div>
            <h2 className="text-3xl font-black uppercase italic tracking-tight text-white">Terms of Service &amp; Data Protection</h2>
            <p className="mt-2 text-sm text-white/50 font-semibold tracking-wider uppercase">
              Action Required: Review &amp; Sign Driver Agreement
            </p>
          </div>

          <motion.div 
            initial={{ opacity: 0, y: 15 }}
            animate={{ opacity: 1, y: 0 }}
            className="card bg-white/5 border border-white/10 backdrop-blur-md rounded-2xl shadow-xl overflow-hidden"
          >
            {/* Header */}
            <div className="border-b border-white/10 p-6 bg-white/[0.02] flex items-center gap-3">
              <FileText className="text-primary shrink-0" size={24} />
              <div>
                <h3 className="font-extrabold text-base text-white">Independent Logistics Contractor Agreement</h3>
                <p className="text-xs text-white/40">POPI Act Compliance Policy &amp; Platform Guidelines</p>
              </div>
            </div>

            {/* Scrollable Agreement Text */}
            <div className="p-6 md:p-8 max-h-[420px] overflow-y-auto border-b border-white/10 space-y-6 text-white/70 text-sm leading-relaxed scrollbar-thin scrollbar-thumb-white/10 scrollbar-track-transparent">
              <div className="text-center border-b border-white/5 pb-4">
                <h4 className="font-black text-white text-base tracking-wide">
                  THE CRAVE — INDEPENDENT LOGISTICS CONTRACTOR SERVICES AGREEMENT
                </h4>
                <p className="text-[11px] text-white/40 mt-1 uppercase tracking-widest font-bold">With Integrated POPI Act Compliance &amp; Platform Standards</p>
              </div>

              <div>
                <h5 className="font-bold text-white uppercase tracking-wider text-xs mb-1">PARTIES TO THIS AGREEMENT:</h5>
                <p className="font-medium text-white/90">1. THE PLATFORM OPERATOR: <span className="text-primary font-bold">The Crave (PTY) LTD</span>, a private company duly incorporated in accordance with the laws of the Republic of South Africa <span className="text-white/40">(hereinafter referred to as "The Platform").</span></p>
                <p className="font-medium text-white/90 mt-2">2. THE INDEPENDENT CONTRACTOR: <span className="text-primary font-bold">The Driver</span>, being the individual registering and digitally signing this Agreement <span className="text-white/40">(hereinafter referred to as "The Driver").</span></p>
              </div>

              <div className="space-y-6">
                <div>
                  <h5 className="font-black text-white uppercase tracking-wider text-xs mb-2 border-b border-white/5 pb-1">1. LEGAL STATUS AND NATURE OF THE RELATIONSHIP</h5>
                  <ul className="list-disc pl-5 space-y-2">
                    <li><strong className="text-white">Independent Contractor Status:</strong> The Parties explicitly acknowledge and agree that this Agreement does not create an employer-employee relationship, partnership, joint venture, or agency relationship between The Platform and The Driver. The Driver is engaged strictly as an independent logistics service provider (independent contractor) in terms of South African labor laws, including the Basic Conditions of Employment Act and the Labour Relations Act.</li>
                    <li><strong className="text-white">No Control Over Hours:</strong> The Driver has full autonomy and sole discretion to determine their own working hours, shift duration, start/end times, and when they wish to log on or off the Platform. There is no minimum hour requirement or mandatory shift scheduling.</li>
                    <li><strong className="text-white">Provision of Vehicle &amp; Tools:</strong> The Driver is solely responsible for providing, operating, and maintaining all tools and equipment necessary to perform the delivery services. This includes a licensed, roadworthy vehicle (motorcycle, scooter, or car), a functional smartphone with internet connectivity, GPS, sufficient data, and a clean insulated thermal food delivery bag.</li>
                    <li><strong className="text-white">Tax Obligations:</strong> As an independent contractor, the Driver is solely responsible for their own tax obligations, including registering for and paying personal Income Tax to the South African Revenue Service (SARS). The Platform will not deduct PAYE or UIF.</li>
                  </ul>
                </div>

                <div>
                  <h5 className="font-black text-white uppercase tracking-wider text-xs mb-2 border-b border-white/5 pb-1">2. COMPENSATION, PAYOUT STRUCTURE, AND LOGISTICS FEES</h5>
                  <ul className="list-disc pl-5 space-y-2">
                    <li><strong className="text-white">Transparent Trip Fees:</strong> The Driver will be compensated per completed delivery based on the platform's transparent dynamic payout tiers. Base delivery fees range from R25.00 to R35.00 based on basket size, food volume, or delivery zone complexity.</li>
                    <li><strong className="text-white">Extra Distance Surcharge:</strong> To compensate for long-distance deliveries fairly, for every kilometer traveled beyond a 3.0-kilometer baseline from the merchant's location to the delivery address, the Driver shall earn an extra distance rate of <span className="text-primary font-bold">R{(businessSettings?.deliveryPerKmRate || 6).toFixed(2)}/km</span> (calculated proportionally, e.g., an extra 1.5 km adds R{((businessSettings?.deliveryPerKmRate || 6) * 1.5).toFixed(2)}).</li>
                    <li><strong className="text-white">100% Tips &amp; Zero Logistics Commission:</strong> The Platform operates on a pro-driver logistics philosophy. The Platform does not charge any commission or service fee on the Driver's delivery earnings. The Driver keeps 100% of the delivery fees charged to the customer and 100% of any digital or cash customer tips.</li>
                    <li><strong className="text-white">Weekly Payout Frequency:</strong> The Platform processes all completed digital delivery earnings and digital tips once a week on Tuesdays. Payouts will be remitted directly via Electronic Funds Transfer (EFT) into the Driver's verified South African bank account or cellular digital wallet.</li>
                    <li><strong className="text-white">Cash On Delivery (COD) Protocols:</strong> The Driver agrees to handle cash collections with absolute integrity. Collected cash balances owed to the platform or partner restaurants must be settled at designated cut-off times. Any outstanding cash balances exceeding the daily limit of R500.00 will result in temporary suspension of the Driver's portal access.</li>
                  </ul>
                </div>

                <div className="p-4 bg-primary/5 border border-primary/20 rounded-xl space-y-3">
                  <h5 className="font-black text-primary uppercase tracking-widest text-xs flex items-center gap-2">
                    <Shield size={14} /> 3. STRICT POPI ACT COMPLIANCE &amp; CUSTOMER DATA PROTECTION RULES
                  </h5>
                  <p className="text-xs text-white/80 font-medium">
                    The Driver acknowledges that during deliveries, they will have temporary, highly sensitive access to the customer's personal data (including names, precise GPS coordinates, landmark details, and cellular numbers). In terms of the Protection of Personal Information Act (POPI Act) No. 4 of 2013, the Driver strictly agrees to the following statutory conditions:
                  </p>
                  <ul className="list-decimal pl-5 space-y-2 text-xs text-white/80">
                    <li><strong className="text-white">Single-Use Access Only:</strong> Customer phone numbers and addresses may ONLY be used for navigating to and communicating about an active, live delivery order.</li>
                    <li><strong className="text-white">No Record-Keeping or Retention:</strong> The Driver is strictly prohibited from storing, recording, writing down, saving, or keeping any records of customer names, phone numbers, or addresses. The Driver MUST NOT save customer contact numbers to their personal phone contacts, nor are they allowed to take screenshots of customer details.</li>
                    <li><strong className="text-white">No Private or After-Hours Contact:</strong> Contacting a customer via telephone call, SMS, WhatsApp, social media, or in-person in a personal capacity—whether during the delivery or after the delivery has been completed—is completely prohibited.</li>
                  </ul>
                  <div className="pt-2 border-t border-primary/20 mt-2">
                    <p className="text-[11px] text-red-400 font-extrabold uppercase tracking-wider">
                      ⚠️ Zero-Tolerance Privacy Policy:
                    </p>
                    <p className="text-[11px] text-white/70 leading-relaxed mt-1">
                      Any attempt to message, stalk, harass, or contact a customer for non-delivery reasons will result in:
                    </p>
                    <ul className="list-disc pl-5 mt-1 text-[11px] text-white/70 space-y-0.5">
                      <li>Immediate and permanent deactivation from The Crave Platform.</li>
                      <li>Full forfeiture of outstanding platform bonuses and reward tiers.</li>
                      <li>Immediate referral of verified identity, ID number, and GPS log history to the South African Police Service (SAPS) and the POPI Information Regulator for criminal prosecution and civil liability.</li>
                    </ul>
                  </div>
                </div>

                <div>
                  <h5 className="font-black text-white uppercase tracking-wider text-xs mb-2 border-b border-white/5 pb-1">4. PROFESSIONAL CONDUCT, HYGIENE, AND ROAD SAFETY</h5>
                  <ul className="list-disc pl-5 space-y-2">
                    <li><strong className="text-white">Vehicle and Road Safety:</strong> The Driver warrants that they hold a valid driver's license or professional driving permit (PrDP) appropriate for their vehicle type. The Driver agrees to operate their vehicle safely, wear a helmet and protective gear, and strictly obey all national and local traffic regulations, including speed limits, across Soshanguve blocks.</li>
                    <li><strong className="text-white">Food Hygiene and Integrity:</strong> Cooked food must be kept securely inside a clean, closed, insulated thermal bag at all times during transit. Food seals and tamper-evident packaging applied by the restaurant must remain completely unbroken to ensure food safety and prevent contamination.</li>
                    <li><strong className="text-white">Professional Representation:</strong> The Driver must conduct themselves with utmost professionalism, courtesy, and integrity when interacting with customers, restaurant staff, and platform support personnel.</li>
                  </ul>
                </div>

                <div>
                  <h5 className="font-black text-white uppercase tracking-wider text-xs mb-2 border-b border-white/5 pb-1">5. INDEMNIFICATION, LIABILITY, AND INSURANCE</h5>
                  <ul className="list-disc pl-5 space-y-2">
                    <li><strong className="text-white">Assumption of Risk:</strong> The Driver accepts all risks associated with performing delivery services, including road accidents, personal injury, theft, or property damage.</li>
                    <li><strong className="text-white">Indemnification:</strong> The Driver hereby agrees to indemnify and hold harmless The Platform, its affiliates, directors, and agents from any and all claims, losses, civil lawsuits, damages, traffic fines, liabilities, or legal costs arising from any traffic collision, personal injury, or negligent act caused by the Driver.</li>
                    <li><strong className="text-white">Third-Party Insurance:</strong> The Driver must maintain adequate third-party liability insurance covering their vehicle as required by South African law.</li>
                    <li><strong className="text-white">Limitation of Liability:</strong> To the maximum extent permitted by law, The Platform shall not be liable to the Driver for any indirect, incidental, or consequential damages related to the use of the platform.</li>
                  </ul>
                </div>

                <div>
                  <h5 className="font-black text-white uppercase tracking-wider text-xs mb-2 border-b border-white/5 pb-1">6. TERMINATION AND SUSPENSION</h5>
                  <p>
                    Either Party may terminate this Agreement for convenience at any time, with or without cause. The Platform reserves the right to suspend or block the Driver's access to the Driver Portal instantly and without notice if the Driver is suspected of violating POPI Act rules, fraudulent activities (such as spoofing GPS location), late deliveries, or failing to reconcile cash-on-delivery balances.
                  </p>
                </div>

                <div>
                  <h5 className="font-black text-white uppercase tracking-wider text-xs mb-2 border-b border-white/5 pb-1">7. GOVERNING LAW AND DISPUTE RESOLUTION</h5>
                  <p>
                    This Agreement shall be governed by, interpreted, and construed in accordance with the laws of the Republic of South Africa. Any dispute arising out of or in connection with this Agreement shall first be referred to amicable mediation. If mediation fails, the dispute shall be referred to and finally resolved by arbitration in accordance with the Rules of the Arbitration Foundation of Southern Africa (AFSA).
                  </p>
                </div>

                <div className="border-t border-white/5 pt-4">
                  <h5 className="font-black text-white uppercase tracking-wider text-xs mb-1">8. CLICK-WRAP ACCEPTANCE AND ELECTRONIC SIGNATURES</h5>
                  <p className="text-xs text-white/50">
                    By checking the digital acceptance box and submitting this form, the Driver confirms they have read, understood, and agreed to be legally bound by all terms of this Agreement. In terms of the South African Electronic Communications and Transactions Act (ECT Act) No. 25 of 2002, this digital acceptance constitutes a valid, legally binding signature.
                  </p>
                </div>
              </div>
            </div>

            {/* Form Fields for digital acceptance */}
            <form onSubmit={handleSubmitAgreement} className="p-6 md:p-8 space-y-6">
              <h4 className="text-sm font-extrabold uppercase tracking-wider text-white border-b border-white/5 pb-2">
                Fill in the signing fields to complete acceptance
              </h4>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block text-[10px] font-bold uppercase tracking-wider text-white/50 mb-1.5">
                    Driver Full Name
                  </label>
                  <input
                    type="text"
                    required
                    value={agreementName}
                    onChange={(e) => setAgreementName(e.target.value)}
                    placeholder="e.g. John Doe"
                    className="w-full px-4 py-3 rounded-xl bg-white/5 border border-white/10 text-white focus:border-primary focus:outline-none transition-all font-semibold"
                  />
                </div>

                <div>
                  <label className="block text-[10px] font-bold uppercase tracking-wider text-white/50 mb-1.5">
                    South African ID / Passport Number
                  </label>
                  <input
                    type="text"
                    required
                    value={agreementIdNumber}
                    onChange={(e) => setAgreementIdNumber(e.target.value)}
                    placeholder="Enter ID or Passport Number"
                    className="w-full px-4 py-3 rounded-xl bg-white/5 border border-white/10 text-white focus:border-primary focus:outline-none transition-all font-semibold"
                  />
                </div>

                <div>
                  <label className="block text-[10px] font-bold uppercase tracking-wider text-white/50 mb-1.5">
                    Cell Phone Number
                  </label>
                  <input
                    type="tel"
                    required
                    value={agreementPhone}
                    onChange={(e) => setAgreementPhone(e.target.value)}
                    placeholder="e.g. +27 82 123 4567"
                    className="w-full px-4 py-3 rounded-xl bg-white/5 border border-white/10 text-white focus:border-primary focus:outline-none transition-all font-semibold"
                  />
                </div>

                <div>
                  <label className="block text-[10px] font-bold uppercase tracking-wider text-white/50 mb-1.5">
                    Date of Digital Acceptance
                  </label>
                  <input
                    type="text"
                    disabled
                    value={new Date().toLocaleDateString('en-ZA')}
                    className="w-full px-4 py-3 rounded-xl bg-white/[0.02] border border-white/5 text-white/50 cursor-not-allowed font-semibold"
                  />
                </div>
              </div>

              {agreementError && (
                <div className="p-4 bg-red-500/10 border border-red-500/20 rounded-xl flex items-center gap-2 text-red-400 text-xs font-bold uppercase tracking-wider">
                  <span className="w-2 h-2 rounded-full bg-red-400 shrink-0" />
                  {agreementError}
                </div>
              )}

              <div className="flex flex-col gap-4 pt-2">
                <label className="flex items-start gap-3 cursor-pointer group">
                  <div className="relative flex items-center shrink-0 mt-0.5">
                    <input
                      type="checkbox"
                      required
                      checked={agreementChecked}
                      onChange={(e) => setAgreementChecked(e.target.checked)}
                      className="peer h-5 w-5 rounded border-white/20 bg-white/5 text-primary focus:ring-offset-0 focus:ring-0"
                    />
                  </div>
                  <span className="text-xs text-white/70 font-semibold group-hover:text-white transition-colors">
                    I accept the Driver Agreement and POPI Act Compliance Policy.
                  </span>
                </label>

                <button
                  type="submit"
                  disabled={submittingAgreement}
                  className="w-full btn-primary py-4 rounded-xl flex items-center justify-center gap-2 text-white font-extrabold uppercase tracking-widest text-xs hover:scale-[1.02] active:scale-[0.98] transition-all disabled:opacity-50 disabled:pointer-events-none"
                >
                  {submittingAgreement ? (
                    <>
                      <Loader2 className="animate-spin" size={18} />
                      Processing Electronic Sign-Off...
                    </>
                  ) : (
                    <>
                      <Check size={18} />
                      Sign &amp; Accept Agreement
                    </>
                  )}
                </button>
              </div>
            </form>
          </motion.div>
        </div>
      </div>
    );
  }

  return (
    <div className="relative min-h-screen text-white font-sans overflow-x-hidden bg-[#0a0a0a]">
      {/* Background Layer */}
      <div className="fixed inset-0 z-0 bg-[#0a0a0a] pointer-events-none">
        <div 
          className="absolute inset-0 bg-cover bg-center bg-no-repeat opacity-25"
          style={{ backgroundImage: `url('https://images.unsplash.com/photo-1555396273-367ea4eb4db5?auto=format&fit=crop&q=80&w=2074')` }}
        />
        <div className="absolute inset-0 bg-gradient-to-b from-black/75 via-stone-950/85 to-black/95" />
      </div>

      <div className="relative z-10 max-w-6xl mx-auto px-4 py-8">
        {inHouseSession ? (
          <div className="bg-amber-500/10 border border-amber-500/30 p-4 rounded-2xl mb-6 flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <div className="p-2.5 bg-amber-500 text-stone-950 rounded-xl font-black shrink-0">
                <Bike size={22} />
              </div>
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="font-extrabold text-white text-base">{inHouseSession.restaurantName}</span>
                  <span className="px-2 py-0.5 bg-amber-500/20 text-amber-300 border border-amber-500/30 rounded text-[10px] font-black uppercase">
                    In-House Driver
                  </span>
                  <span className="px-2 py-0.5 bg-white/10 text-white/70 rounded text-[10px] font-mono font-bold uppercase">
                    {inHouseSession.vehicleType === 'bicycle' && '🚲 Bicycle'}
                    {inHouseSession.vehicleType === 'scooter' && '🛵 Scooter'}
                    {inHouseSession.vehicleType === 'motorbike' && '🏍️ Motorbike'}
                  </span>
                </div>
                <div className="text-xs text-white/60 font-medium mt-0.5">
                  Logged in as <strong className="text-white">{inHouseSession.driverName}</strong> ({inHouseSession.driverEmail}) • Viewing store orders only
                </div>
              </div>
            </div>

            <button
              onClick={handleInHouseLogout}
              className="px-4 py-2 bg-white/10 hover:bg-red-500/20 hover:text-red-300 border border-white/10 rounded-xl text-xs font-bold text-white/80 transition-all cursor-pointer flex items-center gap-2"
            >
              <LogOut size={14} />
              Exit Session
            </button>
          </div>
        ) : (
          <div className="flex justify-end mb-6">
            <button
              onClick={() => setShowInHouseLoginModal(true)}
              className="px-4 py-2 bg-amber-500/10 hover:bg-amber-500/20 text-amber-300 border border-amber-500/30 rounded-xl text-xs font-black uppercase tracking-wider transition-all flex items-center gap-2 cursor-pointer shadow-sm"
            >
              <Bike size={16} />
              In-House Driver Access Code Login
            </button>
          </div>
        )}

        <div className="flex flex-col md:flex-row justify-between items-start md:items-center mb-10 gap-4">
          <div className="flex items-center gap-4">
            <div className="p-3 bg-primary text-white rounded-xl shadow-lg shadow-primary/20">
              <Truck size={32} />
            </div>
            <div>
              <h1 className="text-3xl font-black text-white uppercase italic tracking-tight">Driver Portal</h1>
              <p className="text-white/40 text-[10px] font-bold uppercase tracking-widest mt-0.5">Active deliveries for today</p>
            </div>
          </div>
          
          <div className="flex items-center gap-3">
            <div className="flex bg-white/5 border border-white/10 p-1 rounded-xl shadow-sm mr-2">
              <button 
                onClick={() => setViewMode('list')}
                className={`p-2 rounded-lg transition-all ${viewMode === 'list' ? 'bg-primary text-white shadow-md' : 'text-white/65 hover:text-white'}`}
                title="List View"
              >
                <List size={20} />
              </button>
              <button 
                onClick={() => setViewMode('map')}
                className={`p-2 rounded-lg transition-all ${viewMode === 'map' ? 'bg-primary text-white shadow-md' : 'text-white/65 hover:text-white'}`}
                title="Map View"
              >
                <MapIcon size={20} />
              </button>
              {!inHouseSession && (
                <>
                  <button 
                    onClick={() => setViewMode('earnings')}
                    className={`p-2 rounded-lg transition-all ${viewMode === 'earnings' ? 'bg-primary text-white shadow-md' : 'text-white/65 hover:text-white'}`}
                    title="Earnings & Payouts"
                  >
                    <CreditCard size={20} />
                  </button>
                  <button 
                    onClick={() => setViewMode('profile')}
                    className={`p-2 rounded-lg transition-all ${viewMode === 'profile' ? 'bg-primary text-white shadow-md' : 'text-white/65 hover:text-white'}`}
                    title="Banking & Profile Details"
                  >
                    <User size={20} />
                  </button>
                </>
              )}
            </div>

            <button
              onClick={handleToggleOnline}
              className={`flex items-center gap-2 px-6 py-3 rounded-xl font-bold text-sm transition-all shadow-lg ${
                isOnline 
                ? 'bg-green-600 text-white shadow-green-900/40' 
                : 'bg-white/5 border border-white/10 text-white/60 hover:text-white'
              }`}
            >
              <div className={`w-2 h-2 rounded-full ${isOnline ? 'bg-white animate-pulse' : 'bg-white/40'}`} />
              {isOnline ? 'Online' : 'Offline'}
            </button>

            <button
              onClick={handleToggleTracking}
              disabled={!isOnline}
              className={`flex items-center gap-2 px-6 py-3 rounded-xl font-bold text-sm transition-all shadow-lg ${
                trackingActive 
                ? 'bg-secondary text-white shadow-secondary/20' 
                : 'bg-white/5 border border-white/10 text-white/60 hover:text-white'
              } ${!isOnline ? 'opacity-40 cursor-not-allowed' : ''}`}
            >
              <Navigation size={18} className={trackingActive ? 'animate-pulse' : ''} />
              {trackingActive ? 'Tracking Active' : 'Start Tracking'}
            </button>
          </div>
        </div>

        <AnimatePresence>
          {arrivalSuccessBanner && (
            <motion.div
              initial={{ opacity: 0, y: -10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
              className="mb-6 bg-emerald-600/90 border border-emerald-400/40 text-white px-5 py-3.5 rounded-2xl flex items-center justify-between shadow-xl backdrop-blur-md"
            >
              <div className="flex items-center gap-3">
                <div className="w-8 h-8 rounded-full bg-white/20 flex items-center justify-center shrink-0">
                  <CheckCircle2 size={18} className="text-white" />
                </div>
                <div>
                  <div className="font-extrabold text-sm">{arrivalSuccessBanner}</div>
                  <div className="text-[11px] text-white/80 font-medium">Customer's device buzzed and received arrival notification with their delivery PIN.</div>
                </div>
              </div>
              <button 
                onClick={() => setArrivalSuccessBanner(null)} 
                className="text-white/60 hover:text-white p-1 rounded-lg cursor-pointer"
              >
                <X size={16} />
              </button>
            </motion.div>
          )}
        </AnimatePresence>

        <AnimatePresence>
          {activeOffer && (
            <motion.div
              initial={{ opacity: 0, y: -20, scale: 0.95 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="mb-10 bg-gradient-to-r from-amber-500/20 via-amber-600/10 to-transparent border-2 border-amber-500/30 rounded-[2.5rem] p-8 shadow-xl relative overflow-hidden"
            >
              {/* Decorative radial background light */}
              <div className="absolute top-0 right-0 w-64 h-64 bg-amber-500/10 rounded-full blur-3xl pointer-events-none" />

              <div className="flex flex-col md:flex-row gap-6 justify-between items-start md:items-center relative z-10 font-sans w-full">
                {(() => {
                  if (activeOffer.batchId) {
                    const batchOrders = orders
                      .filter(o => o.batchId === activeOffer.batchId && o.status !== 'cancelled' && o.status !== 'delivered')
                      .sort((a, b) => {
                        const tA = a.createdAt ? new Date(a.createdAt).getTime() : 0;
                        const tB = b.createdAt ? new Date(b.createdAt).getTime() : 0;
                        return tA - tB;
                      });
                    const vehicleType = profile?.vehicleType || 'motorcycle';
                    const maxAllowed = vehicleType === 'car' ? 3 : 2;
                    const shownOrders = batchOrders.slice(0, maxAllowed);
                    const overflowCount = Math.max(0, batchOrders.length - maxAllowed);

                    return (
                      <div className="space-y-4 w-full">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="px-3 py-1 bg-amber-500 text-stone-950 text-[9px] font-black uppercase tracking-widest rounded-full animate-pulse flex items-center gap-1">
                            <Clock size={11} className="animate-spin" /> NEW BATCH REQUEST ({batchOrders.length} Orders)
                          </span>
                          <span className="text-[10px] text-white/40 font-bold uppercase tracking-wider">
                            Expires in {offerRemainingSeconds ?? 60}s
                          </span>
                          <span className="px-2.5 py-0.5 bg-amber-400/20 text-amber-400 border border-amber-400/20 text-[9px] font-black uppercase tracking-wider rounded-md">
                            {vehicleType === 'car' ? 'Car Limit: Max 3' : 'Bike Limit: Max 2'}
                          </span>
                        </div>

                        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 w-full">
                          <div>
                            <h2 className="text-2xl font-black text-white italic uppercase tracking-tight">
                              {activeOffer.restaurantName}
                            </h2>
                            <p className="text-white/40 text-[10px] font-bold uppercase tracking-wider mt-1">
                              Pick up multiple orders at this restaurant
                            </p>
                            <div className="mt-4 space-y-3 bg-white/5 border border-white/10 p-4 rounded-2xl">
                              <span className="text-[9px] font-black uppercase text-white/40 tracking-widest block mb-1">
                                {batchOrders.length === 3 && vehicleType !== 'car' 
                                  ? "Delivery Drop-offs (Bike Limit: Suggesting Later Order for Removal)" 
                                  : "Delivery Drop-offs:"}
                              </span>
                              {batchOrders.map((bo, idx) => {
                                const isOverage = vehicleType !== 'car' && idx >= maxAllowed;
                                const orderTime = bo.createdAt 
                                  ? new Date(bo.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }) 
                                  : 'N/A';

                                return (
                                  <div 
                                    key={bo.id} 
                                    className={cn(
                                      "text-xs font-semibold p-3 rounded-xl transition-all",
                                      isOverage 
                                        ? "bg-red-500/10 border border-dashed border-red-500/30 text-white/40" 
                                        : "bg-white/5 border border-white/5 text-white/85"
                                    )}
                                  >
                                    <div className="flex items-start gap-2">
                                      <span className={cn(
                                        "w-5 h-5 rounded-md flex items-center justify-center font-mono text-[10px] shrink-0 mt-0.5",
                                        isOverage 
                                          ? "bg-red-500/20 text-red-400 border border-red-500/25" 
                                          : "bg-amber-500/20 text-amber-400 border border-amber-500/25"
                                      )}>
                                        {idx + 1}
                                      </span>
                                      <div className="flex-1">
                                        <div className="flex items-center justify-between">
                                          <span className={cn("font-bold", isOverage ? "text-red-400/80 line-through" : "text-white")}>
                                            {bo.customerName}
                                          </span>
                                          <span className="text-[9px] font-mono opacity-60">
                                            Time: {orderTime}
                                          </span>
                                        </div>
                                        <div className="text-white/50 text-[10px] mt-0.5">{bo.location?.address || 'Standard Location'}</div>
                                        {isOverage && (
                                          <div className="text-[9px] font-black uppercase tracking-wider text-red-400 mt-1 flex items-center gap-1 bg-red-500/10 p-1 rounded-md border border-red-500/20">
                                            ⚠️ Later order suggestion to be removed (Bike Limit)
                                          </div>
                                        )}
                                      </div>
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          </div>

                          <div className="flex flex-col justify-between h-full space-y-4">
                            <div className="space-y-2">
                              <span className="text-[9px] font-black uppercase text-white/40 tracking-widest block mb-1">Combined Items list:</span>
                              <div className="flex flex-wrap gap-2 max-h-32 overflow-y-auto pr-1">
                                {shownOrders.flatMap(bo => bo.items).map((item, idx) => (
                                  <span key={idx} className="text-[10px] font-bold text-white/80 bg-white/5 border border-white/10 px-2.5 py-1 rounded-lg">
                                    {item.name} (x{item.quantity})
                                  </span>
                                ))}
                              </div>
                              <div className="pt-2">
                                <span className="text-xs font-bold text-amber-400 bg-amber-400/10 border border-amber-400/20 px-3 py-1.5 rounded-xl">
                                  Total Batch Earnings: {formatCurrency(shownOrders.reduce((sum, bo) => sum + bo.totalAmount, 0))}
                                </span>
                              </div>
                            </div>

                            <div className="flex gap-3 w-full">
                              <button
                                onClick={() => handleRejectOffer(activeOffer.id)}
                                className="flex-1 py-4 bg-white/5 border border-white/10 hover:bg-white/10 text-white font-bold text-xs uppercase tracking-widest rounded-2xl transition-all"
                              >
                                Decline
                              </button>
                              <button
                                onClick={() => handleAcceptOffer(activeOffer.id)}
                                className="flex-1 py-4 bg-amber-500 hover:bg-amber-400 text-stone-950 font-black text-xs uppercase tracking-widest rounded-2xl transition-all shadow-lg shadow-amber-500/20"
                              >
                                {vehicleType === 'car' ? 'Accept Batch' : 'Accept 2 Prioritised Orders'}
                              </button>
                            </div>
                          </div>
                        </div>
                      </div>
                    );
                  }

                  // Non-batch standard single order request layout
                  return (
                    <>
                      <div className="space-y-3 flex-1">
                        <div className="flex items-center gap-2">
                          <span className="px-3 py-1 bg-amber-500 text-stone-950 text-[9px] font-black uppercase tracking-widest rounded-full animate-pulse flex items-center gap-1">
                            <Clock size={11} className="animate-spin" /> NEW ORDER REQUEST
                          </span>
                          <span className="text-[10px] text-white/40 font-bold uppercase tracking-wider">
                            Expires in {offerRemainingSeconds ?? 60}s
                          </span>
                        </div>

                        <div>
                          <h2 className="text-2xl font-black text-white italic uppercase tracking-tight">
                            {activeOffer.restaurantName}
                          </h2>
                          <p className="text-white/60 text-xs font-semibold flex items-center gap-1 mt-1">
                            <MapPin size={12} className="text-amber-400" />
                            Delivery to: {activeOffer.location.address}
                          </p>
                        </div>

                        <div className="flex flex-wrap gap-3 pt-1">
                          {activeOffer.items.map((item, idx) => (
                            <span key={idx} className="text-[10px] font-bold text-white/80 bg-white/5 border border-white/10 px-2.5 py-1 rounded-lg">
                              {item.name} (x{item.quantity})
                            </span>
                          ))}
                          <span className="text-[10px] font-black text-amber-400 bg-amber-400/10 border border-amber-400/20 px-2.5 py-1 rounded-lg">
                            Value: {formatCurrency(activeOffer.totalAmount)}
                          </span>
                        </div>
                      </div>

                      <div className="flex gap-3 w-full md:w-auto self-end md:self-center">
                        <button
                          onClick={() => handleRejectOffer(activeOffer.id)}
                          className="flex-1 md:px-6 py-4 bg-white/5 border border-white/10 hover:bg-white/10 text-white font-bold text-xs uppercase tracking-widest rounded-2xl transition-all"
                        >
                          Decline
                        </button>
                        <button
                          onClick={() => handleAcceptOffer(activeOffer.id)}
                          className="flex-1 md:px-10 py-4 bg-amber-500 hover:bg-amber-400 text-stone-950 font-black text-xs uppercase tracking-widest rounded-2xl transition-all shadow-lg shadow-amber-500/20"
                        >
                          Accept & Assign
                        </button>
                      </div>
                    </>
                  );
                })()}
              </div>

              {/* Progress bar matching countdown */}
              <div className="absolute bottom-0 left-0 right-0 h-1.5 bg-white/5">
                <motion.div 
                  initial={{ width: "100%" }}
                  animate={{ width: `${((offerRemainingSeconds ?? 60) / 60) * 100}%` }}
                  transition={{ duration: 1, ease: "linear" }}
                  className="bg-amber-500 h-full"
                />
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {viewMode === 'map' ? (
          <div className="space-y-6">
            <div className="bg-white/5 border border-white/10 rounded-[2rem] p-0 overflow-hidden relative h-[600px]">
              {isMounted ? (
                <MapContainer center={mapCenter} zoom={13} style={{ height: '100%', width: '100%' }}>
                <TileLayer
                  url={getMapTileConfig().url}
                  attribution={getMapTileConfig().attribution}
                  maxZoom={19}
                />
                {currentPos && (
                  <Marker position={currentPos} icon={driverIcon}>
                    <Popup>Your Current Location</Popup>
                  </Marker>
                )}
                
                {/* All Signed Store Partners with Logo & Name Badges */}
                <SignedStoreMarkers 
                  restaurants={restaurants}
                  userLat={currentPos?.[0]}
                  userLng={currentPos?.[1]}
                  highlightId={osrmPickupRoute?.targetRestaurantId}
                  onNavigateOsrm={(rest) => {
                    if (rest.lat && rest.lng) {
                      handleFetchAndShowOsrmRoute(rest.lat, rest.lng, rest.name, rest.id);
                    }
                  }}
                />

                {/* Active OSRM Route to Pickup Restaurant */}
                {osrmPickupRoute && osrmPickupRoute.coordinates.length > 0 && (
                  <>
                    <Polyline 
                      positions={osrmPickupRoute.coordinates}
                      color="#0f172a"
                      weight={9}
                      opacity={0.6}
                    />
                    <Polyline 
                      positions={osrmPickupRoute.coordinates}
                      color="#10b981"
                      weight={5}
                      opacity={1}
                    />
                  </>
                )}

                {/* Pickup Point Markers */}
                {pickUpPoints.map((point) => (
                  point.lat && point.lng ? (
                    <Marker 
                      key={`pickup-${point.id}`} 
                      position={[point.lat, point.lng]} 
                      icon={pickupMarkerIcon}
                    >
                      <Popup>
                        <div className="p-2.5 min-w-[180px] text-stone-900 font-sans">
                          <div className="font-extrabold text-xs text-stone-950 uppercase mb-1">{point.name}</div>
                          <div className="text-[10px] text-stone-500 mb-3">{point.address}</div>
                          <div className="flex flex-col gap-1 mb-3 bg-stone-100 p-2 rounded-lg">
                            <div className="flex justify-between items-center text-[10px] font-bold">
                              <span className="text-stone-500">TOTAL ORDERS:</span>
                              <span className="text-stone-900">{point.orderCount}</span>
                            </div>
                            <div className="flex justify-between items-center text-[10px] font-bold">
                              <span className="text-stone-500">READY FOR PICKUP:</span>
                              <span className="text-emerald-600 font-black">{point.readyCount}</span>
                            </div>
                          </div>
                          <div className="flex flex-col gap-1.5">
                            <button 
                              onClick={() => handleFetchAndShowOsrmRoute(point.lat!, point.lng!, point.name, point.id)}
                              className="w-full py-2 bg-emerald-600 text-white rounded-lg text-[9px] font-black uppercase tracking-widest hover:bg-emerald-500 transition-all flex items-center justify-center gap-1.5 shadow-sm"
                            >
                              <Navigation size={10} />
                              OSRM Pickup Route
                            </button>
                            <button 
                              onClick={() => handleOpenSingleDestination(point.lat!, point.lng!)}
                              className="w-full py-1.5 bg-stone-900 text-white rounded-lg text-[9px] font-bold uppercase tracking-widest hover:bg-stone-800 transition-all flex items-center justify-center gap-1.5"
                            >
                              <ExternalLink size={10} />
                              Google Maps
                            </button>
                          </div>
                        </div>
                      </Popup>
                    </Marker>
                  ) : null
                ))}

                {optimizedOrders.map((order, idx) => (
                  <Marker 
                    key={order.id} 
                    position={[order.location.lat, order.location.lng]} 
                    icon={orderIcon(idx)}
                  >
                    <Popup>
                      <div className="p-2 text-stone-900 min-w-[200px]">
                        <div className="font-extrabold text-sm mb-0.5">{order.customerName}</div>
                        <div className="text-[10px] text-stone-500 mb-2 leading-tight">{order.location.address}</div>
                        
                        <button
                          onClick={() => handleDriverArrived(order)}
                          disabled={arrivedNotifyingIds.includes(order.id)}
                          className={`w-full py-1.5 px-2 rounded-lg text-[10px] font-black uppercase tracking-wider mb-2 flex items-center justify-center gap-1.5 shadow-sm transition-all cursor-pointer ${
                            order.driverArrivedAt
                              ? 'bg-emerald-600 text-white'
                              : 'bg-amber-500 hover:bg-amber-600 text-white animate-pulse'
                          }`}
                        >
                          <BellRing size={12} />
                          <span>{order.driverArrivedAt ? "✓ Outside (Notified)" : "📍 I'm Here (Notify Phone)"}</span>
                        </button>

                        <div className="flex gap-2">
                          <button 
                            onClick={() => sendArrivalWhatsApp(order.customerPhone, order.customerName, order.id, order.deliveryPin)}
                            className="flex-1 py-1.5 bg-[#25D366] text-white rounded-lg text-[10px] font-bold flex items-center justify-center gap-1 hover:opacity-90"
                            title="WhatsApp Chat"
                          >
                            <MessageSquare size={13} />
                            WhatsApp
                          </button>
                          <button 
                            onClick={() => callCustomer(order.customerPhone)}
                            className="flex-1 py-1.5 bg-primary text-white rounded-lg text-[10px] font-bold flex items-center justify-center gap-1 hover:opacity-90"
                            title="Call Customer"
                          >
                            <Phone size={13} />
                            Call
                          </button>
                        </div>
                      </div>
                    </Popup>
                  </Marker>
                ))}
                {currentPos && optimizedOrders.length > 0 && (
                  <Polyline 
                    positions={[currentPos, ...optimizedOrders.filter(o => o.location && typeof o.location.lat === 'number' && !isNaN(o.location.lat)).map(o => [o.location.lat, o.location.lng] as [number, number])].filter(p => p && typeof p[0] === 'number' && !isNaN(p[0]))} 
                    color="#005f73"
                    weight={3}
                    dashArray="10, 10"
                    opacity={0.6}
                  />
                )}
                <ChangeView center={mapCenter} zoom={13} />
              </MapContainer>
              ) : (
                <div className="flex flex-col items-center justify-center h-full gap-2 text-white/40">
                  <Loader2 className="animate-spin text-primary" size={40} />
                  <span className="text-[10px] font-bold uppercase tracking-widest">Loading Map...</span>
                </div>
              )}
              
              {/* Active OSRM Route Card Overlay */}
              {osrmPickupRoute && (
                <div className="absolute top-6 right-6 z-[1000] bg-stone-950/95 text-white border border-emerald-500/40 p-4 rounded-2xl shadow-2xl backdrop-blur-md w-80 animate-in fade-in zoom-in-95 duration-200">
                  <div className="flex items-center justify-between gap-3 mb-2">
                    <div className="flex items-center gap-1.5 font-black text-xs text-emerald-400 uppercase tracking-wider">
                      <Navigation size={14} className="animate-pulse" />
                      OSRM Pickup Route
                    </div>
                    <button
                      onClick={() => setOsrmPickupRoute(null)}
                      className="p-1 hover:bg-white/10 rounded-lg text-white/60 hover:text-white transition-all"
                    >
                      <X size={14} />
                    </button>
                  </div>

                  <div className="font-extrabold text-sm text-white mb-2 truncate">
                    {osrmPickupRoute.targetRestaurantName}
                  </div>

                  <div className="flex items-center justify-around text-xs text-stone-200 font-bold mb-3 bg-white/5 p-2 rounded-xl border border-white/10">
                    <span>📏 {osrmPickupRoute.distanceKm} km</span>
                    <span className="text-stone-500">•</span>
                    <span>⏱️ ~{osrmPickupRoute.durationMins} mins</span>
                  </div>

                  <div className="flex flex-col gap-2">
                    <a
                      href={`https://www.openstreetmap.org/directions?engine=fossgis_osrm_car&route=${currentPos ? `${currentPos[0]},${currentPos[1]}` : ''};${osrmPickupRoute.restLat},${osrmPickupRoute.restLng}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="w-full py-2.5 bg-emerald-500 hover:bg-emerald-400 text-stone-950 rounded-xl text-[10px] font-black uppercase tracking-widest transition-all flex items-center justify-center gap-2 shadow-lg shadow-emerald-500/20"
                    >
                      <Navigation size={12} />
                      Open Turn-by-Turn OSRM
                    </a>
                    <button
                      onClick={() => handleOpenSingleDestination(osrmPickupRoute.restLat, osrmPickupRoute.restLng)}
                      className="w-full py-2 bg-white/10 hover:bg-white/20 text-white rounded-xl text-[10px] font-bold uppercase tracking-widest transition-all flex items-center justify-center gap-2"
                    >
                      <ExternalLink size={12} />
                      Google Maps Fallback
                    </button>
                  </div>
                </div>
              )}

              {isLoadingOsrmRoute && (
                <div className="absolute top-6 right-6 z-[1000] bg-stone-950/90 text-white border border-white/10 px-4 py-3 rounded-2xl shadow-xl backdrop-blur-md flex items-center gap-3">
                  <Loader2 className="animate-spin text-emerald-400" size={18} />
                  <span className="text-xs font-bold text-stone-200 uppercase tracking-wider">Calculating OSRM Route...</span>
                </div>
              )}

              <div className="absolute bottom-6 right-6 z-[1000] flex flex-col gap-3">
                <button
                  onClick={handleOpenGoogleMaps}
                  disabled={optimizedOrders.length === 0}
                  className="bg-[#141414] border border-white/15 text-white flex items-center justify-center gap-2 px-6 py-4 rounded-2xl font-black text-xs uppercase tracking-wider shadow-2xl hover:bg-white/5 transition-all"
                >
                  <img src="https://www.google.com/s2/favicons?domain=maps.google.com&sz=32" className="w-5 h-5" alt="" />
                  Google Maps Route
                </button>
                <button
                  onClick={handleOpenDirections}
                  disabled={optimizedOrders.length === 0}
                  className="bg-primary text-white flex items-center gap-2 px-6 py-4 rounded-2xl font-black text-xs uppercase tracking-wider shadow-2xl hover:opacity-95 transition-all"
                >
                  <RouteIcon size={20} />
                  OSM Optimized Route
                </button>
              </div>

              <div className="absolute top-6 left-12 z-[1000] bg-[#141414]/90 backdrop-blur-md p-4 rounded-2xl shadow-xl border border-white/10 max-w-xs text-white">
                <h3 className="text-sm font-extrabold text-white mb-3 flex items-center gap-2">
                  <RouteIcon size={16} className="text-primary" />
                  Fuel-Efficient Route
                </h3>
                <div className="space-y-2 max-h-48 overflow-y-auto pr-2 custom-scrollbar">
                  {optimizedOrders.map((order, idx) => (
                    <div key={order.id} className="flex items-center gap-3 p-2 bg-white/5 rounded-lg border border-white/10">
                      <div className="w-5 h-5 bg-primary text-white rounded-full flex items-center justify-center text-[10px] font-bold">
                        {idx + 1}
                      </div>
                      <div className="flex-1 min-w-0">
                        <div id={`driver-seq-name-${order.id}`} className="text-[11px] font-bold text-white truncate">#{order.id.slice(-6).toUpperCase()} - {order.customerName}</div>
                        <div className="text-[9px] text-white/40 truncate">{order.location.postalCode}</div>
                      </div>
                    </div>
                  ))}
                </div>
                <p className="mt-3 text-[9px] text-white/30 font-bold uppercase tracking-widest text-center">
                  Sorted by nearest neighbor
                </p>
              </div>
            </div>
          </div>
        ) : viewMode === 'earnings' ? (
          <motion.div
            initial={{ opacity: 0, y: 15 }}
            animate={{ opacity: 1, y: 0 }}
            className="space-y-8 animate-in duration-300"
          >
            {/* Header / Stats Grid */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
              <div className="bg-gradient-to-br from-primary/30 to-transparent border border-primary/20 p-8 rounded-[2rem] relative overflow-hidden">
                <div className="absolute top-0 right-0 w-32 h-32 bg-primary/10 rounded-full blur-2xl pointer-events-none" />
                <span className="text-[10px] font-black uppercase tracking-widest text-primary block mb-2">Total Amount Due</span>
                <h2 className="text-4xl font-black italic tracking-tight text-white mb-1">
                  {formatCurrency(earningsInfo.totalDue)}
                </h2>
                <p className="text-white/40 text-[10px] font-bold uppercase tracking-wider">
                  Will be wired directly to your banking app
                </p>
              </div>

              <div className="bg-white/5 border border-white/10 p-8 rounded-[2rem] relative overflow-hidden">
                <span className="text-[10px] font-black uppercase tracking-widest text-stone-400 block mb-2">Unpaid Runs / Deliveries</span>
                <h2 className="text-4xl font-black italic tracking-tight text-white mb-1">
                  {earningsInfo.unpaidRunsCount}
                </h2>
                <p className="text-white/40 text-[10px] font-bold uppercase tracking-wider">
                  {earningsInfo.unpaidOrdersCount} orders total
                </p>
              </div>

              <div className="bg-white/5 border border-white/10 p-8 rounded-[2rem] flex flex-col justify-between">
                <div>
                  <h3 className="text-xs font-black text-white uppercase tracking-wider mb-2 flex items-center gap-1.5">
                    <Info size={13} className="text-primary" /> Payout Structure
                  </h3>
                  <ul className="space-y-1 text-[11px] font-semibold text-white/60">
                    <li className="flex justify-between">
                      <span>Base Delivery Fee:</span>
                      <span className="text-white font-bold">R30 / delivery</span>
                    </li>
                    <li className="flex justify-between">
                      <span>Multi-order Incentive:</span>
                      <span className="text-white font-bold">+R15 / order (for N &gt; 1)</span>
                    </li>
                  </ul>
                </div>
                <div className="pt-4 border-t border-white/5 text-[9px] text-white/30 font-bold uppercase tracking-wider">
                  Automated batching applies
                </div>
              </div>
            </div>

            {/* Unpaid Runs */}
            <div>
              <div className="flex items-center gap-2 mb-6">
                <div className="p-2 bg-primary text-white rounded-lg shadow-sm">
                  <Clock size={18} />
                </div>
                <div>
                  <h2 className="text-lg font-black text-white uppercase tracking-tight italic">Pending Deliveries</h2>
                  <p className="text-[10px] text-white/40 font-bold uppercase tracking-widest">Awaiting transfer from owner</p>
                </div>
                <div className="h-px flex-1 bg-white/10 ml-2" />
              </div>

              {earningsInfo.unpaidRuns.length === 0 ? (
                <div className="text-center py-16 bg-white/5 border border-dashed border-white/10 rounded-[2rem]">
                  <div className="w-16 h-16 bg-white/5 border border-white/10 rounded-full flex items-center justify-center mx-auto mb-4">
                    <Award size={32} className="text-white/20" />
                  </div>
                  <h3 className="text-md font-bold text-white mb-1 uppercase tracking-tight">All Caught Up!</h3>
                  <p className="text-white/40 text-xs max-w-xs mx-auto">You have no unpaid completed deliveries right now.</p>
                </div>
              ) : (
                <div className="space-y-4">
                  {earningsInfo.unpaidRuns.map((run, runIdx) => (
                    <div key={run.id} className="bg-white/5 border border-white/10 rounded-[2rem] p-6 hover:border-white/15 transition-all">
                      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 pb-4 border-b border-white/5 mb-4">
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="text-xs font-black text-primary uppercase tracking-widest">
                              Delivery Run #{earningsInfo.unpaidRuns.length - runIdx}
                            </span>
                            <span className="px-2 py-0.5 bg-amber-500/10 border border-amber-500/20 text-amber-500 text-[8px] font-black uppercase rounded-md">
                              Pending payout
                            </span>
                          </div>
                          <span className="text-[11px] font-semibold text-white/50 block mt-1">
                            Completed: {new Date(run.timeEnd).toLocaleString('en-ZA', { dateStyle: 'medium', timeStyle: 'short' })}
                          </span>
                        </div>
                        <div className="text-right">
                          <span className="text-2xl font-black text-white block">{formatCurrency(run.payout)}</span>
                          <span className="text-[9px] text-white/40 font-bold uppercase tracking-widest block">
                            {run.orders.length} order{run.orders.length > 1 ? 's' : ''} in batch
                          </span>
                          {run.orders.some(o => (o as any).driverVehicleType === 'car') ? (
                            <div className="text-[9px] text-emerald-400 font-extrabold uppercase mt-0.5">
                              🚗 Car Rate • 
                              {run.orders.some(o => (o as any).driverPrefOption1) ? " Option 1 (R25 base + fuel rate)" :
                               run.orders.some(o => (o as any).driverPrefOption2) ? " Option 2 (R30 base + fuel rate)" :
                               run.orders.some(o => (o as any).driverPrefOption3) ? " Option 3 (Batch)" : " Custom Car"}
                            </div>
                          ) : (
                            <span className="text-[9px] text-white/30 font-bold uppercase tracking-widest block mt-0.5">
                              🏍️ Motorcycle rate (R30 base)
                            </span>
                          )}
                        </div>
                      </div>

                      {/* Detailed Pricing Transparency Breakdown */}
                      <div className="bg-white/[0.02] border border-white/5 rounded-2xl p-4 mb-4 grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs font-semibold text-white/70">
                        <div className="space-y-1.5">
                          <span className="text-[9px] font-black uppercase text-white/40 tracking-widest block mb-1">Fee Breakdown</span>
                          <div className="flex justify-between">
                            <span className="text-white/50">Base fee (First 3km):</span>
                            <span className="text-white font-bold">{formatCurrency(run.basePayout)}</span>
                          </div>
                          {run.smallOrderDeduction > 0 && (
                            <div className="flex justify-between text-red-400">
                              <span>Small order deduction (&lt;R150):</span>
                              <span className="font-bold">-{formatCurrency(run.smallOrderDeduction)}</span>
                            </div>
                          )}
                          {run.smallOrderBonus !== undefined && run.smallOrderBonus > 0 && (
                            <div className="flex justify-between text-emerald-400">
                              <span>Small-Order Recovery Bonus:</span>
                              <span className="font-bold">+{formatCurrency(run.smallOrderBonus)}</span>
                            </div>
                          )}
                          {run.premiumBonus !== undefined && run.premiumBonus > 0 && (
                            <div className="flex justify-between text-emerald-400">
                              <span>Premium High-Volume Bonus:</span>
                              <span className="font-bold">+{formatCurrency(run.premiumBonus)}</span>
                            </div>
                          )}
                          <div className="flex justify-between">
                            <span className="text-white/50">Extra distance payout:</span>
                            <span className="text-emerald-400 font-bold">+{formatCurrency(run.extraDistancePayout)}</span>
                          </div>
                          {run.customerTips !== undefined && run.customerTips > 0 && (
                            <div className="flex justify-between text-amber-400">
                              <span>Customer Tip (100% Retained):</span>
                              <span className="font-bold">+{formatCurrency(run.customerTips)}</span>
                            </div>
                          )}
                        </div>
                        <div className="space-y-1.5 border-t sm:border-t-0 sm:border-l border-white/5 pt-3 sm:pt-0 sm:pl-4">
                          <span className="text-[9px] font-black uppercase text-white/40 tracking-widest block mb-1">Route & Paystack Share</span>
                          <div className="flex justify-between">
                            <span className="text-white/50">Total OSM route:</span>
                            <span className="text-white font-bold">{run.totalDistance} km</span>
                          </div>
                          {run.paystackFeeTotal > 0 && (
                            <>
                              <div className="flex justify-between text-amber-500">
                                <span>Total Paystack fee:</span>
                                <span className="font-bold">{formatCurrency(run.paystackFeeTotal)}</span>
                              </div>
                              <div className="flex justify-between text-emerald-400">
                                <span>Your share of fee:</span>
                                <span className="font-extrabold">R0.00 (Excluded)</span>
                              </div>
                            </>
                          )}
                        </div>
                      </div>

                      <div className="space-y-3">
                        {run.orders.map((order) => (
                          <div key={order.id} className="p-3 bg-white/5 border border-white/5 rounded-xl flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3">
                            <div>
                              <div className="flex items-center gap-2">
                                <span className="text-[10px] font-bold text-white/80">#{order.id.slice(-6).toUpperCase()}</span>
                                <span className="text-[9px] font-black text-primary bg-primary/10 border border-primary/20 px-1.5 py-0.5 rounded">
                                  {order.restaurantName}
                                </span>
                              </div>
                              <p className="text-xs font-bold text-white mt-1">Customer: {order.customerName}</p>
                              <p className="text-[10px] text-white/40 mt-0.5">{order.location.address}</p>
                            </div>
                            <span className="text-[10px] font-bold text-white/60">
                              Delivered at: {order.deliveredAt ? new Date(order.deliveredAt).toLocaleTimeString('en-ZA', { hour: '2-digit', minute: '2-digit' }) : 'N/A'}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Paid Runs History */}
            {earningsInfo.paidRuns.length > 0 && (
              <div>
                <div className="flex items-center gap-2 mb-6">
                  <div className="p-2 bg-emerald-600 text-white rounded-lg shadow-sm">
                    <CheckCircle size={18} />
                  </div>
                  <div>
                    <h2 className="text-lg font-black text-white uppercase tracking-tight italic">Payment History</h2>
                    <p className="text-[10px] text-white/40 font-bold uppercase tracking-widest">Wiring complete for these runs</p>
                  </div>
                  <div className="h-px flex-1 bg-white/10 ml-2" />
                </div>

                <div className="space-y-3">
                  {earningsInfo.paidRuns.map((run, runIdx) => (
                    <div key={run.id} className="bg-white/5 border border-white/5 rounded-[2rem] p-5 opacity-60 hover:opacity-100 transition-opacity">
                      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-2">
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="text-xs font-black text-white/70 uppercase tracking-widest">
                              Payout #{earningsInfo.paidRuns.length - runIdx}
                            </span>
                            <span className="px-2 py-0.5 bg-emerald-500/10 border border-emerald-500/20 text-emerald-400 text-[8px] font-black uppercase rounded-md">
                              Paid
                            </span>
                          </div>
                          <span className="text-[10px] font-semibold text-white/40 block mt-0.5">
                            Transferred: {new Date(run.timeEnd).toLocaleDateString('en-ZA', { dateStyle: 'medium' })}
                          </span>
                        </div>
                        <div className="text-right sm:text-right">
                          <span className="text-lg font-black text-emerald-400 block">{formatCurrency(run.payout)}</span>
                          <span className="text-[9px] text-white/30 font-bold uppercase tracking-widest block">
                            {run.orders.length} order{run.orders.length > 1 ? 's' : ''} batched
                          </span>
                          {run.orders.some(o => (o as any).driverVehicleType === 'car') ? (
                            <div className="text-[9px] text-emerald-400 font-extrabold uppercase mt-0.5">
                              🚗 Car Rate • 
                              {run.orders.some(o => (o as any).driverPrefOption1) ? " Option 1 (R25 base + fuel rate)" :
                               run.orders.some(o => (o as any).driverPrefOption2) ? " Option 2 (R30 base + fuel rate)" :
                               run.orders.some(o => (o as any).driverPrefOption3) ? " Option 3 (Batch)" : " Custom Car"}
                            </div>
                          ) : (
                            <span className="text-[9px] text-white/30 font-bold uppercase tracking-widest block mt-0.5">
                              🏍️ Motorcycle rate (R30 base)
                            </span>
                          )}
                        </div>
                      </div>

                      {/* Detailed Pricing Transparency Breakdown */}
                      <div className="bg-white/[0.02] border border-white/5 rounded-2xl p-4 mt-3 grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs font-semibold text-white/50">
                        <div className="space-y-1.5">
                          <span className="text-[9px] font-black uppercase text-white/30 tracking-widest block mb-1">Fee Breakdown</span>
                          <div className="flex justify-between">
                            <span>Base fee (First 3km):</span>
                            <span className="text-white/70 font-bold">{formatCurrency(run.basePayout)}</span>
                          </div>
                          {run.smallOrderDeduction > 0 && (
                            <div className="flex justify-between text-red-400/80">
                              <span>Small order deduction (&lt;R150):</span>
                              <span className="font-bold">-{formatCurrency(run.smallOrderDeduction)}</span>
                            </div>
                          )}
                          {run.smallOrderBonus !== undefined && run.smallOrderBonus > 0 && (
                            <div className="flex justify-between text-emerald-400/80">
                              <span>Small-Order Recovery Bonus:</span>
                              <span className="font-bold">+{formatCurrency(run.smallOrderBonus)}</span>
                            </div>
                          )}
                          {run.premiumBonus !== undefined && run.premiumBonus > 0 && (
                            <div className="flex justify-between text-emerald-400/80">
                              <span>Premium High-Volume Bonus:</span>
                              <span className="font-bold">+{formatCurrency(run.premiumBonus)}</span>
                            </div>
                          )}
                          <div className="flex justify-between">
                            <span>Extra distance payout:</span>
                            <span className="text-emerald-400/80 font-bold">+{formatCurrency(run.extraDistancePayout)}</span>
                          </div>
                        </div>
                        <div className="space-y-1.5 border-t sm:border-t-0 sm:border-l border-white/5 pt-3 sm:pt-0 sm:pl-4">
                          <span className="text-[9px] font-black uppercase text-white/30 tracking-widest block mb-1">Route & Paystack Share</span>
                          <div className="flex justify-between">
                            <span>Total OSM route:</span>
                            <span className="text-white/70 font-bold">{run.totalDistance} km</span>
                          </div>
                          {run.paystackFeeTotal > 0 && (
                            <>
                              <div className="flex justify-between text-amber-500/80">
                                <span>Total Paystack fee:</span>
                                <span className="font-bold">{formatCurrency(run.paystackFeeTotal)}</span>
                              </div>
                              <div className="flex justify-between text-emerald-400/80">
                                <span>Your share of fee:</span>
                                <span className="font-extrabold">R0.00 (Excluded)</span>
                              </div>
                            </>
                          )}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </motion.div>
        ) : viewMode === 'profile' ? (
          <motion.div
            initial={{ opacity: 0, y: 15 }}
            animate={{ opacity: 1, y: 0 }}
            className="space-y-8 animate-in duration-300 max-w-2xl mx-auto"
          >
            {/* Header */}
            <div>
              <h2 className="text-2xl font-black text-white uppercase italic tracking-tight">Banking & Profile Settings</h2>
              <p className="text-white/45 text-xs font-semibold uppercase tracking-wider mt-1">
                Keep your phone number and banking details updated so the owner can wire your payouts accurately.
              </p>
            </div>

            <form onSubmit={handleSaveProfile} className="bg-white/5 border border-white/10 rounded-[2rem] p-8 space-y-6">
              {saveSuccess && (
                <div className="bg-emerald-500/10 border border-emerald-500/20 text-emerald-400 p-4 rounded-xl flex items-center gap-3 text-sm font-bold animate-pulse">
                  <CheckCircle size={18} />
                  <span>Your details have been saved successfully! Owners can see this immediately.</span>
                </div>
              )}

              {/* Personal details / phone number */}
              <div className="space-y-4">
                <h3 className="text-xs font-black text-white uppercase tracking-wider border-b border-white/5 pb-2 flex items-center gap-2">
                  <User size={14} className="text-primary" /> Personal Information
                </h3>
                
                <div>
                  <label className="text-[10px] font-black uppercase tracking-widest text-white/40 block mb-2">
                    Phone Number (WhatsApp Preferred)
                  </label>
                  <input
                    type="tel"
                    required
                    placeholder="e.g. +27 82 123 4567"
                    value={phoneInput}
                    onChange={(e) => setPhoneInput(e.target.value)}
                    className="w-full bg-white/5 border border-white/10 rounded-xl px-4 py-3.5 text-sm text-white focus:outline-none focus:border-primary transition-colors font-semibold"
                  />
                  <p className="text-[9px] text-white/30 font-semibold mt-1.5 uppercase">
                    Used by restaurants and customers to contact you.
                  </p>
                </div>
              </div>

              {/* Vehicle & Delivery Preferences */}
              <div className="space-y-4 pt-4 border-t border-white/5">
                <h3 className="text-xs font-black text-white uppercase tracking-wider border-b border-white/5 pb-2 flex items-center gap-2">
                  <Truck size={14} className="text-primary" /> Vehicle & Delivery Preferences
                </h3>

                <div>
                  <label className="text-[10px] font-black uppercase tracking-widest text-white/40 block mb-3">
                    What type of vehicle do you use for deliveries?
                  </label>
                  <div className="grid grid-cols-2 gap-4">
                    <button
                      type="button"
                      onClick={() => handleVehicleTypeChange('motorcycle')}
                      className={`px-4 py-3.5 rounded-xl border font-bold text-xs uppercase tracking-wider flex items-center justify-center gap-2 transition-all cursor-pointer ${
                        vehicleType === 'motorcycle'
                          ? 'bg-primary/20 border-primary text-primary shadow-lg shadow-primary/5'
                          : 'bg-white/5 border-white/10 text-white/60 hover:text-white hover:bg-white/10'
                      }`}
                    >
                      🏍️ Motorcycle
                    </button>
                    <button
                      type="button"
                      onClick={() => handleVehicleTypeChange('car')}
                      className={`px-4 py-3.5 rounded-xl border font-bold text-xs uppercase tracking-wider flex items-center justify-center gap-2 transition-all cursor-pointer ${
                        vehicleType === 'car'
                          ? 'bg-primary/20 border-primary text-primary shadow-lg shadow-primary/5'
                          : 'bg-white/5 border-white/10 text-white/60 hover:text-white hover:bg-white/10'
                      }`}
                    >
                      🚗 Car
                    </button>
                  </div>
                </div>

                {vehicleType === 'car' && (
                  <div className="bg-white/5 border border-white/10 rounded-2xl p-5 space-y-4 mt-3 animate-fadeIn">
                    <div className="flex items-start gap-2.5">
                      <Info size={16} className="text-primary mt-0.5 shrink-0" />
                      <div>
                        <h4 className="text-xs font-bold text-white uppercase tracking-wider">Select Delivery Preference Options</h4>
                        <p className="text-[10px] text-white/50 font-medium mt-0.5">Choose your delivery type preference below. Toggling certain options automatically configures dependent selections as required.</p>
                      </div>
                    </div>

                    <div className="space-y-3.5 pt-2">
                      {/* Option 1 */}
                      <label className="flex items-start gap-3 p-3 bg-white/5 rounded-xl border border-white/5 hover:bg-white/10 transition-colors cursor-pointer">
                        <input
                          type="checkbox"
                          checked={prefOption1}
                          onChange={(e) => handleToggleOption1(e.target.checked)}
                          className="w-4 h-4 rounded border-white/10 text-primary focus:ring-primary focus:ring-offset-0 accent-primary mt-0.5"
                        />
                        <div className="text-xs">
                          <span className="font-extrabold text-white block uppercase tracking-wide text-[10px] text-primary">Option 1 (Receive All Delivery Types)</span>
                          <span className="text-white/70 font-semibold mt-1 block leading-normal">
                            I am fine with delivering the small order packages which have a <span className="text-primary font-bold">R25 base fee</span> + km rates, and eligible for <span className="text-emerald-400 font-bold">R5.00 Small-Order Recovery Bonus</span> or <span className="text-emerald-400 font-bold">R5.00 Premium High-Volume Bonus</span> (when any single order in the batch is R242.00 or more).
                          </span>
                        </div>
                      </label>

                      {/* Option 2 */}
                      <label className="flex items-start gap-3 p-3 bg-white/5 rounded-xl border border-white/5 hover:bg-white/10 transition-colors cursor-pointer">
                        <input
                          type="checkbox"
                          checked={prefOption2}
                          onChange={(e) => handleToggleOption2(e.target.checked)}
                          className="w-4 h-4 rounded border-white/10 text-primary focus:ring-primary focus:ring-offset-0 accent-primary mt-0.5"
                        />
                        <div className="text-xs">
                          <span className="font-extrabold text-white block uppercase tracking-wide text-[10px] text-primary">Option 2 (Normal Delivery Packages)</span>
                          <span className="text-white/70 font-semibold mt-1 block leading-normal">
                            I am fine with delivering the normal order packages which have a <span className="text-primary font-bold">R30 base fee</span> + km rates to cover my fuel.
                          </span>
                          <span className="text-white/40 text-[9px] font-medium block mt-1">
                            * Note: Only eligible for single orders with subtotal 150+ or batched orders where the orders R150.
                          </span>
                        </div>
                      </label>

                      {/* Option 3 */}
                      <label className="flex items-start gap-3 p-3 bg-white/5 rounded-xl border border-white/5 hover:bg-white/10 transition-colors cursor-pointer">
                        <input
                          type="checkbox"
                          checked={prefOption3}
                          onChange={(e) => handleToggleOption3(e.target.checked)}
                          className="w-4 h-4 rounded border-white/10 text-primary focus:ring-primary focus:ring-offset-0 accent-primary mt-0.5"
                        />
                        <div className="text-xs">
                          <span className="font-extrabold text-white block uppercase tracking-wide text-[10px] text-primary">Option 3 (Batch Deliveries Only)</span>
                          <span className="text-white/70 font-semibold mt-1 block leading-normal">
                            I only prefer batch deliveries that pay a <span className="text-primary font-bold">R30 base fee + R15 per additional batch order</span> + km rates to cover my fuel and heading to the same direction.
                          </span>
                          <span className="text-white/40 text-[9px] font-medium block mt-1">
                            * Note: The drop-off (customer destination) locations of the orders within the batch must be at least a OSM 2.5 km or less away from each other to prevent overlapping drops.
                          </span>
                        </div>
                      </label>
                    </div>
                  </div>
                )}
              </div>

              {/* Banking Details */}
              <div className="space-y-4 pt-4">
                <h3 className="text-xs font-black text-white uppercase tracking-wider border-b border-white/5 pb-2 flex items-center gap-2">
                  <Landmark size={14} className="text-primary" /> Payout Banking Details
                </h3>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="text-[10px] font-black uppercase tracking-widest text-white/40 block mb-2">
                      Bank Name
                    </label>
                    <input
                      type="text"
                      required
                      placeholder="e.g. Standard Bank, FNB"
                      value={bankNameInput}
                      onChange={(e) => setBankNameInput(e.target.value)}
                      className="w-full bg-white/5 border border-white/10 rounded-xl px-4 py-3.5 text-sm text-white focus:outline-none focus:border-primary transition-colors font-semibold"
                    />
                  </div>

                  <div>
                    <label className="text-[10px] font-black uppercase tracking-widest text-white/40 block mb-2">
                      Account Holder Name
                    </label>
                    <input
                      type="text"
                      required
                      placeholder="e.g. John Doe"
                      value={accountHolderInput}
                      onChange={(e) => setAccountHolderInput(e.target.value)}
                      className="w-full bg-white/5 border border-white/10 rounded-xl px-4 py-3.5 text-sm text-white focus:outline-none focus:border-primary transition-colors font-semibold"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="text-[10px] font-black uppercase tracking-widest text-white/40 block mb-2">
                      Account Number
                    </label>
                    <input
                      type="text"
                      required
                      placeholder="e.g. 123456789"
                      value={accountNumberInput}
                      onChange={(e) => setAccountNumberInput(e.target.value)}
                      className="w-full bg-white/5 border border-white/10 rounded-xl px-4 py-3.5 text-sm text-white focus:outline-none focus:border-primary transition-colors font-semibold"
                    />
                  </div>

                  <div>
                    <label className="text-[10px] font-black uppercase tracking-widest text-white/40 block mb-2">
                      Branch Code (Optional)
                    </label>
                    <input
                      type="text"
                      placeholder="e.g. 250655"
                      value={branchCodeInput}
                      onChange={(e) => setBranchCodeInput(e.target.value)}
                      className="w-full bg-white/5 border border-white/10 rounded-xl px-4 py-3.5 text-sm text-white focus:outline-none focus:border-primary transition-colors font-semibold"
                    />
                  </div>
                </div>
              </div>

              {/* Submit button */}
              <div className="pt-4 border-t border-white/5">
                <button
                  type="submit"
                  disabled={isSavingProfile}
                  className="w-full bg-primary disabled:opacity-50 text-white rounded-xl py-4 font-black text-xs uppercase tracking-widest hover:opacity-95 transition-all flex items-center justify-center gap-2 shadow-lg shadow-primary/20"
                >
                  {isSavingProfile ? (
                    <>
                      <RefreshCw className="animate-spin" size={14} />
                      Saving details...
                    </>
                  ) : (
                    <>
                      Save Details
                    </>
                  )}
                </button>
              </div>
            </form>
          </motion.div>
        ) : (
          <>
            {trackingActive && isOnline && (
              <div className="mb-8 bg-white/5 border border-white/10 rounded-[2rem] p-6 overflow-hidden">
                <div className="flex items-center justify-between mb-4">
                  <div className="flex items-center gap-2 text-primary">
                    <div className="w-2 h-2 bg-primary rounded-full animate-ping" />
                    <span className="text-xs font-bold uppercase tracking-widest">Live GPS Broadcast</span>
                  </div>
                  <div className="flex items-center gap-2">
                     <div className="px-2 py-0.5 bg-emerald-500/20 border border-emerald-500/30 text-emerald-400 text-[9px] font-black uppercase rounded-md flex items-center gap-1">
                        <CheckCircle size={10} /> Background Active
                     </div>
                     <span className="text-[10px] text-white/40 font-bold uppercase">Admins tracking</span>
                  </div>
                </div>
                <div className="h-40 bg-white/5 rounded-lg flex items-center justify-center relative border border-white/15">
                  <div className="absolute inset-0 opacity-10 bg-[radial-gradient(#ffffff_1px,transparent_1px)] [background-size:24px_24px]"></div>
                  <div className="z-10 flex flex-col items-center gap-2">
                    <div className="p-3 bg-[#111] border border-white/10 rounded-full shadow-md text-primary">
                      <Navigation size={24} className="transform rotate-45" />
                    </div>
                    <span className="text-[11px] font-bold text-white/85">
                      {currentPos && typeof currentPos[0] === 'number' && typeof currentPos[1] === 'number' ? `${currentPos[0].toFixed(4)}, ${currentPos[1].toFixed(4)}` : 'Broadcasting Coordinates...'}
                    </span>
                  </div>
                </div>
              </div>
            )}

            {pickUpPoints.length > 0 && (
              <div className="mb-10 animate-in fade-in slide-in-from-top-4 duration-500">
                <div className="flex items-center gap-2 mb-4">
                  <div className="p-2 bg-primary text-white rounded-lg shadow-sm">
                    <Store size={18} />
                  </div>
                  <div>
                    <h2 className="text-lg font-black text-white uppercase tracking-tight italic">Restaurant Pickups</h2>
                    <p className="text-[10px] text-white/40 font-bold uppercase tracking-widest">Collect these orders first</p>
                  </div>
                  <div className="h-px flex-1 bg-white/10 ml-2" />
                  <span className="text-[10px] font-black text-white bg-primary px-2.5 py-0.5 rounded-full">
                    {pickUpPoints.length} LOCATION{pickUpPoints.length > 1 ? 'S' : ''}
                  </span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                  {pickUpPoints.map((point) => (
                    <div key={point.id} className="bg-white/5 border border-white/10 p-5 rounded-[2rem] hover:border-white/20 transition-all flex flex-col justify-between text-white">
                      <div>
                        <div className="flex justify-between items-start mb-3">
                          <h3 className="font-extrabold text-white leading-tight">{point.name}</h3>
                          <div className="flex flex-col items-end gap-1">
                            <span className="bg-primary/20 text-primary px-2 py-0.5 rounded text-[9px] font-black uppercase border border-primary/30">
                              {point.orderCount} Total
                            </span>
                            {point.readyCount > 0 && (
                              <span className="bg-green-500/20 text-green-400 px-2 py-0.5 rounded text-[9px] font-black uppercase border border-green-500/30">
                                {point.readyCount} Ready
                              </span>
                            )}
                          </div>
                        </div>
                        <div className="flex items-start gap-2 text-white/60 mb-4">
                          <MapPin size={14} className="mt-0.5 shrink-0 text-primary" />
                          <p className="text-[11px] font-medium leading-relaxed">{point.address}</p>
                        </div>

                        <div className="space-y-2 mb-4">
                          {point.orders.map(order => (
                            <div key={order.id} id={`driver-pickup-order-card-${order.id}`} className="p-2 bg-white/5 border border-white/10 rounded-lg flex items-center justify-between">
                              <div className="min-w-0">
                                 <p id={`driver-pickup-cust-${order.id}`} className="text-[10px] font-bold text-white/80 truncate">#{order.id.slice(-6).toUpperCase()} - {order.customerName}</p>
                                 <p className="text-[8px] text-primary uppercase font-black">{order.status.replace(/_/g, ' ')}</p>
                              </div>
                              {order.status === 'ready_for_collection' && (
                                <button
                                  onClick={() => handleMarkAsPickedUp(order.id)}
                                  className="px-2.5 py-1 bg-primary text-white text-[8px] font-black uppercase rounded hover:opacity-90 transition-colors shadow-sm"
                                >
                                  Pick Up
                                </button>
                              )}
                            </div>
                          ))}
                        </div>
                      </div>
                      <div className="grid grid-cols-2 gap-2 mt-2">
                        <button
                          onClick={() => {
                            if (point.lat && point.lng) {
                              handleFetchAndShowOsrmRoute(point.lat, point.lng, point.name, point.id);
                            } else {
                              alert("Store GPS coordinates missing for OSRM route calculation.");
                            }
                          }}
                          className="py-2.5 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl text-[10px] font-black uppercase tracking-wider transition-all flex items-center justify-center gap-1.5 shadow-md shadow-emerald-600/20"
                        >
                          <Navigation size={12} />
                          OSRM Route
                        </button>
                        <button
                          onClick={() => {
                            if (point.lat && point.lng) {
                               handleOpenSingleDestination(point.lat, point.lng);
                            } else {
                               window.open(`https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(point.address)}&travelmode=driving`, '_blank');
                            }
                          }}
                          className="py-2.5 bg-white/10 hover:bg-white/20 text-white rounded-xl text-[10px] font-bold uppercase tracking-wider transition-all flex items-center justify-center gap-1.5 border border-white/10"
                        >
                          <ExternalLink size={12} />
                          Google Maps
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="my-12 flex items-center gap-4">
              <div className="h-px flex-1 bg-gradient-to-r from-transparent to-white/10" />
              <div className="px-4 py-1.5 bg-white/5 border border-white/10 rounded-full text-[10px] font-black text-white/40 uppercase tracking-[0.2em]">
                Delivery Logistics
              </div>
              <div className="h-px flex-1 bg-gradient-to-l from-transparent to-white/10" />
            </div>

            {activeDeliveries.length === 0 ? (
              <div className="text-center py-20 bg-white/5 border border-dashed border-white/10 rounded-[2rem] mb-10">
                <div className="w-20 h-20 bg-white/5 border border-white/10 rounded-full flex items-center justify-center mx-auto mb-6">
                  <CheckCircle size={40} className="text-white/20 animate-pulse" />
                </div>
                <h2 className="text-xl font-bold text-white mb-2 uppercase italic tracking-tight">No active orders to deliver!</h2>
                <p className="text-white/40 text-sm max-w-xs mx-auto">Either you've cleared your route, or you need to pick up items from restaurants first.</p>
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-6">
                <div className="flex items-center gap-2 mb-2">
                  <div className="p-2 bg-secondary text-white rounded-lg shadow-sm">
                    <Truck size={18} />
                  </div>
                  <div>
                    <h2 className="text-lg font-black text-white uppercase tracking-tight italic">Active Deliveries</h2>
                    <p className="text-[10px] text-white/40 font-bold uppercase tracking-widest">Orders currently in your vehicle</p>
                  </div>
                  <div className="h-px flex-1 bg-white/10 ml-2" />
                  <span className="text-[10px] font-black text-white bg-secondary px-2.5 py-0.5 rounded-full">
                    {activeDeliveries.length} PARCEL{activeDeliveries.length > 1 ? 'S' : ''}
                  </span>
                </div>
                <AnimatePresence>
                  {optimizedOrders.map((order) => (
                    <motion.div
                      layout
                      initial={{ opacity: 0, x: -20 }}
                      animate={{ opacity: 1, x: 0 }}
                      exit={{ opacity: 0, scale: 0.95 }}
                      key={order.id}
                      className="bg-white/5 border border-white/10 rounded-[2rem] p-6 flex flex-col md:flex-row gap-6 items-start md:items-center text-white"
                    >
                      <div className="flex-1 space-y-4">
                        <div className="flex items-center justify-between">
                          <div>
                            <span id={`driver-order-no-${order.id}`} className="text-xs font-black text-primary uppercase tracking-wider mb-1 block">
                              Order #{order.id.slice(-6).toUpperCase()}
                            </span>
                            <h3 id={`driver-cust-name-${order.id}`} className="text-xl font-black text-white uppercase italic">{order.customerName}</h3>
                          </div>
                          <span id={`driver-postal-code-${order.id}`} className="bg-white/10 border border-white/15 px-3 py-1 rounded-full text-[11px] font-bold text-white uppercase">
                            {order.location.postalCode}
                          </span>
                        </div>
                        
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                          <div className="flex items-start gap-3 text-white/60">
                            <MapPin className="mt-1 flex-shrink-0 text-primary" size={16} />
                            <span className="text-xs font-medium">{order.location.address}</span>
                          </div>
                          <div className="flex items-center gap-3 text-white/60">
                            <Phone size={16} className="text-primary" />
                            <span className="text-xs font-medium">{order.customerPhone}</span>
                          </div>
                        </div>

                        {(order.specialInstructions || order.allergiesAndSpecialRequests) && (
                          <div className="bg-amber-500/10 border border-amber-500/30 p-2.5 rounded-xl flex items-center gap-2 text-amber-300 text-xs font-bold my-1">
                            <AlertCircle size={15} className="text-amber-400 shrink-0" />
                            <span>Special Request / Allergy: {order.specialInstructions || order.allergiesAndSpecialRequests}</span>
                          </div>
                        )}

                        <div className="flex flex-wrap gap-4 pt-2">
                          {order.items.map((item, idx) => (
                            <div key={idx} className="flex items-center gap-2">
                               <span className="text-xs font-bold text-primary bg-primary/15 border border-primary/20 px-2 py-0.5 rounded-md">{item.name} (x{item.quantity})</span>
                            </div>
                          ))}
                        </div>

                        {/* Cash on Delivery (COD) Collection & Restaurant Handover Panel for Driver */}
                        {(order.paymentMethod === 'cod' || order.isCod) && (
                          <div className="bg-emerald-500/10 border border-emerald-500/30 p-4 rounded-2xl space-y-3 my-3">
                            <div className="flex items-center justify-between border-b border-emerald-500/20 pb-2">
                              <div className="flex items-center gap-2">
                                <Banknote className="text-emerald-400" size={20} />
                                <span className="text-xs font-black uppercase text-emerald-300 tracking-wider">
                                  Cash on Delivery Order
                                </span>
                              </div>
                              <span className="text-sm font-black text-emerald-300 font-mono">
                                Collect R{order.totalAmount.toFixed(2)}
                              </span>
                            </div>

                            {/* Fleet Driver Financial Breakdown */}
                            <div className="grid grid-cols-2 gap-2 text-xs bg-black/40 p-3 rounded-xl border border-white/5">
                              <div>
                                <span className="text-[9px] font-black uppercase text-white/40 tracking-widest block">Driver Pay Kept</span>
                                <span className="text-sm font-black text-amber-400 font-mono">
                                  R{(order.driverPayShare ?? (order.deliveryFee + (order.tipAmount || 0))).toFixed(2)}
                                </span>
                                <span className="text-[8px] text-white/40 block mt-0.5">Delivery fee + tips</span>
                              </div>

                              <div>
                                <span className="text-[9px] font-black uppercase text-white/40 tracking-widest block">Hand Over To Store</span>
                                <span className="text-sm font-black text-emerald-400 font-mono">
                                  R{(order.restaurantCashCollectShare ?? (order.totalAmount - (order.deliveryFee + (order.tipAmount || 0)))).toFixed(2)}
                                </span>
                                <span className="text-[8px] text-white/40 block mt-0.5">Turn in to restaurant</span>
                              </div>
                            </div>

                            {/* Restaurant Handover PIN Verification */}
                            <div className="pt-2">
                              {order.cashHandedOver ? (
                                <div className="p-3 bg-emerald-500/20 border border-emerald-500/40 rounded-xl text-center flex items-center justify-center gap-2 text-emerald-300 text-xs font-black uppercase tracking-wider">
                                  <CheckCircle size={16} />
                                  <span>✓ Cash Handover Confirmed with Restaurant</span>
                                </div>
                              ) : (
                                <div className="bg-black/30 p-3 rounded-xl border border-white/10 space-y-2">
                                  <div className="flex justify-between items-center text-xs">
                                    <span className="font-bold text-white flex items-center gap-1.5">
                                      <Key size={14} className="text-amber-400" /> Enter Restaurant Handover PIN
                                    </span>
                                    <span className="text-[9px] text-white/50">Ask store staff for 4-digit PIN</span>
                                  </div>
                                  <div className="flex gap-2">
                                    <input
                                      type="text"
                                      pattern="[0-9]*"
                                      maxLength={4}
                                      value={codHandoverPins[order.id] || ''}
                                      onChange={e => setCodHandoverPins(prev => ({ ...prev, [order.id]: e.target.value.replace(/\D/g, '') }))}
                                      placeholder="e.g. 4829"
                                      className="w-28 px-3 py-2 bg-black border border-white/20 rounded-xl text-center font-mono font-black text-sm text-amber-300 outline-none focus:border-amber-400"
                                    />
                                    <button
                                      type="button"
                                      onClick={() => handleConfirmCashHandover(order)}
                                      disabled={verifyingCodOrderId === order.id}
                                      className="flex-1 px-4 py-2 bg-amber-500 hover:bg-amber-400 text-stone-950 font-black text-xs uppercase rounded-xl transition-all cursor-pointer flex items-center justify-center gap-1.5"
                                    >
                                      {verifyingCodOrderId === order.id ? <Loader2 size={14} className="animate-spin" /> : 'Confirm Handover'}
                                    </button>
                                  </div>
                                </div>
                              )}
                            </div>
                          </div>
                        )}
                      </div>

                      <div className="flex flex-row md:flex-col gap-3 w-full md:w-auto">
                        <div className="grid grid-cols-2 gap-2 flex-1 md:w-56">
                          {/* "I'm Here" Customer Notification Button */}
                          <div className="col-span-2">
                            <button
                              onClick={() => handleDriverArrived(order)}
                              disabled={arrivedNotifyingIds.includes(order.id)}
                              className={`w-full py-3 px-3 rounded-xl font-black text-xs uppercase tracking-wider transition-all flex items-center justify-center gap-2 shadow-lg cursor-pointer ${
                                order.driverArrivedAt
                                  ? 'bg-emerald-600 hover:bg-emerald-500 text-white shadow-emerald-950/40 border border-emerald-400/30'
                                  : 'bg-gradient-to-r from-amber-500 via-[#f58220] to-amber-600 hover:brightness-110 text-white shadow-[#f58220]/30 animate-pulse'
                              }`}
                            >
                              {arrivedNotifyingIds.includes(order.id) ? (
                                <>
                                  <Loader2 size={16} className="animate-spin text-white" />
                                  <span>Sending Alert...</span>
                                </>
                              ) : order.driverArrivedAt ? (
                                <>
                                  <CheckCircle2 size={16} className="text-white shrink-0" />
                                  <span>
                                    {order.driverArrivedCount && order.driverArrivedCount > 1 
                                      ? `Arrived (${order.driverArrivedCount}x Sent)` 
                                      : 'Outside • Notified'}
                                  </span>
                                </>
                              ) : (
                                <>
                                  <BellRing size={16} className="text-white shrink-0" />
                                  <span>📍 I'M HERE (Notify Phone)</span>
                                </>
                              )}
                            </button>
                            {order.driverArrivedAt && (
                              <div className="flex items-center justify-between mt-1 px-1 text-[10px] text-white/50">
                                <span className="font-semibold text-emerald-400">✓ Customer alerted outside</span>
                                <button
                                  onClick={() => handleDriverArrived(order)}
                                  disabled={arrivedNotifyingIds.includes(order.id)}
                                  className="text-primary hover:underline font-bold cursor-pointer"
                                >
                                  Ping Again
                                </button>
                              </div>
                            )}
                          </div>

                          <button
                            onClick={() => handleOpenSingleDestination(order.location.lat, order.location.lng)}
                            className="flex items-center justify-center gap-1.5 py-2.5 bg-white/5 border border-white/10 text-white rounded-xl font-bold text-[11px] hover:bg-white/10 transition-all cursor-pointer"
                            title="Open in Google Maps"
                          >
                            <img src="https://www.google.com/s2/favicons?domain=maps.google.com&sz=32" className="w-3.5 h-3.5" alt="" />
                            Maps
                          </button>
                          <button
                            onClick={() => sendArrivalWhatsApp(order.customerPhone, order.customerName, order.id, order.deliveryPin)}
                            className="flex items-center justify-center gap-1.5 py-2.5 bg-[#25D366] text-white rounded-xl font-bold text-[11px] hover:opacity-90 transition-all shadow-sm cursor-pointer"
                            title="WhatsApp Arrival Alert"
                          >
                            <MessageSquare size={15} />
                            WhatsApp
                          </button>
                          <button
                            onClick={() => callCustomer(order.customerPhone)}
                            className="col-span-2 flex items-center justify-center gap-2 py-2.5 bg-white/10 hover:bg-white/15 border border-white/10 text-white rounded-xl font-bold text-xs transition-all cursor-pointer"
                            title="Direct Call"
                          >
                            <Phone size={15} className="text-primary" />
                            Call Customer
                          </button>
                        </div>
                        <button
                          onClick={() => setConfirmingOrderId(order.id)}
                          className="flex-1 md:w-56 bg-primary/10 hover:bg-primary/20 border-2 border-primary/40 text-primary hover:text-white rounded-xl py-3.5 text-xs font-black uppercase tracking-wider flex items-center justify-center gap-2 transition-all cursor-pointer shadow-md"
                        >
                          <CheckCircle size={18} className="text-primary" />
                          Confirm PIN & Deliver
                        </button>
                      </div>
                    </motion.div>
                  ))}
                </AnimatePresence>
              </div>
            )}
          </>
        )}
      </div>

      <AnimatePresence>
        {confirmingOrderId && (
          <div className="fixed inset-0 z-[2000] flex items-center justify-center p-4 bg-black/80 backdrop-blur-md">
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 20 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 20 }}
              className="max-w-sm w-full bg-[#141414] border border-white/10 rounded-3xl p-8 shadow-2xl text-white animate-in"
            >
              <div className="w-16 h-16 bg-primary/20 border border-primary/30 text-primary rounded-full flex items-center justify-center mx-auto mb-6">
                <CheckCircle size={32} />
              </div>
              <h3 className="text-xl font-black text-white text-center mb-2 uppercase italic">Confirm Delivery</h3>
              <p className="text-white/40 text-center text-xs mb-6 font-bold uppercase tracking-wider">
                Please enter the customer's <span className="font-bold text-white">4-digit Delivery PIN</span> to confirm and record this delivery.
              </p>
              
              <input
                type="text"
                pattern="[0-9]*"
                maxLength={4}
                value={confirmInput}
                onChange={(e) => setConfirmInput(e.target.value.replace(/\D/g, ''))}
                placeholder="e.g. 1234"
                className="w-full px-4 py-3 bg-[#0c0c0c] border border-white/10 rounded-xl text-center font-mono text-2xl tracking-widest font-black text-white focus:border-primary outline-none focus:ring-2 focus:ring-primary/20 mb-6"
              />

              <div className="flex gap-3">
                <button
                  onClick={() => {
                    setConfirmingOrderId(null);
                    setConfirmInput('');
                  }}
                  className="flex-1 py-3 text-xs font-bold text-white/40 hover:text-white uppercase tracking-wider transition-colors"
                >
                  Cancel
                </button>
                <button
                  onClick={handleConfirmDelivery}
                  disabled={confirmInput.trim().length !== 4}
                  className="flex-1 py-3 bg-primary text-white rounded-xl font-black text-xs uppercase tracking-widest hover:opacity-90 disabled:opacity-50 transition-all"
                >
                  Complete Order
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {showInHouseLoginModal && (
          <div className="fixed inset-0 z-[2000] flex items-center justify-center p-4 bg-black/80 backdrop-blur-md">
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 20 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 20 }}
              className="max-w-md w-full bg-[#141414] border border-white/10 rounded-3xl p-8 shadow-2xl text-white relative"
            >
              <button
                type="button"
                onClick={() => setShowInHouseLoginModal(false)}
                className="absolute top-4 right-4 p-2 text-white/40 hover:text-white rounded-full hover:bg-white/10 cursor-pointer"
              >
                <X size={18} />
              </button>

              <div className="w-14 h-14 bg-amber-500/20 border border-amber-500/30 text-amber-400 rounded-2xl flex items-center justify-center mx-auto mb-4">
                <Bike size={28} />
              </div>

              <h3 className="text-xl font-black text-white text-center mb-1 uppercase italic tracking-tight">
                In-House Driver Sign In
              </h3>
              <p className="text-white/50 text-center text-xs mb-6 font-medium">
                Enter your assigned email address and access code provided by your restaurant manager.
              </p>

              <form onSubmit={handleInHouseLogin} className="space-y-4">
                <div>
                  <label className="block text-[10px] font-black uppercase text-white/40 tracking-widest mb-1">
                    Driver Email
                  </label>
                  <input
                    type="email"
                    required
                    placeholder="e.g. driver@spot.co.za"
                    value={inHouseLoginEmail}
                    onChange={(e) => setInHouseLoginEmail(e.target.value)}
                    className="w-full bg-white/5 border border-white/10 rounded-xl px-4 py-3 text-xs text-white placeholder-white/20 focus:outline-none focus:border-amber-400 font-medium"
                  />
                </div>

                <div>
                  <label className="block text-[10px] font-black uppercase text-white/40 tracking-widest mb-1">
                    Access Code
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. 582104"
                    value={inHouseLoginCode}
                    onChange={(e) => setInHouseLoginCode(e.target.value)}
                    className="w-full bg-white/5 border border-white/10 rounded-xl px-4 py-3 font-mono text-center text-lg tracking-widest font-black text-amber-300 focus:outline-none focus:border-amber-400"
                  />
                </div>

                {inHouseLoginError && (
                  <div className="p-3 bg-red-500/10 border border-red-500/20 rounded-xl text-red-400 text-xs font-bold flex items-center gap-2">
                    <Info size={14} />
                    <span>{inHouseLoginError}</span>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={isLoggingInInHouse}
                  className="w-full py-3.5 bg-amber-500 hover:bg-amber-400 text-stone-950 rounded-xl font-black text-xs uppercase tracking-wider transition-all flex items-center justify-center gap-2 shadow-lg shadow-amber-500/20 cursor-pointer"
                >
                  {isLoggingInInHouse ? <Loader2 size={16} className="animate-spin" /> : <Key size={16} />}
                  Log In to Restaurant Driver Portal
                </button>
              </form>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
}

```

## `website/src/components/Order.tsx`

```tsx
import React, { useState, useEffect, useMemo, memo, useRef } from 'react';
import { useAuth, handleFirestoreError, OperationType, isSystemOwnerEmail } from '../firebase';
import { db } from '../firebase';
import { collection, addDoc, setDoc, serverTimestamp, query, orderBy, onSnapshot, doc, updateDoc, where, getDoc, getDocs, arrayUnion } from 'firebase/firestore';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { FOOD_PRODUCTS } from '../constants';
import { formatCurrency, isRestaurantOpen, cn, getDistance, getSaleInfo } from '../lib/utils';
import { ShoppingCart, Check, CreditCard, Banknote, Loader2, AlertCircle, Landmark, LogIn, UserPlus, UserCheck, ChevronDown, ChevronUp, Package, Lock, ArrowRight, ShieldCheck, Utensils, ArrowLeft, Plus, Minus, Trash2, Store, ShoppingBag, StoreIcon, Search, Coins, Sparkles, Gift, Wallet, X, Info, Star, MapPin, Sliders, ArrowDown, ArrowUp, Navigation, Compass, RefreshCw, CheckCircle2, Tag, Flame, Clock, Zap, Heart, Bell, Globe } from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { FoodProduct, BusinessSettings, Restaurant, CartItem, CuisineOption, type Order as IOrder, MenuAddOnGroup, MenuExtraGroup } from '../types';
import { sendOrderReceipt } from '../services/emailService';
import { usePaystackPayment } from 'react-paystack';
import { useCart } from '../context/CartContext';
import { useParentalControl, isProductAdultOnly } from '../context/ParentalControlContext';
import { 
  getMapTileConfig, 
  DEFAULT_OPERATIONAL_LOCATION, 
  getCurrentDeviceLocation,
  reverseGeocodeFast,
  formatDisplayAddress,
  cleanAreaAddress,
  getAreaNameFromCoords,
  searchSouthAfricanPlaces,
  parseSouthAfricanAddress,
  getActiveStreetAnchor,
  setActiveStreetAnchor,
  clearActiveStreetAnchor,
  isNativeWebView,
  isValidCoordinates,
  type StructuredAddressDetails,
  type PlaceSearchResult
} from '../utils/mapConfig';
import { determineWelcomeCredits } from '../utils/fingerprint';
import { getEffectiveVisibilityCommission, getServiceFeeForRestaurant, isIndependentWithInHouseDrivers } from '../utils/restaurantUtils';
import { MapContainer, TileLayer, Marker, useMap, useMapEvents } from 'react-leaflet';
import { SignedStoreMarkers } from './StoreMapMarkers';
import { VisaLogo, MastercardLogo, PaystackLogo, PciDssBadge } from './PaymentLogos';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';

// Fix for default marker icons in Leaflet when used with build tools
delete (L.Icon.Default.prototype as any)._getIconUrl;
L.Icon.Default.mergeOptions({
  iconRetinaUrl: 'https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon-2x.png',
  iconUrl: 'https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon.png',
  shadowUrl: 'https://unpkg.com/leaflet@1.9.4/dist/images/marker-shadow.png',
});

function RecenterOrderMap({ lat, lng }: { lat: number; lng: number }) {
  const map = useMap();
  useEffect(() => {
    if (typeof lat === 'number' && typeof lng === 'number' && !isNaN(lat) && !isNaN(lng) && lat !== 0 && lng !== 0) {
      map.setView([lat, lng]);
      map.invalidateSize();
    }
  }, [lat, lng, map]);
  return null;
}

function OrderMapClickHandler({ onSelectLocation }: { onSelectLocation: (lat: number, lng: number) => void }) {
  const map = useMapEvents({
    click(e) {
      onSelectLocation(e.latlng.lat, e.latlng.lng);
    },
  });

  useEffect(() => {
    map.invalidateSize();
  }, [map]);

  return null;
}

const DEFAULT_CUISINES: CuisineOption[] = [
  { id: 'burgers', name: 'Burgers & Grills', emoji: '🍔', keywords: ['burger', 'grill', 'ribs', 'steak', 'meat', 'bbq', 'chicken', 'flame', 't-bone', 'beef', 'patty'] },
  { id: 'pizza', name: 'Pizza & Pasta', emoji: '🍕', keywords: ['pizza', 'pasta', 'italian', 'flatbread', 'cheese', 'mozzarella', 'macaroni'] },
  { id: 'traditional', name: 'Local & Grill', emoji: '🍛', keywords: ['traditional', 'local', 'african', 'shisanyama', 'mogodu', 'stew', 'pap', 'curry', 'chakalaka', 'worst', 'wors'] },
  { id: 'snacks', name: 'Desserts & Sides', emoji: '🍰', keywords: ['snack', 'wings', 'dessert', 'sweet', 'fry', 'chips', 'waffle', 'ice cream', 'cake', 'side', 'extra', 'sauce', 'onion', 'appetizer', 'starter'] },
  { id: 'drinks', name: 'Chilled Drinks', emoji: '🥤', keywords: ['drink', 'beverage', 'soda', 'milkshake', 'juice', 'beer', 'coke', 'fanta', 'water', 'appletiser', 'sprite', 'creme soda'] }
];

async function notifyRestaurantOfNewOrder(orderId: string, idToken: string) {
  try {
    const response = await fetch('/api/notify-restaurant-new-order', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify({ orderId }),
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok || !result.success) {
      console.error('[Order Push] Restaurant notification was not accepted:', response.status, result);
      return false;
    }
    console.log('[Order Push] Restaurant notification accepted by Expo:', result.acceptedCount);
    return true;
  } catch (error) {
    console.error('[Order Push] Could not request restaurant notification:', error);
    return false;
  }
}

function ProductPriceBadge({ product, size = 'sm' }: { product: FoodProduct; size?: 'sm' | 'lg' }) {
  const saleInfo = getSaleInfo(product);
  if (!saleInfo.isOnSale) {
    return (
      <span className={cn(
        "text-primary font-black font-mono shrink-0",
        size === 'lg' ? "text-lg" : "text-sm"
      )}>
        {formatCurrency(product.price)}
      </span>
    );
  }

  return (
    <div className="text-right shrink-0">
      <div className="flex items-center gap-1.5 justify-end">
        <span className={cn(
          "line-through text-white/40 font-mono",
          size === 'lg' ? "text-sm" : "text-[11px]"
        )}>
          {formatCurrency(saleInfo.originalPrice)}
        </span>
        <span className={cn(
          "text-amber-400 font-black font-mono",
          size === 'lg' ? "text-xl" : "text-sm"
        )}>
          {formatCurrency(saleInfo.effectivePrice)}
        </span>
      </div>
      <div className="text-[9px] font-extrabold text-emerald-400 uppercase tracking-tight">
        Save {formatCurrency(saleInfo.savings)}
      </div>
    </div>
  );
}

function ProductSaleBanner({ product }: { product: FoodProduct }) {
  const saleInfo = getSaleInfo(product);
  if (!saleInfo.isOnSale) return null;

  return (
    <div className="mt-2 mb-1 flex flex-wrap items-center gap-2">
      <span className="text-[9px] font-black uppercase text-amber-300 bg-amber-500/20 border border-amber-500/30 px-2 py-0.5 rounded-md flex items-center gap-1 shadow-sm">
        <Flame size={10} className="text-amber-400 animate-pulse" />
        SALE • Save {formatCurrency(saleInfo.savings)}
      </span>
      <span className="text-[9px] font-bold text-amber-200/90 bg-stone-900/80 px-2 py-0.5 rounded-md border border-white/10 font-mono">
        ⏰ {saleInfo.timeRemainingText}
      </span>
    </div>
  );
}

export default function Order() {
  const { user, profile, loading: authLoading } = useAuth();
  const { cart, addToCart, removeFromCart, updateQuantity, clearCart, cartTotal } = useCart();
  const { isAdultLocked } = useParentalControl();
  const [searchParams] = useSearchParams();
  const productIdParam = searchParams.get('productId');
  const restaurantIdParam = searchParams.get('restaurantId');
  
  const [view, setView] = useState<'restaurants' | 'menu' | 'cart'>(searchParams.get('restaurantId') ? 'menu' : 'restaurants');
  const [showTutorialModal, setShowTutorialModal] = useState(false);
  const [dontShowAgain, setDontShowAgain] = useState(false);

  useEffect(() => {
    const dontShow = localStorage.getItem('crave_benefits_dont_show_again') === 'true';
    if (dontShow) {
      setDontShowAgain(true);
    }
  }, []);

  const handleCloseTutorial = () => {
    if (dontShowAgain) {
      localStorage.setItem('crave_benefits_dont_show_again', 'true');
    } else {
      localStorage.removeItem('crave_benefits_dont_show_again');
    }
    setShowTutorialModal(false);
  };

  const [products, setProducts] = useState<FoodProduct[]>([]);
  const [restaurants, setRestaurants] = useState<Restaurant[]>([]);
  const [adImages, setAdImages] = useState<any[]>([]);
  const [selectedRestaurant, setSelectedRestaurant] = useState<Restaurant | null>(null);
  const [settings, setSettings] = useState<BusinessSettings | null>(null);
  const [paymentMethod, setPaymentMethod] = useState<'online' | 'cod'>('online');
  const [loading, setLoading] = useState(false);
  const [initialLoading, setInitialLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<'dishes' | 'restaurants'>('restaurants');
  const [exploreMode, setExploreMode] = useState<'restaurants' | 'kota_spots'>('restaurants');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCuisine, setSelectedCuisine] = useState('all');
  const [currentAdIndex, setCurrentAdIndex] = useState(0);
  const [osmDistance, setOsmDistance] = useState<number | null>(null);
  const [isCalculatingFee, setIsCalculatingFee] = useState(false);
  const [isMobileCartExpanded, setIsMobileCartExpanded] = useState(false);
  const [specialInstructions, setSpecialInstructions] = useState('');
  const [tipAmount, setTipAmount] = useState<number>(0);
  const [customTipInput, setCustomTipInput] = useState<string>('');
  const [isCustomTip, setIsCustomTip] = useState<boolean>(false);
  const [postOrderModal, setPostOrderModal] = useState<{ id: string; restaurantName: string; text: string } | null>(null);
  const [isSavingPostOrderNotes, setIsSavingPostOrderNotes] = useState(false);

  // Lock Screen Push Notification Popup state for promotional ad banners
  const [activeAdNotificationIndex, setActiveAdNotificationIndex] = useState<number>(0);
  const [isAdNotificationOpen, setIsAdNotificationOpen] = useState<boolean>(true);
  const [hasDismissedAdNotification, setHasDismissedAdNotification] = useState<boolean>(false);

  // Permanently dismissed ad banner IDs state (persisted locally & synced to profile)
  const [dismissedAdIds, setDismissedAdIds] = useState<string[]>(() => {
    if (typeof window !== 'undefined') {
      try {
        const saved = localStorage.getItem('dismissed_ad_banner_ids');
        return saved ? JSON.parse(saved) : [];
      } catch {
        return [];
      }
    }
    return [];
  });

  useEffect(() => {
    if ((profile as any)?.dismissedAdBannerIds && Array.isArray((profile as any).dismissedAdBannerIds)) {
      setDismissedAdIds(prev => Array.from(new Set([...prev, ...(profile as any).dismissedAdBannerIds])));
    }
  }, [(profile as any)?.dismissedAdBannerIds]);

  const handleDismissAdBanner = (adId?: string) => {
    setIsAdNotificationOpen(false);
    setHasDismissedAdNotification(true);

    if (!adId) return;

    setDismissedAdIds(prev => {
      const updated = Array.from(new Set([...prev, adId]));
      if (typeof window !== 'undefined') {
        try {
          localStorage.setItem('dismissed_ad_banner_ids', JSON.stringify(updated));
        } catch (e) {
          console.warn('Error saving dismissed_ad_banner_ids:', e);
        }
      }
      return updated;
    });

    if (user?.uid) {
      try {
        const userRef = doc(db, 'users', user.uid);
        updateDoc(userRef, {
          dismissedAdBannerIds: arrayUnion(adId)
        }).catch(err => console.warn('Error syncing dismissedAdBannerIds to user document:', err));
      } catch (err) {}
    }
  };

  // Active Delivery Location State (supports temporary current GPS location or profile location)
  const [effectiveDeliveryLocation, setEffectiveDeliveryLocation] = useState<{
    address: string;
    lat: number;
    lng: number;
    isTemporary?: boolean;
    structured?: StructuredAddressDetails;
    origin?: 'gps' | 'map';
  } | null>(() => {
    if (typeof window !== 'undefined') {
      const savedTemp = sessionStorage.getItem('crave_active_temp_location');
      if (savedTemp) {
        try {
          return JSON.parse(savedTemp);
        } catch (e) {}
      }
    }
    return null;
  });

  const [showLocationModal, setShowLocationModal] = useState(false);
  const [detectedGpsLocation, setDetectedGpsLocation] = useState<{ address: string; lat: number; lng: number; structured?: StructuredAddressDetails; origin?: 'gps' | 'map' } | null>(null);
  const [gpsDetectionError, setGpsDetectionError] = useState('');
  const gpsRequestIdRef = useRef(0);
  const externalLocationUpdateIdRef = useRef(0);
  const pinLocationRequestIdRef = useRef(0);
  const [isAnalyzingLocation, setIsAnalyzingLocation] = useState(false);
  const [locationDistanceKm, setLocationDistanceKm] = useState<number | null>(null);
  const [isUsingFallbackLocation, setIsUsingFallbackLocation] = useState<boolean>(false);
  const [manualAddressSearch, setManualAddressSearch] = useState('');
  const [isSearchingAddress, setIsSearchingAddress] = useState(false);
  const [addressSearchResults, setAddressSearchResults] = useState<PlaceSearchResult[]>([]);

  // Delivery Eligibility & Auth Verification Modals for promotional links & QR code visitors
  const [authRequiredModal, setAuthRequiredModal] = useState<{ show: boolean; restaurantName?: string; restaurantId?: string } | null>(null);
  const [outOfRangeModal, setOutOfRangeModal] = useState<{ show: boolean; restaurantName?: string; distanceKm?: number; maxRadiusKm?: number } | null>(null);


  // Place the customer's saved profile location and show restaurants nearby
  const handleUseProfileLocation = () => {
    if (!user) {
      navigate(`/login?redirect=${encodeURIComponent('/order')}`);
      return;
    }

    if (profile?.location?.address && profile?.location?.lat && profile?.location?.lng) {
      const profLoc = {
        address: profile.location.address,
        lat: profile.location.lat,
        lng: profile.location.lng,
        isTemporary: false
      };
      setEffectiveDeliveryLocation(profLoc);
      setIsUsingFallbackLocation(false);

      const cleanAddr = cleanAreaAddress(profLoc.address, undefined, profLoc.lat, profLoc.lng);
      const parsed = parseSouthAfricanAddress(cleanAddr, profLoc.lat, profLoc.lng);
      setActiveStreetAnchor({
        lat: profLoc.lat,
        lng: profLoc.lng,
        streetName: parsed.streetName,
        township: parsed.township,
        blockOrSuburb: parsed.blockOrSuburb,
        isConnectedStreet: parsed.isConnectedStreet ?? false,
        fullFormatted: parsed.fullFormatted || profLoc.address,
        descriptiveFormat: parsed.descriptiveFormat || profLoc.address,
        lockedAt: Date.now()
      });

      sessionStorage.removeItem('crave_active_temp_location');
      sessionStorage.setItem('crave_location_choice', 'profile');
      sessionStorage.setItem('crave_location_choice_made', 'true');
      setShowLocationModal(false);
      setShowInlineOrderMap(false);
    } else {
      navigate('/profile');
    }
  };

  // Customer Profile Creation Modal before payment
  const [showProfileRequiredModal, setShowProfileRequiredModal] = useState<boolean>(false);
  const [profileForm, setProfileForm] = useState<{
    firstName: string;
    lastName: string;
    phone: string;
    address: string;
    lat: number;
    lng: number;
  }>({
    firstName: '',
    lastName: '',
    phone: '',
    address: '',
    lat: 0,
    lng: 0
  });
  const [isSavingProfileBeforePayment, setIsSavingProfileBeforePayment] = useState<boolean>(false);

  // Sync profile form values whenever profile or user updates
  useEffect(() => {
    if (profile || user) {
      setProfileForm(prev => ({
        ...prev,
        firstName: profile?.firstName || user?.displayName?.split(' ')[0] || prev.firstName,
        lastName: profile?.lastName || user?.displayName?.split(' ').slice(1).join(' ') || prev.lastName,
        phone: profile?.phone || prev.phone,
        address: profile?.location?.address || effectiveDeliveryLocation?.address || prev.address,
        lat: profile?.location?.lat || effectiveDeliveryLocation?.lat || prev.lat,
        lng: profile?.location?.lng || effectiveDeliveryLocation?.lng || prev.lng
      }));
    }
  }, [profile, user, effectiveDeliveryLocation?.address]);

  // Reset Location function: clears cached temporary location and re-scans GPS
  const handleResetLocation = () => {
    sessionStorage.removeItem('crave_active_temp_location');
    sessionStorage.removeItem('crave_location_choice');
    sessionStorage.removeItem('crave_location_choice_made');
    sessionStorage.removeItem('crave_locked_street_anchor');
    clearActiveStreetAnchor();
    setEffectiveDeliveryLocation(null);
    setDetectedGpsLocation(null);
    setIsUsingFallbackLocation(false);
    redetectGpsLocation(true);
  };

  // Helper to check if customer profile is complete
  const isCustomerProfileComplete = useMemo(() => {
    return Boolean(
      user && 
      profile?.firstName?.trim() && 
      profile?.lastName?.trim() && 
      profile?.phone?.trim() && 
      (effectiveDeliveryLocation?.address || profile?.location?.address)
    );
  }, [user, profile, effectiveDeliveryLocation]);

  // Save profile before payment handler
  const handleSaveProfileAndProceed = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!profileForm.firstName.trim() || !profileForm.lastName.trim() || !profileForm.phone.trim()) {
      alert("Please enter your First Name, Last Name, and Phone Number.");
      return;
    }

    if (!user) {
      navigate(`/login?redirect=${encodeURIComponent('/order')}`);
      return;
    }

    setIsSavingProfileBeforePayment(true);
    try {
      const activeAddr = profileForm.address.trim() || effectiveDeliveryLocation?.address || detectedGpsLocation?.address || '';
      const activeLat = profileForm.lat || effectiveDeliveryLocation?.lat || detectedGpsLocation?.lat || 0;
      const activeLng = profileForm.lng || effectiveDeliveryLocation?.lng || detectedGpsLocation?.lng || 0;

      const userRef = doc(db, 'users', user.uid);
      const updatedProfile = {
        firstName: profileForm.firstName.trim(),
        lastName: profileForm.lastName.trim(),
        phone: profileForm.phone.trim(),
        email: user.email || profile?.email || '',
        location: {
          address: activeAddr,
          lat: activeLat,
          lng: activeLng,
          postalCode: profile?.location?.postalCode || ''
        },
        updatedAt: new Date().toISOString()
      };

      await setDoc(userRef, updatedProfile, { merge: true });

      const newLoc = {
        address: activeAddr,
        lat: activeLat,
        lng: activeLng,
        isTemporary: false
      };
      setEffectiveDeliveryLocation(newLoc);
      sessionStorage.setItem('crave_active_temp_location', JSON.stringify(newLoc));

      setShowProfileRequiredModal(false);
    } catch (err) {
      console.error("Error saving customer profile before payment:", err);
      alert("Failed to save profile. Please try again.");
    } finally {
      setIsSavingProfileBeforePayment(false);
    }
  };

  // Helper to verify if user is signed in & location is liable/eligible for delivery from target restaurant
  const verifyDeliveryEligibility = (targetRestaurant: Restaurant): { 
    canOrder: boolean; 
    reason?: 'unauthenticated' | 'no_location' | 'out_of_range'; 
    distanceKm?: number; 
    maxRadiusKm?: number;
    isGlobalCollection?: boolean;
  } => {
    // 1. Auth check
    if (!user) {
      return { canOrder: false, reason: 'unauthenticated' };
    }

    const maxRadius = targetRestaurant.visibilityPerimeter ?? 6;
    const isGlobal = maxRadius >= 99999;

    // 2. Active delivery location check
    const activeLoc = effectiveDeliveryLocation || profile?.location;
    if (!activeLoc || !activeLoc.lat || !activeLoc.lng) {
      if (isGlobal) {
        // Global restaurant allows viewing and ordering for in-store collection from anywhere in the world
        return { canOrder: true, isGlobalCollection: true, maxRadiusKm: maxRadius };
      }
      return { canOrder: false, reason: 'no_location' };
    }

    // 3. Distance check vs maximum visibilityPerimeter / delivery radius
    if (targetRestaurant.lat && targetRestaurant.lng) {
      const dist = getDistance(activeLoc.lat, activeLoc.lng, targetRestaurant.lat, targetRestaurant.lng);
      if (isGlobal) {
        // Global: open and order from anywhere in the world. If dist > 6, it is collection only
        return { 
          canOrder: true, 
          distanceKm: dist, 
          maxRadiusKm: maxRadius,
          isGlobalCollection: dist > 6 
        };
      }

      if (dist > maxRadius) {
        return { 
          canOrder: false, 
          reason: 'out_of_range', 
          distanceKm: dist, 
          maxRadiusKm: maxRadius 
        };
      }
      return { canOrder: true, distanceKm: dist, maxRadiusKm: maxRadius };
    }

    return { canOrder: true, isGlobalCollection: isGlobal };
  };

  // Acquire the fresh device location through the native bridge or browser GPS,
  // then keep a saved profile address separate as the delivery fallback.
  const redetectGpsLocation = async (forceModalOpen = false) => {
    const requestId = ++gpsRequestIdRef.current;
    setGpsDetectionError('');
    setIsAnalyzingLocation(true);

    try {
      const result = await getCurrentDeviceLocation({
        enableHighAccuracy: true,
        timeoutMs: 10000
      });

      if (requestId !== gpsRequestIdRef.current) return;
      setIsAnalyzingLocation(false);

      if (result.source !== 'default' && result.lat !== 0 && result.lng !== 0) {
        const streetAnchor = getActiveStreetAnchor();
        const remainsOnAnchoredStreet = Boolean(
          streetAnchor?.fullFormatted &&
          getDistance(result.lat, result.lng, streetAnchor.lat, streetAnchor.lng) <= 0.25
        );
        const parsedGpsAddress = parseSouthAfricanAddress(result.address, result.lat, result.lng);
        const stableAddress = remainsOnAnchoredStreet
          ? streetAnchor!.fullFormatted
          : (result.address || parsedGpsAddress.fullFormatted);
        const stableStructuredAddress = remainsOnAnchoredStreet
          ? parseSouthAfricanAddress(stableAddress, result.lat, result.lng)
          : (result.structured || parsedGpsAddress);
        if (!remainsOnAnchoredStreet) {
          setActiveStreetAnchor({
            lat: result.lat,
            lng: result.lng,
            streetName: stableStructuredAddress.streetName,
            township: stableStructuredAddress.township,
            blockOrSuburb: stableStructuredAddress.blockOrSuburb,
            isConnectedStreet: stableStructuredAddress.isConnectedStreet ?? false,
            fullFormatted: stableAddress,
            descriptiveFormat: stableStructuredAddress.descriptiveFormat || stableAddress,
            lockedAt: Date.now()
          });
        }
        const gpsLoc = {
          address: stableAddress,
          lat: result.lat,
          lng: result.lng,
          structured: stableStructuredAddress,
          origin: 'gps' as const,
          isTemporary: true
        };
        setDetectedGpsLocation(gpsLoc);
        setIsUsingFallbackLocation(false);

        const profileLoc = profile?.location;
        if (profileLoc && profileLoc.lat && profileLoc.lng && profileLoc.address) {
          const distKm = getDistance(gpsLoc.lat, gpsLoc.lng, profileLoc.lat, profileLoc.lng);
          setLocationDistanceKm(distKm);

          // 2-3 houses away threshold (~0.1 km / 100 meters)
          const isCloseToHome = distKm <= 0.1;

          if (isCloseToHome) {
            const profLoc = {
              address: profileLoc.address,
              lat: profileLoc.lat,
              lng: profileLoc.lng,
              isTemporary: false
            };
            setEffectiveDeliveryLocation(profLoc);
            sessionStorage.removeItem('crave_active_temp_location');
            sessionStorage.setItem('crave_location_choice', 'profile');
            setShowLocationModal(false);
          } else {
            setEffectiveDeliveryLocation(gpsLoc);
            sessionStorage.setItem('crave_active_temp_location', JSON.stringify(gpsLoc));

            const choiceMade = sessionStorage.getItem('crave_location_choice_made');
            if (forceModalOpen || !choiceMade) {
              setShowLocationModal(true);
            }
          }
        } else {
          setEffectiveDeliveryLocation(gpsLoc);
          sessionStorage.setItem('crave_active_temp_location', JSON.stringify(gpsLoc));
          if (forceModalOpen) {
            setShowLocationModal(true);
          }
        }
      } else {
        setGpsDetectionError(result.errorMessage || 'The phone did not return a GPS location. Check location access and try again.');
        // GPS unavailable or denied: fall back to saved profile location if present
        if (profile?.location?.lat && profile?.location?.lng && profile?.location?.address) {
          const profLoc = {
            address: profile.location.address,
            lat: profile.location.lat,
            lng: profile.location.lng,
            isTemporary: false
          };
          setEffectiveDeliveryLocation(prev => prev || profLoc);
        }
        if (forceModalOpen) {
          setShowLocationModal(true);
        }
      }
    } catch (err) {
      if (requestId !== gpsRequestIdRef.current) return;
      console.warn('Geolocation detection error in Order:', err);
      setIsAnalyzingLocation(false);
      setGpsDetectionError(err instanceof Error ? err.message : 'The phone could not return a GPS location. Please try again.');
      if (forceModalOpen) {
        setShowLocationModal(true);
      }
    }
  };

  const handlePinTemporaryLocation = async (lat: number, lng: number) => {
    const requestId = ++pinLocationRequestIdRef.current;
    let formattedAddress = getAreaNameFromCoords(lat, lng);
    let structuredAddress: StructuredAddressDetails | undefined;
    
    // Immediate responsive state update with clean label
    const initialLoc = { address: formattedAddress, lat, lng, origin: 'map' as const, isTemporary: true };
    setDetectedGpsLocation(initialLoc);
    setIsUsingFallbackLocation(false);
    setEffectiveDeliveryLocation(initialLoc);

    try {
      const geo = await reverseGeocodeFast(lat, lng, 4000);
      if (geo && geo.address) {
        formattedAddress = geo.address;
        structuredAddress = geo.structured;
      }
    } catch (err) {
      console.warn('Error reverse geocoding pinned location:', err);
    }
    if (requestId !== pinLocationRequestIdRef.current) return;

    const parsed = parseSouthAfricanAddress(formattedAddress, lat, lng);
    const pinnedLoc = { address: parsed.fullFormatted || formattedAddress, lat, lng, structured: structuredAddress || parsed, origin: 'map' as const, isTemporary: true };
    setDetectedGpsLocation(pinnedLoc);
    setEffectiveDeliveryLocation(pinnedLoc);

    setActiveStreetAnchor({
      lat,
      lng,
      streetName: parsed.streetName,
      township: parsed.township,
      blockOrSuburb: parsed.blockOrSuburb,
      isConnectedStreet: parsed.isConnectedStreet ?? false,
      fullFormatted: pinnedLoc.address,
      descriptiveFormat: parsed.descriptiveFormat || pinnedLoc.address,
      lockedAt: Date.now()
    });

    sessionStorage.setItem('crave_active_temp_location', JSON.stringify(pinnedLoc));
    sessionStorage.setItem('crave_location_choice', 'temporary');
    sessionStorage.setItem('crave_location_choice_made', 'true');
  };

  useEffect(() => {
    const refreshStoresNearMe = async (latitude: number, longitude: number) => {
      const lat = Number(latitude);
      const lng = Number(longitude);
      if (isNaN(lat) || isNaN(lng) || (lat === 0 && lng === 0)) return;

      const currentStreetAnchor = getActiveStreetAnchor();
      if (currentStreetAnchor?.fullFormatted && getDistance(lat, lng, currentStreetAnchor.lat, currentStreetAnchor.lng) <= 0.25) {
        return;
      }
      const updateId = ++externalLocationUpdateIdRef.current;

      console.log("First launch patch: Native location bridged instantly!", lat, lng);
      const geo = await reverseGeocodeFast(lat, lng, 2000);
      if (updateId !== externalLocationUpdateIdRef.current) return;
      const parsedAddress = geo.structured || parseSouthAfricanAddress(geo.address, lat, lng);
      const freshLoc = {
        address: geo.address || getAreaNameFromCoords(lat, lng),
        lat,
        lng,
        structured: parsedAddress,
        origin: 'gps' as const,
        isTemporary: true
      };

      setDetectedGpsLocation(freshLoc);
      setEffectiveDeliveryLocation(freshLoc);
      setIsUsingFallbackLocation(false);
      setIsAnalyzingLocation(false);
      setActiveStreetAnchor({
        lat,
        lng,
        streetName: parsedAddress.streetName,
        township: parsedAddress.township,
        blockOrSuburb: parsedAddress.blockOrSuburb,
        isConnectedStreet: parsedAddress.isConnectedStreet ?? false,
        fullFormatted: freshLoc.address,
        descriptiveFormat: parsedAddress.descriptiveFormat || freshLoc.address,
        lockedAt: Date.now()
      });
      sessionStorage.setItem('crave_active_temp_location', JSON.stringify(freshLoc));
    };

    (window as any).refreshStoresNearMe = refreshStoresNearMe;

    const handleGpsDetected = (e: Event) => {
      const customEvent = e as CustomEvent;
      if (customEvent.detail) {
        const lat = Number(customEvent.detail.lat || customEvent.detail.latitude);
        const lng = Number(customEvent.detail.lng || customEvent.detail.longitude);
        if (!isNaN(lat) && !isNaN(lng) && lat !== 0 && lng !== 0) {
          refreshStoresNearMe(lat, lng);
        }
      }
    };

    window.addEventListener('crave_gps_location_detected', handleGpsDetected);

    return () => {
      externalLocationUpdateIdRef.current += 1;
      delete (window as any).refreshStoresNearMe;
      window.removeEventListener('crave_gps_location_detected', handleGpsDetected);
    };
  }, []);
  const handleSearchManualAddress = async (e?: React.FormEvent, queryOverride?: string) => {
    if (e) e.preventDefault();
    const q = (queryOverride !== undefined ? queryOverride : manualAddressSearch).trim();
    if (!q || q.length < 2) {
      setAddressSearchResults([]);
      return;
    }
    setIsSearchingAddress(true);
    try {
      const places = await searchSouthAfricanPlaces(q);
      setAddressSearchResults(places || []);
    } catch (err) {
      console.warn('Address search failed:', err);
    } finally {
      setIsSearchingAddress(false);
    }
  };

  const handleSelectSearchResult = (result: PlaceSearchResult) => {
    const lat = parseFloat(result.lat);
    const lng = parseFloat(result.lon);
    let cleanName = result.display_name;
    if (!cleanName.includes('(') && !cleanName.includes('Ward') && !cleanName.includes('Block')) {
      cleanName = cleanAreaAddress(result.display_name, result.address, lat, lng);
    }
    const parsed = parseSouthAfricanAddress(cleanName, lat, lng);
    const selectedLoc = {
      address: parsed.fullFormatted || cleanName,
      lat,
      lng,
      isTemporary: true
    };
    setDetectedGpsLocation(selectedLoc);
    setEffectiveDeliveryLocation(selectedLoc);
    setIsUsingFallbackLocation(false);

    setActiveStreetAnchor({
      lat,
      lng,
      streetName: parsed.streetName,
      township: parsed.township,
      blockOrSuburb: parsed.blockOrSuburb,
      isConnectedStreet: parsed.isConnectedStreet ?? false,
      fullFormatted: selectedLoc.address,
      descriptiveFormat: parsed.descriptiveFormat || selectedLoc.address,
      lockedAt: Date.now()
    });

    sessionStorage.setItem('crave_active_temp_location', JSON.stringify(selectedLoc));
    sessionStorage.setItem('crave_location_choice', 'temporary');
    sessionStorage.setItem('crave_location_choice_made', 'true');
    setManualAddressSearch('');
    setAddressSearchResults([]);
  };

  // Auto-start tracking customer location as soon as they open the landing page
  useEffect(() => {
    // 1. Initial immediate location scan on landing page open
    redetectGpsLocation(!sessionStorage.getItem('crave_location_choice_made'));

    // 2. Active geolocation watcher for continuous location tracking
    let watchId: number | null = null;
    if (typeof window !== 'undefined' && navigator.geolocation && !isNativeWebView()) {
      try {
        watchId = navigator.geolocation.watchPosition(
          (pos) => {
            const lat = pos.coords.latitude;
            const lng = pos.coords.longitude;

            // ANTI-BOUNCE STREET ANCHOR CHECK:
            // If the user already has a delivery location with a chosen street,
            // check distance from the street anchor.
            const anchor = getActiveStreetAnchor();
            if (anchor && anchor.lat && anchor.lng) {
              const distKm = getDistance(lat, lng, anchor.lat, anchor.lng);
              if (distKm <= 0.25) {
                // Customer is still on the same street or connected street within 250m!
                // Keep the chosen street locked; do NOT jitter or bounce address!
                return;
              }
            }

            const initialArea = getAreaNameFromCoords(lat, lng);
            setDetectedGpsLocation(prev => {
              if (!prev) return { address: initialArea, lat, lng, origin: 'gps' as const };
              if (Math.abs(prev.lat - lat) < 0.00005 && Math.abs(prev.lng - lng) < 0.00005) {
                return prev;
              }
              return { ...prev, lat, lng, origin: 'gps' as const, address: prev.address && !prev.address.includes('Pinpointed') ? prev.address : initialArea };
            });

            setEffectiveDeliveryLocation(prev => {
              if (!prev) {
                return {
                  address: initialArea,
                  lat,
                  lng,
                  isTemporary: true
                };
              }
              if (prev.isTemporary) {
                const distToPrev = getDistance(lat, lng, prev.lat, prev.lng);
                if (distToPrev <= 0.25 && prev.address && !prev.address.startsWith('Coordinates')) {
                  return prev;
                }
                return {
                  address: prev.address && !prev.address.includes('Pinpointed') ? prev.address : initialArea,
                  lat,
                  lng,
                  isTemporary: true
                };
              }
              return prev;
            });
          },
          (err) => {
            console.warn('Geolocation background watch:', err);
          },
          { enableHighAccuracy: true, maximumAge: 10000, timeout: 15000 }
        );
      } catch (e) {
        console.warn('watchPosition failed initialization:', e);
      }
    }

    return () => {
      if (watchId !== null && typeof window !== 'undefined' && navigator.geolocation) {
        navigator.geolocation.clearWatch(watchId);
      }
    };
  }, []);

  useEffect(() => {
    if (profile?.location?.address && profile?.location?.lat && profile?.location?.lng) {
      const profileLoc = profile.location;

      // Check current detected GPS proximity to saved profile location
      if (detectedGpsLocation && detectedGpsLocation.lat && detectedGpsLocation.lng) {
        const distKm = getDistance(detectedGpsLocation.lat, detectedGpsLocation.lng, profileLoc.lat, profileLoc.lng);
        setLocationDistanceKm(distKm);

        // 2-3 houses away threshold (~0.1 km / 100 meters)
        if (distKm <= 0.1) {
          // So close they could be 2-3 houses away: use and show saved profile location!
          const profLoc = {
            address: profileLoc.address,
            lat: profileLoc.lat,
            lng: profileLoc.lng,
            isTemporary: false
          };
          setEffectiveDeliveryLocation(profLoc);
          sessionStorage.removeItem('crave_active_temp_location');
          sessionStorage.setItem('crave_location_choice', 'profile');
          setShowLocationModal(false);
          return;
        } else {
          // Away from profile location: ask if they want to use current location if choice not made
          const choiceMade = sessionStorage.getItem('crave_location_choice_made');
          if (!choiceMade) {
            setShowLocationModal(true);
          }
        }
      }

      const isTempChoice = sessionStorage.getItem('crave_location_choice') === 'temporary';
      const savedTemp = sessionStorage.getItem('crave_active_temp_location');
      if (isTempChoice && savedTemp) {
        try {
          const parsed = JSON.parse(savedTemp);
          setEffectiveDeliveryLocation(prev => {
            if (prev?.lat === parsed.lat && prev?.lng === parsed.lng && prev?.address === parsed.address) {
              return prev;
            }
            return parsed;
          });
          return;
        } catch (e) {}
      } else if (!isTempChoice && !effectiveDeliveryLocation) {
        const profLoc = {
          address: profileLoc.address,
          lat: profileLoc.lat,
          lng: profileLoc.lng,
          isTemporary: false
        };
        setEffectiveDeliveryLocation(profLoc);
      }
    }
  }, [profile?.location?.address, profile?.location?.lat, profile?.location?.lng, detectedGpsLocation?.lat, detectedGpsLocation?.lng]);

  // Keep address reverse-geocoded to exact street and area name whenever coordinates change
  useEffect(() => {
    if (!effectiveDeliveryLocation || !effectiveDeliveryLocation.lat || !effectiveDeliveryLocation.lng) return;

    const isUnnamedOrRawCoords = !effectiveDeliveryLocation.address || /^(Coordinates|Native Device GPS|Live Device GPS|Temporary Pin|\(?\s*-?\d+\.\d+\s*,\s*-?\d+\.\d+\s*\)?)/i.test(effectiveDeliveryLocation.address);
    const anchor = getActiveStreetAnchor();

    // Anti-bouncing check:
    // If address is already a valid chosen street and coordinates are within ~250m of active anchor,
    // KEEP IT! Do not re-reverse-geocode or trigger address oscillation.
    if (!isUnnamedOrRawCoords && anchor && anchor.fullFormatted) {
      const distDelta = Math.hypot(effectiveDeliveryLocation.lat - anchor.lat, effectiveDeliveryLocation.lng - anchor.lng);
      if (distDelta < 0.0025) {
        return;
      }
    }

    let isMounted = true;
    reverseGeocodeFast(effectiveDeliveryLocation.lat, effectiveDeliveryLocation.lng, 5000).then((geo) => {
      if (!isMounted) return;
      const resolvedAddress = (geo.address && !geo.address.startsWith('Coordinates') && geo.address !== 'Pinpointed Area Location') 
        ? geo.address 
        : getAreaNameFromCoords(effectiveDeliveryLocation.lat, effectiveDeliveryLocation.lng);

      setEffectiveDeliveryLocation((prev) => {
        if (!prev || prev.lat !== effectiveDeliveryLocation.lat || prev.lng !== effectiveDeliveryLocation.lng) {
          return prev;
        }
        if (prev.address === resolvedAddress) return prev;
        const updated = { ...prev, address: resolvedAddress };
        sessionStorage.setItem('crave_active_temp_location', JSON.stringify(updated));
        return updated;
      });

      setDetectedGpsLocation((prev) => {
        if (!prev || prev.lat !== effectiveDeliveryLocation.lat || prev.lng !== effectiveDeliveryLocation.lng) {
          return prev;
        }
        return { ...prev, address: resolvedAddress };
      });
    }).catch(() => {});

    return () => {
      isMounted = false;
    };
  }, [effectiveDeliveryLocation?.lat, effectiveDeliveryLocation?.lng]);

  const handleSelectTemporaryLocation = () => {
    if (!detectedGpsLocation) {
      redetectGpsLocation(true);
      return;
    }
    const tempLoc = {
      address: detectedGpsLocation.address,
      lat: detectedGpsLocation.lat,
      lng: detectedGpsLocation.lng,
      structured: detectedGpsLocation.structured,
      isTemporary: true
    };
    setEffectiveDeliveryLocation(tempLoc);
    sessionStorage.setItem('crave_active_temp_location', JSON.stringify(tempLoc));
    sessionStorage.setItem('crave_location_choice', 'temporary');
    sessionStorage.setItem('crave_location_choice_made', 'true');
    setShowLocationModal(false);
  };

  const handleSelectProfileLocation = () => {
    if (!profile?.location) return;
    const profLoc = {
      address: profile.location.address,
      lat: profile.location.lat,
      lng: profile.location.lng,
      isTemporary: false
    };
    setEffectiveDeliveryLocation(profLoc);
    setIsUsingFallbackLocation(false);

    const cleanAddr = cleanAreaAddress(profLoc.address, undefined, profLoc.lat, profLoc.lng);
    const parsed = parseSouthAfricanAddress(cleanAddr, profLoc.lat, profLoc.lng);
    setActiveStreetAnchor({
      lat: profLoc.lat,
      lng: profLoc.lng,
      streetName: parsed.streetName,
      township: parsed.township,
      blockOrSuburb: parsed.blockOrSuburb,
      isConnectedStreet: parsed.isConnectedStreet ?? false,
      fullFormatted: parsed.fullFormatted || profLoc.address,
      descriptiveFormat: parsed.descriptiveFormat || profLoc.address,
      lockedAt: Date.now()
    });

    sessionStorage.removeItem('crave_active_temp_location');
    sessionStorage.setItem('crave_location_choice', 'profile');
    sessionStorage.setItem('crave_location_choice_made', 'true');
    setShowLocationModal(false);
  };

  // Menu Add-Ons & Extras State
  const [addOnGroups, setAddOnGroups] = useState<MenuAddOnGroup[]>([]);
  const [extraGroups, setExtraGroups] = useState<MenuExtraGroup[]>([]);

  // Product Customization Modal State
  const modalScrollRef = useRef<HTMLDivElement | null>(null);
  const [customizingProduct, setCustomizingProduct] = useState<{ product: FoodProduct; restaurant: Restaurant } | null>(null);
  const [customizingQuantity, setCustomizingQuantity] = useState<number>(1);
  const [activeItemIndex, setActiveItemIndex] = useState<number>(0);
  const [itemAddOnsMap, setItemAddOnsMap] = useState<{ [itemIndex: number]: { [groupId: string]: string[] } }>({ 0: {} });
  const [selectedExtrasMap, setSelectedExtrasMap] = useState<{ [extraItemId: string]: { name: string; price: number; quantity: number } }>({});
  const [addOnPromptState, setAddOnPromptState] = useState<{ isOpen: boolean; itemIndex: number } | null>(null);

  // Update extra item quantity
  const updateExtraQuantity = (itemId: string, name: string, price: number, quantity: number) => {
    setSelectedExtrasMap(prev => {
      const next = { ...prev };
      if (quantity <= 0) {
        delete next[itemId];
      } else {
        next[itemId] = { name, price, quantity };
      }
      return next;
    });
  };
  const navigate = useNavigate();


  const [candidateOrder, setCandidateOrder] = useState<any | null>(null);
  const [countdownText, setCountdownText] = useState<string>('');
  const [timeRemainingSeconds, setTimeRemainingSeconds] = useState<number>(0);
  const [isSimulated, setIsSimulated] = useState(false);
  const [isBatchOptedOut, setIsBatchOptedOut] = useState<boolean>(false);
  const commissionRate = selectedRestaurant?.commissionPercentage ?? 13;

  useEffect(() => {
    setIsBatchOptedOut(false);
  }, [selectedRestaurant?.id]);

  useEffect(() => {
    if ((view !== 'cart' && view !== 'menu') || !selectedRestaurant || selectedRestaurant.isBatchingDisabled) {
      setCandidateOrder(null);
      setIsSimulated(false);
      return;
    }

    // Subscribe to real orders from same restaurant and area
    const q = query(
      collection(db, 'orders'),
      where('restaurantId', '==', selectedRestaurant.id),
      where('status', 'in', ['pending', 'confirmed', 'cooking', 'ready', 'paid'])
    );

    const unsubscribe = onSnapshot(q, (snapshot) => {
      let foundCandidate: any = null;
      let minTimeDiff = Infinity;

      snapshot.forEach((docSnap) => {
        const data = docSnap.data();
        const orderTime = data.createdAt?.toDate 
          ? data.createdAt.toDate().getTime() 
          : (typeof data.createdAt === 'number' ? data.createdAt : new Date(data.createdAt).getTime());
        
        if (isNaN(orderTime)) return;

        const now = Date.now();
        const diffMs = now - orderTime;
        const diffMins = diffMs / 1000 / 60;

        if (diffMins < 5 && diffMins >= 0) {
          const isOwn = !!(user?.uid && (data.userId === user.uid || data.customerId === user.uid));
          // Batch countdown only appears if the order was placed by someone else
          if (isOwn) return;

          const orderLat = data.location?.lat;
          const orderLng = data.location?.lng;
          const userLat = effectiveDeliveryLocation?.lat || profile?.location?.lat;
          const userLng = effectiveDeliveryLocation?.lng || profile?.location?.lng;
          const restLat = selectedRestaurant?.lat;
          const restLng = selectedRestaurant?.lng;

          let isMatch = false;
          if (orderLat && orderLng && userLat && userLng) {
            const dist = getDistance(userLat, userLng, orderLat, orderLng);
            // 2.5km or less away from delivery location
            if (dist <= 2.5) {
              isMatch = true;
            } else if (restLat && restLng) {
              // Or heading in the same general direction from the restaurant
              const v1x = orderLat - restLat;
              const v1y = orderLng - restLng;
              const v2x = userLat - restLat;
              const v2y = userLng - restLng;
              const mag1 = Math.sqrt(v1x * v1x + v1y * v1y);
              const mag2 = Math.sqrt(v2x * v2x + v2y * v2y);
              if (mag1 > 0 && mag2 > 0) {
                const cosAngle = (v1x * v2x + v1y * v2y) / (mag1 * mag2);
                if (cosAngle >= 0.5 && dist <= 5.0) {
                  isMatch = true;
                }
              }
            }
          }

          if (isMatch) {
            if (diffMs < minTimeDiff) {
              minTimeDiff = diffMs;
              foundCandidate = { ...data, id: docSnap.id, orderTimestamp: orderTime, isOwnOrder: false };
            }
          }
        }
      });

      if (foundCandidate) {
        setCandidateOrder(prev => {
          if (prev?.id === foundCandidate.id && prev?.orderTimestamp === foundCandidate.orderTimestamp) {
            return prev;
          }
          return foundCandidate;
        });
        setIsSimulated(false);
      } else {
        setCandidateOrder(prev => (prev === null ? null : null));
        setIsSimulated(false);
      }
    }, (err) => {
      console.warn("Error subscribing to active orders:", err);
    });

    return () => unsubscribe();
  }, [view, selectedRestaurant, effectiveDeliveryLocation?.lat, effectiveDeliveryLocation?.lng, profile?.location?.lat, profile?.location?.lng, user?.uid]);

  // Simulated fallback candidate trigger so developers/reviewers can test easily
  const handleSimulateCandidate = () => {
    const twoMinutesAgo = Date.now() - 2 * 60 * 1000;
    setCandidateOrder({
      id: 'sim-order-123',
      batchId: 'sim-batch-abc',
      restaurantId: selectedRestaurant?.id || 'demo-rest',
      restaurantName: selectedRestaurant?.name || 'Demo Restaurant',
      customerName: 'Sibusiso M.',
      orderTimestamp: twoMinutesAgo,
      location: {
        address: 'Nearby Block, Main Road',
        lat: (profile?.location?.lat || 0) + 0.002,
        lng: (profile?.location?.lng || 0) + 0.002
      },
      items: [{ name: "Small Snack", price: 25, quantity: 1 }],
      simulatedSubtotal: 25
    });
    setIsSimulated(true);
  };

  // Timer loop for countdown relative to the EXACT order timestamp
  useEffect(() => {
    if (!candidateOrder) {
      setTimeRemainingSeconds(0);
      setCountdownText('');
      return;
    }

    const updateTimer = () => {
      const now = Date.now();
      const diffMs = now - candidateOrder.orderTimestamp;
      const fiveMinsMs = 5 * 60 * 1000;
      const remainingMs = fiveMinsMs - diffMs;

      if (remainingMs <= 0) {
        setTimeRemainingSeconds(0);
        setCountdownText('00:00');
        setCandidateOrder(null);
      } else {
        const remainingSecs = Math.floor(remainingMs / 1000);
        setTimeRemainingSeconds(remainingSecs);
        const mins = Math.floor(remainingSecs / 60);
        const secs = remainingSecs % 60;
        setCountdownText(`${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`);
      }
    };

    updateTimer();
    const interval = setInterval(updateTimer, 1000);
    return () => clearInterval(interval);
  }, [candidateOrder]);

  const hasInitializedCreditsRef = useRef(false);
  useEffect(() => {
    if (user && profile && profile.craveCredits === undefined && !hasInitializedCreditsRef.current) {
      hasInitializedCreditsRef.current = true;
      determineWelcomeCredits(user.uid, profile.email).then(({ creditsToAssign, deviceAlreadyClaimed, visitorId }) => {
        const userRef = doc(db, 'users', user.uid);
        updateDoc(userRef, {
          craveCredits: creditsToAssign,
          hasClaimedWelcomeCredits: deviceAlreadyClaimed || creditsToAssign > 0,
          deviceFingerprint: visitorId
        }).catch(err => console.warn('Error initializing craveCredits:', err));
      }).catch(err => console.warn('Error determining welcome credits:', err));
    }
  }, [user?.uid, profile?.craveCredits, profile?.email]);

  // Always scroll to top when opening a menu or switching views
  useEffect(() => {
    window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
  }, [view, selectedRestaurant]);

  const activeCuisines = useMemo(() => {
    return settings?.cuisines || DEFAULT_CUISINES;
  }, [settings]);

  const cuisinesList = useMemo(() => {
    return [
      { id: 'all', name: 'All Cuisines', emoji: '🍽️' },
      ...activeCuisines
    ];
  }, [activeCuisines]);

  useEffect(() => {
    let productsLoaded = false;
    let restaurantsLoaded = false;
    let settingsLoaded = false;

    // Fast safety fallback: ensure loading spinner NEVER hangs for more than 1000ms
    const safetyTimer = setTimeout(() => {
      setInitialLoading(false);
    }, 1000);

    const checkLoading = () => {
      if ((productsLoaded && restaurantsLoaded) || (restaurantsLoaded && settingsLoaded)) {
        clearTimeout(safetyTimer);
        setInitialLoading(false);
      }
    };

    const q = query(collection(db, 'products'), orderBy('order', 'asc'));
    const unsubscribe = onSnapshot(q, 
      (snapshot) => {
        const fetchedProducts = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as FoodProduct));
        setProducts(fetchedProducts);
        productsLoaded = true;
        checkLoading();
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, 'products');
        productsLoaded = true;
        checkLoading();
      }
    );

    const qRest = query(collection(db, 'restaurants'), orderBy('createdAt', 'desc'));
    const unsubRest = onSnapshot(qRest,
      (snapshot) => {
        const fetchedRestaurants = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as Restaurant));
        setRestaurants(fetchedRestaurants);
        restaurantsLoaded = true;
        checkLoading();
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, 'restaurants');
        restaurantsLoaded = true;
        checkLoading();
      }
    );

    const settingsPath = 'settings/business';
    const unsubSettings = onSnapshot(doc(db, settingsPath), (snap) => {
      if (snap.exists()) setSettings(snap.data() as BusinessSettings);
      settingsLoaded = true;
      checkLoading();
    }, (error) => {
      handleFirestoreError(error, OperationType.GET, settingsPath);
      settingsLoaded = true;
      checkLoading();
    });

    const qAds = query(collection(db, 'ad_images'), where('status', '==', 'approved'), orderBy('createdAt', 'desc'));
    const unsubAds = onSnapshot(qAds,
      (snapshot) => {
        const ads = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
        const now = new Date();
        const activeAds = ads.filter((ad: any) => {
          if (ad.expiresAt && new Date(ad.expiresAt) < now) return false;
          if (ad.activeFrom && new Date(ad.activeFrom) > now) return false;
          return true;
        });
        setAdImages(activeAds);
      },
      (error) => {
        console.warn('Error listening to ad_images:', error);
      }
    );

    const qAddOns = query(collection(db, 'menu_add_ons'));
    const unsubAddOns = onSnapshot(qAddOns,
      (snap) => setAddOnGroups(snap.docs.map(d => ({ id: d.id, ...d.data() } as MenuAddOnGroup))),
      (err) => console.warn('Error listening to menu_add_ons:', err)
    );

    const qExtras = query(collection(db, 'menu_extras'));
    const unsubExtras = onSnapshot(qExtras,
      (snap) => setExtraGroups(snap.docs.map(d => ({ id: d.id, ...d.data() } as MenuExtraGroup))),
      (err) => console.warn('Error listening to menu_extras:', err)
    );

    return () => {
      clearTimeout(safetyTimer);
      unsubscribe();
      unsubRest();
      unsubSettings();
      unsubAds();
      unsubAddOns();
      unsubExtras();
    };
  }, []);

  // Handle direct links (from Menu component or External)
  useEffect(() => {
    if (!initialLoading && restaurants.length > 0) {
      if (productIdParam && products.length > 0) {
        const product = products.find(p => p.id === productIdParam);
        if (product) {
          const restaurant = resolveRestaurantForProduct(product);
          if (restaurant) {
            setSelectedRestaurant(restaurant);
            setView('menu');
          }
        }
      } else if (restaurantIdParam) {
        let restaurant = restaurants.find(r => r.id === restaurantIdParam);
        if (restaurant) {
          const isFranchiseHQ = (restaurant.isFranchise && !restaurant.franchiseId) || restaurants.some(r => r.franchiseId === restaurant.id);
          if (isFranchiseHQ) {
            const children = restaurants.filter(r => r.franchiseId === restaurant.id);
            if (children.length > 0) {
              restaurant = children[0];
            } else {
              restaurant = undefined;
            }
          }
        }
        if (restaurant) {
          setSelectedRestaurant(restaurant);
          setView('menu');
        }
      }
    }
  }, [productIdParam, restaurantIdParam, products, restaurants, initialLoading]);

  // Open customization modal
  const handleOpenCustomizeModal = (product: FoodProduct, restaurant?: Restaurant | null) => {
    if (isAdultLocked && isProductAdultOnly(product)) {
      return;
    }

    const targetRestaurant = restaurant || resolveRestaurantForProduct(product) || selectedRestaurant;
    if (!targetRestaurant) return;

    // Verify authentication and delivery location eligibility before allowing item customization & cart addition
    const check = verifyDeliveryEligibility(targetRestaurant);

    if (!check.canOrder) {
      if (check.reason === 'unauthenticated') {
        setAuthRequiredModal({
          show: true,
          restaurantName: targetRestaurant.name,
          restaurantId: targetRestaurant.id
        });
        return;
      }

      if (check.reason === 'no_location') {
        setShowLocationModal(true);
        return;
      }

      if (check.reason === 'out_of_range') {
        setOutOfRangeModal({
          show: true,
          restaurantName: targetRestaurant.name,
          distanceKm: check.distanceKm,
          maxRadiusKm: check.maxRadiusKm
        });
        return;
      }
    }

    setCustomizingProduct({ product, restaurant: targetRestaurant });
    setCustomizingQuantity(1);
    setActiveItemIndex(0);
    setItemAddOnsMap({ 0: {} });
    setSelectedExtrasMap({});
    setAddOnPromptState(null);
  };

  // Smooth slow scroll helper for custom duration (default 950ms)
  const smoothScrollToElement = (container: HTMLElement | null, target: HTMLElement | null, duration: number = 950) => {
    if (!container || !target) return;
    const targetTop = target.offsetTop - container.offsetTop;
    const startTop = container.scrollTop;
    const distance = targetTop - startTop;
    let startTime: number | null = null;

    const animation = (currentTime: number) => {
      if (startTime === null) startTime = currentTime;
      const timeElapsed = currentTime - startTime;
      const progress = Math.min(timeElapsed / duration, 1);
      // Smooth cubic easing so the user's eyes can track the scroll movement
      const ease = progress < 0.5 
        ? 4 * progress * progress * progress 
        : 1 - Math.pow(-2 * progress + 2, 3) / 2;

      container.scrollTop = startTop + distance * ease;

      if (timeElapsed < duration) {
        requestAnimationFrame(animation);
      }
    };

    requestAnimationFrame(animation);
  };

  const triggerAddOnSelectedFlow = (itemIdx: number) => {
    setTimeout(() => {
      const extrasEl = document.getElementById('extras-section-root');
      if (extrasEl && modalScrollRef.current) {
        smoothScrollToElement(modalScrollRef.current, extrasEl, 950);
      }
      setAddOnPromptState({ isOpen: true, itemIndex: itemIdx });
    }, 200);
  };

  // Change main item quantity and sync per-item add-ons state
  const changeCustomizingQuantity = (delta: number) => {
    setCustomizingQuantity(prevQty => {
      const nextQty = Math.max(1, prevQty + delta);
      if (nextQty > prevQty) {
        setItemAddOnsMap(prevMap => {
          const item1Map = prevMap[0] || {};
          const newMap = { ...prevMap };
          for (let i = prevQty; i < nextQty; i++) {
            if (!newMap[i]) {
              newMap[i] = JSON.parse(JSON.stringify(item1Map));
            }
          }
          return newMap;
        });
      } else if (nextQty < prevQty) {
        if (activeItemIndex >= nextQty) {
          setActiveItemIndex(nextQty - 1);
        }
      }
      return nextQty;
    });
  };

  // Toggle add-on option for a specific item index
  const toggleItemAddOnOption = (itemIdx: number, groupId: string, optionName: string, maxChoices: number = 1) => {
    let newlySelected = false;
    setItemAddOnsMap(prev => {
      const currentItemMap = prev[itemIdx] || {};
      const currentGroup = currentItemMap[groupId] || [];
      let updatedGroup: string[] = [];

      if (optionName === "None of the above") {
        if (currentGroup.includes("None of the above")) {
          updatedGroup = [];
        } else {
          updatedGroup = ["None of the above"];
          newlySelected = true;
        }
      } else {
        const cleanedGroup = currentGroup.filter(o => o !== "None of the above");
        if (maxChoices === 1) {
          if (cleanedGroup.includes(optionName)) {
            updatedGroup = [];
          } else {
            updatedGroup = [optionName];
            newlySelected = true;
          }
        } else {
          if (cleanedGroup.includes(optionName)) {
            updatedGroup = cleanedGroup.filter(o => o !== optionName);
          } else {
            if (cleanedGroup.length >= maxChoices) return prev;
            updatedGroup = [...cleanedGroup, optionName];
            newlySelected = true;
          }
        }
      }

      return {
        ...prev,
        [itemIdx]: {
          ...currentItemMap,
          [groupId]: updatedGroup
        }
      };
    });

    if (newlySelected) {
      triggerAddOnSelectedFlow(itemIdx);
    }
  };

  // Toggle extra item
  const toggleExtraItem = (itemId: string, name: string, price: number) => {
    setSelectedExtrasMap(prev => {
      const next = { ...prev };
      if (next[itemId] && next[itemId].quantity > 0) {
        delete next[itemId];
      } else {
        next[itemId] = { name, price, quantity: 1 };
      }
      return next;
    });
  };

  // Remove any +18 adult products from cart immediately if Parental Control / Age Lock becomes active
  useEffect(() => {
    if (!isAdultLocked || products.length === 0 || cart.length === 0) return;
    cart.forEach(item => {
      const matchedProd = products.find(p => p.id === item.productId);
      if (matchedProd && isProductAdultOnly(matchedProd)) {
        removeFromCart(item.cartItemId || item.productId);
      }
    });
  }, [isAdultLocked, products, cart, removeFromCart]);

  const filteredProducts = useMemo(() => {
    if (!selectedRestaurant) return [];
    return products.filter(p => 
      (p.restaurantId === selectedRestaurant.id || (selectedRestaurant.franchiseId && p.restaurantId === selectedRestaurant.franchiseId)) && 
      p.isActive !== false &&
      (!isAdultLocked || !isProductAdultOnly(p))
    );
  }, [products, selectedRestaurant, isAdultLocked]);

  const matchesCuisine = (product: FoodProduct, restaurant: Restaurant | undefined, cuisineId: string) => {
    if (cuisineId === 'all') return true;
    
    const textToSearch = [
      product.name,
      product.description || '',
      product.category || '',
      restaurant?.name || '',
      restaurant?.category || ''
    ].map(t => t.toLowerCase());

    const selectedCuisineObj = activeCuisines.find(c => c.id === cuisineId);
    if (!selectedCuisineObj) return false;

    const keywords = selectedCuisineObj.keywords && selectedCuisineObj.keywords.length > 0
      ? selectedCuisineObj.keywords
      : [selectedCuisineObj.name.toLowerCase()];

    return keywords.some(keyword => textToSearch.some(t => t.includes(keyword.toLowerCase())));
  };

  const resolveRestaurantForProduct = (product: FoodProduct) => {
    if (!product?.restaurantId) return null;
    const restaurant = restaurants.find(r => r.id === product.restaurantId);
    if (!restaurant) return null;
    if ((restaurant as any).isDeleted || (restaurant as any).status === 'deleted' || (restaurant as any).isActive === false) return null;

    if (restaurant.franchiseId) {
      const parentHq = restaurants.find(r => r.id === restaurant.franchiseId);
      if (!parentHq || (parentHq as any).isDeleted || (parentHq as any).status === 'deleted' || (parentHq as any).isActive === false) {
        return null;
      }
    }

    const isFranchiseHQ = (restaurant.isFranchise && !restaurant.franchiseId) || restaurants.some(r => r.franchiseId === restaurant.id);
    if (isFranchiseHQ) {
      // Find child restaurants of this franchise
      const children = restaurants.filter(r => r.franchiseId === restaurant.id && !(r as any).isDeleted && (r as any).status !== 'deleted' && (r as any).isActive !== false);
      if (children.length > 0) {
        if (effectiveDeliveryLocation?.lat && effectiveDeliveryLocation?.lng) {
          const sortedChildren = [...children].sort((a, b) => {
            const distA = (a.lat && a.lng) ? getDistance(effectiveDeliveryLocation.lat, effectiveDeliveryLocation.lng, a.lat, a.lng) : 9999;
            const distB = (b.lat && b.lng) ? getDistance(effectiveDeliveryLocation.lat, effectiveDeliveryLocation.lng, b.lat, b.lng) : 9999;
            return distA - distB;
          });
          return sortedChildren[0];
        }
        return children[0];
      }
      return null;
    }
    return restaurant;
  };

  const filteredAllProducts = useMemo(() => {
    return products.filter(product => {
      const restaurant = resolveRestaurantForProduct(product);
      
      // Exclude product if restaurant was deleted or not found
      if (!restaurant) return false;
      if ((restaurant as any).isDeleted || (restaurant as any).status === 'deleted' || (restaurant as any).isActive === false) return false;
      
      if (product.isActive === false) return false;
      if (isAdultLocked && isProductAdultOnly(product)) return false;

      if (!matchesCuisine(product, restaurant, selectedCuisine)) return false;

      if (searchQuery.trim() !== '') {
        const queryNormalized = searchQuery.toLowerCase();
        const matchesSearch = 
          product.name.toLowerCase().includes(queryNormalized) ||
          (product.description || '').toLowerCase().includes(queryNormalized) ||
          (product.category || '').toLowerCase().includes(queryNormalized) ||
          (restaurant?.name || '').toLowerCase().includes(queryNormalized);
        if (!matchesSearch) return false;
      }

      return true;
    });
  }, [products, restaurants, selectedCuisine, searchQuery, activeCuisines, isAdultLocked]);

  const groupedProducts = useMemo(() => {
    const groups: { mains: FoodProduct[]; sides: FoodProduct[]; drinks: FoodProduct[]; desserts: FoodProduct[] } = {
      mains: [],
      sides: [],
      drinks: [],
      desserts: []
    };
    
    filteredAllProducts.forEach(p => {
      const cat = (p.category || '').toLowerCase();
      if (cat.includes('drink') || cat.includes('beverage') || cat.includes('soda') || cat.includes('juice') || cat.includes('milkshake')) {
        groups.drinks.push(p);
      } else if (cat.includes('side') || cat.includes('chip') || cat.includes('appetizer') || cat.includes('starter') || cat.includes('sauce') || cat.includes('extra')) {
        groups.sides.push(p);
      } else if (cat.includes('dessert') || cat.includes('sweet') || cat.includes('cake') || cat.includes('waffle') || cat.includes('ice cream')) {
        groups.desserts.push(p);
      } else {
        groups.mains.push(p);
      }
    });

    return groups;
  }, [filteredAllProducts]);

  const filteredRestaurants = useMemo(() => {
    // 1. Filter the restaurants
    const baseList = restaurants.filter(restaurant => {
      if ((restaurant as any).isDeleted || (restaurant as any).status === 'deleted' || (restaurant as any).isActive === false) {
        return false;
      }

      // If this is a franchise outlet (has franchiseId), ensure parent HQ exists and is active
      if (restaurant.franchiseId) {
        const parentHq = restaurants.find(r => r.id === restaurant.franchiseId);
        if (!parentHq || (parentHq as any).isDeleted || (parentHq as any).status === 'deleted' || (parentHq as any).isActive === false) {
          return false;
        }
      }

      // Exclude franchise HQs (only show standard restaurants and franchise outlets)
      const isFranchiseHQ = (restaurant.isFranchise && !restaurant.franchiseId) || restaurants.some(r => r.franchiseId === restaurant.id);
      if (isFranchiseHQ) return false;

      // Operational Radius Constraint (default 6km, custom visibilityPerimeter, or Global >= 99999)
      const maxVisibility = restaurant.visibilityPerimeter ?? 6;
      const isGlobal = maxVisibility >= 99999;
      if (!isGlobal && effectiveDeliveryLocation?.lat && effectiveDeliveryLocation?.lng && restaurant.lat && restaurant.lng) {
        const dist = getDistance(effectiveDeliveryLocation.lat, effectiveDeliveryLocation.lng, restaurant.lat, restaurant.lng);
        if (dist > maxVisibility) {
          return false;
        }
      }

      if (searchQuery.trim() !== '') {
        const queryNormalized = searchQuery.toLowerCase();
        // Check if any product of the restaurant matches the search query keywords
        const matchesProduct = products.some(p => 
          p.restaurantId === restaurant.id && 
          p.isActive !== false && 
          (!isAdultLocked || !isProductAdultOnly(p)) &&
          (p.name.toLowerCase().includes(queryNormalized) || 
           (p.description || '').toLowerCase().includes(queryNormalized) ||
           (p.category || '').toLowerCase().includes(queryNormalized))
        );
        const matchesSearch = 
          restaurant.name.toLowerCase().includes(queryNormalized) ||
          (restaurant.description || '').toLowerCase().includes(queryNormalized) ||
          (restaurant.category || '').toLowerCase().includes(queryNormalized) ||
          matchesProduct;
        if (!matchesSearch) return false;
      }

      if (selectedCuisine !== 'all') {
        const restCategoryLower = (restaurant.category || '').toLowerCase();
        const selectedCuisineObj = activeCuisines.find(c => c.id === selectedCuisine);
        const keywords = selectedCuisineObj?.keywords && selectedCuisineObj.keywords.length > 0
          ? selectedCuisineObj.keywords
          : (selectedCuisineObj ? [selectedCuisineObj.name.toLowerCase()] : []);
        
        const categoryMatches = keywords.some(keyword => restCategoryLower.includes(keyword.toLowerCase()));
        
        const hasMatchingProduct = products.some(p => p.restaurantId === restaurant.id && matchesCuisine(p, restaurant, selectedCuisine));
        
        if (!categoryMatches && !hasMatchingProduct) return false;
      }

      return true;
    });

    // 2. Priority visibility structure (repeated cycle pattern):
    // 1) 2 Franchise Outlets (highest commission rate, closest km proximity)
    // 2) 1 Independent Restaurant (highest commission rate, closest km proximity)
    // 3) 1 Closest Restaurant overall (closest km proximity regardless of commission)
    // Repeat until all eligible restaurants in baseList are ordered.

    const getRestDist = (r: Restaurant) => {
      if (effectiveDeliveryLocation?.lat && effectiveDeliveryLocation?.lng && r.lat && r.lng) {
        return getDistance(effectiveDeliveryLocation.lat, effectiveDeliveryLocation.lng, r.lat, r.lng);
      }
      return Infinity;
    };

    if (exploreMode === 'kota_spots') {
      const kotaSpots = baseList.filter(r => r.isInformalSpot || r.spotType === 'kota_spot');
      return kotaSpots.sort((a, b) => {
        const distA = getRestDist(a);
        const distB = getRestDist(b);
        // Distance proximity priority (closest km first)
        if (Math.abs(distA - distB) > 0.2) {
          return distA - distB;
        }
        // Commission rate set priority (8-12%)
        const commA = a.commissionRate ?? a.commissionPercentage ?? 8;
        const commB = b.commissionRate ?? b.commissionPercentage ?? 8;
        return commB - commA;
      });
    }

    // Standard Restaurants pool (excludes Kota spots / informal spots)
    const standardBaseList = baseList.filter(r => !r.isInformalSpot && r.spotType !== 'kota_spot');

    // Separate franchise outlets vs independent restaurants
    const franchiseOutlets = standardBaseList.filter(r => Boolean(r.franchiseId));
    const independentRestaurants = standardBaseList.filter(r => !r.franchiseId);

    // Pool 1: Franchise outlets sorted by highest commission rate first, then closest proximity
    const franchiseByComm = [...franchiseOutlets].sort((a, b) => {
      const commA = a.commissionPercentage ?? 13;
      const commB = b.commissionPercentage ?? 13;
      if (commB !== commA) return commB - commA;
      return getRestDist(a) - getRestDist(b);
    });

    // Pool 2: Independent restaurants sorted by highest commission rate first (using effective visibility equivalence for in-house drivers: 5%->13%, 7%->16%, 9%->18%), then closest proximity
    const independentByComm = [...independentRestaurants].sort((a, b) => {
      const commA = getEffectiveVisibilityCommission(a);
      const commB = getEffectiveVisibilityCommission(b);
      if (commB !== commA) return commB - commA;
      return getRestDist(a) - getRestDist(b);
    });

    // Pool 3: All standard restaurants sorted by closest proximity first, then highest effective visibility commission rate
    const allByProximity = [...standardBaseList].sort((a, b) => {
      const distA = getRestDist(a);
      const distB = getRestDist(b);
      if (distA !== distB) return distA - distB;
      const commA = getEffectiveVisibilityCommission(a);
      const commB = getEffectiveVisibilityCommission(b);
      return commB - commA;
    });

    const priorityOrdered: typeof standardBaseList = [];
    const addedIds = new Set<string>();

    let fIdx = 0;
    let iIdx = 0;
    let pIdx = 0;

    while (addedIds.size < standardBaseList.length) {
      let addedInCycle = 0;

      // Step A: Up to 2 Franchise Outlets with highest commission rates and closest proximity
      for (let k = 0; k < 2; k++) {
        while (fIdx < franchiseByComm.length && addedIds.has(franchiseByComm[fIdx].id)) {
          fIdx++;
        }
        if (fIdx < franchiseByComm.length) {
          priorityOrdered.push(franchiseByComm[fIdx]);
          addedIds.add(franchiseByComm[fIdx].id);
          fIdx++;
          addedInCycle++;
        }
      }

      // Step B: 1 Independent Restaurant with highest commission rate and closest proximity
      while (iIdx < independentByComm.length && addedIds.has(independentByComm[iIdx].id)) {
        iIdx++;
      }
      if (iIdx < independentByComm.length) {
        priorityOrdered.push(independentByComm[iIdx]);
        addedIds.add(independentByComm[iIdx].id);
        iIdx++;
        addedInCycle++;
      }

      // Step C: 1 Restaurant with closest proximity regardless of commission or type
      while (pIdx < allByProximity.length && addedIds.has(allByProximity[pIdx].id)) {
        pIdx++;
      }
      if (pIdx < allByProximity.length) {
        priorityOrdered.push(allByProximity[pIdx]);
        addedIds.add(allByProximity[pIdx].id);
        pIdx++;
        addedInCycle++;
      }

      // Fallback: If no restaurant was added in this cycle iteration, take next available from proximity pool
      if (addedInCycle === 0) {
        while (pIdx < allByProximity.length && addedIds.has(allByProximity[pIdx].id)) {
          pIdx++;
        }
        if (pIdx < allByProximity.length) {
          priorityOrdered.push(allByProximity[pIdx]);
          addedIds.add(allByProximity[pIdx].id);
          pIdx++;
        } else {
          break;
        }
      }
    }

    return priorityOrdered;
  }, [exploreMode, restaurants, searchQuery, selectedCuisine, products, activeCuisines, effectiveDeliveryLocation?.lat, effectiveDeliveryLocation?.lng]);

  const showBoth = useMemo(() => {
    return searchQuery.trim() !== '' && filteredAllProducts.length > 0 && filteredRestaurants.length > 0;
  }, [searchQuery, filteredAllProducts, filteredRestaurants]);

  const filteredAdImages = useMemo(() => {
    return adImages.filter(ad => {
      if (!ad || ad.status !== 'approved' || !ad.restaurantId) return false;
      // Exclude banners that the customer has closed or cleared permanently
      if (dismissedAdIds.includes(ad.id)) return false;

      const associatedRestaurant = restaurants.find(r => r.id === ad.restaurantId);
      if (!associatedRestaurant) return false;
      const maxVisibility = associatedRestaurant.visibilityPerimeter ?? 6;
      const isGlobal = maxVisibility >= 99999;
      if (!isGlobal && effectiveDeliveryLocation?.lat && effectiveDeliveryLocation?.lng && associatedRestaurant.lat && associatedRestaurant.lng) {
        const dist = getDistance(effectiveDeliveryLocation.lat, effectiveDeliveryLocation.lng, associatedRestaurant.lat, associatedRestaurant.lng);
        if (dist > maxVisibility) {
          return false;
        }
      }
      return true;
    });
  }, [adImages, restaurants, effectiveDeliveryLocation?.lat, effectiveDeliveryLocation?.lng, dismissedAdIds]);

  useEffect(() => {
    if (filteredAdImages.length <= 1) {
      setCurrentAdIndex(0);
      return;
    }
    const interval = setInterval(() => {
      setCurrentAdIndex(prev => (prev + 1) % filteredAdImages.length);
    }, 5000);
    return () => clearInterval(interval);
  }, [filteredAdImages.length]);

  // Automatically switch tab or show both based on search matches
  useEffect(() => {
    if (searchQuery.trim() !== '') {
      const hasDishes = filteredAllProducts.length > 0;
      const hasRests = filteredRestaurants.length > 0;
      
      if (hasDishes && !hasRests) {
        setActiveTab('dishes');
      } else if (hasRests && !hasDishes) {
        setActiveTab('restaurants');
      }
    }
  }, [searchQuery, filteredAllProducts.length, filteredRestaurants.length]);

  // Auto-default to 'kota_spots' if no standard restaurants or franchise outlets are available in the current area, but Kota spots are available
  useEffect(() => {
    if (initialLoading || restaurants.length === 0) return;

    const availableStandard = restaurants.filter(restaurant => {
      const isFranchiseHQ = (restaurant.isFranchise && !restaurant.franchiseId) || restaurants.some(r => r.franchiseId === restaurant.id);
      if (isFranchiseHQ) return false;
      if (restaurant.isInformalSpot || restaurant.spotType === 'kota_spot') return false;

      const maxVisibility = restaurant.visibilityPerimeter ?? 6;
      const isGlobal = maxVisibility >= 99999;
      if (!isGlobal && effectiveDeliveryLocation?.lat && effectiveDeliveryLocation?.lng && restaurant.lat && restaurant.lng) {
        const dist = getDistance(effectiveDeliveryLocation.lat, effectiveDeliveryLocation.lng, restaurant.lat, restaurant.lng);
        if (dist > maxVisibility) return false;
      }
      return true;
    });

    const availableKota = restaurants.filter(restaurant => {
      const isFranchiseHQ = (restaurant.isFranchise && !restaurant.franchiseId) || restaurants.some(r => r.franchiseId === restaurant.id);
      if (isFranchiseHQ) return false;
      if (!restaurant.isInformalSpot && restaurant.spotType !== 'kota_spot') return false;

      const maxVisibility = restaurant.visibilityPerimeter ?? 6;
      const isGlobal = maxVisibility >= 99999;
      if (!isGlobal && effectiveDeliveryLocation?.lat && effectiveDeliveryLocation?.lng && restaurant.lat && restaurant.lng) {
        const dist = getDistance(effectiveDeliveryLocation.lat, effectiveDeliveryLocation.lng, restaurant.lat, restaurant.lng);
        if (dist > maxVisibility) return false;
      }
      return true;
    });

    if (availableStandard.length === 0 && availableKota.length > 0 && exploreMode !== 'kota_spots') {
      setExploreMode('kota_spots');
    }
  }, [restaurants, initialLoading, effectiveDeliveryLocation?.lat, effectiveDeliveryLocation?.lng, exploreMode]);

  const paystackPublicKey = settings?.bankDetails?.paystackPublicKey || import.meta.env.VITE_PAYSTACK_PUBLIC_KEY;

  useEffect(() => {
    if (paystackPublicKey && !document.getElementById('paystack-sdk-script')) {
      const script = document.createElement('script');
      script.id = 'paystack-sdk-script';
      script.src = 'https://js.paystack.co/v1/inline.js';
      script.async = true;
      document.body.appendChild(script);
    }
  }, [paystackPublicKey]);

  const targetRestaurantForRouting = selectedRestaurant || (cart[0]?.restaurantId ? restaurants.find(r => r.id === cart[0].restaurantId) : null);
  const targetRestRoutingLat = targetRestaurantForRouting?.lat;
  const targetRestRoutingLng = targetRestaurantForRouting?.lng;

  // In-memory route distance cache to prevent flapping and avoid unnecessary network requests
  const routeDistanceCacheRef = useRef<Map<string, number>>(new Map());
  const lastRoutedCoordsRef = useRef<{ userLat: number; userLng: number; destLat: number; destLng: number; dist: number } | null>(null);

  // Dynamic OSRM-based Routing Distance and Delivery Fee calculation logic with debounce & anti-jitter
  useEffect(() => {
    let active = true;
    let timer: NodeJS.Timeout | null = null;
    const controller = new AbortController();

    const calculateDistanceAndFee = async () => {
      const uLat = effectiveDeliveryLocation?.lat;
      const uLng = effectiveDeliveryLocation?.lng;
      const rLat = targetRestRoutingLat;
      const rLng = targetRestRoutingLng;

      if (!uLat || !uLng || !rLat || !rLng) {
        if (active) setOsmDistance(null);
        return;
      }

      // Check straight-line Haversine distance first
      const straightLineDist = getDistance(uLat, uLng, rLat, rLng);

      // If customer and store are within ~100m of each other (e.g. store vicinity or default coords)
      if (straightLineDist < 0.1) {
        if (active) {
          const resolvedDist = Math.max(0.05, Math.round(straightLineDist * 100) / 100);
          setOsmDistance(resolvedDist);
          setIsCalculatingFee(false);
          lastRoutedCoordsRef.current = { userLat: uLat, userLng: uLng, destLat: rLat, destLng: rLng, dist: resolvedDist };
        }
        return;
      }

      // Anti-jitter: If customer and store haven't moved by more than 60m since last calculation, maintain stable distance
      const last = lastRoutedCoordsRef.current;
      if (last) {
        const uMove = getDistance(uLat, uLng, last.userLat, last.userLng);
        const rMove = getDistance(rLat, rLng, last.destLat, last.destLng);
        if (uMove < 0.06 && rMove < 0.06) {
          return;
        }
      }

      // Rounded cache key to ~50m precision to prevent micro-fluctuations
      const cacheKey = `${uLat.toFixed(3)},${uLng.toFixed(3)}_${rLat.toFixed(3)},${rLng.toFixed(3)}`;
      const cached = routeDistanceCacheRef.current.get(cacheKey);
      if (cached !== undefined) {
        if (active) {
          setOsmDistance(cached);
          setIsCalculatingFee(false);
          lastRoutedCoordsRef.current = { userLat: uLat, userLng: uLng, destLat: rLat, destLng: rLng, dist: cached };
        }
        return;
      }

      if (active) setIsCalculatingFee(true);

      try {
        const timeoutId = setTimeout(() => controller.abort(), 3500);
        const response = await fetch(
          `https://router.project-osrm.org/route/v1/driving/${uLng},${uLat};${rLng},${rLat}?overview=false`,
          { signal: controller.signal }
        );
        clearTimeout(timeoutId);

        if (!response.ok) {
          throw new Error(`OSRM route api status ${response.status}`);
        }
        const data = await response.json();
        if (active) {
          if (data.code === 'Ok' && data.routes && data.routes.length > 0) {
            const distanceMeters = data.routes[0].distance;
            const distanceKm = Math.round((distanceMeters / 1000) * 100) / 100;
            routeDistanceCacheRef.current.set(cacheKey, distanceKm);
            lastRoutedCoordsRef.current = { userLat: uLat, userLng: uLng, destLat: rLat, destLng: rLng, dist: distanceKm };
            setOsmDistance(distanceKm);
          } else {
            throw new Error('No route solution returned from OSRM');
          }
        }
      } catch (err) {
        // Fallback: apply standard South African urban road winding ratio (1.25x straight-line)
        // so switching between OSRM and fallback doesn't cause a drastic distance drop or fee bounce
        if (active) {
          const estimatedRoadDist = Math.max(0.1, Math.round(straightLineDist * 1.25 * 100) / 100);
          routeDistanceCacheRef.current.set(cacheKey, estimatedRoadDist);
          lastRoutedCoordsRef.current = { userLat: uLat, userLng: uLng, destLat: rLat, destLng: rLng, dist: estimatedRoadDist };
          setOsmDistance(estimatedRoadDist);
        }
      } finally {
        if (active) setIsCalculatingFee(false);
      }
    };

    // 400ms debounce to avoid bouncing while user is interacting or GPS updates in bursts
    timer = setTimeout(() => {
      calculateDistanceAndFee();
    }, 400);

    return () => {
      active = false;
      if (timer) clearTimeout(timer);
      controller.abort();
    };
  }, [
    Math.round((effectiveDeliveryLocation?.lat || 0) * 1000) / 1000,
    Math.round((effectiveDeliveryLocation?.lng || 0) * 1000) / 1000,
    targetRestRoutingLat,
    targetRestRoutingLng
  ]);

  const isBatchActive = useMemo(() => {
    if (isBatchOptedOut || !candidateOrder || timeRemainingSeconds <= 0) return false;
    return true;
  }, [isBatchOptedOut, candidateOrder, timeRemainingSeconds]);

  const isBatchDiscountEligible = useMemo(() => {
    if (!isBatchActive || !candidateOrder) return false;

    // Big order batching discount rule:
    // Even if the original/candidate order is small (like R25), if batched with a qualifying order
    // (R80+ for 18% Gold, R90+ for 16% Silver, R100+ for 13% Basic, R120+ for Franchise),
    // give the order a R5 discount for getting batched.
    if (commissionRate >= 18) {
      return cartTotal >= 80;
    } else if (commissionRate >= 16) {
      return cartTotal >= 90;
    } else if (commissionRate >= 13) {
      return cartTotal >= 100;
    } else if (commissionRate >= 10) {
      return cartTotal >= 120;
    }

    return false;
  }, [isBatchActive, candidateOrder, commissionRate, cartTotal]);

  const shouldShowCountdown = useMemo(() => {
    if (!isBatchActive) return false;
    if (commissionRate === 13 || commissionRate === 16 || commissionRate === 18) {
      return isBatchDiscountEligible;
    }
    return true;
  }, [isBatchActive, commissionRate, isBatchDiscountEligible]);

  const targetRestaurantForOrder = selectedRestaurant || (cart[0]?.restaurantId ? restaurants.find(r => r.id === cart[0].restaurantId) : null);
  const activeCustomerLocation = effectiveDeliveryLocation || profile?.location;
  const straightDistanceToRestaurant = (activeCustomerLocation?.lat && activeCustomerLocation?.lng && targetRestaurantForOrder?.lat && targetRestaurantForOrder?.lng)
    ? getDistance(activeCustomerLocation.lat, activeCustomerLocation.lng, targetRestaurantForOrder.lat, targetRestaurantForOrder.lng)
    : (osmDistance !== null ? osmDistance : null);

  const isGlobalTargetRestaurant = (targetRestaurantForOrder?.visibilityPerimeter ?? 6) >= 99999;
  const isGlobalCollectionOrder = Boolean(isGlobalTargetRestaurant && (straightDistanceToRestaurant === null || straightDistanceToRestaurant > 6));

  const deliveryFee = useMemo(() => {
    // If order is global and distance > 6km, it is collection only: payment will not include delivery fee
    if (isGlobalCollectionOrder) {
      return 0;
    }

    let fee = 0;
    if (selectedRestaurant?.isInformalSpot || selectedRestaurant?.spotType === 'kota_spot') {
      fee = selectedRestaurant?.customDeliveryFee ?? selectedRestaurant?.deliveryFee ?? 20;
    } else if (osmDistance === null) {
      fee = settings?.deliveryFee || 0;
    } else {
      const baseFee = settings?.deliveryBaseFee !== undefined ? settings.deliveryBaseFee : (settings?.deliveryFee || 0);
      const perKmRate = settings?.deliveryPerKmRate !== undefined ? settings.deliveryPerKmRate : 0;

      if (osmDistance <= 1) {
        fee = baseFee;
      } else {
        fee = baseFee + ((osmDistance - 1) * perKmRate);
      }
    }

    // Apply tier-based delivery discounts
    const isKotaSpot = Boolean(selectedRestaurant?.isInformalSpot || selectedRestaurant?.spotType === 'kota_spot');

    if (!isKotaSpot) {
      if (commissionRate >= 18) {
        // Gold Tier (18% Commission): R15 discount on R120+ orders
        if (cartTotal >= 120) {
          fee -= 15;
        } else if (cartTotal >= 80 || isBatchDiscountEligible) {
          fee -= 5;
        }
      } else if (commissionRate >= 16) {
        // Silver Tier (16% Commission): R15 discount on R160+ orders
        if (cartTotal >= 160) {
          fee -= 15;
        } else if (cartTotal >= 100 || isBatchDiscountEligible) {
          fee -= 5;
        }
      } else if (commissionRate >= 13) {
        // Basic Tier (13% Commission): R15 discount on R220+ orders
        if (cartTotal >= 220) {
          fee -= 15;
        } else if (cartTotal >= 100 || isBatchDiscountEligible) {
          fee -= 5;
        }
      } else {
        // Franchise Tier (10% - 12% Commission): R15 discount on R280+ orders
        if (cartTotal >= 280) {
          fee -= 15;
        } else if (cartTotal >= 120 || isBatchDiscountEligible) {
          fee -= 5;
        }
      }
      if (fee < 0) fee = 0;
    }

    return Math.round(fee * 100) / 100;
  }, [isGlobalCollectionOrder, osmDistance, settings, commissionRate, isBatchDiscountEligible, cartTotal, selectedRestaurant]);

  const isKotaSpot = Boolean(targetRestaurantForOrder?.isInformalSpot || targetRestaurantForOrder?.spotType === 'kota_spot');
  const isIndependentInHouse = isIndependentWithInHouseDrivers(targetRestaurantForOrder);
  const serviceFee = useMemo(() => {
    return getServiceFeeForRestaurant(targetRestaurantForOrder, isGlobalCollectionOrder);
  }, [targetRestaurantForOrder, isGlobalCollectionOrder]);
  const baseSmallOrderFee = 0;
  const smallOrderFee = 0;
  const totalPrice = Math.round((cartTotal + deliveryFee + serviceFee + smallOrderFee + tipAmount) * 100) / 100;

  const updateOriginalCustomerCredits = async (candOrder: any) => {
    if (!candOrder) return;
    
    const isSim = candOrder.id?.startsWith('sim-') || isSimulated;
    const targetBatchId = candOrder.batchId || candOrder.id;
    const originalCustId = candOrder.customerId || candOrder.userId;
    const originalCustName = candOrder.customerName || "Original Customer";

    if (isSim) {
      const simulatedCount = Number(sessionStorage.getItem('sim_batched_count') || '0');
      const newSimCount = simulatedCount + 1;
      sessionStorage.setItem('sim_batched_count', newSimCount.toString());

      if (newSimCount === 1) {
        alert(`🎁 [Simulation] 1st order batched with ${originalCustName}'s order. We have added 1 Crave Credit to their wallet!`);
      } else if (newSimCount === 2) {
        alert(`🎁 [Simulation] 2nd order batched with ${originalCustName}'s order. We have added another Crave Credit (making it 2 total) to their wallet!`);
      } else {
        alert(`🎁 [Simulation] Another order batched with ${originalCustName}'s order. Total batched: ${newSimCount}.`);
      }
      return;
    }

    if (!db || !originalCustId) return;

    try {
      const ordersRef = collection(db, 'orders');
      const q = query(ordersRef, where('batchId', '==', targetBatchId));
      const querySnapshot = await getDocs(q);
      const existingBatchedCount = querySnapshot.size;

      let creditsToAdd = 0;
      if (existingBatchedCount === 0) {
        creditsToAdd = 1;
      } else if (existingBatchedCount === 1) {
        creditsToAdd = 1; // 1 + 1 = 2 credits in total
      } else {
        creditsToAdd = 1;
      }

      const originalUserRef = doc(db, 'users', originalCustId);
      const originalUserSnap = await getDoc(originalUserRef);
      if (originalUserSnap.exists()) {
        const originalUserData = originalUserSnap.data();
        const currentCredits = originalUserData?.craveCredits ?? 0;
        await updateDoc(originalUserRef, {
          craveCredits: currentCredits + creditsToAdd
        });
        console.log(`Awarded ${creditsToAdd} credits to original customer ${originalCustName} (${originalCustId}). New balance: ${currentCredits + creditsToAdd}`);
      }
    } catch (error) {
      console.error("Error updating original customer credits:", error);
    }
  };

  const handleOrder = async () => {
    if (cart.length === 0) return;
    
    if (!user) {
      navigate('/login');
      return;
    }

    if (!profile?.phone || (!isGlobalCollectionOrder && (!profile?.location?.address || !profile?.location?.lat))) {
      alert("Please update your delivery address in your profile.");
      navigate('/profile');
      return;
    }

    if (paymentMethod === 'online') return;

    setLoading(true);
    try {
      const now = new Date().toISOString();
      const pin = Math.floor(1000 + Math.random() * 9000).toString();
      const codHandoverPin = Math.floor(1000 + Math.random() * 9000).toString();
      const activeRest = selectedRestaurant || restaurants.find(r => r.id === cart[0]?.restaurantId);
      const isInformal = Boolean(activeRest?.isInformalSpot || activeRest?.spotType === 'kota_spot');
      const commPct = activeRest?.commissionRate ?? activeRest?.commissionPercentage ?? (isInformal ? 8 : 13);
      const commFee = (cartTotal * commPct) / 100;
      const vatOnComm = isInformal ? Math.round(commFee * 0.15 * 100) / 100 : 0;
      const platformDebtAmount = commFee + serviceFee;

      const isPlatformFleet = !activeRest?.hasInHouseDrivers;
      const driverPayShare = isGlobalCollectionOrder ? 0 : (deliveryFee + (tipAmount || 0));
      const restaurantCashCollectShare = isGlobalCollectionOrder ? totalPrice : (totalPrice - driverPayShare);

      const isCod = paymentMethod === 'cod';

      const orderData: any = {
        customerId: user?.uid,
        customerName: `${profile?.firstName || ''} ${profile?.lastName || ''}`.trim() || user?.displayName || 'Customer',
        customerEmail: profile?.email || user?.email || '',
        customerPhone: profile?.phone || '',
        restaurantId: cart[0]?.restaurantId || '',
        restaurantName: cart[0]?.restaurantName || '',
        isInformalSpot: isInformal,
        vatAmount: vatOnComm,
        items: cart.map(item => ({
          productId: item.productId,
          name: item.name,
          quantity: item.quantity,
          price: item.price,
        })),
        totalAmount: totalPrice,
        deliveryFee: isGlobalCollectionOrder ? 0 : deliveryFee,
        serviceFee: serviceFee,
        smallOrderFee: smallOrderFee,
        tipAmount: tipAmount,
        osmDistance: osmDistance || 0,
        craveCreditsUsed: 0,
        paymentMethod: isCod ? 'cod' : paymentMethod,
        paymentStatus: isCod ? 'pending_cash_collection' : 'pending',
        status: 'pending',
        isCollection: isGlobalCollectionOrder,
        orderType: isGlobalCollectionOrder ? 'collection' : 'delivery',
        location: effectiveDeliveryLocation || profile?.location || {
          lat: activeRest?.lat || 0,
          lng: activeRest?.lng || 0,
          address: `In-Store Collection: ${activeRest?.address || activeRest?.name || 'Restaurant'}`,
          postalCode: ''
        },
        pickupLocation: {
          lat: selectedRestaurant?.lat || 0,
          lng: selectedRestaurant?.lng || 0,
          address: selectedRestaurant?.address || '',
          postalCode: ''
        },
        createdAt: now,
        specialInstructions: isGlobalCollectionOrder
          ? (specialInstructions.trim() ? `[IN-STORE COLLECTION: Collect at ${activeRest?.address || activeRest?.name || 'Restaurant'}] ${specialInstructions.trim()}` : `[IN-STORE COLLECTION: Collect at ${activeRest?.address || activeRest?.name || 'Restaurant'}]`)
          : specialInstructions.trim(),
        allergiesAndSpecialRequests: specialInstructions.trim(),
        deliveryPin: pin,
        is_batched: isBatchActive,
        batchId: isBatchActive ? (candidateOrder.batchId || candidateOrder.id) : null,
        isTestOrder: Boolean(paystackPublicKey?.trim().startsWith('pk_test_') || import.meta.env.VITE_PAYSTACK_PUBLIC_KEY?.startsWith('pk_test_') || profile?.isTestAccount || user?.email?.toLowerCase() === 'appreview@thecrave.co.za'),
        isTestPayment: Boolean(paystackPublicKey?.trim().startsWith('pk_test_') || import.meta.env.VITE_PAYSTACK_PUBLIC_KEY?.startsWith('pk_test_') || profile?.isTestAccount || user?.email?.toLowerCase() === 'appreview@thecrave.co.za'),
        paymentMode: (paystackPublicKey?.trim().startsWith('pk_test_') || import.meta.env.VITE_PAYSTACK_PUBLIC_KEY?.startsWith('pk_test_') || profile?.isTestAccount || user?.email?.toLowerCase() === 'appreview@thecrave.co.za') ? 'test' : 'live',

        // COD specific fields
        isCod,
        codPlatformDebt: isCod ? platformDebtAmount : 0,
        codHandoverPin: isCod ? codHandoverPin : undefined,
        cashHandedOver: false,
        driverType: isPlatformFleet ? 'platform_fleet' : 'in_house',
        driverPayShare,
        restaurantCashCollectShare
      };

      if (isBatchDiscountEligible && candidateOrder) {
        await updateOriginalCustomerCredits(candidateOrder);
      }

      const docRef = await addDoc(collection(db, 'orders'), orderData);
      // Dispatch independently of receipt email so COD orders and receipt
      // provider outages do not suppress the restaurant's new-order alert.
      void user!.getIdToken()
        .then((idToken) => notifyRestaurantOfNewOrder(docRef.id, idToken))
        .catch((error) => console.error('[Order Push] Could not authenticate restaurant notification:', error));
      
      // Accumulate platform debt for COD orders on the restaurant document (skip for test reviewer orders)
      if (isCod && activeRest?.id && !orderData.isTestOrder) {
        try {
          const restRef = doc(db, 'restaurants', activeRest.id);
          const currentDebt = activeRest.pendingCodDebt || 0;
          await updateDoc(restRef, {
            pendingCodDebt: currentDebt + platformDebtAmount
          });
        } catch (debtErr) {
          console.warn('Error updating restaurant pendingCodDebt:', debtErr);
        }
      }

      const userRef = doc(db, 'users', user.uid);
      const userUpdatePayload: any = {
        lastOrderDate: now,
        isUnpaid: false
      };
      await updateDoc(userRef, userUpdatePayload);
      
      const createdOrderId = docRef.id;
      const rName = cart[0]?.restaurantName || 'the restaurant';
      clearCart();
      setPostOrderModal({
        id: createdOrderId,
        restaurantName: rName,
        text: specialInstructions.trim()
      });
    } catch (error) {
      if (error instanceof Error && error.message.includes('{')) {
        throw error;
      }
      console.error('Order failed:', error);
      alert('Failed to place order.');
    } finally {
      setLoading(false);
    }
  };

  const handlePaymentSuccess = async (reference: string) => {
    setLoading(true);
    try {
      const verifyResp = await fetch(`/api/paystack/verify/${reference}`);
      if (!verifyResp.ok) {
        throw new Error(`Verification failed with status ${verifyResp.status}`);
      }
      const verifyData = await verifyResp.json();

      if (verifyData.status !== "success") {
        throw new Error(verifyData.message || "Payment verification failed");
      }

      const now = new Date().toISOString();
      const pin = Math.floor(1000 + Math.random() * 9000).toString();
      const activeRest = selectedRestaurant || restaurants.find(r => r.id === cart[0]?.restaurantId);
      const isInformal = Boolean(activeRest?.isInformalSpot || activeRest?.spotType === 'kota_spot');
      const commPct = activeRest?.commissionRate ?? activeRest?.commissionPercentage ?? (isInformal ? 8 : 13);
      const commFee = (cartTotal * commPct) / 100;
      const vatOnComm = isInformal ? Math.round(commFee * 0.15 * 100) / 100 : 0;

      // Automatically repay accrued COD platform debt from upcoming card payment order!
      let debtRepaidInOrder = 0;
      if (activeRest?.id && activeRest?.pendingCodDebt && activeRest.pendingCodDebt > 0) {
        debtRepaidInOrder = Math.min(activeRest.pendingCodDebt, commFee + serviceFee);
        try {
          const restRef = doc(db, 'restaurants', activeRest.id);
          await updateDoc(restRef, {
            pendingCodDebt: Math.max(0, activeRest.pendingCodDebt - debtRepaidInOrder)
          });
        } catch (repayErr) {
          console.warn('Error updating restaurant debt repayment:', repayErr);
        }
      }

      const orderData: any = {
        customerId: user?.uid,
        customerName: `${profile?.firstName} ${profile?.lastName}`,
        customerEmail: profile?.email,
        customerPhone: profile?.phone,
        restaurantId: cart[0]?.restaurantId || '',
        restaurantName: cart[0]?.restaurantName || '',
        isInformalSpot: isInformal,
        vatAmount: vatOnComm,
        items: cart.map(item => ({
          productId: item.productId,
          name: item.name,
          quantity: item.quantity,
          price: item.price,
        })),
        totalAmount: totalPrice,
        deliveryFee: isGlobalCollectionOrder ? 0 : deliveryFee,
        serviceFee: serviceFee,
        smallOrderFee: smallOrderFee,
        tipAmount: tipAmount,
        osmDistance: osmDistance || 0,
        craveCreditsUsed: 0,
        paystackSubaccountCode: restaurants.find(r => r.id === cart[0]?.restaurantId)?.paystackSubaccountCode || '',
        paymentMethod: 'online',
        paymentStatus: 'completed',
        status: 'paid',
        isCollection: isGlobalCollectionOrder,
        orderType: isGlobalCollectionOrder ? 'collection' : 'delivery',
        debtRepaidInOrder,
        location: effectiveDeliveryLocation || profile?.location || {
          lat: activeRest?.lat || 0,
          lng: activeRest?.lng || 0,
          address: `In-Store Collection: ${activeRest?.address || activeRest?.name || 'Restaurant'}`,
          postalCode: ''
        },
        pickupLocation: {
          lat: selectedRestaurant?.lat || 0,
          lng: selectedRestaurant?.lng || 0,
          address: selectedRestaurant?.address || '',
          postalCode: ''
        },
        createdAt: now,
        specialInstructions: isGlobalCollectionOrder
          ? (specialInstructions.trim() ? `[IN-STORE COLLECTION: Collect at ${activeRest?.address || activeRest?.name || 'Restaurant'}] ${specialInstructions.trim()}` : `[IN-STORE COLLECTION: Collect at ${activeRest?.address || activeRest?.name || 'Restaurant'}]`)
          : specialInstructions.trim(),
        allergiesAndSpecialRequests: specialInstructions.trim(),
        paystackReference: reference,
        deliveryPin: pin,
        is_batched: isBatchActive,
        batchId: isBatchActive ? (candidateOrder.batchId || candidateOrder.id) : null,
        isTestOrder: Boolean(paystackPublicKey?.trim().startsWith('pk_test_') || import.meta.env.VITE_PAYSTACK_PUBLIC_KEY?.startsWith('pk_test_') || profile?.isTestAccount || user?.email?.toLowerCase() === 'appreview@thecrave.co.za'),
        isTestPayment: Boolean(paystackPublicKey?.trim().startsWith('pk_test_') || import.meta.env.VITE_PAYSTACK_PUBLIC_KEY?.startsWith('pk_test_') || profile?.isTestAccount || user?.email?.toLowerCase() === 'appreview@thecrave.co.za'),
        paymentMode: (paystackPublicKey?.trim().startsWith('pk_test_') || import.meta.env.VITE_PAYSTACK_PUBLIC_KEY?.startsWith('pk_test_') || profile?.isTestAccount || user?.email?.toLowerCase() === 'appreview@thecrave.co.za') ? 'test' : 'live',
      };

      if (isBatchDiscountEligible && candidateOrder) {
        await updateOriginalCustomerCredits(candidateOrder);
      }

      const docRef = await addDoc(collection(db, 'orders'), orderData);
      const completeOrder = { id: docRef.id, ...orderData } as IOrder;

      // Dispatch as soon as the order is persisted, independent of receipt email.
      void user!.getIdToken()
        .then((idToken) => notifyRestaurantOfNewOrder(docRef.id, idToken))
        .catch((error) => console.error('[Order Push] Could not authenticate restaurant notification:', error));
      
      await sendOrderReceipt(completeOrder);
      
      const userRef = doc(db, 'users', user!.uid);
      const userUpdatePayload: any = {
        lastOrderDate: now,
        isUnpaid: false
      };
      await updateDoc(userRef, userUpdatePayload);

      const createdOrderId = docRef.id;
      const rName = cart[0]?.restaurantName || 'the restaurant';
      clearCart();
      setPostOrderModal({
        id: createdOrderId,
        restaurantName: rName,
        text: specialInstructions.trim()
      });
    } catch (err) {
      console.error('Failed to verify payment or save order:', err);
      alert('We could not verify your payment. Reference: ' + reference);
    } finally {
      setLoading(false);
    }
  };

  const renderBatchCountdownBanner = () => {
    if (isBatchOptedOut || !candidateOrder || timeRemainingSeconds <= 0) return null;

    const progressPercent = Math.min(100, Math.max(0, (timeRemainingSeconds / 300) * 100));

    return (
      <motion.div 
        initial={{ opacity: 0, y: -10 }}
        animate={{ opacity: 1, y: 0 }}
        className="mb-8 p-5 md:p-6 rounded-3xl bg-gradient-to-r from-amber-500/20 via-stone-900/90 to-emerald-500/20 border-2 border-amber-500/40 backdrop-blur-xl shadow-2xl overflow-hidden relative"
      >
        <button
          onClick={() => setIsBatchOptedOut(true)}
          className="absolute top-3.5 right-3.5 p-1.5 rounded-full bg-white/10 hover:bg-white/20 text-white/60 hover:text-white transition-all cursor-pointer z-20"
          title="Close countdown to cancel batch delivery"
        >
          <X size={16} />
        </button>

        <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 relative z-10 pr-6 sm:pr-0">
          <div className="flex items-center gap-4 min-w-0">
            <div className="w-12 h-12 rounded-2xl bg-amber-500/20 border border-amber-500/40 text-amber-400 flex items-center justify-center shrink-0 shadow-lg shadow-amber-500/10 animate-pulse">
              <Zap size={24} className="fill-amber-400/30" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-xs md:text-sm font-black uppercase tracking-widest text-amber-400">
                  ⚡ 5-Minute Batch Window Active
                </span>
                <span className="px-2.5 py-0.5 bg-amber-500/20 text-amber-300 border border-amber-500/40 text-[9px] font-black uppercase rounded-full tracking-wider">
                  {candidateOrder.isOwnOrder ? "Your Recent Order" : "Batch Order Window"}
                </span>
              </div>
              <p className="text-xs text-white/90 font-medium mt-1 leading-relaxed">
                {candidateOrder.isOwnOrder
                  ? `You recently placed an order at ${selectedRestaurant?.name || 'this restaurant'}! Order again within 5 minutes of your original order time to get a delivery discount or close count down to cancel batch delivery.`
                  : `An active delivery run is open at ${selectedRestaurant?.name || 'this restaurant'}! Finish ordering within the 5-minute window of the original order time to get a delivery discount or close count down to cancel batch delivery.`}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3 self-end sm:self-center shrink-0">
            <div className="bg-stone-950/90 border border-amber-500/50 px-3.5 py-2 rounded-2xl flex items-center gap-2.5 shadow-inner">
              <Clock size={18} className="text-amber-400 animate-spin" style={{ animationDuration: '6s' }} />
              <div className="flex flex-col text-right">
                <span className="text-[9px] font-black uppercase text-amber-400/70 tracking-widest leading-none">Time Left</span>
                <span className="text-xl font-black font-mono text-amber-400 tracking-tight leading-none mt-1">
                  {countdownText || "05:00"}
                </span>
              </div>
            </div>

            <button
              onClick={() => setIsBatchOptedOut(true)}
              className="px-3 py-2 bg-red-500/20 hover:bg-red-500/30 border border-red-500/40 text-red-300 hover:text-white text-xs font-bold uppercase tracking-wider rounded-xl transition-all flex items-center gap-1.5 cursor-pointer shrink-0"
            >
              <X size={14} />
              <span>Cancel Batch</span>
            </button>
          </div>
        </div>

        {/* Animated Progress Bar */}
        <div className="mt-4 w-full bg-white/10 h-2 rounded-full overflow-hidden p-0.5 border border-white/5">
          <motion.div 
            className="h-full bg-gradient-to-r from-amber-400 via-amber-300 to-emerald-400 rounded-full shadow-[0_0_12px_rgba(245,158,11,0.5)]"
            style={{ width: `${progressPercent}%` }}
            transition={{ duration: 0.5 }}
          />
        </div>
      </motion.div>
    );
  };

  if (authLoading) {
    return (
      <div className="flex flex-col justify-center items-center h-screen bg-bg-light gap-4">
        <Loader2 className="animate-spin text-primary" size={48} />
        <p className="text-text-dim font-bold animate-pulse text-sm text-center px-6">Accessing The Crave Network...</p>
      </div>
    );
  }


  return (
    <div className="relative min-h-screen">
      {/* Location Analysis & Prompt Modal */}
      <AnimatePresence>
        {showLocationModal && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 overflow-y-auto bg-black/80 backdrop-blur-md flex items-center justify-center p-4 py-8"
            onClick={() => setShowLocationModal(false)}
          >
            <motion.div
              initial={{ scale: 0.9, y: 20 }}
              animate={{ scale: 1, y: 0 }}
              exit={{ scale: 0.9, y: 20 }}
              className="bg-[#121212] border border-white/10 rounded-[2.5rem] max-w-2xl w-full p-6 sm:p-8 md:p-10 text-left shadow-2xl relative overflow-hidden"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="absolute -top-12 -right-12 w-48 h-48 bg-primary/20 rounded-full blur-3xl pointer-events-none" />
              <div className="absolute -bottom-12 -left-12 w-48 h-48 bg-emerald-500/10 rounded-full blur-3xl pointer-events-none" />

              <div className="flex items-center justify-between mb-6">
                <div className="flex items-center gap-3.5">
                  <div className="w-12 h-12 rounded-2xl bg-primary/10 border border-primary/20 flex items-center justify-center text-primary">
                    <Compass size={26} className="animate-spin-slow" />
                  </div>
                  <div>
                    <h2 className="text-2xl md:text-3xl font-black text-white italic uppercase tracking-tight">Delivery Location Check</h2>
                    <p className="text-xs text-white/50 font-bold uppercase tracking-widest">Select your active location for today's order</p>
                  </div>
                </div>
                <button
                  onClick={() => setShowLocationModal(false)}
                  className="p-2.5 hover:bg-white/10 rounded-full text-white/40 hover:text-white transition-colors cursor-pointer"
                >
                  <X size={20} />
                </button>
              </div>

              {locationDistanceKm !== null && locationDistanceKm > 0.1 && (
                <div className="mb-6 p-4 rounded-2xl bg-amber-500/10 border border-amber-500/30 text-amber-200 text-xs font-bold leading-relaxed flex items-center gap-3">
                  <AlertCircle size={20} className="text-amber-400 shrink-0" />
                  <div>
                    We noticed your current GPS position is <span className="text-amber-300 font-black">{locationDistanceKm < 1 ? `${Math.round(locationDistanceKm * 1000)} meters` : `${locationDistanceKm.toFixed(1)} km`}</span> away from your saved profile location. Would you like to use your <strong className="text-white">Current Location</strong> or your <strong className="text-white">Saved Profile Location</strong> for today's order?
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 md:grid-cols-2 gap-6 my-6">
                {/* Option A: Current Location (Temporary) */}
                <div className={cn(
                  "p-6 rounded-3xl border transition-all flex flex-col justify-between gap-4 cursor-pointer relative overflow-hidden",
                  effectiveDeliveryLocation?.isTemporary 
                    ? "bg-emerald-500/10 border-emerald-500/50 shadow-xl shadow-emerald-500/10" 
                    : "bg-white/5 border-white/10 hover:border-emerald-500/40 hover:bg-white/[0.08]"
                )}
                onClick={handleSelectTemporaryLocation}
                >
                  <div>
                    <div className="flex items-center justify-between gap-2 mb-3 flex-wrap">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="px-3 py-1 bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 font-black text-[9px] uppercase rounded-full tracking-wider flex items-center gap-1">
                          <Navigation size={10} /> {detectedGpsLocation?.origin === 'map' ? 'Selected Map Pin' : 'Live Device GPS'}
                        </span>
                        {isAnalyzingLocation && (
                          <span className="px-2.5 py-0.5 bg-primary/20 text-primary border border-primary/30 font-black text-[9px] uppercase rounded-full tracking-wider flex items-center gap-1 animate-pulse">
                            <Loader2 size={10} className="animate-spin" /> Scanning
                          </span>
                        )}
                      </div>
                      {effectiveDeliveryLocation?.isTemporary && (
                        <CheckCircle2 size={18} className="text-emerald-400 shrink-0" />
                      )}
                    </div>
                    <h3 className="text-lg font-black text-white italic uppercase tracking-tight mb-1">
                      Current Device Location
                    </h3>
                    <p className="text-xs text-white/70 font-semibold mb-2 whitespace-normal break-words max-w-full leading-relaxed">
                      {isAnalyzingLocation ? 'Acquiring device GPS location...' : detectedGpsLocation ? formatDisplayAddress(detectedGpsLocation) : gpsDetectionError || 'Your current GPS location is unavailable. Retry location or choose a pin on the map.'}
                    </p>

                    {/* Manual Address Search Input */}
                    <div className="mb-3" onClick={(e) => e.stopPropagation()}>
                      <form onSubmit={handleSearchManualAddress} className="flex gap-2">
                        <input
                          type="text"
                          value={manualAddressSearch}
                          onChange={(e) => {
                            const val = e.target.value;
                            setManualAddressSearch(val);
                            if (val.trim().length >= 2) {
                              handleSearchManualAddress(undefined, val);
                            } else {
                              setAddressSearchResults([]);
                            }
                          }}
                          placeholder="Type area, ward, or landmark (e.g. ward 89, thorntree, maponya)..."
                          className="flex-1 bg-black/40 border border-white/15 rounded-xl px-3 py-2 text-xs text-white placeholder-white/40 focus:outline-none focus:border-emerald-400 font-medium"
                        />
                        <button
                          type="submit"
                          disabled={isSearchingAddress || !manualAddressSearch.trim()}
                          className="px-3 py-2 bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/30 disabled:opacity-40 text-emerald-300 rounded-xl text-xs font-bold shrink-0 transition-colors cursor-pointer"
                        >
                          {isSearchingAddress ? <Loader2 size={14} className="animate-spin text-emerald-400" /> : 'Search'}
                        </button>
                      </form>

                      {addressSearchResults.length > 0 && (
                        <div className="mt-2 bg-stone-900 border border-emerald-500/30 rounded-xl overflow-hidden divide-y divide-white/10 max-h-48 overflow-y-auto shadow-2xl">
                          {addressSearchResults.map((res, i) => (
                            <button
                              key={i}
                              type="button"
                              onClick={() => handleSelectSearchResult(res)}
                              className="w-full text-left p-2.5 hover:bg-emerald-500/20 text-xs text-white transition-colors flex items-start gap-2 cursor-pointer"
                            >
                              <MapPin size={14} className="text-emerald-400 shrink-0 mt-0.5" />
                              <div className="min-w-0 flex-1">
                                <div className="font-bold text-white text-xs truncate">
                                  {res.display_name}
                                </div>
                                {res.subTitle && (
                                  <div className="text-[10px] text-emerald-300/80 font-medium truncate mt-0.5">
                                    {res.category ? `${res.category} • ` : ''}{res.subTitle}
                                  </div>
                                )}
                              </div>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>

                    {/* Interactive Map View */}
                    {(() => {
                      const mapLocation = effectiveDeliveryLocation || detectedGpsLocation || profile?.location;
                      const displayLat = mapLocation?.lat ?? DEFAULT_OPERATIONAL_LOCATION.lat;
                      const displayLng = mapLocation?.lng ?? DEFAULT_OPERATIONAL_LOCATION.lng;
                      return (
                        <div className="my-2 h-40 rounded-2xl overflow-hidden border border-white/10 relative z-0" onClick={(e) => e.stopPropagation()}>
                          <MapContainer
                            center={[displayLat, displayLng]}
                            zoom={14}
                            style={{ height: '100%', width: '100%' }}
                            zoomControl={false}
                          >
                            <TileLayer
                              url={getMapTileConfig().url}
                              attribution={getMapTileConfig().attribution}
                              maxZoom={19}
                            />
                            <Marker
                              position={[displayLat, displayLng]}
                              draggable={true}
                              eventHandlers={{
                                dragend: (e) => {
                                  const marker = e.target;
                                  const pos = marker.getLatLng();
                                  handlePinTemporaryLocation(pos.lat, pos.lng);
                                }
                              }}
                            />
                            <RecenterOrderMap lat={displayLat} lng={displayLng} />
                            <SignedStoreMarkers 
                              restaurants={restaurants} 
                              onSelectRestaurant={(rest) => {
                                setSelectedRestaurant(rest);
                                setShowLocationModal(false);
                              }} 
                            />
                            <OrderMapClickHandler onSelectLocation={handlePinTemporaryLocation} />
                          </MapContainer>
                        </div>
                      );
                    })()}

                    <p className="text-[10px] text-emerald-300/80 leading-relaxed font-medium mb-1">
                      💡 Click map or drag marker to set precise temporary pin.
                    </p>
                    <p className="text-[11px] text-white/40 leading-relaxed font-medium">
                      ⚡ Used strictly for today's order. <strong className="text-white/60">Will NOT save to profile</strong>.
                    </p>
                  </div>

                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      handleSelectTemporaryLocation();
                    }}
                    className="w-full py-3 bg-emerald-500 hover:bg-emerald-400 text-black font-black text-xs uppercase tracking-widest rounded-xl transition-all shadow-lg shadow-emerald-500/20 cursor-pointer text-center"
                  >
                    {isAnalyzingLocation ? 'Detecting Signal...' : 'Use Current / Pinned Location'}
                  </button>
                </div>

                {/* Option B: Saved Profile Location */}
                <div className={cn(
                  "p-6 rounded-3xl border transition-all flex flex-col justify-between gap-6 cursor-pointer relative overflow-hidden",
                  (effectiveDeliveryLocation && !effectiveDeliveryLocation.isTemporary)
                    ? "bg-primary/10 border-primary/50 shadow-xl shadow-primary/10"
                    : "bg-white/5 border-white/10 hover:border-primary/40 hover:bg-white/[0.08]"
                )}
                onClick={handleSelectProfileLocation}
                >
                  <div>
                    <div className="flex items-center justify-between gap-2 mb-3">
                      <span className="px-3 py-1 bg-white/10 text-white/80 border border-white/10 font-black text-[9px] uppercase rounded-full tracking-wider flex items-center gap-1">
                        <MapPin size={10} /> Saved Profile Location
                      </span>
                      {(effectiveDeliveryLocation && !effectiveDeliveryLocation.isTemporary) && (
                        <CheckCircle2 size={18} className="text-primary shrink-0" />
                      )}
                    </div>
                    <h3 className="text-lg font-black text-white italic uppercase tracking-tight mb-2">Saved Delivery Address</h3>
                    <p className="text-xs text-white/70 font-semibold mb-3 whitespace-normal break-words max-w-full leading-relaxed">
                      {profile?.location?.address || 'Your saved profile delivery address'}
                    </p>
                    <p className="text-[11px] text-white/40 leading-relaxed font-medium">
                      🏠 Delivers to your registered address in profile. Only restaurants near your profile location will be shown.
                    </p>
                  </div>

                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      handleSelectProfileLocation();
                    }}
                    disabled={!profile?.location?.address}
                    className="w-full py-3 bg-primary hover:opacity-90 disabled:opacity-40 disabled:cursor-not-allowed text-white font-black text-xs uppercase tracking-widest rounded-xl transition-all shadow-lg shadow-primary/20 cursor-pointer text-center"
                  >
                    Use Saved Profile Address
                  </button>
                </div>
              </div>

              <div className="pt-4 border-t border-white/10 flex items-center justify-between">
                <button
                  onClick={() => redetectGpsLocation()}
                  disabled={isAnalyzingLocation}
                  className="text-xs text-white/50 hover:text-white font-bold flex items-center gap-1.5 transition-colors cursor-pointer"
                >
                  <RefreshCw size={12} className={cn(isAnalyzingLocation && "animate-spin")} />
                  <span>{isAnalyzingLocation ? 'Scanning GPS...' : 'Re-scan current location'}</span>
                </button>

                <button
                  onClick={() => setShowLocationModal(false)}
                  className="text-xs text-white/40 hover:text-white font-bold uppercase tracking-wider transition-colors cursor-pointer"
                >
                  Close
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Profile Creation Modal Before Payment */}
      <AnimatePresence>
        {showProfileRequiredModal && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 bg-black/85 backdrop-blur-md flex items-center justify-center p-4 overflow-y-auto py-8"
            onClick={() => setShowProfileRequiredModal(false)}
          >
            <motion.div
              initial={{ scale: 0.9, y: 20 }}
              animate={{ scale: 1, y: 0 }}
              exit={{ scale: 0.9, y: 20 }}
              className="bg-stone-900 border border-primary/30 rounded-[2.5rem] max-w-lg w-full p-6 sm:p-8 shadow-2xl relative overflow-hidden text-left"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between mb-6">
                <div className="flex items-center gap-3">
                  <div className="w-12 h-12 rounded-2xl bg-primary/20 border border-primary/30 text-primary flex items-center justify-center shrink-0">
                    <UserPlus size={24} />
                  </div>
                  <div>
                    <h3 className="text-xl font-black text-white italic uppercase tracking-tight">Create Profile Before Payment</h3>
                    <p className="text-[10px] text-primary font-bold uppercase tracking-widest">Customer Details Required for Order &amp; Receipt</p>
                  </div>
                </div>
                <button
                  onClick={() => setShowProfileRequiredModal(false)}
                  className="p-2 hover:bg-white/10 rounded-full text-white/40 hover:text-white transition-colors cursor-pointer"
                >
                  <X size={20} />
                </button>
              </div>

              {!user ? (
                <div className="space-y-4 mb-6">
                  <div className="p-4 rounded-2xl bg-amber-500/10 border border-amber-500/30 text-amber-200 text-xs font-semibold leading-relaxed">
                    🔑 You are currently browsing as a guest. Please sign in or create an account to save your customer profile and proceed to secure payment.
                  </div>
                  <button
                    onClick={() => navigate(`/login?redirect=${encodeURIComponent('/order')}`)}
                    className="w-full py-4 bg-primary hover:bg-primary-dark text-white font-bold text-sm uppercase tracking-wider rounded-xl transition-all shadow-lg flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <LogIn size={18} />
                    <span>Sign In or Register Account</span>
                  </button>
                </div>
              ) : (
                <form onSubmit={handleSaveProfileAndProceed} className="space-y-4">
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[10px] font-black uppercase text-stone-400 tracking-wider mb-1">First Name *</label>
                      <input
                        type="text"
                        required
                        value={profileForm.firstName}
                        onChange={(e) => setProfileForm(p => ({ ...p, firstName: e.target.value }))}
                        placeholder="e.g. John"
                        className="w-full bg-black/50 border border-white/15 rounded-xl px-3.5 py-3 text-sm text-white focus:outline-none focus:border-primary"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-black uppercase text-stone-400 tracking-wider mb-1">Last Name *</label>
                      <input
                        type="text"
                        required
                        value={profileForm.lastName}
                        onChange={(e) => setProfileForm(p => ({ ...p, lastName: e.target.value }))}
                        placeholder="e.g. Dlamini"
                        className="w-full bg-black/50 border border-white/15 rounded-xl px-3.5 py-3 text-sm text-white focus:outline-none focus:border-primary"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-[10px] font-black uppercase text-stone-400 tracking-wider mb-1">Phone Number (WhatsApp / Mobile) *</label>
                    <input
                      type="tel"
                      required
                      value={profileForm.phone}
                      onChange={(e) => setProfileForm(p => ({ ...p, phone: e.target.value }))}
                      placeholder="e.g. 071 234 5678"
                      className="w-full bg-black/50 border border-white/15 rounded-xl px-3.5 py-3 text-sm text-white focus:outline-none focus:border-primary"
                    />
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="block text-[10px] font-black uppercase text-stone-400 tracking-wider">Delivery Address *</label>
                      <button
                        type="button"
                        onClick={() => {
                          setShowProfileRequiredModal(false);
                          setShowLocationModal(true);
                        }}
                        className="text-[10px] text-primary font-bold hover:underline flex items-center gap-1 cursor-pointer"
                      >
                        <Compass size={12} /> Detect / Pin on Map
                      </button>
                    </div>
                    <input
                      type="text"
                      required
                      value={profileForm.address}
                      onChange={(e) => setProfileForm(p => ({ ...p, address: e.target.value }))}
                      placeholder="Street address, area, or suburb..."
                      className="w-full bg-black/50 border border-white/15 rounded-xl px-3.5 py-3 text-sm text-white focus:outline-none focus:border-primary"
                    />
                  </div>

                  <div className="pt-2">
                    <button
                      type="submit"
                      disabled={isSavingProfileBeforePayment}
                      className="w-full py-4 bg-primary hover:bg-primary-dark text-white font-black text-sm uppercase tracking-wider rounded-xl transition-all shadow-xl flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                    >
                      {isSavingProfileBeforePayment ? <Loader2 className="animate-spin" /> : <CheckCircle2 size={18} />}
                      <span>{isSavingProfileBeforePayment ? 'Saving Profile...' : 'Save Profile & Proceed to Payment'}</span>
                    </button>
                  </div>
                </form>
              )}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Auth Required Modal for Promotional Links & QR Visitors */}
      <AnimatePresence>
        {authRequiredModal?.show && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 bg-black/80 backdrop-blur-md flex items-center justify-center p-4"
            onClick={() => setAuthRequiredModal(null)}
          >
            <motion.div
              initial={{ scale: 0.9, y: 20 }}
              animate={{ scale: 1, y: 0 }}
              exit={{ scale: 0.9, y: 20 }}
              className="bg-stone-900 border border-white/10 rounded-3xl max-w-md w-full p-6 text-center shadow-2xl relative overflow-hidden"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="w-16 h-16 rounded-2xl bg-amber-500/10 border border-amber-500/20 text-amber-400 flex items-center justify-center mx-auto mb-4">
                <LogIn size={32} />
              </div>
              <h3 className="text-xl font-black text-white italic uppercase tracking-tight mb-2">
                Sign In Required
              </h3>
              <p className="text-xs text-stone-300 leading-relaxed mb-6 font-medium">
                Please sign in or create a Crave account to check if your location is within <span className="text-amber-400 font-bold">{authRequiredModal.restaurantName}</span>'s delivery range and start adding food to your cart.
              </p>
              <div className="flex flex-col gap-2.5">
                <button
                  onClick={() => {
                    const rId = authRequiredModal.restaurantId || selectedRestaurant?.id;
                    const redirectParam = rId ? `/order?restaurantId=${rId}` : '/order';
                    navigate(`/login?redirect=${encodeURIComponent(redirectParam)}`);
                    setAuthRequiredModal(null);
                  }}
                  className="w-full bg-primary hover:bg-primary/90 text-white font-bold py-3 px-4 rounded-xl text-xs flex items-center justify-center gap-2 shadow-lg cursor-pointer transition-all"
                >
                  <LogIn size={16} />
                  Sign In or Create Account
                </button>
                <button
                  onClick={() => setAuthRequiredModal(null)}
                  className="w-full bg-white/5 hover:bg-white/10 text-stone-400 font-bold py-2.5 px-4 rounded-xl text-xs cursor-pointer transition-all"
                >
                  Continue Browsing Menu
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Out of Delivery Range Modal */}
      <AnimatePresence>
        {outOfRangeModal?.show && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 bg-black/80 backdrop-blur-md flex items-center justify-center p-4"
            onClick={() => setOutOfRangeModal(null)}
          >
            <motion.div
              initial={{ scale: 0.9, y: 20 }}
              animate={{ scale: 1, y: 0 }}
              exit={{ scale: 0.9, y: 20 }}
              className="bg-stone-900 border border-white/10 rounded-3xl max-w-md w-full p-6 text-center shadow-2xl relative overflow-hidden"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="w-16 h-16 rounded-2xl bg-red-500/10 border border-red-500/20 text-red-400 flex items-center justify-center mx-auto mb-4">
                <AlertCircle size={32} />
              </div>
              <h3 className="text-xl font-black text-white italic uppercase tracking-tight mb-2">
                Outside Delivery Area
              </h3>
              <p className="text-xs text-stone-300 leading-relaxed mb-6 font-medium">
                Your current delivery location is <span className="text-red-400 font-bold">{outOfRangeModal.distanceKm?.toFixed(1)} km</span> away from <span className="text-white font-bold">{outOfRangeModal.restaurantName}</span>, which exceeds their maximum delivery perimeter of <span className="text-amber-400 font-bold">{outOfRangeModal.maxRadiusKm || 6} km</span>.
              </p>
              <div className="flex flex-col gap-2.5">
                <button
                  onClick={() => {
                    setOutOfRangeModal(null);
                    setShowLocationModal(true);
                  }}
                  className="w-full bg-red-500 hover:bg-red-600 text-white font-bold py-3 px-4 rounded-xl text-xs flex items-center justify-center gap-2 shadow-lg cursor-pointer transition-all"
                >
                  <MapPin size={16} />
                  Change Delivery Location
                </button>
                <button
                  onClick={() => {
                    setOutOfRangeModal(null);
                    setView('restaurants');
                  }}
                  className="w-full bg-white/5 hover:bg-white/10 text-stone-300 font-bold py-2.5 px-4 rounded-xl text-xs cursor-pointer transition-all border border-white/10"
                >
                  Browse Nearby Outlets
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Crave Credits Tutorial Overlay Modal */}
      <AnimatePresence>
        {showTutorialModal && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 overflow-y-auto bg-black/80 backdrop-blur-md flex items-start sm:items-center justify-center p-4 py-8 md:py-12"
            onClick={handleCloseTutorial}
          >
            <motion.div
              initial={{ scale: 0.9, y: 20 }}
              animate={{ scale: 1, y: 0 }}
              exit={{ scale: 0.9, y: 20 }}
              className="bg-[#121212] border border-white/10 rounded-[2.5rem] max-w-3xl w-full p-8 md:p-10 text-left shadow-2xl relative overflow-y-auto max-h-[85vh] sm:max-h-none scrollbar-thin"
              onClick={(e) => e.stopPropagation()}
            >
              {/* Background accent glow */}
              <div className="absolute -top-12 -right-12 w-48 h-48 bg-primary/20 rounded-full blur-3xl pointer-events-none" />
              <div className="absolute -bottom-12 -left-12 w-48 h-48 bg-amber-500/10 rounded-full blur-3xl pointer-events-none" />

              <div className="flex items-center justify-between mb-8">
                <div className="flex items-center gap-4">
                  <div className="w-14 h-14 rounded-2xl bg-amber-500/10 border border-amber-500/20 flex items-center justify-center text-amber-400">
                    <Sparkles size={28} className="animate-pulse" />
                  </div>
                  <div>
                    <h2 className="text-2xl md:text-3xl font-black text-white italic uppercase tracking-tight">Customer Benefits Guide</h2>
                    <p className="text-xs md:text-sm text-amber-400 font-bold uppercase tracking-widest">Automatic Delivery Fee Discounts &amp; Perks</p>
                  </div>
                </div>
                <button
                  onClick={handleCloseTutorial}
                  className="p-3 hover:bg-white/5 rounded-full text-white/40 hover:text-white transition-colors cursor-pointer"
                >
                  <X size={22} />
                </button>
              </div>

              <div className="space-y-6">
                <div className="p-4 rounded-2xl bg-gradient-to-r from-amber-500/10 to-orange-500/10 border border-amber-500/20 text-white font-semibold text-sm sm:text-base leading-relaxed">
                  Spend <strong className="text-amber-400 font-extrabold underline">R160+</strong> on selected outlets and get <strong className="text-emerald-400 font-extrabold">FREE Delivery (or R15.00 OFF)</strong> applied automatically at checkout!
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  {/* Silver Tier Card */}
                  <div className="p-5 rounded-3xl bg-slate-500/15 border border-slate-500/35 flex flex-col justify-between gap-3 shadow-xl">
                    <div>
                      <span className="px-3 py-1 bg-slate-100 text-slate-900 text-[10px] font-black uppercase rounded-full tracking-widest shadow-md inline-block mb-2">
                        Silver Outlets (16% Silver)
                      </span>
                      <p className="text-sm md:text-base text-slate-100 font-bold leading-snug italic">
                        "Spend R160+ and get R15.00 OFF your delivery fee!"
                      </p>
                    </div>
                    <div className="text-xs text-white/70 font-semibold pt-3 border-t border-white/10">
                      Unlocked automatically on food subtotal <span className="text-emerald-400 font-black">R160 or more</span>.
                    </div>
                  </div>

                  {/* Gold Tier Card */}
                  <div className="p-5 rounded-3xl bg-amber-500/15 border border-amber-500/35 flex flex-col justify-between gap-3 shadow-xl">
                    <div>
                      <span className="px-3 py-1 bg-amber-400 text-amber-950 text-[10px] font-black uppercase rounded-full tracking-widest shadow-md inline-block mb-2">
                        Gold Outlets (18% Gold)
                      </span>
                      <p className="text-sm md:text-base text-amber-100 font-bold leading-snug italic">
                        "Spend R120+ and get R15.00 OFF your delivery fee!"
                      </p>
                    </div>
                    <div className="text-xs text-white/70 font-semibold pt-3 border-t border-white/10">
                      Unlocked automatically on food subtotal <span className="text-emerald-400 font-black">R120 or more</span>.
                    </div>
                  </div>

                  {/* Basic Tier Card */}
                  <div className="p-5 rounded-3xl bg-amber-900/20 border border-amber-700/40 flex flex-col justify-between gap-3 shadow-xl">
                    <div>
                      <span className="px-3 py-1 bg-amber-800 text-amber-100 text-[10px] font-black uppercase rounded-full tracking-widest shadow-md border border-amber-600/50 inline-block mb-2">
                        Basic Outlets (13% Basic)
                      </span>
                      <p className="text-sm md:text-base text-amber-100 font-bold leading-snug italic">
                        "Spend R220+ and get R15.00 OFF your delivery fee!"
                      </p>
                    </div>
                    <div className="text-xs text-white/70 font-semibold pt-3 border-t border-white/10">
                      Unlocked automatically on food subtotal <span className="text-emerald-400 font-black">R220 or more</span>.
                    </div>
                  </div>
                </div>
              </div>

              <div className="mt-8 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-6 pt-6 border-t border-white/10">
                <label className="flex items-center gap-3 cursor-pointer group select-none">
                  <div className="relative flex items-center justify-center">
                    <input
                      type="checkbox"
                      checked={dontShowAgain}
                      onChange={(e) => setDontShowAgain(e.target.checked)}
                      className="sr-only"
                    />
                    <div className={`w-6 h-6 rounded-lg border-2 flex items-center justify-center transition-all ${
                      dontShowAgain 
                        ? 'border-emerald-400 bg-emerald-400/20 text-emerald-400' 
                        : 'border-white/20 hover:border-white/40 bg-white/5'
                    }`}>
                      {dontShowAgain && <Check size={14} className="stroke-[3]" />}
                    </div>
                  </div>
                  <span className="text-sm text-white/60 group-hover:text-white/80 font-bold transition-colors">
                    Don't show this again
                  </span>
                </label>

                <button
                  onClick={handleCloseTutorial}
                  className="w-full sm:w-auto px-8 py-3.5 bg-primary hover:opacity-90 text-white rounded-xl font-black text-xs uppercase tracking-widest transition-all cursor-pointer shadow-lg shadow-primary/20 text-center"
                >
                  Got It, Let's Order!
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Background Layer */}
      <div className="fixed inset-0 z-0 bg-[#0a0a0a] pointer-events-none">
        <div 
          className="absolute inset-0 bg-cover bg-center bg-no-repeat opacity-25"
          style={{ backgroundImage: `url('https://images.unsplash.com/photo-1555396273-367ea4eb4db5?auto=format&fit=crop&q=80&w=2074')` }}
        />
        <div className="absolute inset-0 bg-gradient-to-b from-black/75 via-stone-950/85 to-black/95" />
      </div>

      <div className="relative z-10 max-w-6xl mx-auto px-4 pt-6 md:pt-10 pb-8 flex flex-col">
        {/* Navigation Breadcrumbs / Header */}
        <div className="mb-12 flex flex-col md:flex-row md:items-center justify-between gap-6 border-b border-white/5 pb-6">
          <div>
            <div className="flex items-center gap-4 mb-2">
              <AnimatePresence mode="wait">
                {view !== 'restaurants' && (
                  <motion.button
                    initial={{ opacity: 0, x: -10 }}
                    animate={{ opacity: 1, x: 0 }}
                    exit={{ opacity: 0, x: -10 }}
                    onClick={() => setView(view === 'cart' ? 'menu' : 'restaurants')}
                    className="p-2 bg-white/5 hover:bg-white/10 rounded-full text-white/60 hover:text-white transition-all"
                  >
                    <ArrowLeft size={20} />
                  </motion.button>
                )}
              </AnimatePresence>
              <h1 className="text-4xl md:text-5xl font-black text-white tracking-tighter uppercase italic leading-none">
                {view === 'restaurants' ? 'Choose Restaurant' : view === 'menu' ? selectedRestaurant?.name : 'Your Selection'}
              </h1>
            </div>
            {view === 'menu' && selectedRestaurant ? (
              <div className="text-white/60 font-bold uppercase tracking-wider text-[11px] ml-1 flex items-center gap-3 flex-wrap mt-2">
                <span className="text-primary font-black">{selectedRestaurant.category || 'CATERING'}</span>
                <span className="text-white/20">•</span>
                <span className="flex items-center gap-1 text-amber-400 font-extrabold">
                  <Star size={12} className="fill-amber-400 text-amber-400 shrink-0" />
                  {selectedRestaurant.rating ? selectedRestaurant.rating.toFixed(1) : '4.5'}
                </span>
                <span className="text-white/20">•</span>
                <span className="flex items-center gap-1 text-white/80 font-extrabold">
                  <MapPin size={12} className="text-primary shrink-0" />
                  {(() => {
                    const activeLoc = effectiveDeliveryLocation || profile?.location;
                    return (activeLoc?.lat && activeLoc?.lng && selectedRestaurant.lat && selectedRestaurant.lng)
                      ? `${getDistance(activeLoc.lat, activeLoc.lng, selectedRestaurant.lat, selectedRestaurant.lng).toFixed(1)} km away`
                      : 'Distance N/A';
                  })()}
                </span>
              </div>
            ) : (
              <p className="text-white/40 font-bold uppercase tracking-[0.2em] text-[10px] ml-1">
                {view === 'restaurants' ? 'Select a partner restaurant' : 'Review your order items'}
              </p>
            )}
          </div>

          <div className="flex flex-col items-end gap-2">
            {view === 'restaurants' && (
              <button
                type="button"
                onClick={() => setShowLocationModal(true)}
                className="max-w-[min(18rem,80vw)] truncate rounded-xl border border-emerald-400/35 bg-emerald-400/10 px-3 py-2 text-[10px] font-black uppercase tracking-wide text-emerald-100 hover:bg-emerald-400/20"
                aria-label="Choose delivery location"
              >
                <MapPin size={13} className="mr-1 inline" />
                {effectiveDeliveryLocation?.address || 'Choose delivery location'}
              </button>
            )}
            <CustomerBenefitsGuideBadge 
              onOpenTutorial={() => setShowTutorialModal(true)}
            />
          </div>
        </div>



        {initialLoading ? (
          <div className="flex-1 flex flex-col items-center justify-center gap-6">
            <Loader2 className="animate-spin text-primary" size={64} />
            <p className="text-white/30 font-black uppercase tracking-[0.3em] text-sm animate-pulse">Syncing Services...</p>
          </div>
        ) : (
          <div className="flex-1">
            {view === 'restaurants' && (
              <div className="space-y-8 animate-fadeIn">
                {/* Promotional Ads Slideshow Banner */}
                {filteredAdImages.length > 0 && (() => {
                  const activeAd = filteredAdImages[currentAdIndex] || filteredAdImages[0];
                  if (!activeAd) return null;
                  return (
                  <div className="relative overflow-hidden w-full h-[300px] sm:h-[400px] md:h-[480px] lg:h-[500px] rounded-[2.5rem] border border-white/10 bg-white/5 shadow-2xl select-none">
                    <AnimatePresence initial={false} mode="wait">
                      <motion.div
                        key={currentAdIndex}
                        initial={{ opacity: 0, x: 100 }}
                        animate={{ opacity: 1, x: 0 }}
                        exit={{ opacity: 0, x: -100 }}
                        transition={{ duration: 0.6, ease: "easeInOut" }}
                        className="absolute inset-0 w-full h-full cursor-pointer overflow-hidden"
                        onClick={() => {
                          const associatedRestaurant = activeAd.restaurantId ? restaurants.find(r => r.id === activeAd.restaurantId) : null;
                          if (associatedRestaurant) {
                            setSelectedRestaurant(associatedRestaurant);
                            setView('menu');
                          }
                        }}
                      >
                        {/* Background glassmorphic layer to fill in any empty space around images */}
                        <div className="absolute inset-0 w-full h-full overflow-hidden select-none pointer-events-none z-0">
                          <img
                            src={activeAd.imageUrl}
                            alt=""
                            className="w-full h-full object-cover scale-110 blur-3xl opacity-50"
                            referrerPolicy="no-referrer"
                            style={{ 
                              imageRendering: 'high-quality',
                              WebkitImageRendering: '-webkit-optimize-contrast'
                            } as unknown as React.CSSProperties}
                          />
                          <div className="absolute inset-0 bg-black/35 backdrop-blur-xl" />
                        </div>

                        {/* Centered Main Image: fully visible, uncropped, high-contrast canvas style */}
                        <div className="absolute inset-0 w-full h-full flex items-center justify-center p-4 sm:p-6 md:p-8 pb-20 sm:pb-24 md:pb-8 z-10">
                          <img
                            src={activeAd.imageUrl}
                            alt={activeAd.restaurantName}
                            className="max-w-full max-h-full object-contain rounded-2xl md:rounded-[1.5rem] shadow-[0_20px_50px_rgba(0,0,0,0.6)] border border-white/10 transition-transform duration-700 hover:scale-[1.01] filter contrast-[1.02] saturate-[1.03] brightness-[1.01]"
                            referrerPolicy="no-referrer"
                            style={{ 
                              imageRendering: 'high-quality',
                              WebkitImageRendering: '-webkit-optimize-contrast',
                              backfaceVisibility: 'hidden',
                              WebkitFontSmoothing: 'subpixel-antialiased'
                            } as unknown as React.CSSProperties}
                          />
                        </div>

                        {/* Floating Glassmorphic Info Card */}
                        <div className="absolute bottom-3 left-3 right-3 md:bottom-6 md:left-6 md:right-auto z-20 p-3 sm:p-4 md:p-5 rounded-2xl md:rounded-[1.25rem] bg-black/60 backdrop-blur-xl border border-white/15 flex flex-row items-center justify-between gap-4 md:gap-8 shadow-2xl max-w-full md:max-w-[450px]">
                          <div className="flex flex-col gap-1 min-w-0">
                            {/* Badges */}
                            <div className="flex flex-row items-center gap-1.5 flex-wrap">
                              <span className="px-2 py-0.5 bg-primary text-white font-black text-[8px] sm:text-[9px] uppercase rounded-full tracking-wider shadow-sm shrink-0">
                                Offer
                              </span>
                              
                              {(() => {
                                const associatedRestaurant = activeAd.restaurantId ? restaurants.find(r => r.id === activeAd.restaurantId) : null;
                                if (!associatedRestaurant) return null;
                                const commPercentage = associatedRestaurant.commissionPercentage ?? 13;
                                const isBronze = commPercentage >= 13 && commPercentage < 16;
                                const isSilver = commPercentage >= 16 && commPercentage < 18;
                                const isGold = commPercentage >= 18;
                                if (isBronze) {
                                  return (
                                    <span className="px-2 py-0.5 bg-amber-800 text-amber-100 border border-amber-600 font-black text-[8px] sm:text-[9px] uppercase rounded-full tracking-wider shadow-sm flex items-center gap-0.5 shrink-0">
                                      <Sparkles size={8} className="text-amber-300 shrink-0" />
                                      Bronze
                                    </span>
                                  );
                                }
                                if (isSilver) {
                                  return (
                                    <span className="px-2 py-0.5 bg-slate-200 text-slate-900 border border-slate-300 font-black text-[8px] sm:text-[9px] uppercase rounded-full tracking-wider shadow-sm flex items-center gap-0.5 shrink-0">
                                      <Sparkles size={8} className="text-slate-700 shrink-0" />
                                      Silver
                                    </span>
                                  );
                                }
                                if (isGold) {
                                  return (
                                    <span className="px-2 py-0.5 bg-amber-400 text-amber-950 border border-amber-300 font-black text-[8px] sm:text-[9px] uppercase rounded-full tracking-wider shadow-sm flex items-center gap-0.5 shrink-0 animate-pulse">
                                      <Sparkles size={8} className="text-amber-950 shrink-0" />
                                      Gold
                                    </span>
                                  );
                                }
                                return null;
                              })()}
                            </div>

                            {/* Restaurant Name */}
                            <h3 className="text-sm sm:text-base md:text-lg font-black text-white italic uppercase tracking-tight truncate leading-tight">
                              {activeAd.restaurantName}
                            </h3>

                            {/* Notification message typed by restaurant */}
                            {activeAd.message && (
                              <p className="text-[11px] sm:text-xs text-amber-200/95 font-medium line-clamp-2 leading-snug mt-0.5 flex items-center gap-1.5">
                                <Bell size={12} className="text-amber-400 shrink-0" />
                                <span>"{activeAd.message}"</span>
                              </p>
                            )}
                          </div>

                          {/* View Menu Button */}
                          <button className="px-4 py-2 bg-white text-black hover:bg-primary hover:text-white font-black text-[9px] sm:text-[10px] uppercase tracking-widest rounded-xl transition-all shadow-md shrink-0 cursor-pointer">
                            View Menu
                          </button>
                        </div>
                      </motion.div>
                    </AnimatePresence>

                    {/* Dots indicator */}
                    {filteredAdImages.length > 1 && (
                      <div className="absolute bottom-6 right-8 z-20 flex gap-2">
                        {filteredAdImages.map((_, idx) => (
                          <button
                            key={idx}
                            onClick={(e) => {
                              e.stopPropagation();
                              setCurrentAdIndex(idx);
                            }}
                            className={`h-2 rounded-full transition-all duration-300 cursor-pointer ${
                              idx === currentAdIndex ? 'w-6 bg-primary' : 'w-2 bg-white/40'
                            }`}
                          />
                        ))}
                      </div>
                    )}
                  </div>
                  );
                })()}

                {/* 1. Cuisine Quick Filters Track */}
                <div className="overflow-x-auto pb-2 -mx-4 px-4 scrollbar-none touch-pan-x select-none [-webkit-overflow-scrolling:touch]">
                  <div className="flex flex-row flex-nowrap gap-2 min-w-max pb-1">
                    {cuisinesList.map((cuisine) => {
                      const isActive = selectedCuisine === cuisine.id;
                      return (
                        <button
                          key={cuisine.id}
                          onClick={() => setSelectedCuisine(cuisine.id)}
                          className={cn(
                            "flex items-center gap-2.5 px-4.5 py-2.5 rounded-full font-black text-[10px] uppercase tracking-wider transition-all duration-300 border cursor-pointer",
                            isActive
                              ? "bg-primary border-primary text-white shadow-lg shadow-primary/20 scale-[1.03]"
                              : "bg-white/5 border-white/10 hover:border-white/20 text-white/60 hover:text-white"
                          )}
                        >
                          <span className="text-sm">{cuisine.emoji}</span>
                          <span>{cuisine.name}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* 2. Interactive Search Area */}
                <div className="flex flex-col md:flex-row gap-4 justify-between items-stretch md:items-center">
                  {/* Search input with custom status */}
                  <div className="relative flex-1">
                    <div className="absolute inset-y-0 left-4 flex items-center pointer-events-none text-white/30">
                      <Search size={16} />
                    </div>
                    <input
                      type="text"
                      placeholder="What are you craving today? Try 'ribs', 'pizza', 'wings'..."
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      className="w-full pl-11 pr-5 py-3.5 bg-white/5 border border-white/10 rounded-2xl text-xs text-white placeholder-white/20 focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary/20 transition-all font-medium"
                    />
                    {showBoth && (
                      <div className="text-[10px] text-primary font-black uppercase tracking-widest flex items-center gap-1.5 mt-2 ml-1 animate-fadeIn">
                        <span className="relative flex h-2 w-2">
                          <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-primary opacity-75"></span>
                          <span className="relative inline-flex rounded-full h-2 w-2 bg-primary"></span>
                        </span>
                        <span>Showing matching kitchens & dishes for "{searchQuery}"</span>
                      </div>
                    )}
                  </div>
                </div>

                {/* 3. Core Grid Content (Optional Sidebar when Cart has items) */}
                <div className={cn(
                  "grid grid-cols-1 gap-12 pb-8",
                  cart.length > 0 ? "lg:grid-cols-4" : "w-full"
                )}>
                  {/* Left Column (Content) */}
                  <div className={cn(
                    "space-y-8",
                    cart.length > 0 ? "lg:col-span-3" : "w-full"
                  )}>
                    {/* A. EXPLORE DISHES (Only shown when searching or filtering by cuisine) */}
                    {(searchQuery.trim() !== '' || selectedCuisine !== 'all') && (
                      <div className="space-y-12 mb-10 border-b border-white/10 pb-8">
                          {showBoth && (
                            <div className="border-b border-white/10 pb-4 mb-6">
                              <h4 className="text-xs font-black text-primary uppercase tracking-widest flex items-center gap-2">
                                <Utensils size={14} className="animate-pulse" /> Matching Dishes for "{searchQuery || selectedCuisine}"
                              </h4>
                            </div>
                          )}
                          {/* Mains category */}
                          {groupedProducts.mains.length > 0 && (
                            <div className="animate-fadeIn">
                              <div className="flex items-center gap-2 mb-6 border-b border-white/10 pb-2">
                                <span className="text-xl">🍔</span>
                                <h3 className="text-lg font-black text-white uppercase italic tracking-tight">Mains & Grills</h3>
                                <span className="text-[10px] text-white/30 font-bold ml-auto font-mono">{groupedProducts.mains.length} AVAILABLE</span>
                              </div>
                              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                                {groupedProducts.mains.map((product) => {
                                  const rOwner = resolveRestaurantForProduct(product);
                                  const isOpen = rOwner ? isRestaurantOpen(rOwner) : false;
                                  return (
                                    <motion.div 
                                      key={product.id}
                                      initial={{ opacity: 0, scale: 0.98 }}
                                      animate={{ opacity: 1, scale: 1 }}
                                      className="bg-white/5 border border-white/10 rounded-3xl p-5 hover:bg-white/[0.08] transition-all flex flex-col justify-between"
                                    >
                                      <div className="flex gap-4">
                                        {product.imageUrl && (
                                          <div className="w-16 h-16 rounded-2xl overflow-hidden shrink-0 bg-white/5 relative">
                                            <img 
                                              src={product.imageUrl} 
                                              alt={product.name} 
                                              className="w-full h-full object-cover" 
                                              referrerPolicy="no-referrer" 
                                            />
                                            {getSaleInfo(product).isOnSale && (
                                              <div className="absolute top-0 right-0 bg-amber-500 text-amber-950 font-black text-[8px] uppercase tracking-tighter px-1.5 py-0.5 rounded-bl-lg shadow-md">
                                                SALE
                                              </div>
                                            )}
                                          </div>
                                        )}
                                        <div className="flex-1 min-w-0">
                                          <div className="flex items-start justify-between gap-2 mb-0.5">
                                            <div className="flex items-center gap-1.5 min-w-0">
                                              <h4 className="text-sm font-bold text-white truncate">{product.name}</h4>
                                              {isProductAdultOnly(product) && (
                                                <span className="px-1.5 py-0.5 bg-red-600 text-white font-black text-[9px] rounded uppercase shrink-0">
                                                  +18
                                                </span>
                                              )}
                                            </div>
                                            <ProductPriceBadge product={product} />
                                          </div>
                                          <p className="text-[10px] text-white/40 line-clamp-2 leading-relaxed mb-1">
                                            {product.description || 'Gourmet recipe prepared with elite kitchen expertise.'}
                                          </p>
                                          <ProductSaleBanner product={product} />
                                          
                                          {rOwner && (
                                            <button
                                              onClick={() => {
                                                setSelectedRestaurant(rOwner);
                                                setView('menu');
                                              }}
                                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white/5 border border-white/10 hover:bg-white/10 text-[9px] text-white/60 hover:text-white transition-all font-bold uppercase tracking-wider cursor-pointer"
                                            >
                                              <Store size={8} className="text-primary" />
                                              <span>{rOwner.name}</span>
                                              <span className={cn(
                                                "inline-block w-1.5 h-1.5 rounded-full ml-1",
                                                isOpen ? "bg-emerald-500 animate-pulse" : "bg-red-500"
                                              )} />
                                            </button>
                                          )}
                                        </div>
                                      </div>
                                      <button
                                        disabled={!isOpen}
                                        onClick={() => {
                                          if (!rOwner) return;
                                          handleOpenCustomizeModal(product, rOwner);
                                        }}
                                        className="mt-4 w-full py-2 bg-white/10 hover:bg-primary disabled:hover:bg-white/5 disabled:opacity-30 disabled:cursor-not-allowed text-white font-black text-[9px] uppercase tracking-[0.2em] rounded-xl transition-all flex items-center justify-center gap-1.5 cursor-pointer"
                                      >
                                        {!isOpen ? <><Lock size={10} /> Closed</> : <><Plus size={10} /> Add to Order</>}
                                      </button>
                                    </motion.div>
                                  );
                                })}
                              </div>
                            </div>
                          )}

                          {/* Sides category */}
                          {groupedProducts.sides.length > 0 && (
                            <div className="animate-fadeIn">
                              <div className="flex items-center gap-2 mb-6 border-b border-white/10 pb-2">
                                <span className="text-xl">🍟</span>
                                <h3 className="text-lg font-black text-white uppercase italic tracking-tight">Appetizers & Sides</h3>
                                <span className="text-[10px] text-white/30 font-bold ml-auto font-mono">{groupedProducts.sides.length} AVAILABLE</span>
                              </div>
                              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                                {groupedProducts.sides.map((product) => {
                                  const rOwner = resolveRestaurantForProduct(product);
                                  const isOpen = rOwner ? isRestaurantOpen(rOwner) : false;
                                  return (
                                    <motion.div 
                                      key={product.id}
                                      initial={{ opacity: 0, scale: 0.98 }}
                                      animate={{ opacity: 1, scale: 1 }}
                                      className="bg-white/5 border border-white/10 rounded-3xl p-5 hover:bg-white/[0.08] transition-all flex flex-col justify-between"
                                    >
                                      <div className="flex gap-4">
                                        {product.imageUrl && (
                                          <div className="w-16 h-16 rounded-2xl overflow-hidden shrink-0 bg-white/5 relative">
                                            <img 
                                              src={product.imageUrl} 
                                              alt={product.name} 
                                              className="w-full h-full object-cover" 
                                              referrerPolicy="no-referrer" 
                                            />
                                            {getSaleInfo(product).isOnSale && (
                                              <div className="absolute top-0 right-0 bg-amber-500 text-amber-950 font-black text-[8px] uppercase tracking-tighter px-1.5 py-0.5 rounded-bl-lg shadow-md">
                                                SALE
                                              </div>
                                            )}
                                          </div>
                                        )}
                                        <div className="flex-1 min-w-0">
                                          <div className="flex items-start justify-between gap-2 mb-0.5">
                                            <div className="flex items-center gap-1.5 min-w-0">
                                              <h4 className="text-sm font-bold text-white truncate">{product.name}</h4>
                                              {isProductAdultOnly(product) && (
                                                <span className="px-1.5 py-0.5 bg-red-600 text-white font-black text-[9px] rounded uppercase shrink-0">
                                                  +18
                                                </span>
                                              )}
                                            </div>
                                            <ProductPriceBadge product={product} />
                                          </div>
                                          <p className="text-[10px] text-white/40 line-clamp-2 leading-relaxed mb-1">
                                            {product.description || 'Delicious options styled perfectly for epic combos.'}
                                          </p>
                                          <ProductSaleBanner product={product} />
                                          
                                          {rOwner && (
                                            <button
                                              onClick={() => {
                                                setSelectedRestaurant(rOwner);
                                                setView('menu');
                                              }}
                                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white/5 border border-white/10 hover:bg-white/10 text-[9px] text-white/60 hover:text-white transition-all font-bold uppercase tracking-wider cursor-pointer"
                                            >
                                              <Store size={8} className="text-primary" />
                                              <span>{rOwner.name}</span>
                                              <span className={cn(
                                                "inline-block w-1.5 h-1.5 rounded-full ml-1",
                                                isOpen ? "bg-emerald-500 animate-pulse" : "bg-red-500"
                                              )} />
                                            </button>
                                          )}
                                        </div>
                                      </div>
                                      <button
                                        disabled={!isOpen}
                                        onClick={() => {
                                          if (!rOwner) return;
                                          handleOpenCustomizeModal(product, rOwner);
                                        }}
                                        className="mt-4 w-full py-2 bg-white/10 hover:bg-primary disabled:hover:bg-white/5 disabled:opacity-30 disabled:cursor-not-allowed text-white font-black text-[9px] uppercase tracking-[0.2em] rounded-xl transition-all flex items-center justify-center gap-1.5 cursor-pointer"
                                      >
                                        {!isOpen ? <><Lock size={10} /> Closed</> : <><Plus size={10} /> Add to Order</>}
                                      </button>
                                    </motion.div>
                                  );
                                })}
                              </div>
                            </div>
                          )}

                          {/* Drinks category */}
                          {groupedProducts.drinks.length > 0 && (
                            <div className="animate-fadeIn">
                              <div className="flex items-center gap-2 mb-6 border-b border-white/10 pb-2">
                                <span className="text-xl">🥤</span>
                                <h3 className="text-lg font-black text-white uppercase italic tracking-tight">Cold Beverages</h3>
                                <span className="text-[10px] text-white/30 font-bold ml-auto font-mono">{groupedProducts.drinks.length} AVAILABLE</span>
                              </div>
                              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                                {groupedProducts.drinks.map((product) => {
                                  const rOwner = resolveRestaurantForProduct(product);
                                  const isOpen = rOwner ? isRestaurantOpen(rOwner) : false;
                                  return (
                                    <motion.div 
                                      key={product.id}
                                      initial={{ opacity: 0, scale: 0.98 }}
                                      animate={{ opacity: 1, scale: 1 }}
                                      className="bg-white/5 border border-white/10 rounded-3xl p-5 hover:bg-white/[0.08] transition-all flex flex-col justify-between"
                                    >
                                      <div className="flex gap-4">
                                        {product.imageUrl && (
                                          <div className="w-16 h-16 rounded-2xl overflow-hidden shrink-0 bg-white/5 relative">
                                            <img 
                                              src={product.imageUrl} 
                                              alt={product.name} 
                                              className="w-full h-full object-cover" 
                                              referrerPolicy="no-referrer" 
                                            />
                                            {getSaleInfo(product).isOnSale && (
                                              <div className="absolute top-0 right-0 bg-amber-500 text-amber-950 font-black text-[8px] uppercase tracking-tighter px-1.5 py-0.5 rounded-bl-lg shadow-md">
                                                SALE
                                              </div>
                                            )}
                                          </div>
                                        )}
                                        <div className="flex-1 min-w-0">
                                          <div className="flex items-start justify-between gap-2 mb-0.5">
                                            <div className="flex items-center gap-1.5 min-w-0">
                                              <h4 className="text-sm font-bold text-white truncate">{product.name}</h4>
                                              {isProductAdultOnly(product) && (
                                                <span className="px-1.5 py-0.5 bg-red-600 text-white font-black text-[9px] rounded uppercase shrink-0">
                                                  +18
                                                </span>
                                              )}
                                            </div>
                                            <ProductPriceBadge product={product} />
                                          </div>
                                          <p className="text-[10px] text-white/40 line-clamp-2 leading-relaxed mb-1">
                                            {product.description || 'Chilled beverages to refresh your palette.'}
                                          </p>
                                          <ProductSaleBanner product={product} />
                                          
                                          {rOwner && (
                                            <button
                                              onClick={() => {
                                                setSelectedRestaurant(rOwner);
                                                setView('menu');
                                              }}
                                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white/5 border border-white/10 hover:bg-white/10 text-[9px] text-white/60 hover:text-white transition-all font-bold uppercase tracking-wider cursor-pointer"
                                            >
                                              <Store size={8} className="text-primary" />
                                              <span>{rOwner.name}</span>
                                              <span className={cn(
                                                "inline-block w-1.5 h-1.5 rounded-full ml-1",
                                                isOpen ? "bg-emerald-500 animate-pulse" : "bg-red-500"
                                              )} />
                                            </button>
                                          )}
                                        </div>
                                      </div>
                                      <button
                                        disabled={!isOpen}
                                        onClick={() => {
                                          if (!rOwner) return;
                                          handleOpenCustomizeModal(product, rOwner);
                                        }}
                                        className="mt-4 w-full py-2 bg-white/10 hover:bg-primary disabled:hover:bg-white/5 disabled:opacity-30 disabled:cursor-not-allowed text-white font-black text-[9px] uppercase tracking-[0.2em] rounded-xl transition-all flex items-center justify-center gap-1.5 cursor-pointer"
                                      >
                                        {!isOpen ? <><Lock size={10} /> Closed</> : <><Plus size={10} /> Add to Order</>}
                                      </button>
                                    </motion.div>
                                  );
                                })}
                              </div>
                            </div>
                          )}

                          {/* Desserts category */}
                          {groupedProducts.desserts.length > 0 && (
                            <div className="animate-fadeIn">
                              <div className="flex items-center gap-2 mb-6 border-b border-white/10 pb-2">
                                <span className="text-xl">🍰</span>
                                <h3 className="text-lg font-black text-white uppercase italic tracking-tight">Waffles & Desserts</h3>
                                <span className="text-[10px] text-white/30 font-bold ml-auto font-mono">{groupedProducts.desserts.length} AVAILABLE</span>
                              </div>
                              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                                {groupedProducts.desserts.map((product) => {
                                  const rOwner = resolveRestaurantForProduct(product);
                                  const isOpen = rOwner ? isRestaurantOpen(rOwner) : false;
                                  return (
                                    <motion.div 
                                      key={product.id}
                                      initial={{ opacity: 0, scale: 0.98 }}
                                      animate={{ opacity: 1, scale: 1 }}
                                      className="bg-white/5 border border-white/10 rounded-3xl p-5 hover:bg-white/[0.08] transition-all flex flex-col justify-between"
                                    >
                                      <div className="flex gap-4">
                                        {product.imageUrl && (
                                          <div className="w-16 h-16 rounded-2xl overflow-hidden shrink-0 bg-white/5 relative">
                                            <img 
                                              src={product.imageUrl} 
                                              alt={product.name} 
                                              className="w-full h-full object-cover" 
                                              referrerPolicy="no-referrer" 
                                            />
                                            {getSaleInfo(product).isOnSale && (
                                              <div className="absolute top-0 right-0 bg-amber-500 text-amber-950 font-black text-[8px] uppercase tracking-tighter px-1.5 py-0.5 rounded-bl-lg shadow-md">
                                                SALE
                                              </div>
                                            )}
                                          </div>
                                        )}
                                        <div className="flex-1 min-w-0">
                                          <div className="flex items-start justify-between gap-2 mb-0.5">
                                            <div className="flex items-center gap-1.5 min-w-0">
                                              <h4 className="text-sm font-bold text-white truncate">{product.name}</h4>
                                              {isProductAdultOnly(product) && (
                                                <span className="px-1.5 py-0.5 bg-red-600 text-white font-black text-[9px] rounded uppercase shrink-0">
                                                  +18
                                                </span>
                                              )}
                                            </div>
                                            <ProductPriceBadge product={product} />
                                          </div>
                                          <p className="text-[10px] text-white/40 line-clamp-2 leading-relaxed mb-1">
                                            {product.description || 'Premium sweets for the ultimate finish.'}
                                          </p>
                                          <ProductSaleBanner product={product} />
                                          
                                          {rOwner && (
                                            <button
                                              onClick={() => {
                                                setSelectedRestaurant(rOwner);
                                                setView('menu');
                                              }}
                                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white/5 border border-white/10 hover:bg-white/10 text-[9px] text-white/60 hover:text-white transition-all font-bold uppercase tracking-wider cursor-pointer"
                                            >
                                              <Store size={8} className="text-primary" />
                                              <span>{rOwner.name}</span>
                                              <span className={cn(
                                                "inline-block w-1.5 h-1.5 rounded-full ml-1",
                                                isOpen ? "bg-emerald-500 animate-pulse" : "bg-red-500"
                                              )} />
                                            </button>
                                          )}
                                        </div>
                                      </div>
                                      <button
                                        disabled={!isOpen}
                                        onClick={() => {
                                          if (!rOwner) return;
                                          handleOpenCustomizeModal(product, rOwner);
                                        }}
                                        className="mt-4 w-full py-2 bg-white/10 hover:bg-primary disabled:hover:bg-white/5 disabled:opacity-30 disabled:cursor-not-allowed text-white font-black text-[9px] uppercase tracking-[0.2em] rounded-xl transition-all flex items-center justify-center gap-1.5 cursor-pointer"
                                      >
                                        {!isOpen ? <><Lock size={10} /> Closed</> : <><Plus size={10} /> Add to Order</>}
                                      </button>
                                    </motion.div>
                                  );
                                })}
                              </div>
                            </div>
                          )}

                          {/* Overall Empty State */}
                          {groupedProducts.mains.length === 0 && groupedProducts.sides.length === 0 && groupedProducts.drinks.length === 0 && groupedProducts.desserts.length === 0 && (
                            <div className="text-center py-16 bg-white/5 border border-white/10 rounded-[2.5rem] p-8">
                              <span className="text-4xl block mb-4">🍽️</span>
                              <h3 className="text-lg font-black text-white uppercase tracking-tight mb-2">No cravings matched</h3>
                              <p className="text-white/45 text-xs max-w-sm mx-auto leading-relaxed">
                                We couldn't locate any dishes matching "{searchQuery}" under the selected cuisine. Please try clearing your filter.
                              </p>
                              <button
                                onClick={() => { setSearchQuery(''); setSelectedCuisine('all'); }}
                                className="mt-6 px-6 py-2.5 bg-primary rounded-xl text-white font-black text-[10px] uppercase tracking-widest hover:opacity-90 transition-all shadow-md shadow-primary/20 cursor-pointer"
                              >
                                Reset filters
                              </button>
                            </div>
                          )}
                      </div>
                    )}

                    {/* B. EXPLORE KITCHENS */}
                    <div className="animate-fadeIn space-y-8">
                      <div className="flex flex-wrap items-center justify-between gap-4 bg-stone-900/90 p-2 rounded-2xl border border-white/10">
                            <div className="flex items-center gap-2">
                              <button
                                onClick={() => setExploreMode('restaurants')}
                                className={cn(
                                  "px-5 py-2.5 rounded-xl font-black text-xs uppercase tracking-wider transition-all flex items-center gap-2 cursor-pointer",
                                  exploreMode === 'restaurants'
                                    ? "bg-primary text-white shadow-lg shadow-primary/25"
                                    : "text-white/60 hover:text-white"
                                )}
                              >
                                <StoreIcon size={14} />
                                Explore Restaurants
                              </button>
                              <button
                                onClick={() => setExploreMode('kota_spots')}
                                className={cn(
                                  "px-5 py-2.5 rounded-xl font-black text-xs uppercase tracking-wider transition-all flex items-center gap-2 cursor-pointer",
                                  exploreMode === 'kota_spots'
                                    ? "bg-amber-500 text-stone-950 shadow-lg shadow-amber-500/25"
                                    : "text-white/60 hover:text-white"
                                )}
                              >
                                <span>🥪</span>
                                Explore Kota Spots
                              </button>
                            </div>
                            <div className="text-[10px] text-white/40 font-mono font-bold px-3">
                              {exploreMode === 'kota_spots'
                                ? "Informal Spots • In-House Delivery"
                                : "Main Franchise & Independent Outlets"}
                            </div>
                          </div>
                        {showBoth && (
                          <div className="border-b border-white/10 pb-4 mb-6">
                            <h4 className="text-xs font-black text-primary uppercase tracking-widest flex items-center gap-2">
                              <StoreIcon size={14} className="animate-pulse" /> Matching Kitchens
                            </h4>
                          </div>
                        )}
                        {filteredRestaurants.length > 0 ? (
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
                            {filteredRestaurants.map((restaurant) => {
                              const isOpen = isRestaurantOpen(restaurant);
                              const isKotaSpot = restaurant.isInformalSpot || restaurant.spotType === 'kota_spot';
                              const commPercentage = restaurant.commissionRate ?? restaurant.commissionPercentage ?? (isKotaSpot ? 8 : 13);
                              const activeLoc = effectiveDeliveryLocation || profile?.location;
                              const dist = (activeLoc?.lat && activeLoc?.lng && restaurant.lat && restaurant.lng)
                                ? getDistance(activeLoc.lat, activeLoc.lng, restaurant.lat, restaurant.lng)
                                : null;

                              const meetsDistance = dist === null || dist <= 3;
                              const isBronze = !isKotaSpot && commPercentage >= 13 && commPercentage < 16 && meetsDistance;
                              const isSilver = !isKotaSpot && commPercentage >= 16 && commPercentage < 18 && meetsDistance;
                              const isGold = !isKotaSpot && commPercentage >= 18 && meetsDistance;

                              return (
                                <motion.div
                                  key={restaurant.id}
                                  initial={{ opacity: 0, scale: 0.95 }}
                                  animate={{ opacity: 1, scale: 1 }}
                                  whileHover={isOpen ? { scale: 1.01 } : {}}
                                  className={cn(
                                    "group bg-white/5 border border-white/10 rounded-[2rem] overflow-hidden transition-all flex flex-col min-h-[420px]",
                                    isOpen ? "hover:bg-white/[0.08] cursor-pointer" : "opacity-80"
                                  )}
                                  onClick={() => {
                                    if (!isOpen) return;
                                    setSelectedRestaurant(restaurant);
                                    setView('menu');
                                  }}
                                >
                                  <div className={cn(
                                    "relative h-48",
                                    !isOpen && "grayscale brightness-50"
                                  )}>
                                    {isOpen && isKotaSpot && (
                                      <div className="absolute top-4 left-4 z-10 px-3 py-1 bg-amber-500 text-stone-950 font-black text-[9px] uppercase rounded-full tracking-wider shadow-lg flex items-center gap-1">
                                        <span>🥪</span>
                                        Kota Spot • In-House Delivery
                                      </div>
                                    )}
                                    {isOpen && isBronze && (
                                      <div className="absolute top-4 left-4 z-10 px-3 py-1 bg-amber-800 text-amber-100 border border-amber-600 font-black text-[9px] uppercase rounded-full tracking-wider shadow-lg flex items-center gap-1">
                                        <Sparkles size={10} className="text-amber-300 shrink-0" />
                                        Bronze Tier • R15 Off / Free Delivery
                                      </div>
                                    )}
                                    {isOpen && isSilver && (
                                      <div className="absolute top-4 left-4 z-10 px-3 py-1 bg-slate-200 text-slate-900 border border-slate-300 font-black text-[9px] uppercase rounded-full tracking-wider shadow-lg flex items-center gap-1">
                                        <Sparkles size={10} className="text-slate-700 shrink-0" />
                                        Silver Tier • R15 Off / Free Delivery
                                      </div>
                                    )}
                                    {isOpen && isGold && (
                                      <div className="absolute top-4 left-4 z-10 px-3 py-1 bg-amber-400 text-amber-950 border border-amber-300 font-black text-[9px] uppercase rounded-full tracking-wider shadow-lg flex items-center gap-1 animate-pulse">
                                        <Sparkles size={10} className="text-amber-950 shrink-0" />
                                        Gold Tier • R15 Off / Free Delivery
                                      </div>
                                    )}
                                    {restaurant.imageUrl ? (
                                      <img 
                                        src={restaurant.imageUrl} 
                                        alt={restaurant.name} 
                                        className={cn(
                                          "w-full h-full object-cover transition-transform duration-700",
                                          isOpen && "group-hover:scale-110"
                                        )} 
                                        referrerPolicy="no-referrer" 
                                      />
                                    ) : (
                                      <div className="w-full h-full bg-white/5 flex items-center justify-center text-white/10">
                                        <Utensils size={48} />
                                      </div>
                                    )}
                                    {!isOpen && (
                                      <div className="absolute inset-0 flex flex-col items-center justify-center bg-black/30 backdrop-blur-[1px]">
                                        <div className="p-2.5 bg-red-500 rounded-full text-white mb-2 shadow-lg">
                                          <Lock size={16} />
                                        </div>
                                        <span className="text-red-500 font-black uppercase tracking-widest text-[9px] drop-shadow-md">Closed Today</span>
                                      </div>
                                    )}
                                    <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-transparent to-transparent opacity-60 group-hover:opacity-40 transition-opacity" />
                                    {isOpen && commPercentage >= 18 && (
                                      <motion.div
                                        initial={{ scale: 0.7, y: 12, opacity: 0 }}
                                        animate={{ scale: [0.7, 1.2, 1], y: [12, -6, 0], opacity: 1 }}
                                        transition={{ duration: 0.5, times: [0, 0.6, 1], ease: "easeOut" }}
                                        className="absolute bottom-2.5 left-2 right-2 z-10 text-center font-black text-[10px] uppercase tracking-wider text-slate-950 [text-shadow:_0_0_6px_#fff,_0_0_12px_#fff,_0_0_18px_#fff,_0_0_24px_#fff] pointer-events-none"
                                      >
                                        R15.00 delivery discount on R120+ orders
                                      </motion.div>
                                    )}
                                    {isOpen && commPercentage >= 16 && commPercentage < 18 && (
                                      <motion.div
                                        initial={{ scale: 0.7, y: 12, opacity: 0 }}
                                        animate={{ scale: [0.7, 1.2, 1], y: [12, -6, 0], opacity: 1 }}
                                        transition={{ duration: 0.5, times: [0, 0.6, 1], ease: "easeOut" }}
                                        className="absolute bottom-2.5 left-2 right-2 z-10 text-center font-black text-[10px] uppercase tracking-wider text-slate-950 [text-shadow:_0_0_6px_#fff,_0_0_12px_#fff,_0_0_18px_#fff,_0_0_24px_#fff] pointer-events-none"
                                      >
                                        R15.00 delivery discount on R160+ orders
                                      </motion.div>
                                    )}
                                    {isOpen && commPercentage >= 13 && commPercentage < 16 && (
                                      <motion.div
                                        initial={{ scale: 0.7, y: 12, opacity: 0 }}
                                        animate={{ scale: [0.7, 1.2, 1], y: [12, -6, 0], opacity: 1 }}
                                        transition={{ duration: 0.5, times: [0, 0.6, 1], ease: "easeOut" }}
                                        className="absolute bottom-2.5 left-2 right-2 z-10 text-center font-black text-[10px] uppercase tracking-wider text-slate-950 [text-shadow:_0_0_6px_#fff,_0_0_12px_#fff,_0_0_18px_#fff,_0_0_24px_#fff] pointer-events-none"
                                      >
                                        R15.00 delivery discount on R220+ orders
                                      </motion.div>
                                    )}
                                    {isOpen && commPercentage < 13 && commPercentage >= 10 && (
                                      <motion.div
                                        initial={{ scale: 0.7, y: 12, opacity: 0 }}
                                        animate={{ scale: [0.7, 1.2, 1], y: [12, -6, 0], opacity: 1 }}
                                        transition={{ duration: 0.5, times: [0, 0.6, 1], ease: "easeOut" }}
                                        className="absolute bottom-2.5 left-2 right-2 z-10 text-center font-black text-[10px] uppercase tracking-wider text-slate-950 [text-shadow:_0_0_6px_#fff,_0_0_12px_#fff,_0_0_18px_#fff,_0_0_24px_#fff] pointer-events-none"
                                      >
                                        R15.00 delivery discount on R280+ orders
                                      </motion.div>
                                    )}
                                  </div>
                                  <div className="p-6 flex-1 flex flex-col justify-between">
                                    <div>
                                      <div className="flex justify-between items-start mb-3">
                                        <h3 className={cn(
                                          "text-xl font-black text-white italic uppercase tracking-tight leading-tight",
                                          !isOpen && "text-white/40"
                                        )}>{restaurant.name}</h3>
                                        <span className={cn(
                                          "px-2.5 py-0.5 text-[8px] font-black uppercase tracking-widest rounded-full",
                                          isOpen ? "bg-primary text-white" : "bg-white/10 text-white/30"
                                        )}>
                                          {restaurant.deliveryTime || '30 MIN'}
                                        </span>
                                      </div>
                                      {/* Distance and Rating badges */}
                                      <div className="flex items-center gap-2 my-2.5 flex-wrap">
                                        <div className="inline-flex items-center gap-1 px-2.5 py-1 bg-amber-400/10 border border-amber-400/20 rounded-xl text-amber-400 text-[10px] font-extrabold">
                                          <Star size={11} className="fill-amber-400 text-amber-400 shrink-0" />
                                          <span>{restaurant.rating ? restaurant.rating.toFixed(1) : '4.5'}</span>
                                          {restaurant.ratingCount && restaurant.ratingCount > 0 ? (
                                            <span className="text-amber-400/60 font-semibold text-[9px]">({restaurant.ratingCount})</span>
                                          ) : null}
                                        </div>

                                        <div className="inline-flex items-center gap-1 px-2.5 py-1 bg-white/5 border border-white/10 rounded-xl text-white/80 text-[10px] font-extrabold">
                                          <MapPin size={11} className="text-primary shrink-0" />
                                          <span>{dist !== null ? `${dist.toFixed(1)} km away` : 'Distance N/A'}</span>
                                        </div>

                                        {(restaurant.visibilityPerimeter ?? 6) >= 99999 && (
                                          <div className="inline-flex items-center gap-1 px-2.5 py-1 bg-blue-500/15 border border-blue-500/25 rounded-xl text-blue-300 text-[10px] font-extrabold">
                                            <Globe size={11} className="text-blue-400 shrink-0" />
                                            <span>Global {dist !== null && dist > 6 ? '• In-Store Collection' : '• Worldwide'}</span>
                                          </div>
                                        )}
                                      </div>

                                      <p className="text-white/40 text-[10px] font-medium leading-relaxed line-clamp-2">
                                        {restaurant.description || 'Exclusive gourmet experience delivered with absolute precision.'}
                                      </p>

                                      {/* Benefits Dropdown */}
                                      {isOpen && (isBronze || isSilver || isGold || commPercentage === 13 || commPercentage === 16 || commPercentage === 18) && (
                                        <details className="mt-3 group cursor-pointer" onClick={(e) => e.stopPropagation()}>
                                          <summary className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-amber-400 hover:bg-amber-300 text-black font-black text-[10px] uppercase tracking-wider rounded-xl transition-all shadow-md list-none select-none">
                                            <Gift size={12} className="text-black shrink-0" />
                                            <span>Benefits!</span>
                                            <ChevronDown size={12} className="text-black shrink-0 transition-transform group-open:rotate-180" />
                                          </summary>
                                          <div className="mt-2 p-3 bg-white text-black rounded-xl text-[10px] font-bold leading-relaxed space-y-2 shadow-xl border border-slate-200">
                                            {isBronze && (
                                              <div className="flex items-start gap-1.5 text-black">
                                                <span className="w-1.5 h-1.5 rounded-full bg-amber-800 mt-1 shrink-0" />
                                                <span>Order from R220+ worth of food to get a R15 discount or free delivery</span>
                                              </div>
                                            )}
                                            {isSilver && (
                                              <div className="flex items-start gap-1.5 text-black">
                                                <span className="w-1.5 h-1.5 rounded-full bg-slate-900 mt-1 shrink-0" />
                                                <span>Order from R160+ worth of food to get a R15 discount or free delivery</span>
                                              </div>
                                            )}
                                            {isGold && (
                                              <div className="flex items-start gap-1.5 text-black">
                                                <span className="w-1.5 h-1.5 rounded-full bg-amber-600 mt-1 shrink-0" />
                                                <span>Order from R120+ worth of food to get a R15 discount or free delivery</span>
                                              </div>
                                            )}
                                            {commPercentage === 13 && (
                                              <div className="flex items-start gap-1.5 text-black">
                                                <span className="w-1.5 h-1.5 rounded-full bg-emerald-600 mt-1 shrink-0" />
                                                <span>R5.00 delivery discount if batched with another order (or R100+ subtotal)</span>
                                              </div>
                                            )}
                                            {commPercentage === 16 && (
                                              <div className="flex items-start gap-1.5 text-black">
                                                <span className="w-1.5 h-1.5 rounded-full bg-emerald-600 mt-1 shrink-0" />
                                                <span>R5.00 delivery discount if batched with another order (or R90+ subtotal)</span>
                                              </div>
                                            )}
                                            {commPercentage === 18 && (
                                              <div className="flex items-start gap-1.5 text-black">
                                                <span className="w-1.5 h-1.5 rounded-full bg-emerald-600 mt-1 shrink-0" />
                                                <span>spend R80+ and get a R5.00 delivery discount if your order gets batched with another order for delivery</span>
                                              </div>
                                            )}
                                          </div>
                                        </details>
                                      )}
                                    </div>
                                    <div className="flex items-center justify-between pt-3">
                                      <span className={cn(
                                        "text-[9px] font-black uppercase tracking-widest",
                                        isOpen ? "text-primary" : "text-white/20"
                                      )}>{restaurant.category || "CATERING"}</span>
                                      <div className={cn(
                                        "p-2 rounded-xl transition-all bg-white/5 text-white/40",
                                        isOpen ? "group-hover:bg-primary group-hover:text-white" : "text-white/5"
                                      )}>
                                        <ArrowRight size={16} />
                                      </div>
                                    </div>
                                  </div>
                                </motion.div>
                              );
                            })}
                          </div>
                        ) : (
                          <div className="text-center py-16 bg-white/5 border border-white/10 rounded-[2.5rem] p-8">
                            <span className="text-4xl block mb-4">🏪</span>
                            <h3 className="text-lg font-black text-white uppercase tracking-tight mb-2">No kitchens found</h3>
                            <p className="text-white/45 text-xs max-w-sm mx-auto leading-relaxed">
                              We couldn't locate any restaurants matching your filters. Please try resetting variables.
                            </p>
                            <button
                              onClick={() => { setSearchQuery(''); setSelectedCuisine('all'); }}
                              className="mt-6 px-6 py-2.5 bg-primary rounded-xl text-white font-black text-[10px] uppercase tracking-widest hover:opacity-90 transition-all cursor-pointer"
                            >
                              Reset filters
                            </button>
                          </div>
                        )}
                      </div>
                  </div>

                  {/* Right Column sticky Sidebar (Rendered if Cart has items) */}
                  {cart.length > 0 && (
                    <div className="lg:col-span-1">
                      <div className="sticky bottom-8 bg-white/5 border border-white/10 rounded-[2.5rem] p-6 animate-fadeIn">
                        <div className="flex items-center gap-2 mb-6">
                          <div className="w-8 h-8 bg-primary/10 rounded-xl flex items-center justify-center text-primary">
                            <ShoppingBag size={16} />
                          </div>
                          <h3 className="text-lg font-black text-white italic uppercase tracking-tight leading-tight">Your Cart</h3>
                        </div>

                        <div className="space-y-4">
                          <div className="max-h-[250px] overflow-y-auto space-y-3 pr-1 custom-scrollbar">
                            {cart.map((item) => {
                              const itemKey = item.cartItemId || item.productId;
                              return (
                              <div key={itemKey} className="flex justify-between items-center bg-white/5 p-3 rounded-2xl">
                                <div className="flex-1 min-w-0 pr-2">
                                  <span className="block text-white font-bold text-[11px] truncate">{item.name}</span>
                                  {item.selectedAddOns && item.selectedAddOns.length > 0 && (
                                    <div className="text-[9px] text-primary/80 font-medium">
                                      Add-ons: {item.selectedAddOns.join(', ')}
                                    </div>
                                  )}
                                  {item.selectedExtras && item.selectedExtras.length > 0 && (
                                    <div className="text-[9px] text-emerald-400/80 font-medium">
                                      Extras: {item.selectedExtras.map(e => e.name).join(', ')}
                                    </div>
                                  )}
                                  <div className="flex items-center gap-2.5 mt-1">
                                    <button onClick={() => updateQuantity(itemKey, item.quantity - 1)} className="text-white/40 hover:text-white cursor-pointer"><Minus size={10} /></button>
                                    <span className="text-white/80 font-mono text-[10px] font-bold">{item.quantity}</span>
                                    <button onClick={() => updateQuantity(itemKey, item.quantity + 1)} className="text-white/40 hover:text-white cursor-pointer"><Plus size={10} /></button>
                                  </div>
                                </div>
                                <div className="text-right shrink-0">
                                  <div className="text-white font-bold text-[11px]">{formatCurrency(item.price * item.quantity)}</div>
                                  <button onClick={() => removeFromCart(itemKey)} className="text-red-400 hover:text-red-300 text-[9px] font-bold uppercase tracking-wider mt-1 block ml-auto cursor-pointer">Remove</button>
                                </div>
                              </div>
                            );
                            })}
                          </div>

                          <div className="pt-4 border-t border-white/10">
                            <div className="flex justify-between items-center mb-4">
                              <span className="text-white/40 font-bold uppercase tracking-widest text-[9px]">Total Amount</span>
                              <span className="text-white font-black text-base">{formatCurrency(cartTotal)}</span>
                            </div>
                            <button
                              onClick={() => {
                                if (cartTotal >= 25) setView('cart');
                              }}
                              disabled={cartTotal < 25}
                              className={cn(
                                "w-full py-3 text-white rounded-[1.2rem] font-bold text-[10px] uppercase tracking-[0.2em] transition-all flex items-center justify-center gap-1.5 shadow-lg",
                                cartTotal < 25 ? "bg-stone-700 opacity-70 cursor-not-allowed shadow-none" : "bg-primary hover:opacity-90 shadow-primary/25 cursor-pointer"
                              )}
                            >
                              {cartTotal < 25 ? `add R${(25 - cartTotal).toFixed(2)} to the cart` : <>Review & Pay <ArrowRight size={14} /></>}
                            </button>
                          </div>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            )}

            {view === 'menu' && selectedRestaurant && (
              <div className="grid grid-cols-1 lg:grid-cols-4 gap-12 pb-8">
                <div className="lg:col-span-3 space-y-8">
                  {/* Delivery Verification Banner for direct menu link / QR code visitors */}
                  {(() => {
                    if (!user) {
                      return (
                        <div className="bg-gradient-to-r from-amber-500/20 via-amber-600/10 to-amber-500/20 border border-amber-500/30 rounded-3xl p-5 flex flex-col sm:flex-row items-center justify-between gap-4 shadow-xl">
                          <div className="flex items-center gap-3.5">
                            <div className="p-3 rounded-2xl bg-amber-500/20 text-amber-400 shrink-0 border border-amber-500/30">
                              <Lock size={22} />
                            </div>
                            <div>
                              <h4 className="text-sm font-black text-amber-200 uppercase tracking-tight">Sign In Required to Verify Delivery & Order</h4>
                              <p className="text-xs text-amber-200/80 font-medium">Please sign in or create an account to check if your location is within {selectedRestaurant.name}'s delivery area and add items to your cart.</p>
                            </div>
                          </div>
                          <button
                            onClick={() => navigate(`/login?redirect=${encodeURIComponent(`/order?restaurantId=${selectedRestaurant.id}`)}`)}
                            className="px-5 py-3 rounded-xl bg-primary hover:bg-primary/90 text-white font-bold text-xs shadow-lg transition-all shrink-0 cursor-pointer flex items-center gap-2"
                          >
                            <LogIn size={16} />
                            Sign In or Register
                          </button>
                        </div>
                      );
                    }

                    const activeLoc = effectiveDeliveryLocation || profile?.location;
                    const dist = (activeLoc?.lat && activeLoc?.lng && selectedRestaurant.lat && selectedRestaurant.lng)
                      ? getDistance(activeLoc.lat, activeLoc.lng, selectedRestaurant.lat, selectedRestaurant.lng)
                      : null;
                    const maxRadius = selectedRestaurant.visibilityPerimeter ?? 6;
                    const isGlobal = maxRadius >= 99999;
                    const isInformalOrKota = Boolean(selectedRestaurant.isInformalSpot || selectedRestaurant.spotType === 'kota_spot');

                    // Global Visibility: Accessible worldwide with In-Store Collection if over 6km
                    if (isGlobal && (dist === null || dist > 6)) {
                      return (
                        <div className="bg-amber-500/10 border border-amber-500/30 rounded-3xl p-5 flex flex-col sm:flex-row items-center justify-between gap-4 shadow-xl">
                          <div className="flex items-center gap-3.5">
                            <div className="p-3 rounded-2xl bg-amber-500/20 text-amber-400 shrink-0 border border-amber-500/30">
                              <Store size={22} />
                            </div>
                            <div>
                              <div className="flex items-center gap-2">
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-blue-500/20 text-blue-300 font-extrabold text-[9px] uppercase tracking-wider border border-blue-500/30">
                                  <Globe size={10} />
                                  Global Ordering Enabled
                                </span>
                                <h4 className="text-sm font-black text-amber-300 uppercase tracking-tight">
                                  In-Store Collection {dist !== null ? `(${dist.toFixed(1)} km away)` : ''}
                                </h4>
                              </div>
                              <p className="text-xs text-amber-200/90 font-medium mt-1">
                                not eligible for delivery because your location is over 6km of the restaurant
                              </p>
                              <p className="text-xs font-bold text-white mt-1 flex items-center gap-1.5">
                                <MapPin size={13} className="text-amber-400 shrink-0" />
                                <span>collect your food at this location: <strong className="text-amber-300 underline">{selectedRestaurant.address || selectedRestaurant.name || 'Restaurant Premises'}</strong></span>
                              </p>
                              <p className="text-[10px] font-bold text-amber-300/80 mt-1">
                                Payment does not include a delivery fee. Only includes a {isInformalOrKota ? 'R2' : 'R5'} service fee.
                              </p>
                            </div>
                          </div>
                          <div className="flex flex-col sm:flex-row items-end sm:items-center gap-2 shrink-0">
                            <button
                              onClick={() => setShowLocationModal(true)}
                              className="px-3.5 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-stone-300 font-bold text-xs transition-all shrink-0 cursor-pointer flex items-center gap-1.5"
                            >
                              <MapPin size={13} />
                              {activeLoc?.address ? 'Update Location' : 'Set Location'}
                            </button>
                          </div>
                        </div>
                      );
                    }

                    if (!isGlobal && dist !== null && dist > maxRadius) {
                      return (
                        <div className="bg-red-500/10 border border-red-500/30 rounded-3xl p-5 flex flex-col sm:flex-row items-center justify-between gap-4 shadow-xl">
                          <div className="flex items-center gap-3.5">
                            <div className="p-3 rounded-2xl bg-red-500/20 text-red-400 shrink-0 border border-red-500/30">
                              <AlertCircle size={22} />
                            </div>
                            <div>
                              <h4 className="text-sm font-black text-red-300 uppercase tracking-tight">Outside Delivery Area ({dist.toFixed(1)} km away)</h4>
                              <p className="text-xs text-red-200/80 font-medium">{selectedRestaurant.name} delivers within {maxRadius} km of their outlet. Food items cannot be added for delivery to this location.</p>
                            </div>
                          </div>
                          <button
                            onClick={() => setShowLocationModal(true)}
                            className="px-4 py-2.5 rounded-xl bg-red-500/20 hover:bg-red-500/30 border border-red-500/40 text-red-200 font-bold text-xs transition-all shrink-0 cursor-pointer flex items-center gap-2"
                          >
                            <MapPin size={14} />
                            Change Delivery Address
                          </button>
                        </div>
                      );
                    }

                    if (dist !== null && (dist <= maxRadius || (isGlobal && dist <= 6))) {
                      return (
                        <div className="bg-emerald-500/10 border border-emerald-500/20 rounded-2xl p-4 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs">
                          <div className="flex items-center gap-3 text-emerald-300 font-extrabold">
                            <ShieldCheck size={20} className="text-emerald-400 shrink-0" />
                            <span>Eligible for Delivery! Your active location is {dist.toFixed(1)} km from {selectedRestaurant.name}{isGlobal ? ' (Within 6 km local delivery zone)' : ` (Max radius ${maxRadius} km)`}.</span>
                          </div>
                          <button
                            onClick={() => setShowLocationModal(true)}
                            className="text-xs text-emerald-400 hover:underline font-bold flex items-center gap-1.5 shrink-0 bg-emerald-500/20 px-3 py-1.5 rounded-xl border border-emerald-500/30 cursor-pointer"
                          >
                            <MapPin size={14} />
                            {activeLoc?.address ? 'Change Address' : 'Location Set'}
                          </button>
                        </div>
                      );
                    }

                    return null;
                  })()}

                  {renderBatchCountdownBanner()}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                    {filteredProducts.map((product) => (
                      <div 
                        key={product.id}
                        className="bg-white/5 border border-white/10 rounded-3xl p-6 hover:bg-white/[0.08] transition-all flex flex-col justify-between"
                      >
                        <div className="flex gap-4">
                          {product.imageUrl && (
                            <div className="w-20 h-20 rounded-2xl overflow-hidden shrink-0 bg-white/5 relative">
                              <img 
                                src={product.imageUrl} 
                                alt={product.name} 
                                className="w-full h-full object-cover" 
                                referrerPolicy="no-referrer" 
                              />
                              {getSaleInfo(product).isOnSale && (
                                <div className="absolute top-0 right-0 bg-amber-500 text-amber-950 font-black text-[9px] uppercase tracking-tighter px-2 py-0.5 rounded-bl-lg shadow-md">
                                  SALE
                                </div>
                              )}
                            </div>
                          )}
                          <div className="flex-1 min-w-0">
                            <div className="flex items-start justify-between gap-2 mb-1">
                              <div className="flex items-center gap-2 min-w-0">
                                <h4 className="text-lg font-bold text-white leading-tight">{product.name}</h4>
                                {isProductAdultOnly(product) && (
                                  <span className="px-2 py-0.5 bg-red-600 text-white font-black text-[10px] rounded-md uppercase shrink-0 shadow-sm">
                                    +18
                                  </span>
                                )}
                              </div>
                              <ProductPriceBadge product={product} size="lg" />
                            </div>
                            <p className="text-[11px] text-white/40 line-clamp-2 leading-relaxed mb-2">{product.description}</p>
                            <ProductSaleBanner product={product} />
                          </div>
                        </div>
                        <button
                          disabled={!isRestaurantOpen(selectedRestaurant)}
                          onClick={() => handleOpenCustomizeModal(product, selectedRestaurant)}
                          className="mt-6 w-full py-3 bg-white/10 hover:bg-primary disabled:hover:bg-white/5 disabled:opacity-30 disabled:cursor-not-allowed text-white font-black text-[10px] uppercase tracking-[0.2em] rounded-2xl transition-all flex items-center justify-center gap-2 cursor-pointer"
                        >
                          {!isRestaurantOpen(selectedRestaurant) ? (
                            <>
                              <Lock size={14} />
                              Restaurant Closed
                            </>
                          ) : (
                            <>
                              <Plus size={14} />
                              Add to Selection
                            </>
                          )}
                        </button>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="lg:col-span-1">
                  <div className="sticky bottom-8 bg-white/5 border border-white/10 rounded-[2.5rem] p-8">
                    <div className="flex items-center gap-3 mb-8">
                      <div className="w-10 h-10 bg-primary/10 rounded-2xl flex items-center justify-center text-primary">
                        <ShoppingBag size={20} />
                      </div>
                      <h3 className="text-xl font-black text-white italic uppercase tracking-tight leading-tight">Your Cart</h3>
                    </div>

                    {cart.length === 0 ? (
                      <div className="text-center py-12">
                        <p className="text-white/20 font-black text-[10px] uppercase tracking-widest">Nothing selected yet</p>
                      </div>
                    ) : (
                      <div className="space-y-6">
                        <div className="max-h-[300px] overflow-y-auto space-y-4 pr-2 custom-scrollbar">
                          {cart.map((item) => (
                            <div key={item.cartItemId || item.productId} className="flex justify-between items-center bg-white/5 p-4 rounded-2xl">
                              <div className="flex-1">
                                <span className="block text-white font-bold text-xs mb-1">{item.name}</span>
                                {item.selectedAddOns && item.selectedAddOns.length > 0 && (
                                  <div className="text-[10px] text-primary/80 font-medium mb-0.5">
                                    Add-ons: {item.selectedAddOns.join(', ')}
                                  </div>
                                )}
                                {item.selectedExtras && item.selectedExtras.length > 0 && (
                                  <div className="text-[10px] text-emerald-400/80 font-medium mb-1">
                                    Extras: {item.selectedExtras.map(e => e.quantity && e.quantity > 1 ? `${e.quantity}x ${e.name}` : e.name).join(', ')}
                                  </div>
                                )}
                                <div className="flex items-center gap-3 mt-1">
                                  <button onClick={() => updateQuantity(item.cartItemId || item.productId, item.quantity - 1)} className="text-white/40 hover:text-white"><Minus size={12} /></button>
                                  <span className="text-white/80 font-mono text-xs font-bold">{item.quantity}</span>
                                  <button onClick={() => updateQuantity(item.cartItemId || item.productId, item.quantity + 1)} className="text-white/40 hover:text-white"><Plus size={12} /></button>
                                </div>
                              </div>
                              <div className="text-right ml-4">
                                <div className="text-white font-bold text-xs mb-1">{formatCurrency(item.price * item.quantity)}</div>
                                <button onClick={() => removeFromCart(item.cartItemId || item.productId)} className="text-red-400 hover:text-red-300"><Trash2 size={12} /></button>
                              </div>
                            </div>
                          ))}
                        </div>

                        <div className="pt-6 border-t border-white/10">
                          <div className="flex justify-between items-center mb-4">
                            <span className="text-white/40 font-bold uppercase tracking-widest text-[10px]">Total Amount</span>
                            <span className="text-white font-black text-xl">{formatCurrency(cartTotal)}</span>
                          </div>
                          <button
                            onClick={() => {
                              if (cartTotal >= 25) setView('cart');
                            }}
                            disabled={cartTotal < 25}
                            className={cn(
                              "w-full py-4 text-white rounded-[1.5rem] font-black text-[11px] uppercase tracking-[0.2em] transition-all flex items-center justify-center gap-2 shadow-xl",
                              cartTotal < 25 ? "bg-stone-700 opacity-70 cursor-not-allowed shadow-none" : "bg-primary hover:opacity-90 shadow-primary/20 cursor-pointer"
                            )}
                          >
                            {cartTotal < 25 ? `add R${(25 - cartTotal).toFixed(2)} to the cart` : <>Review & Pay <ArrowRight size={16} /></>}
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}

            {/* Interactive Expandable Bottom Cart Sheet (Mobile) */}
            {(view === 'menu' || view === 'restaurants') && cart.length > 0 && (
              <div className="fixed bottom-0 left-0 right-0 lg:hidden z-50">
                <AnimatePresence mode="wait">
                  {!isMobileCartExpanded ? (
                    /* Collapsed Compact Floating Bar */
                    <motion.div
                      key="collapsed-cart"
                      initial={{ y: 100, opacity: 0 }}
                      animate={{ y: 0, opacity: 1 }}
                      exit={{ y: 100, opacity: 0 }}
                      transition={{ type: "spring", stiffness: 300, damping: 30 }}
                      onClick={() => setIsMobileCartExpanded(true)}
                      className="mx-4 mb-6 p-4 bg-black/80 border border-white/10 backdrop-blur-xl rounded-[2rem] shadow-[0_10px_30px_rgba(0,0,0,0.5)] flex items-center justify-between gap-4 cursor-pointer select-none"
                    >
                      <div className="flex items-center gap-3">
                        <div className="relative w-10 h-10 bg-primary rounded-2xl flex items-center justify-center text-white shrink-0 shadow-md shadow-primary/20">
                          <ShoppingBag size={18} />
                          <span className="absolute -top-1.5 -right-1.5 bg-white text-primary text-[9px] font-black rounded-full w-5 h-5 flex items-center justify-center shadow-md">
                            {cart.reduce((sum, item) => sum + item.quantity, 0)}
                          </span>
                        </div>
                        <div className="min-w-0">
                          <span className="block text-white font-black text-xs uppercase tracking-wider italic leading-none">Your Selection</span>
                          <span className="text-white/40 text-[9px] font-bold uppercase tracking-widest mt-0.5 block">{formatCurrency(cartTotal)}</span>
                        </div>
                      </div>

                      <div className="flex flex-col items-center justify-center text-white/30 hover:text-white/60 transition-all">
                        <ChevronUp size={16} className="animate-bounce" />
                        <span className="text-[7px] font-black uppercase tracking-widest leading-none mt-0.5">View Items</span>
                      </div>

                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          if (cartTotal >= 25) setView('cart');
                        }}
                        disabled={cartTotal < 25}
                        className={cn(
                          "px-5 py-3 text-white rounded-xl font-black text-[9px] uppercase tracking-widest flex items-center gap-1 transition-all shadow-lg",
                          cartTotal < 25 ? "bg-stone-700 opacity-70 cursor-not-allowed shadow-none" : "bg-primary hover:bg-primary/90 shadow-primary/25 cursor-pointer"
                        )}
                      >
                        <span>{cartTotal < 25 ? `add R${(25 - cartTotal).toFixed(2)}` : 'Pay'}</span>
                        {cartTotal >= 25 && <ArrowRight size={12} />}
                      </button>
                    </motion.div>
                  ) : (
                    /* Fully Expanded Bottom Sheet */
                    <>
                      {/* Dark overlay backdrop to blur/dim background when expanded */}
                      <motion.div
                        key="backdrop"
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 0.5 }}
                        exit={{ opacity: 0 }}
                        onClick={() => setIsMobileCartExpanded(false)}
                        className="fixed inset-0 bg-black z-40"
                      />
                      
                      <motion.div
                        key="expanded-cart"
                        initial={{ y: "100%" }}
                        animate={{ y: 0 }}
                        exit={{ y: "100%" }}
                        transition={{ type: "spring", damping: 25, stiffness: 220 }}
                        className="fixed bottom-0 left-0 right-0 bg-[#0c0c0c]/95 border-t border-white/10 backdrop-blur-2xl rounded-t-[2.5rem] shadow-[0_-15px_40px_rgba(0,0,0,0.8)] z-50 p-6 pb-8 flex flex-col max-h-[85vh]"
                      >
                        {/* Drag Handle representation */}
                        <div className="w-12 h-1 bg-white/15 rounded-full mx-auto mb-5 shrink-0" onClick={() => setIsMobileCartExpanded(false)} />

                        {/* Sheet Header */}
                        <div className="flex items-center justify-between mb-5 shrink-0">
                          <div className="flex items-center gap-2.5">
                            <div className="w-8 h-8 bg-primary/10 rounded-xl flex items-center justify-center text-primary">
                              <ShoppingBag size={16} />
                            </div>
                            <h3 className="text-lg font-black text-white italic uppercase tracking-tight leading-none">Your Selection</h3>
                          </div>
                          <button
                            onClick={() => setIsMobileCartExpanded(false)}
                            className="p-2 bg-white/5 hover:bg-white/10 rounded-full text-white/50 hover:text-white transition-all cursor-pointer"
                          >
                            <ChevronDown size={18} />
                          </button>
                        </div>

                        {/* Cart List */}
                        <div className="flex-1 overflow-y-auto space-y-3 mb-6 pr-1 custom-scrollbar">
                          {cart.map((item) => {
                            const itemKey = item.cartItemId || item.productId;
                            return (
                            <div key={itemKey} className="flex justify-between items-center bg-white/[0.03] p-3 rounded-2xl border border-white/5">
                              <div className="flex items-center gap-3 flex-1 min-w-0">
                                {item.imageUrl && (
                                  <img src={item.imageUrl} alt="" className="w-11 h-11 rounded-xl object-cover shrink-0 border border-white/5" referrerPolicy="no-referrer" />
                                )}
                                <div className="min-w-0 flex-1">
                                  <span className="block text-white font-bold text-xs truncate">{item.name}</span>
                                  {item.selectedAddOns && item.selectedAddOns.length > 0 && (
                                    <div className="text-[10px] text-primary/80 font-medium">
                                      Add-ons: {item.selectedAddOns.join(', ')}
                                    </div>
                                  )}
                                  {item.selectedExtras && item.selectedExtras.length > 0 && (
                                    <div className="text-[10px] text-emerald-400/80 font-medium">
                                      Extras: {item.selectedExtras.map(e => e.name).join(', ')}
                                    </div>
                                  )}
                                  <div className="flex items-center gap-2 mt-1">
                                    <button
                                      onClick={() => updateQuantity(itemKey, item.quantity - 1)}
                                      className="w-6 h-6 rounded-lg bg-white/5 hover:bg-white/10 text-white/60 hover:text-white flex items-center justify-center transition-all cursor-pointer border border-white/5"
                                    >
                                      <Minus size={10} />
                                    </button>
                                    <span className="text-white/80 font-mono text-[10px] font-bold min-w-[14px] text-center">{item.quantity}</span>
                                    <button
                                      onClick={() => updateQuantity(itemKey, item.quantity + 1)}
                                      className="w-6 h-6 rounded-lg bg-white/5 hover:bg-white/10 text-white/60 hover:text-white flex items-center justify-center transition-all cursor-pointer border border-white/5"
                                    >
                                      <Plus size={10} />
                                    </button>
                                  </div>
                                </div>
                              </div>
                              <div className="text-right pl-3 shrink-0 flex items-center gap-3">
                                <div>
                                  <div className="text-white font-black text-xs">{formatCurrency(item.price * item.quantity)}</div>
                                </div>
                                <button
                                  onClick={() => removeFromCart(itemKey)}
                                  className="p-1.5 bg-red-500/10 hover:bg-red-500/20 text-red-400 hover:text-red-300 rounded-lg transition-all cursor-pointer"
                                >
                                  <Trash2 size={12} />
                                </button>
                              </div>
                            </div>
                          );
                          })}
                        </div>

                        {/* Footer Totals & Action */}
                        <div className="pt-4 border-t border-white/10 space-y-4 shrink-0">
                          <div className="flex justify-between items-center">
                            <span className="text-white/40 font-bold uppercase tracking-widest text-[9px]">Total Amount</span>
                            <span className="text-white font-black text-xl">{formatCurrency(cartTotal)}</span>
                          </div>

                          <button
                            onClick={() => {
                              if (cartTotal >= 25) {
                                setIsMobileCartExpanded(false);
                                setView('cart');
                              }
                            }}
                            disabled={cartTotal < 25}
                            className={cn(
                              "w-full py-4 text-white rounded-[1.5rem] font-black text-[11px] uppercase tracking-[0.2em] transition-all flex items-center justify-center gap-2 shadow-xl",
                              cartTotal < 25 ? "bg-stone-700 opacity-70 cursor-not-allowed shadow-none" : "bg-primary hover:opacity-90 shadow-primary/20 cursor-pointer"
                            )}
                          >
                            <span>{cartTotal < 25 ? `add R${(25 - cartTotal).toFixed(2)} to the cart` : 'Review & Pay'}</span>
                            {cartTotal >= 25 && <ArrowRight size={14} />}
                          </button>
                        </div>
                      </motion.div>
                    </>
                  )}
                </AnimatePresence>
              </div>
            )}

            {view === 'cart' && (
               <div className="grid grid-cols-1 lg:grid-cols-5 gap-12">
                <div className="lg:col-span-3 space-y-10">
                  {renderBatchCountdownBanner()}
                  <section>
                    <h2 className="text-white/30 font-black uppercase tracking-[0.3em] text-[10px] mb-6">1. Review Your Order</h2>
                    <div className="bg-white/5 border border-white/10 rounded-[2.5rem] overflow-hidden">
                      {cart.map((item, idx) => {
                        const itemKey = item.cartItemId || item.productId;
                        return (
                        <div key={itemKey} className={`p-8 flex items-center justify-between ${idx !== cart.length - 1 ? 'border-b border-white/10' : ''}`}>
                          <div className="flex items-center gap-6">
                            {item.imageUrl && (
                              <div className="w-16 h-16 rounded-2xl overflow-hidden hidden sm:block">
                                <img src={item.imageUrl} alt={item.name} className="w-full h-full object-cover" referrerPolicy="no-referrer" />
                              </div>
                            )}
                            <div>
                              <h4 className="text-white font-bold text-lg mb-1">{item.name}</h4>
                              {item.selectedAddOns && item.selectedAddOns.length > 0 && (
                                <p className="text-xs text-primary font-medium mb-0.5">
                                  Add-ons: {item.selectedAddOns.join(', ')}
                                </p>
                              )}
                              {item.selectedExtras && item.selectedExtras.length > 0 && (
                                <p className="text-xs text-emerald-400 font-medium mb-1">
                                  Extras: {item.selectedExtras.map(e => e.quantity && e.quantity > 1 ? `${e.quantity}x ${e.name} (+${formatCurrency(e.price * e.quantity)})` : `${e.name} (+${formatCurrency(e.price)})`).join(', ')}
                                </p>
                              )}
                              <p className="text-primary font-black text-xs uppercase tracking-widest">{formatCurrency(item.price)} each</p>
                            </div>
                          </div>
                          <div className="flex items-center gap-4 sm:gap-8">
                            <div className="flex items-center bg-white/5 rounded-2xl p-2 px-4 gap-4">
                              <button onClick={() => updateQuantity(itemKey, item.quantity - 1)} className="text-white/40 hover:text-white cursor-pointer"><Minus size={16} /></button>
                              <span className="text-white font-mono font-bold text-lg">{item.quantity}</span>
                              <button onClick={() => updateQuantity(itemKey, item.quantity + 1)} className="text-white/40 hover:text-white cursor-pointer"><Plus size={16} /></button>
                            </div>
                            <div className="text-right min-w-[100px] flex items-center gap-3">
                              <div className="text-white font-black text-xl">{formatCurrency(item.price * item.quantity)}</div>
                              <button 
                                onClick={() => removeFromCart(itemKey)} 
                                className="p-2 bg-red-500/10 hover:bg-red-500/20 text-red-400 hover:text-red-300 rounded-xl transition-all cursor-pointer"
                                title="Remove item"
                              >
                                <Trash2 size={16} />
                              </button>
                            </div>
                          </div>
                        </div>
                      );
                      })}
                    </div>
                  </section>

                  <section className="bg-white/5 border border-white/10 rounded-[2.5rem] p-8 space-y-4">
                    <div className="flex items-center gap-3">
                      <div className="w-10 h-10 rounded-2xl bg-amber-500/10 text-amber-400 border border-amber-500/20 flex items-center justify-center shrink-0">
                        <AlertCircle size={20} />
                      </div>
                      <div>
                        <h3 className="text-sm font-black text-white uppercase tracking-wider">Allergies & Special Requests for Kitchen</h3>
                        <p className="text-xs text-white/50">Let the restaurant know if you or anyone in your group has food allergies or specific preparation requests.</p>
                      </div>
                    </div>
                    <textarea
                      value={specialInstructions}
                      onChange={(e) => setSpecialInstructions(e.target.value)}
                      placeholder="e.g. Severe peanut/nut allergy, please exclude garlic, extra crispy, sauce on the side..."
                      rows={3}
                      className="w-full bg-black/40 border border-white/10 rounded-2xl p-4 text-xs text-white placeholder-white/30 focus:outline-none focus:border-amber-400/50 resize-none transition-all"
                    />
                  </section>

                  <section>
                    <h2 className="text-white/30 font-black uppercase tracking-[0.3em] text-[10px] mb-6">2. Secure Payment Gateway</h2>
                    <div className="grid grid-cols-1 gap-6">
                      <div
                        className="group p-8 rounded-[2rem] border-2 border-primary bg-primary/5 transition-all flex flex-col gap-4 text-left"
                      >
                        <div className="w-12 h-12 rounded-2xl flex items-center justify-center bg-primary text-white shadow-xl shadow-primary/30">
                          <CreditCard size={24} />
                        </div>
                        <div>
                          <div className="text-white font-black uppercase tracking-tighter text-xl italic leading-none mb-1">Paystack Secure</div>
                          <div className="text-white/30 font-bold uppercase tracking-widest text-[9px]">Bank, Card & Instant EFT</div>
                        </div>
                      </div>
                    </div>
                  </section>
                </div>

                <div className="lg:col-span-2">
                  <div className="sticky bottom-8 bg-white/[0.03] border border-white/10 backdrop-blur-xl rounded-[3rem] p-10">
                    <h3 className="text-2xl font-black text-white italic uppercase tracking-tight leading-tight mb-8">Final Summary</h3>

                    {cartTotal < 25 && (
                      <div className="mb-6 p-4 bg-amber-500/15 border border-amber-500/30 rounded-2xl flex items-center gap-3 text-amber-300 text-left">
                        <AlertCircle size={20} className="shrink-0 text-amber-400" />
                        <div className="text-xs font-bold leading-relaxed">
                          Minimum order is R25.00. Please add <strong className="text-white font-black underline">R{(25 - cartTotal).toFixed(2)}</strong> to the cart to checkout.
                        </div>
                      </div>
                    )}

                    {/* Automatic Delivery Fee Discount Banner */}
                    {(() => {
                      const commRate = selectedRestaurant?.commissionPercentage ?? 13;
                      const isKota = Boolean(selectedRestaurant?.isInformalSpot || selectedRestaurant?.spotType === 'kota_spot');
                      if (isKota) return null;
                      
                      let threshold = 220;
                      if (commRate >= 18) { threshold = 120; }
                      else if (commRate >= 16) { threshold = 160; }
                      else if (commRate >= 13) { threshold = 220; }
                      else { threshold = 280; }

                      const isUnlocked = cartTotal >= threshold;
                      if (isUnlocked) {
                        return (
                          <div className="mb-6 text-left">
                            <div className="p-3.5 bg-emerald-500/15 border border-emerald-500/30 rounded-2xl flex items-center justify-between text-emerald-400 font-extrabold text-xs uppercase tracking-wider shadow-sm">
                              <div className="flex items-center gap-2">
                                <Check size={16} className="text-emerald-400 shrink-0" />
                                <span>R15.00 Delivery Discount Unlocked &amp; Applied!</span>
                              </div>
                              <Sparkles size={14} className="animate-pulse shrink-0" />
                            </div>
                          </div>
                        );
                      } else {
                        const diff = threshold - cartTotal;
                        return (
                          <div className="mb-6 text-left">
                            <div className="p-3.5 bg-amber-500/10 border border-amber-500/20 rounded-2xl flex items-center justify-between text-amber-300 font-bold text-xs leading-snug">
                              <div className="flex items-center gap-2">
                                <Sparkles size={16} className="text-amber-400 shrink-0" />
                                <span>Add <strong className="text-white font-black underline">R{diff.toFixed(2)}</strong> more to get R15.00 OFF delivery!</span>
                              </div>
                              <button 
                                type="button"
                                onClick={() => setShowTutorialModal(true)}
                                className="text-[10px] text-amber-400 hover:underline uppercase font-black shrink-0 cursor-pointer"
                              >
                                Details
                              </button>
                            </div>
                          </div>
                        );
                      }
                    })()}

                    {/* Courier Tip Option */}
                    <div className="bg-white/5 border border-white/10 rounded-3xl p-5 mb-6 text-left">
                      <div className="flex items-center justify-between mb-2">
                        <div className="flex items-center gap-2">
                          <Heart className="w-4 h-4 text-rose-400 fill-rose-400/20" />
                          <span className="text-xs font-black text-white uppercase tracking-wider">Courier Tip</span>
                        </div>
                        <span className="text-[9px] text-emerald-400 font-bold bg-emerald-500/10 border border-emerald-500/20 px-2 py-0.5 rounded-full">
                          100% to Driver
                        </span>
                      </div>
                      <p className="text-[11px] text-white/50 mb-3 leading-snug">
                        100% of your tip goes straight to your courier partner with zero platform fees or deductions.
                      </p>
                      <div className="grid grid-cols-5 gap-1.5 mb-2">
                        {[0, 10, 20, 30, 50].map((preset) => (
                          <button
                            key={preset}
                            type="button"
                            onClick={() => {
                              setIsCustomTip(false);
                              setTipAmount(preset);
                              setCustomTipInput('');
                            }}
                            className={cn(
                              "py-2 px-1 rounded-xl text-xs font-bold transition-all border text-center",
                              !isCustomTip && tipAmount === preset
                                ? "bg-amber-500 border-amber-400 text-black shadow-lg shadow-amber-500/20"
                                : "bg-black/30 border-white/10 text-white/70 hover:bg-white/10"
                            )}
                          >
                            {preset === 0 ? 'No tip' : `R${preset}`}
                          </button>
                        ))}
                      </div>
                      <div className="flex items-center gap-2 mt-2">
                        <button
                          type="button"
                          onClick={() => {
                            setIsCustomTip(true);
                          }}
                          className={cn(
                            "py-1.5 px-3 rounded-xl text-xs font-bold transition-all border shrink-0",
                            isCustomTip
                              ? "bg-amber-500 border-amber-400 text-black shadow-lg shadow-amber-500/20"
                              : "bg-black/30 border-white/10 text-white/70 hover:bg-white/10"
                          )}
                        >
                          Custom Amount
                        </button>
                        {isCustomTip && (
                          <div className="relative flex-1">
                            <span className="absolute left-3 top-1/2 -translate-y-1/2 text-xs font-bold text-white/40">R</span>
                            <input
                              type="number"
                              min="0"
                              step="1"
                              placeholder="e.g. 25"
                              value={customTipInput}
                              onChange={(e) => {
                                const val = e.target.value;
                                setCustomTipInput(val);
                                const num = parseFloat(val);
                                setTipAmount(isNaN(num) || num < 0 ? 0 : num);
                              }}
                              className="w-full bg-black/40 border border-white/20 rounded-xl py-1.5 pl-7 pr-3 text-xs text-white placeholder-white/30 focus:outline-none focus:border-amber-400 font-bold"
                            />
                          </div>
                        )}
                      </div>
                    </div>

                    {isGlobalCollectionOrder && (
                      <div className="mb-6 p-4 rounded-2xl bg-amber-500/15 border border-amber-500/30 text-xs">
                        <div className="flex items-center gap-2 font-bold text-amber-300 uppercase tracking-tight mb-1">
                          <Store size={16} className="text-amber-400 shrink-0" />
                          <span>In-Store Collection Order</span>
                        </div>
                        <p className="text-amber-200/90 leading-relaxed text-[11px]">
                          not eligible for delivery because your location is over 6km of the restaurant
                        </p>
                        <p className="text-white font-black mt-1.5 text-[11px] flex items-center gap-1">
                          <MapPin size={12} className="text-amber-400 shrink-0" />
                          <span>collect your food at this location: <span className="underline">{targetRestaurantForOrder?.address || targetRestaurantForOrder?.name || 'Restaurant Premises'}</span></span>
                        </p>
                        <p className="text-amber-300 font-extrabold text-[10px] mt-2">
                          Payment excludes delivery fee (R0.00). Only {isKotaSpot ? 'R2.00' : 'R5.00'} service fee applies.
                        </p>
                      </div>
                    )}

                    <div className="space-y-4 mb-10 pb-10 border-b border-white/10">
                      <div className="flex justify-between text-sm">
                        <span className="text-white/40 font-bold uppercase tracking-widest text-[10px]">Subtotal</span>
                        <span className="text-white font-bold">{formatCurrency(cartTotal)}</span>
                      </div>
                      <div className="flex justify-between text-sm items-start">
                        <div className="flex flex-col text-left">
                          <span className="text-white/40 font-bold uppercase tracking-widest text-[10px]">
                            {isGlobalCollectionOrder ? 'Delivery Fee' : 'Logistics Fee'}
                          </span>
                          {isGlobalCollectionOrder ? (
                            <span className="text-emerald-400 font-mono text-[9px] mt-0.5 uppercase tracking-wider font-bold">
                              Waived for in-store collection
                            </span>
                          ) : (
                            <>
                              <div className="flex items-center gap-1.5 min-h-[16px] mt-0.5">
                                {isCalculatingFee && osmDistance === null ? (
                                  <span className="text-white/40 font-mono text-[9px] animate-pulse">
                                    Calculating route...
                                  </span>
                                ) : osmDistance !== null ? (
                                  <span className="text-emerald-400 font-mono text-[9px] uppercase tracking-wider flex items-center gap-1.5">
                                    <span>
                                      OSM Route ({osmDistance < 0.1 ? '< 0.1 km (Store Vicinity)' : `${osmDistance.toFixed(2)} km`})
                                    </span>
                                    {isCalculatingFee && (
                                      <span className="inline-block w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" title="Updating in background..." />
                                    )}
                                  </span>
                                ) : null}
                              </div>
                              <div className="flex flex-col gap-0.5 mt-1 font-mono text-[8px] uppercase tracking-wider">
                                {commissionRate >= 10 && (
                                  <>
                                    {isBatchDiscountEligible && (
                                      <span className="text-emerald-400 font-bold">
                                        - R5.00 Batch discount applied
                                      </span>
                                    )}
                                    {commissionRate < 13 && cartTotal >= 280 && (
                                      <span className="text-emerald-400 font-bold">
                                        - R15.00 Franchise delivery discount applied
                                      </span>
                                    )}
                                    {commissionRate >= 13 && commissionRate < 16 && cartTotal >= 220 && (
                                      <span className="text-emerald-400 font-bold">
                                        - R15.00 Basic tier delivery discount applied
                                      </span>
                                    )}
                                    {commissionRate >= 16 && commissionRate < 18 && cartTotal >= 160 && (
                                      <span className="text-emerald-400 font-bold">
                                        - R15.00 Silver tier delivery discount applied
                                      </span>
                                    )}
                                    {commissionRate >= 18 && cartTotal >= 120 && (
                                      <span className="text-emerald-400 font-bold">
                                        - R15.00 Gold tier delivery discount applied
                                      </span>
                                    )}
                                  </>
                                )}
                              </div>
                            </>
                          )}
                        </div>
                        <span className={cn("font-bold", isGlobalCollectionOrder ? "text-emerald-400" : "text-primary")}>
                          {isGlobalCollectionOrder ? "R0.00" : formatCurrency(deliveryFee)}
                        </span>
                      </div>
                      <div className="flex justify-between text-sm items-center">
                        <div className="flex items-center gap-1.5">
                          <span className="text-white/40 font-bold uppercase tracking-widest text-[10px]">Service Fee</span>
                          {isGlobalCollectionOrder ? (
                            <span className="text-[8px] bg-amber-500/15 border border-amber-500/30 text-amber-300 px-1.5 py-0.5 rounded-md uppercase font-extrabold tracking-wider">
                              {isKotaSpot ? 'R2 Kota Collection' : 'R5 Collection Fee'}
                            </span>
                          ) : isIndependentInHouse ? (
                            <span className="text-[8px] bg-blue-500/15 border border-blue-500/30 text-blue-300 px-1.5 py-0.5 rounded-md uppercase font-extrabold tracking-wider">
                              R5 In-House Rate
                            </span>
                          ) : isKotaSpot ? (
                            <span className="text-[8px] bg-purple-500/15 border border-purple-500/30 text-purple-300 px-1.5 py-0.5 rounded-md uppercase font-extrabold tracking-wider">
                              R2 Kota Special
                            </span>
                          ) : null}
                        </div>
                        <span className="text-white font-bold">{formatCurrency(serviceFee)}</span>
                      </div>
                      {tipAmount > 0 && (
                        <div className="flex justify-between text-sm items-center">
                          <div className="flex items-center gap-1.5">
                            <span className="text-rose-300 font-bold uppercase tracking-widest text-[10px]">Courier Tip</span>
                            <span className="text-[8px] bg-rose-500/15 border border-rose-500/30 text-rose-300 px-1.5 py-0.5 rounded-md uppercase font-extrabold tracking-wider">100% to Driver</span>
                          </div>
                          <span className="text-rose-300 font-bold">{formatCurrency(tipAmount)}</span>
                        </div>
                      )}
                      <div className="pt-6 flex justify-between items-end">
                        <div className="flex flex-col">
                          <span className="text-white font-black uppercase tracking-tighter text-3xl italic leading-none">Total</span>
                          <span className="text-white/20 text-[9px] font-bold uppercase tracking-[0.2em] mt-1">VAT Included where applicable</span>
                        </div>
                        <span className="text-primary font-black text-4xl font-mono tracking-tighter">{formatCurrency(totalPrice)}</span>
                      </div>
                    </div>

                    <div className="space-y-6">
                      {/* Payment Method Selector (when COD is allowed for this customer & restaurant) */}
                      {(() => {
                        const targetRestForCod = selectedRestaurant || restaurants.find(r => r.id === cart[0]?.restaurantId);
                        const isCodEnabledOnRest = Boolean(targetRestForCod?.codEnabled);
                        const userEmailNorm = (profile?.email || user?.email || '').toLowerCase().trim();
                        const isAllowedCodForCustomer = isCodEnabledOnRest && (
                          !targetRestForCod?.codMode || 
                          targetRestForCod.codMode === 'all' || 
                          (targetRestForCod.codMode === 'selected' && (targetRestForCod.allowedCodEmails || []).some(e => e.toLowerCase().trim() === userEmailNorm))
                        );

                        if (!isAllowedCodForCustomer || !isCustomerProfileComplete) return null;

                        return (
                          <div className="space-y-3 p-5 bg-stone-900/90 border border-white/10 rounded-3xl mb-4">
                            <label className="text-[10px] font-black uppercase tracking-widest text-white/50 block mb-1">
                              Payment Option
                            </label>
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                              <button
                                type="button"
                                onClick={() => setPaymentMethod('online')}
                                className={cn(
                                  "p-3.5 rounded-2xl border flex items-center justify-between transition-all cursor-pointer text-left",
                                  paymentMethod === 'online'
                                    ? "bg-primary/20 border-primary text-white shadow-lg shadow-primary/10 font-bold"
                                    : "bg-white/5 border-white/10 text-white/60 hover:border-white/20"
                                )}
                              >
                                <div className="flex items-center gap-2.5">
                                  <div className={cn("p-2 rounded-xl", paymentMethod === 'online' ? "bg-primary text-stone-950 font-bold" : "bg-white/10 text-white")}>
                                    <CreditCard size={18} />
                                  </div>
                                  <div>
                                    <div className="font-extrabold text-xs text-white uppercase">Online Card</div>
                                    <div className="text-[9px] text-white/50">Instant Paystack</div>
                                  </div>
                                </div>
                                <span className={cn("w-4 h-4 rounded-full border flex items-center justify-center shrink-0 text-[10px]", paymentMethod === 'online' ? "border-primary bg-primary text-stone-950 font-black" : "border-white/30")}>
                                  {paymentMethod === 'online' && '✓'}
                                </span>
                              </button>

                              <button
                                type="button"
                                onClick={() => setPaymentMethod('cod')}
                                className={cn(
                                  "p-3.5 rounded-2xl border flex items-center justify-between transition-all cursor-pointer text-left",
                                  paymentMethod === 'cod'
                                    ? "bg-emerald-500/20 border-emerald-500 text-white shadow-lg shadow-emerald-500/10 font-bold"
                                    : "bg-white/5 border-white/10 text-white/60 hover:border-white/20"
                                )}
                              >
                                <div className="flex items-center gap-2.5">
                                  <div className={cn("p-2 rounded-xl", paymentMethod === 'cod' ? "bg-emerald-500 text-stone-950 font-bold" : "bg-white/10 text-white")}>
                                    <Banknote size={18} />
                                  </div>
                                  <div>
                                    <div className="font-extrabold text-xs text-white uppercase">Cash on Delivery</div>
                                    <div className="text-[9px] text-white/50">Pay driver on arrival</div>
                                  </div>
                                </div>
                                <span className={cn("w-4 h-4 rounded-full border flex items-center justify-center shrink-0 text-[10px]", paymentMethod === 'cod' ? "border-emerald-500 bg-emerald-500 text-stone-950 font-black" : "border-white/30")}>
                                  {paymentMethod === 'cod' && '✓'}
                                </span>
                              </button>
                            </div>
                          </div>
                        );
                      })()}

                      {!isCustomerProfileComplete ? (
                        <div className="p-6 bg-stone-900 border-2 border-amber-500/40 rounded-3xl text-center space-y-4 shadow-2xl">
                          <div className="w-14 h-14 rounded-2xl bg-amber-500/20 border border-amber-500/40 text-amber-400 flex items-center justify-center mx-auto shadow-inner">
                            <UserPlus size={28} />
                          </div>
                          <div>
                            <h3 className="text-xl font-black text-white italic uppercase tracking-tight">Create Profile Before Payment</h3>
                            <p className="text-xs text-stone-300 font-medium mt-1 leading-relaxed">
                              Please set up your customer profile details (Name, Phone &amp; Delivery Address) before proceeding to payment.
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => setShowProfileRequiredModal(true)}
                            className="w-full py-4 bg-primary hover:bg-primary-dark text-white rounded-2xl font-black text-sm uppercase tracking-wider transition-all shadow-xl shadow-primary/30 cursor-pointer flex items-center justify-center gap-2"
                          >
                            <UserPlus size={18} />
                            <span>Create / Complete Profile to Pay</span>
                          </button>
                        </div>
                      ) : paymentMethod === 'online' && paystackPublicKey ? (
                        <PaystackGateway 
                          email={profile?.email || user?.email || ''}
                          amount={totalPrice}
                          deliveryFee={deliveryFee}
                          serviceFee={serviceFee}
                          smallOrderFee={smallOrderFee}
                          tipAmount={tipAmount}
                          cartTotal={cartTotal}
                          subaccountCode={restaurants.find(r => r.id === cart[0]?.restaurantId)?.paystackSubaccountCode}
                          publicKey={paystackPublicKey}
                          onSuccess={(response: any) => handlePaymentSuccess(response.reference)}
                          onClose={() => setLoading(false)}
                          onGoBack={() => setView('cart')}
                          loading={loading}
                        />
                      ) : (
                        <button
                          onClick={() => {
                            if (!isCustomerProfileComplete) {
                              setShowProfileRequiredModal(true);
                              return;
                            }
                            handleOrder();
                          }}
                          disabled={loading || cart.length === 0 || cartTotal < 25}
                          className={cn(
                            "w-full py-5 text-white rounded-[2rem] font-black text-lg uppercase tracking-[0.15em] transition-all shadow-2xl flex items-center justify-center gap-3",
                            cartTotal < 25
                              ? "bg-stone-700 opacity-70 cursor-not-allowed shadow-none"
                              : "bg-primary hover:opacity-90 shadow-primary/40 cursor-pointer"
                          )}
                        >
                          {loading ? <Loader2 className="animate-spin" /> : <Lock size={20} />}
                          {loading
                            ? 'Processing...'
                            : cartTotal < 25
                            ? `add R${(25 - cartTotal).toFixed(2)} to the cart`
                            : !user
                            ? 'Sign In'
                            : paymentMethod === 'online'
                            ? 'Setup Required'
                            : 'Authorize Order'}
                        </button>
                      )}
                      
                      <div className="p-6 bg-white/5 rounded-2xl flex items-center justify-center gap-3">
                        <ShieldCheck className="text-emerald-500" size={18} />
                        <span className="text-[9px] font-black text-white/40 uppercase tracking-widest">GSR Encryption Active</span>
                      </div>
                    </div>
                  </div>
                </div>
               </div>
            )}
          </div>
        )}
      </div>

      {/* Product Customization Modal */}
      {customizingProduct && (() => {
        const prod = customizingProduct.product;
        const rest = customizingProduct.restaurant;

        const isGroupApplicable = (g: MenuAddOnGroup | MenuExtraGroup) => {
          const matchesRestaurant = 
            g.restaurantId === rest.id || 
            (rest.franchiseId && g.restaurantId === rest.franchiseId) || 
            (prod.restaurantId && g.restaurantId === prod.restaurantId);
          if (!matchesRestaurant) return false;

          const targetProductIds = (g.appliesToProductIds && g.appliesToProductIds.length > 0)
            ? g.appliesToProductIds
            : (g as any).productIds;

          if (!targetProductIds || targetProductIds.length === 0) return true;
          return targetProductIds.includes(prod.id);
        };

        // Filter applicable add-on groups
        const productAddOnGroups = addOnGroups.filter(isGroupApplicable);

        // Filter applicable extra groups
        const productExtraGroups = extraGroups.filter(isGroupApplicable);

        // Category emoji mapping helper
        const getExtraCategoryEmoji = (title: string) => {
          const t = title.toLowerCase();
          if (t.includes('soda') || t.includes('drink') || t.includes('beverage') || t.includes('milkshake') || t.includes('juice') || t.includes('shake')) return '🥤';
          if (t.includes('alcohol') || t.includes('beer') || t.includes('wine') || t.includes('cider') || t.includes('spirit') || t.includes('liquor')) return '🍺';
          if (t.includes('ice') || t.includes('cream') || t.includes('dessert') || t.includes('sweet') || t.includes('cake') || t.includes('waffle')) return '🍦';
          if (t.includes('salad') || t.includes('green') || t.includes('veg') || t.includes('healthy')) return '🥗';
          if (t.includes('side') || t.includes('fry') || t.includes('fries') || t.includes('chip') || t.includes('snack')) return '🍟';
          if (t.includes('sauce') || t.includes('dip') || t.includes('condiment') || t.includes('extra') || t.includes('topping')) return '🫙';
          if (t.includes('burger') || t.includes('slider')) return '🍔';
          if (t.includes('pizza') || t.includes('slice')) return '🍕';
          if (t.includes('chicken') || t.includes('wing') || t.includes('nugget')) return '🍗';
          return '✨';
        };

        // Validate forced add-on selection across all items in customizingQuantity
        const isAddOnsValid = (() => {
          if (productAddOnGroups.length === 0) return true;
          for (let i = 0; i < customizingQuantity; i++) {
            const itemMap = itemAddOnsMap[i] || {};
            for (const group of productAddOnGroups) {
              const choices = itemMap[group.id] || [];
              if (choices.length === 0) return false;
            }
          }
          return true;
        })();

        // Calculate total extras price and item total
        const saleInfo = getSaleInfo(prod);
        const effectiveBasePrice = saleInfo.isOnSale ? saleInfo.effectivePrice : prod.price;

        const extrasList = (Object.values(selectedExtrasMap) as { name: string; price: number; quantity: number }[])
          .filter(item => item && item.quantity > 0);
        const extrasTotal = extrasList.reduce((sum, item) => sum + (item.price * item.quantity), 0);
        const mainItemTotal = effectiveBasePrice * customizingQuantity;
        const totalPrice = mainItemTotal + extrasTotal;
        const unitPrice = effectiveBasePrice + (extrasTotal / customizingQuantity);

        const handleConfirmAdd = () => {
          if (!isAddOnsValid) return;

          // Check if all items have identical add-ons
          const firstItemOptions = JSON.stringify(itemAddOnsMap[0] || {});
          let allIdentical = true;
          for (let i = 1; i < customizingQuantity; i++) {
            if (JSON.stringify(itemAddOnsMap[i] || {}) !== firstItemOptions) {
              allIdentical = false;
              break;
            }
          }

          const addOnsList: string[] = [];
          const cleanAddOnArr = (arr: string[]) => arr.filter(o => o !== "None of the above");

          if (customizingQuantity === 1) {
            const singleMap = itemAddOnsMap[0] || {};
            (Object.values(singleMap) as string[][]).forEach((arr: string[]) => {
              addOnsList.push(...cleanAddOnArr(arr));
            });
          } else if (allIdentical) {
            const singleMap = itemAddOnsMap[0] || {};
            (Object.values(singleMap) as string[][]).forEach((arr: string[]) => {
              addOnsList.push(...cleanAddOnArr(arr));
            });
          } else {
            for (let i = 0; i < customizingQuantity; i++) {
              const itemMap = itemAddOnsMap[i] || {};
              const rawChoices = (Object.values(itemMap) as string[][]).reduce((acc: string[], curr: string[]) => acc.concat(curr), []);
              const itemChoices = cleanAddOnArr(rawChoices);
              if (itemChoices.length > 0) {
                addOnsList.push(`Item ${i + 1}: ${itemChoices.join(', ')}`);
              } else {
                addOnsList.push(`Item ${i + 1}: Standard`);
              }
            }
          }

          const cartItemId = `${prod.id}_${Date.now()}_${Math.random().toString(36).substring(2, 5)}`;

          addToCart({
            cartItemId,
            productId: prod.id,
            name: prod.name,
            price: unitPrice,
            basePrice: effectiveBasePrice,
            quantity: customizingQuantity,
            restaurantId: rest.id,
            restaurantName: rest.name,
            imageUrl: prod.imageUrl,
            selectedAddOns: addOnsList,
            selectedExtras: extrasList
          });

          setCustomizingProduct(null);
        };

        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-md animate-fadeIn">
            <div className="bg-stone-900 border border-white/10 w-full max-w-lg rounded-3xl overflow-hidden shadow-2xl flex flex-col max-h-[90vh] relative">
              {/* Header */}
              <div id="modal-top-header" className="relative p-6 border-b border-white/10 bg-white/5 flex items-start justify-between gap-4">
                <div className="flex gap-4 items-center">
                  {prod.imageUrl && (
                    <div className="w-16 h-16 rounded-2xl overflow-hidden shrink-0 bg-white/5 relative">
                      <img src={prod.imageUrl} alt={prod.name} className="w-full h-full object-cover" referrerPolicy="no-referrer" />
                      {saleInfo.isOnSale && (
                        <div className="absolute top-0 right-0 bg-amber-500 text-amber-950 font-black text-[8px] uppercase tracking-tighter px-1.5 py-0.5 rounded-bl-lg shadow-md">
                          SALE
                        </div>
                      )}
                    </div>
                  )}
                  <div>
                    <span className="text-[10px] font-black uppercase tracking-widest text-primary block">{rest.name}</span>
                    <h3 className="text-lg font-black text-white leading-tight">{prod.name}</h3>
                    {saleInfo.isOnSale ? (
                      <div className="mt-1 space-y-0.5">
                        <div className="flex items-center gap-2">
                          <span className="line-through text-white/40 text-xs font-mono">{formatCurrency(saleInfo.originalPrice)}</span>
                          <span className="text-amber-400 font-black text-sm font-mono">{formatCurrency(saleInfo.effectivePrice)}</span>
                          <span className="text-[9px] font-black text-emerald-400 bg-emerald-500/10 border border-emerald-500/20 px-1.5 py-0.5 rounded">
                            Save {formatCurrency(saleInfo.savings)}
                          </span>
                        </div>
                        <span className="text-[10px] text-amber-300/80 font-bold block">
                          ⏰ {saleInfo.timeRemainingText}
                        </span>
                      </div>
                    ) : (
                      <p className="text-xs text-white/50 font-bold mt-0.5">{formatCurrency(prod.price)} base price</p>
                    )}
                  </div>
                </div>
                <button
                  onClick={() => setCustomizingProduct(null)}
                  className="p-2 rounded-xl bg-white/5 hover:bg-white/10 text-white/60 hover:text-white transition-all cursor-pointer shrink-0"
                >
                  <X size={18} />
                </button>
              </div>

              {/* Scrollable Options */}
              <div ref={modalScrollRef} className="p-6 overflow-y-auto space-y-6 custom-scrollbar flex-1 relative">
                {/* Main Item Quantity Selector */}
                <div className="bg-white/5 border border-white/10 p-4 rounded-2xl flex items-center justify-between gap-4">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-[10px] font-black uppercase tracking-widest text-primary">Dish Quantity</span>
                      <span className="text-[10px] text-white/40">({prod.name})</span>
                    </div>
                    <p className="text-xs text-white/60 font-bold mt-0.5">
                      {formatCurrency(effectiveBasePrice)} x {customizingQuantity} = <span className="text-primary font-mono">{formatCurrency(mainItemTotal)}</span>
                    </p>
                  </div>
                  <div className="flex items-center gap-3 bg-stone-950 border border-white/10 px-3 py-1.5 rounded-xl">
                    <button
                      type="button"
                      onClick={() => changeCustomizingQuantity(-1)}
                      className="text-white/60 hover:text-white cursor-pointer disabled:opacity-30"
                      disabled={customizingQuantity <= 1}
                    >
                      <Minus size={14} />
                    </button>
                    <span className="text-white font-mono font-bold text-sm min-w-[20px] text-center">{customizingQuantity}</span>
                    <button
                      type="button"
                      onClick={() => changeCustomizingQuantity(1)}
                      className="text-white/60 hover:text-white cursor-pointer"
                    >
                      <Plus size={14} />
                    </button>
                  </div>
                </div>

                {/* Multi-Item Selector when quantity > 1 */}
                {productAddOnGroups.length > 0 && customizingQuantity > 1 && (
                  <div className="flex items-center justify-between gap-2 overflow-x-auto pb-1 custom-scrollbar bg-white/5 p-2 rounded-xl border border-white/10">
                    <div className="flex items-center gap-1.5 shrink-0">
                      <span className="text-[10px] font-black uppercase text-primary">Item:</span>
                    </div>
                    <div className="flex items-center gap-1.5 overflow-x-auto custom-scrollbar">
                      {Array.from({ length: customizingQuantity }).map((_, idx) => {
                        const isActive = activeItemIndex === idx;
                        const countAddOns = (Object.values(itemAddOnsMap[idx] || {}) as string[][]).reduce((acc: number, arr: string[]) => acc + arr.length, 0);
                        return (
                          <button
                            key={idx}
                            type="button"
                            onClick={() => setActiveItemIndex(idx)}
                            className={cn(
                              "px-2.5 py-1 rounded-lg text-[11px] font-bold transition-all cursor-pointer whitespace-nowrap flex items-center gap-1.5 border",
                              isActive
                                ? "bg-primary text-black font-black border-primary"
                                : "bg-white/5 hover:bg-white/10 text-white/70 border-white/10"
                            )}
                          >
                            <span>Item {idx + 1}</span>
                            {countAddOns > 0 && (
                              <span className={cn(
                                "px-1.5 py-0.2 rounded-full text-[9px] font-mono font-bold",
                                isActive ? "bg-black/20 text-black" : "bg-primary/20 text-primary"
                              )}>
                                {countAddOns}
                              </span>
                            )}
                          </button>
                        );
                      })}
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        const item1Map = itemAddOnsMap[0] || {};
                        const newMap: { [idx: number]: { [gId: string]: string[] } } = {};
                        for (let i = 0; i < customizingQuantity; i++) {
                          newMap[i] = JSON.parse(JSON.stringify(item1Map));
                        }
                        setItemAddOnsMap(newMap);
                      }}
                      className="text-[10px] font-extrabold text-primary hover:underline cursor-pointer bg-primary/10 px-2 py-1 rounded border border-primary/20 shrink-0 ml-auto"
                    >
                      Copy 1 to All
                    </button>
                  </div>
                )}

                {/* Add-On Groups for active item index */}
                {productAddOnGroups.map(group => {
                  const currentItemMap = itemAddOnsMap[activeItemIndex] || {};
                  const selectedOptions = currentItemMap[group.id] || [];
                  const allowNone = group.includeNoneOption !== false;
                  const optionsWithNone = allowNone ? [...group.options, "None of the above"] : group.options;

                  return (
                    <div key={group.id} className="space-y-3">
                      <div className="flex items-center justify-between border-b border-white/10 pb-2">
                        <div className="flex items-center gap-2">
                          <h4 className="text-xs font-black text-white uppercase tracking-wider">{group.title}</h4>
                          {customizingQuantity > 1 && (
                            <span className="text-[10px] text-primary/80 font-mono font-bold bg-primary/10 px-1.5 py-0.5 rounded">
                              Item {activeItemIndex + 1}
                            </span>
                          )}
                        </div>
                        <span className="text-[10px] text-primary font-bold">
                          {group.required ? 'Required' : 'Optional'} ({group.maxChoices === 1 ? 'Choose 1' : `Up to ${group.maxChoices}`})
                        </span>
                      </div>

                      {/* Multi-choice info banner */}
                      {group.maxChoices > 1 && (
                        <div className="text-[11px] text-primary bg-primary/10 border border-primary/20 px-3 py-1.5 rounded-xl font-bold flex items-center gap-1.5">
                          <Info size={13} className="text-primary shrink-0" />
                          <span>You are allowed to choose up to <strong className="underline decoration-primary">{group.maxChoices} options</strong> for this group!</span>
                        </div>
                      )}

                      {/* Indicator arrow pointing to add-ons if none chosen yet */}
                      {selectedOptions.length === 0 && (
                        <div className="bg-amber-500/15 border border-amber-500/40 p-2.5 rounded-xl flex items-center gap-2 text-amber-300 text-xs font-bold animate-pulse">
                          <ArrowDown size={16} className="text-amber-400 shrink-0 animate-bounce" />
                          <span>Choose an option {allowNone ? 'or "🚫 None of the above" ' : ''}below to unlock Add to Order</span>
                        </div>
                      )}

                      <div className="grid grid-cols-1 gap-2">
                        {optionsWithNone.map(option => {
                          const isNone = option === "None of the above";
                          const isSelected = selectedOptions.includes(option);
                          return (
                            <button
                              key={option}
                              type="button"
                              onClick={() => toggleItemAddOnOption(activeItemIndex, group.id, option, group.maxChoices)}
                              className={cn(
                                "w-full p-3 rounded-xl border text-left flex items-center justify-between transition-all cursor-pointer text-xs font-medium",
                                isSelected 
                                  ? (isNone ? "bg-amber-500/20 border-amber-500 text-amber-200 font-bold" : "bg-primary/20 border-primary text-white font-bold")
                                  : "bg-white/5 border-white/10 text-white/70 hover:bg-white/10 hover:text-white"
                              )}
                            >
                              <span className={cn(isNone && "font-bold text-amber-300 flex items-center gap-1.5")}>
                                {isNone ? "🚫 None of the above" : option}
                              </span>
                              <div className={cn(
                                "w-4 h-4 rounded-full border flex items-center justify-center transition-all",
                                isSelected ? (isNone ? "border-amber-500 bg-amber-500 text-black" : "border-primary bg-primary text-black") : "border-white/30"
                              )}>
                                {isSelected && <Check size={10} strokeWidth={3} />}
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}

                {/* Extra Groups (Individual Quantities) */}
                {productExtraGroups.length > 0 && (
                  <div id="extras-section-root" className="space-y-4 pt-4 border-t border-white/10">
                    {/* Extra Groups List */}
                    {productExtraGroups.map(group => (
                      <div key={group.id} id={`extra-group-${group.id}`} className="space-y-3 pt-2">
                        <div className="flex items-center justify-between border-b border-white/10 pb-2">
                          <h4 className="text-xs font-black text-white uppercase tracking-wider">{group.title}</h4>
                          <span className="text-[10px] text-primary font-bold">Extras & Additions</span>
                        </div>
                        <div className="grid grid-cols-1 gap-2">
                          {group.items.map(extra => {
                            const current = selectedExtrasMap[extra.id];
                            const qty = current ? current.quantity : 0;
                            return (
                              <div
                                key={extra.id}
                                className={cn(
                                  "w-full p-3.5 rounded-xl border flex items-center justify-between transition-all text-xs font-medium",
                                  qty > 0 
                                    ? "bg-primary/15 border-primary text-white" 
                                    : "bg-white/5 border-white/10 text-white/70 hover:bg-white/[0.07]"
                                )}
                              >
                                <div>
                                  <span className="text-white font-bold block">{extra.name}</span>
                                  <span className="text-[10px] text-primary font-mono font-bold">{formatCurrency(extra.price)} each</span>
                                </div>

                                <div className="flex items-center gap-3">
                                  {qty > 0 && (
                                    <span className="text-xs font-mono font-black text-emerald-400 mr-1">
                                      {formatCurrency(extra.price * qty)}
                                    </span>
                                  )}
                                  {qty === 0 ? (
                                    <button
                                      type="button"
                                      onClick={() => updateExtraQuantity(extra.id, extra.name, extra.price, 1)}
                                      className="px-3 py-1.5 bg-primary/20 hover:bg-primary/30 border border-primary/40 rounded-xl text-primary font-extrabold text-xs flex items-center gap-1 transition-all cursor-pointer"
                                    >
                                      <Plus size={13} />
                                      <span>Add</span>
                                    </button>
                                  ) : (
                                    <div className="flex items-center gap-2 bg-stone-950 border border-primary/40 px-2.5 py-1 rounded-xl shadow-inner">
                                      <button
                                        type="button"
                                        onClick={() => updateExtraQuantity(extra.id, extra.name, extra.price, qty - 1)}
                                        className="text-white/70 hover:text-white cursor-pointer p-0.5"
                                      >
                                        <Minus size={13} />
                                      </button>
                                      <span className="text-white font-mono font-black text-xs min-w-[18px] text-center">{qty}</span>
                                      <button
                                        type="button"
                                        onClick={() => updateExtraQuantity(extra.id, extra.name, extra.price, qty + 1)}
                                        className="text-white/70 hover:text-white cursor-pointer p-0.5"
                                      >
                                        <Plus size={13} />
                                      </button>
                                    </div>
                                  )}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {productAddOnGroups.length === 0 && productExtraGroups.length === 0 && (
                  <p className="text-xs text-white/40 italic text-center py-2">
                    No custom add-ons or extras configured for this dish. Ready to add to order!
                  </p>
                )}
              </div>

              {/* Popup Prompt Overlay for Add-on Selected */}
              {addOnPromptState && addOnPromptState.isOpen && (
                <div className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-black/80 backdrop-blur-md animate-fadeIn">
                  <div className="bg-stone-900 border border-primary/40 p-6 rounded-3xl max-w-md w-full shadow-2xl space-y-5 text-center relative overflow-hidden">
                    <div className="absolute top-0 left-0 right-0 h-1.5 bg-gradient-to-r from-primary/30 via-primary to-primary/30" />
                    
                    <div className="w-12 h-12 rounded-2xl bg-primary/20 border border-primary/30 flex items-center justify-center mx-auto text-primary shadow-inner">
                      <Sparkles size={24} />
                    </div>

                    <div className="space-y-1.5">
                      <span className="text-[10px] font-black uppercase tracking-widest text-primary block">
                        Item {addOnPromptState.itemIndex + 1} Customized
                      </span>
                      <h4 className="text-lg font-black text-white leading-snug">Add-on Selection Saved!</h4>
                      <p className="text-xs text-white/70 leading-relaxed max-w-xs mx-auto">
                        Would you like to add another item to your dish quantity, or jump to extras?
                      </p>
                    </div>

                    {/* Category Headings in Popup Alert for Quick Jumping */}
                    {productExtraGroups.length > 0 && (
                      <div className="bg-stone-950/90 border border-white/10 p-3.5 rounded-2xl space-y-2 text-left">
                        <span className="text-[10px] font-black uppercase tracking-wider text-primary block">
                          Jump directly to Extra Category:
                        </span>
                        <div className="flex flex-wrap gap-1.5">
                          {productExtraGroups.map(group => (
                            <button
                              key={group.id}
                              type="button"
                              onClick={() => {
                                setAddOnPromptState(null);
                                const el = document.getElementById(`extra-group-${group.id}`);
                                smoothScrollToElement(modalScrollRef.current, el, 950);
                              }}
                              className="px-3 py-1.5 bg-white/5 hover:bg-primary/20 border border-white/10 hover:border-primary/50 text-white hover:text-primary rounded-xl text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5"
                            >
                              <span>{group.title}</span>
                              <span className="text-[9px] text-primary/80 font-mono font-bold bg-primary/10 px-1.5 py-0.5 rounded">
                                {group.items.length}
                              </span>
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                    <div className="grid grid-cols-1 gap-2.5 pt-1">
                      <button
                        type="button"
                        onClick={() => {
                          const nextIdx = customizingQuantity;
                          changeCustomizingQuantity(1);
                          setActiveItemIndex(nextIdx);
                          setAddOnPromptState(null);
                          setTimeout(() => {
                            const topEl = document.getElementById('modal-top-header');
                            smoothScrollToElement(modalScrollRef.current, topEl, 850);
                          }, 100);
                        }}
                        className="w-full py-3.5 px-4 bg-primary hover:opacity-90 text-black font-black text-xs uppercase tracking-wider rounded-xl transition-all shadow-lg shadow-primary/20 flex items-center justify-center gap-2 cursor-pointer"
                      >
                        <Plus size={16} />
                        <span>Add Another Item (Item {customizingQuantity + 1})</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setAddOnPromptState(null);
                          const extrasEl = document.getElementById('extras-section-root');
                          smoothScrollToElement(modalScrollRef.current, extrasEl, 950);
                        }}
                        className="w-full py-3 px-4 bg-white/10 hover:bg-white/20 text-white font-bold text-xs uppercase tracking-wider rounded-xl transition-all border border-white/10 flex items-center justify-center gap-2 cursor-pointer"
                      >
                        <span>Continue to Extras</span>
                        <ArrowRight size={14} />
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {/* Footer / Actions */}
              <div className="p-6 border-t border-white/10 bg-stone-900/90 space-y-4">
                {/* Quick Jump Buttons for Available Extras right on top of Dish Subtotal */}
                {productExtraGroups.length > 0 && (
                  <div className="pb-2.5 border-b border-white/10 flex items-center gap-2 overflow-x-auto custom-scrollbar text-[10px]">
                    <span className="font-black uppercase tracking-wider text-primary flex items-center gap-1 shrink-0">
                      <Sparkles size={11} /> Extras:
                    </span>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {productExtraGroups.map(group => {
                        const emoji = getExtraCategoryEmoji(group.title);
                        return (
                          <button
                            key={group.id}
                            type="button"
                            onClick={() => {
                              const el = document.getElementById(`extra-group-${group.id}`);
                              smoothScrollToElement(modalScrollRef.current, el, 900);
                            }}
                            className="px-2 py-1 bg-white/5 hover:bg-primary/20 border border-white/10 hover:border-primary/50 text-white hover:text-primary rounded-lg text-[10px] font-bold transition-all cursor-pointer whitespace-nowrap flex items-center gap-1 shrink-0"
                          >
                            <span>{group.title}</span>
                            <span>{emoji}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                <div className="flex flex-col gap-1.5 text-xs text-white/60">
                  <div className="flex justify-between items-center">
                    <span>Dish Subtotal ({customizingQuantity}x {prod.name})</span>
                    <span className="font-mono text-white font-bold">{formatCurrency(mainItemTotal)}</span>
                  </div>
                  {extrasTotal > 0 && (
                    <div className="flex justify-between items-center text-emerald-400">
                      <span>Extras & Additions Subtotal</span>
                      <span className="font-mono font-bold">{formatCurrency(extrasTotal)}</span>
                    </div>
                  )}
                </div>

                <div className="pt-3 border-t border-white/10 flex items-center justify-between">
                  <div>
                    <span className="text-[10px] font-black uppercase text-white/40 tracking-wider block">Total Package</span>
                    <span className="text-xl font-black text-white">{formatCurrency(totalPrice)}</span>
                  </div>
                  <button
                    type="button"
                    onClick={handleConfirmAdd}
                    disabled={!isAddOnsValid}
                    className={cn(
                      "py-3 px-6 rounded-2xl font-black text-xs uppercase tracking-[0.15em] transition-all flex items-center gap-2 shadow-lg",
                      !isAddOnsValid
                        ? "bg-stone-800 text-amber-300/80 border border-amber-500/30 cursor-not-allowed shadow-none"
                        : "bg-primary hover:opacity-90 text-white shadow-primary/20 cursor-pointer"
                    )}
                  >
                    {!isAddOnsValid ? (
                      <>
                        <ArrowUp size={15} className="animate-bounce text-amber-400" />
                        <span>Select Add-on First</span>
                      </>
                    ) : (
                      <>
                        <Plus size={16} />
                        <span>Add to Order</span>
                      </>
                    )}
                  </button>
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Post-Order Allergy & Special Request Modal */}
      {postOrderModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-md">
          <div className="bg-[#121212] border border-amber-500/30 rounded-[2.5rem] max-w-lg w-full p-6 sm:p-8 space-y-6 shadow-2xl relative overflow-hidden animate-in fade-in zoom-in duration-200">
            {/* Top decorative glow */}
            <div className="absolute -top-24 -left-24 w-48 h-48 bg-amber-500/20 rounded-full blur-3xl pointer-events-none" />
            <div className="absolute -bottom-24 -right-24 w-48 h-48 bg-primary/20 rounded-full blur-3xl pointer-events-none" />

            <div className="flex items-start justify-between relative z-10">
              <div className="flex items-center gap-3">
                <div className="w-12 h-12 rounded-2xl bg-amber-500/15 border border-amber-500/30 text-amber-400 flex items-center justify-center shrink-0 shadow-lg shadow-amber-500/10">
                  <AlertCircle size={24} />
                </div>
                <div>
                  <span className="text-[10px] font-black uppercase tracking-widest text-amber-400">Order #{postOrderModal.id.slice(-6).toUpperCase()} Placed</span>
                  <h3 className="text-xl font-black text-white italic uppercase tracking-tight">
                    Allergies & Special Requests
                  </h3>
                </div>
              </div>
            </div>

            <div className="space-y-3 relative z-10">
              <p className="text-xs text-white/70 leading-relaxed font-medium">
                Do you have any food allergies or specific kitchen instructions for <strong className="text-white">{postOrderModal.restaurantName}</strong>?
              </p>
              
              <div className="space-y-1.5">
                <label className="text-[10px] font-bold uppercase tracking-wider text-white/40 block">
                  Allergies & Custom Kitchen Instructions
                </label>
                <textarea
                  value={postOrderModal.text}
                  onChange={(e) => setPostOrderModal({ ...postOrderModal, text: e.target.value })}
                  placeholder="e.g. Peanut/nut allergy, extra spicy, no onions, dressing on side..."
                  rows={4}
                  className="w-full bg-black/60 border border-white/15 rounded-2xl p-4 text-xs text-white placeholder-white/30 focus:outline-none focus:border-amber-400/60 resize-none shadow-inner"
                />
              </div>
            </div>

            <div className="flex flex-col sm:flex-row items-center gap-3 relative z-10 pt-2 border-t border-white/10">
              <button
                type="button"
                disabled={isSavingPostOrderNotes}
                onClick={async () => {
                  if (!db || !postOrderModal.id) return;
                  setIsSavingPostOrderNotes(true);
                  try {
                    const orderRef = doc(db, 'orders', postOrderModal.id);
                    await updateDoc(orderRef, {
                      specialInstructions: postOrderModal.text.trim(),
                      allergiesAndSpecialRequests: postOrderModal.text.trim()
                    });
                    setPostOrderModal(null);
                    setSpecialInstructions('');
                    navigate('/track-order');
                  } catch (err) {
                    console.error("Error saving special instructions:", err);
                    alert("Failed to update special instructions.");
                  } finally {
                    setIsSavingPostOrderNotes(false);
                  }
                }}
                className="w-full sm:flex-1 py-3.5 bg-amber-400 hover:bg-amber-300 text-amber-950 font-black text-xs uppercase tracking-wider rounded-2xl transition-all shadow-lg shadow-amber-400/20 flex items-center justify-center gap-2 cursor-pointer"
              >
                {isSavingPostOrderNotes ? (
                  <>
                    <Loader2 size={16} className="animate-spin text-amber-950" />
                    <span>Saving Instructions...</span>
                  </>
                ) : (
                  <>
                    <CheckCircle2 size={16} />
                    <span>Send to Kitchen & Track Order</span>
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={() => {
                  setPostOrderModal(null);
                  setSpecialInstructions('');
                  navigate('/track-order');
                }}
                className="w-full sm:w-auto px-5 py-3.5 bg-white/5 hover:bg-white/10 text-white/70 hover:text-white font-bold text-xs uppercase tracking-wider rounded-2xl transition-all border border-white/10 cursor-pointer"
              >
                Skip / Continue
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Customer Lock Screen Phone Notification Popup for Active Ad Banners */}
      <AnimatePresence>
        {filteredAdImages.length > 0 && isAdNotificationOpen && !hasDismissedAdNotification && (() => {
          const activeAd = filteredAdImages[activeAdNotificationIndex] || filteredAdImages[0];
          if (!activeAd) return null;
          const associatedRestaurant = activeAd.restaurantId ? restaurants.find(r => r.id === activeAd.restaurantId) : null;

          return (
            <motion.div
              initial={{ opacity: 0, y: -60, scale: 0.95 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -40, scale: 0.95 }}
              transition={{ type: "spring", stiffness: 350, damping: 25 }}
              className="fixed top-4 left-4 right-4 md:left-auto md:right-6 md:max-w-md z-[100] cursor-pointer group"
              onClick={() => {
                handleDismissAdBanner(activeAd.id);
                if (associatedRestaurant) {
                  setSelectedRestaurant(associatedRestaurant);
                  setView('menu');
                  window.scrollTo({ top: 0, behavior: 'smooth' });
                }
              }}
            >
              <div className="bg-[#121215]/95 backdrop-blur-2xl border border-white/20 rounded-3xl p-4 shadow-[0_20px_60px_rgba(0,0,0,0.85)] relative overflow-hidden transition-all duration-300 group-hover:border-primary/60 group-hover:shadow-primary/20">
                {/* Phone lockscreen top header bar */}
                <div className="flex items-center justify-between border-b border-white/10 pb-2.5 mb-3">
                  <div className="flex items-center gap-2">
                    <div className="w-5 h-5 rounded-md bg-primary flex items-center justify-center text-white text-[10px] font-black shadow-sm">
                      C
                    </div>
                    <span className="text-[10px] font-black uppercase tracking-widest text-white/70">
                      THE CRAVE • PUSH NOTIFICATION
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-[10px] font-bold font-mono text-emerald-400 bg-emerald-500/10 px-2 py-0.5 rounded-full border border-emerald-500/20">
                      NOW
                    </span>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleDismissAdBanner(activeAd.id);
                      }}
                      className="p-1 hover:bg-white/10 text-white/50 hover:text-white rounded-full transition-all"
                      title="Dismiss Notification"
                    >
                      <X size={14} />
                    </button>
                  </div>
                </div>

                {/* Main Notification Content */}
                <div className="flex items-start gap-3.5">
                  {/* Restaurant Avatar / Image */}
                  <div className="relative w-12 h-12 rounded-2xl overflow-hidden border border-white/15 bg-black/60 shrink-0 shadow-md">
                    <img
                      src={associatedRestaurant?.imageUrl || activeAd.imageUrl}
                      alt={activeAd.restaurantName}
                      className="w-full h-full object-cover"
                      referrerPolicy="no-referrer"
                    />
                    <div className="absolute inset-0 bg-gradient-to-t from-black/50 to-transparent" />
                  </div>

                  {/* Notification Body Text */}
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <h4 className="text-xs sm:text-sm font-black text-white italic uppercase tracking-wider truncate">
                        {activeAd.restaurantName}
                      </h4>
                      <span className="text-[9px] font-black uppercase tracking-widest px-2 py-0.5 bg-primary/20 text-primary border border-primary/30 rounded-full shrink-0">
                        Ad Special
                      </span>
                    </div>

                    {/* The custom message typed by the restaurant on the ad banner */}
                    <p className="text-xs text-stone-200 font-medium leading-snug line-clamp-2">
                      {activeAd.message || `🔥 Special offer posted on our ad banner! Tap to view full menu and order.`}
                    </p>

                    {/* Tap Instruction Button */}
                    <div className="pt-2 flex items-center justify-between text-[10px] text-primary font-black uppercase tracking-wider">
                      <span className="flex items-center gap-1 group-hover:translate-x-1 transition-transform">
                        Tap to view menu & order ➔
                      </span>
                      {filteredAdImages.length > 1 && (
                        <span className="text-[9px] text-white/40 normal-case font-normal">
                          ({activeAdNotificationIndex + 1} of {filteredAdImages.length})
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                {/* Next/Prev pagination control if multiple ad banners exist */}
                {filteredAdImages.length > 1 && (
                  <div className="flex justify-end gap-1 mt-2.5 pt-2 border-t border-white/10" onClick={(e) => e.stopPropagation()}>
                    <button
                      type="button"
                      onClick={() => setActiveAdNotificationIndex((prev) => (prev - 1 + filteredAdImages.length) % filteredAdImages.length)}
                      className="px-2.5 py-1 text-[9px] font-bold text-white/60 hover:text-white bg-white/5 hover:bg-white/10 rounded-lg transition-all"
                    >
                      ◀ Prev Promo
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveAdNotificationIndex((prev) => (prev + 1) % filteredAdImages.length)}
                      className="px-2.5 py-1 text-[9px] font-bold text-white/60 hover:text-white bg-white/5 hover:bg-white/10 rounded-lg transition-all"
                    >
                      Next Promo ▶
                    </button>
                  </div>
                )}
              </div>
            </motion.div>
          );
        })()}
      </AnimatePresence>

      {/* Floating Push Notification Bell Trigger when active ad banners exist (only before read/dismissed) */}
      {filteredAdImages.length > 0 && !isAdNotificationOpen && !hasDismissedAdNotification && (
        <button
          type="button"
          onClick={() => {
            setIsAdNotificationOpen(true);
            setHasDismissedAdNotification(false);
          }}
          className="fixed bottom-24 right-5 z-40 p-3.5 bg-primary hover:bg-primary-dark text-white rounded-2xl shadow-[0_10px_30px_rgba(230,57,70,0.5)] border border-white/20 transition-all hover:scale-110 active:scale-95 flex items-center gap-2 group cursor-pointer"
          title="View Store Push Notifications"
        >
          <div className="relative">
            <Bell size={20} className="animate-bounce" />
            <span className="absolute -top-1 -right-1 w-2.5 h-2.5 bg-emerald-400 rounded-full border-2 border-primary animate-ping" />
          </div>
          <span className="text-xs font-black uppercase tracking-wider hidden sm:inline">
            {filteredAdImages.length} Store Notification{filteredAdImages.length > 1 ? 's' : ''}
          </span>
        </button>
      )}
    </div>
  );
}

const PaystackGateway = memo(({ 
  email,
  amount,
  deliveryFee,
  serviceFee,
  smallOrderFee,
  tipAmount = 0,
  cartTotal = 0,
  subaccountCode,
  publicKey,
  onSuccess,
  onClose,
  onGoBack,
  loading
}: { 
  email: string;
  amount: number;
  deliveryFee: number;
  serviceFee: number;
  smallOrderFee?: number;
  tipAmount?: number;
  cartTotal?: number;
  subaccountCode?: string;
  publicKey: string;
  onSuccess: (response: any) => void;
  onClose: () => void;
  onGoBack?: () => void;
  loading: boolean;
}) => {
  const [touchStartX, setTouchStartX] = useState<number | null>(null);
  const [touchStartY, setTouchStartY] = useState<number | null>(null);

  const handleTouchStart = (e: React.TouchEvent) => {
    setTouchStartX(e.touches[0].clientX);
    setTouchStartY(e.touches[0].clientY);
  };

  const handleTouchEnd = (e: React.TouchEvent) => {
    if (touchStartX === null || touchStartY === null) return;
    const deltaX = e.changedTouches[0].clientX - touchStartX;
    const deltaY = Math.abs(e.changedTouches[0].clientY - touchStartY);
    if (deltaX > 70 && deltaY < 60) {
      if (onGoBack) onGoBack();
      else if (onClose) onClose();
    }
    setTouchStartX(null);
    setTouchStartY(null);
  };

  const config = useMemo(() => {
    const baseConfig: any = {
      reference: (new Date()).getTime().toString(),
      email: email || 'customer@thecrave.co.za',
      amount: Math.round(amount * 100),
      publicKey,
      currency: 'ZAR',
    };

    if (subaccountCode) {
      baseConfig.subaccount = subaccountCode;
      baseConfig.bearer = "subaccount"; // Subaccount pays the Paystack fee
      const platformShare = deliveryFee + (serviceFee || 0) + (smallOrderFee || 0) + (tipAmount || 0);
      if (platformShare > 0) {
        baseConfig.transaction_charge = Math.round(platformShare * 100);
      }
    }

    return baseConfig;
  }, [email, amount, deliveryFee, serviceFee, smallOrderFee, tipAmount, subaccountCode, publicKey]);

  const initializePayment = usePaystackPayment(config);

  const handleBackNavigation = () => {
    if (onGoBack) onGoBack();
    else if (onClose) onClose();
  };

  return (
    <div 
      onTouchStart={handleTouchStart}
      onTouchEnd={handleTouchEnd}
      className="p-6 bg-white border-2 border-primary/20 rounded-3xl shadow-xl mb-6 text-left relative overflow-hidden transition-all"
    >
      {/* Navigation Header with Back Button and Swipe Right Gesture Indicator */}
      <div className="flex items-center justify-between mb-5 pb-3 border-b border-stone-100">
        <button
          type="button"
          onClick={handleBackNavigation}
          className="px-4 py-2 bg-stone-100 hover:bg-stone-200 active:scale-95 text-stone-900 rounded-xl font-bold text-xs flex items-center gap-2 transition-all cursor-pointer shadow-sm"
        >
          <ArrowLeft size={16} />
          <span>Back to Cart</span>
        </button>
        <div className="text-[10px] text-stone-500 font-bold uppercase tracking-wider flex items-center gap-1.5 bg-stone-100/80 px-3 py-1 rounded-full border border-stone-200">
          <span>👉 Swipe right to go back</span>
        </div>
      </div>

      <div className="flex items-center justify-between mb-6">
        <div>
          <h3 className="font-black text-text-main text-lg italic uppercase tracking-tight">Paystack Gateway</h3>
          <p className="text-[10px] text-text-dim uppercase font-bold tracking-widest">
            Card, EFT, Bank &amp; Mobile Checkout
          </p>
        </div>
        <div className="flex items-center gap-1.5">
          <div className="h-7 w-11 bg-white border border-stone-200 rounded-md flex items-center justify-center p-1 shadow-xs">
            <MastercardLogo className="h-4 w-auto" />
          </div>
          <div className="h-7 w-11 bg-white border border-stone-200 rounded-md flex items-center justify-center p-1 shadow-xs">
            <VisaLogo className="h-3.5 w-auto" />
          </div>
        </div>
      </div>

      <div className="bg-stone-50 rounded-2xl p-6 mb-8 border border-stone-100 text-center relative overflow-hidden">
        <p className="text-[10px] text-text-dim uppercase font-bold tracking-widest mb-1">Total Amount Payable</p>
        <div className="text-4xl font-black text-primary font-mono tracking-tighter">
          {formatCurrency(amount)}
        </div>
        <div className="mt-2 text-[10px] text-text-dim font-bold flex items-center justify-center gap-2">
          <span className="px-2 py-0.5 bg-stone-200 rounded text-stone-600">ZAR</span>
          <ShieldCheck size={12} className="text-emerald-500" />
          <span className="text-emerald-500">256-Bit SSL Encrypted</span>
        </div>
      </div>

      <button
        onClick={() => {
          initializePayment({ onSuccess, onClose });
        }}
        disabled={loading}
        className="w-full py-4 bg-primary text-white rounded-xl font-bold text-lg hover:opacity-90 transition-all flex items-center justify-center gap-2 shadow-lg shadow-primary/20 disabled:opacity-50"
      >
        {loading ? <Loader2 className="animate-spin" /> : <Lock size={18} />}
        {loading ? 'Processing...' : `Secure Checkout`}
      </button>

      <div className="mt-8 pt-8 border-t border-stone-100 text-center">
        <p className="text-[10px] text-text-dim uppercase font-bold tracking-widest mb-4">
          Trusted by thousands of African businesses
        </p>
        <div className="flex justify-center items-center gap-4 flex-wrap">
          <div className="px-3 py-1.5 bg-stone-50 border border-stone-200 rounded-xl shadow-xs flex items-center justify-center">
            <PaystackLogo className="h-5" />
          </div>
          <PciDssBadge className="h-7" />
        </div>
      </div>
    </div>
  );
});

function CustomerBenefitsGuideBadge({ onOpenTutorial }: { onOpenTutorial?: () => void }) {
  return (
    <div 
      id="customer-benefits-guide-badge" 
      onClick={onOpenTutorial}
      className="bg-white/5 border border-white/10 hover:border-amber-500/40 hover:bg-white/10 rounded-3xl p-4 px-5 flex items-center justify-between gap-4 self-start md:self-auto min-w-[280px] max-w-full transition-all cursor-pointer shadow-md group select-none"
    >
      <div className="flex items-center gap-3 min-w-0">
        <div className="w-10 h-10 rounded-2xl bg-amber-500/10 border border-amber-500/20 flex items-center justify-center text-amber-400 shrink-0 group-hover:bg-amber-500/20 transition-colors">
          <Sparkles size={18} className="animate-pulse" />
        </div>
        <div className="text-left min-w-0">
          <span className="text-white/40 font-black text-[9px] uppercase tracking-widest block">Customer Perks</span>
          <span className="text-white font-extrabold text-xs sm:text-sm truncate block">Get R15 OFF Delivery</span>
        </div>
      </div>
      {onOpenTutorial && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onOpenTutorial();
          }}
          className="px-3.5 py-2.5 bg-amber-500 hover:bg-amber-400 text-black font-black text-[10px] uppercase tracking-wider rounded-xl transition-all shadow-md shadow-amber-500/20 flex items-center gap-1.5 cursor-pointer shrink-0"
        >
          <Info size={12} className="stroke-[2.5]" />
          Benefits
        </button>
      )}
    </div>
  );
}

```

## `website/src/components/Profile.tsx`

```tsx
import React, { useState, useEffect, useRef } from 'react';
import { useAuth, db } from '../firebase';
import { doc, setDoc, updateDoc } from 'firebase/firestore';
import { useNavigate } from 'react-router-dom';
import {
  MapPin,
  Phone,
  User as UserIcon,
  Save,
  Loader2,
  AlertTriangle,
  House,
  Navigation,
  CheckCircle,
  X,
  Trash2,
  UserX,
  Search,
  Crosshair
} from 'lucide-react';
import { UserProfile } from '../types';
import { MapContainer, TileLayer, Marker, useMap, useMapEvents } from 'react-leaflet';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { motion, AnimatePresence } from 'motion/react';
import { fetchPostalCodeWithAI } from '../services/aiService';
import {
  getMapTileConfig,
  getCurrentDeviceLocation,
  reverseGeocodeFast,
  searchSouthAfricanPlaces,
  DEFAULT_OPERATIONAL_LOCATION,
  isValidCoordinates,
  type PlaceSearchResult
} from '../utils/mapConfig';

// Fix for default marker icons in Leaflet when used with build tools
delete (L.Icon.Default.prototype as any)._getIconUrl;
L.Icon.Default.mergeOptions({
  iconRetinaUrl: 'https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon-2x.png',
  iconUrl: 'https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon.png',
  shadowUrl: 'https://unpkg.com/leaflet@1.9.4/dist/images/marker-shadow.png',
});

function RecenterMap({ lat, lng }: { lat: number; lng: number }) {
  const map = useMap();
  useEffect(() => {
    if (typeof lat === 'number' && typeof lng === 'number' && !isNaN(lat) && !isNaN(lng) && lat !== 0 && lng !== 0) {
      map.setView([lat, lng], Math.max(map.getZoom(), 16), { animate: true });
      setTimeout(() => map.invalidateSize(), 100);
    }
  }, [lat, lng, map]);
  return null;
}

function MapClickHandler({ onSelectLocation }: { onSelectLocation: (lat: number, lng: number) => void }) {
  const map = useMapEvents({
    click(e) {
      onSelectLocation(e.latlng.lat, e.latlng.lng);
    },
  });

  useEffect(() => {
    setTimeout(() => map.invalidateSize(), 150);
  }, [map]);

  return null;
}

export default function Profile() {
  const { user, profile, loading: authLoading, deleteAccount } = useAuth();
  const [loading, setLoading] = useState(false);
  const [detecting, setDetecting] = useState(false);
  const [geocodingPin, setGeocodingPin] = useState(false);
  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [saveFeedback, setSaveFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  const [formData, setFormData] = useState({
    firstName: '',
    lastName: '',
    phone: '',
    postalCode: '',
    address: '',
    lat: 0,
    lng: 0
  });

  // Address search state
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<PlaceSearchResult[]>([]);
  const [isSearchingAddress, setIsSearchingAddress] = useState(false);

  const navigate = useNavigate();

  const [hasAutoTriggered, setHasAutoTriggered] = useState(false);
  const [showLocationWarning, setShowLocationWarning] = useState(false);
  const [warningMessage, setWarningMessage] = useState<string>('');
  const [accuracy, setAccuracy] = useState<number | null>(null);
  const [isMounted, setIsMounted] = useState(false);
  const profileInitRef = useRef(false);

  useEffect(() => {
    setIsMounted(true);
  }, []);

  // Sync profile data into form state whenever profile loads or updates with a saved location
  useEffect(() => {
    if (profile) {
      const hasSavedLocation = Boolean(profile.location?.lat && profile.location.lat !== 0);
      if (!profileInitRef.current || (formData.lat === 0 && hasSavedLocation)) {
        setFormData({
          firstName: profile.firstName || user?.displayName?.split(' ')[0] || '',
          lastName: profile.lastName || user?.displayName?.split(' ').slice(1).join(' ') || '',
          phone: profile.phone || '',
          postalCode: profile.location?.postalCode || '',
          address: profile.location?.address || '',
          lat: profile.location?.lat || 0,
          lng: profile.location?.lng || 0
        });
        profileInitRef.current = true;
      }
    } else if (user && !profileInitRef.current) {
      setFormData(prev => ({
        ...prev,
        firstName: prev.firstName || user.displayName?.split(' ')[0] || '',
        lastName: prev.lastName || user.displayName?.split(' ').slice(1).join(' ') || '',
      }));
    }
  }, [profile, user]);

  // Debounced South African address search
  useEffect(() => {
    const trimmed = searchQuery.trim();
    if (trimmed.length < 3) {
      setSearchResults([]);
      setIsSearchingAddress(false);
      return;
    }
    setIsSearchingAddress(true);
    const timer = setTimeout(async () => {
      try {
        const results = await searchSouthAfricanPlaces(trimmed);
        setSearchResults(results);
      } catch {
        setSearchResults([]);
      } finally {
        setIsSearchingAddress(false);
      }
    }, 350);
    return () => clearTimeout(timer);
  }, [searchQuery]);

  const handlePinLocation = async (lat: number, lng: number) => {
    setFormData(prev => ({ ...prev, lat, lng }));
    setGeocodingPin(true);
    try {
      const geo = await reverseGeocodeFast(lat, lng, 4500);
      let postalCode = geo.postalCode || '';

      if (!postalCode && geo.address) {
        try {
          const aiPostal = await fetchPostalCodeWithAI(geo.address);
          if (aiPostal) postalCode = aiPostal;
        } catch {
          // Ignore AI fallback error
        }
      }

      setFormData(prev => ({
        ...prev,
        lat,
        lng,
        address: geo.address || prev.address || `Lat ${lat.toFixed(5)}, Lng ${lng.toFixed(5)}`,
        postalCode: postalCode && postalCode.length >= 4 ? postalCode : prev.postalCode || '0152'
      }));
    } catch (e) {
      console.error('Geocoding failed on map pin:', e);
    } finally {
      setGeocodingPin(false);
    }
  };

  const useLiveLocation = async () => {
    setDetecting(true);
    setAccuracy(null);
    setShowLocationWarning(false);

    try {
      const result = await getCurrentDeviceLocation({
        enableHighAccuracy: true,
        timeoutMs: 10000
      });

      setDetecting(false);

      if (result.source !== 'default' && result.lat !== 0 && result.lng !== 0) {
        setAccuracy(result.accuracy);
        let postalCode = result.postalCode || '';
        if (!postalCode && result.address) {
          try {
            const aiPostal = await fetchPostalCodeWithAI(result.address);
            if (aiPostal) postalCode = aiPostal;
          } catch {
            // Ignore
          }
        }
        setFormData(prev => ({
          ...prev,
          lat: result.lat,
          lng: result.lng,
          address: result.address || prev.address,
          postalCode: postalCode || prev.postalCode || '0152'
        }));
      } else {
        setWarningMessage(
          result.errorMessage ||
            'Could not acquire live GPS signal. You can search your street address below or drag the pin on the map.'
        );
        setShowLocationWarning(true);
        // Keep the map's viewport fallback separate from the saved GPS address.
      }
    } catch (e) {
      setDetecting(false);
      setWarningMessage('Unable to access device GPS. Please search your address or drag the map pin.');
      setShowLocationWarning(true);
    }
  };

  // Auto-detect location ONLY if the user has no saved location at all
  useEffect(() => {
    if (authLoading || detecting || !user || hasAutoTriggered) return;
    if (profile === null) return; // Wait until profile snapshot resolves
    if (profile?.location?.lat && profile.location.lat !== 0) return;

    const timer = setTimeout(() => {
      setHasAutoTriggered(true);
      useLiveLocation();
    }, 600);

    return () => clearTimeout(timer);
  }, [authLoading, user, detecting, hasAutoTriggered, profile]);

  useEffect(() => {
    const handleGpsDetected = (e: Event) => {
      const customEvent = e as CustomEvent;
      if (customEvent.detail && typeof customEvent.detail.lat === 'number' && typeof customEvent.detail.lng === 'number') {
        const loc = customEvent.detail;
        handlePinLocation(loc.lat, loc.lng);
        setShowLocationWarning(false);
        setDetecting(false);
      }
    };

    window.addEventListener('crave_gps_location_detected', handleGpsDetected);
    return () => window.removeEventListener('crave_gps_location_detected', handleGpsDetected);
  }, []);

  const handleSelectSearchResult = (item: PlaceSearchResult) => {
    const lat = parseFloat(item.lat);
    const lng = parseFloat(item.lon);
    if (!isNaN(lat) && !isNaN(lng)) {
      setFormData(prev => ({
        ...prev,
        lat,
        lng,
        address: item.display_name,
        postalCode: item.postalCode || prev.postalCode || '0152'
      }));
    }
    setSearchQuery('');
    setSearchResults([]);
  };

  if (authLoading) {
    return (
      <div className="flex justify-center items-center h-screen">
        <Loader2 className="animate-spin text-primary" size={40} />
      </div>
    );
  }
  if (!user) return <div className="p-8 text-center font-bold">Please log in to view your profile.</div>;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setSaveFeedback(null);
    try {
      const hasValidLocation = isValidCoordinates(formData.lat, formData.lng);
      const finalLat = hasValidLocation ? formData.lat : null;
      const finalLng = hasValidLocation ? formData.lng : null;

      const updatedProfile: Partial<UserProfile> = {
        firstName: formData.firstName.trim(),
        lastName: formData.lastName.trim(),
        phone: formData.phone.trim(),
        ...(hasValidLocation ? {
          location: {
            lat: finalLat!,
            lng: finalLng!,
            address: formData.address.trim(),
            postalCode: formData.postalCode.trim(),
          }
        } : {})
      };
      await setDoc(doc(db, 'users', user.uid), updatedProfile, { merge: true });

      // Also sync active session delivery location so Order Now immediately reflects the saved profile address
      if (hasValidLocation) sessionStorage.setItem(
        'crave_active_temp_location',
        JSON.stringify({
          address: formData.address.trim(),
          lat: finalLat,
          lng: finalLng,
          isTemporary: false
        })
      );
      if (hasValidLocation) sessionStorage.setItem('crave_location_choice', 'saved');

      // If user is linked to a restaurant, also update the linked restaurant's address
      if (profile?.restaurantId && hasValidLocation) {
        try {
          await updateDoc(doc(db, 'restaurants', profile.restaurantId), {
            address: formData.address.trim(),
            lat: finalLat,
            lng: finalLng
          });
        } catch (err) {
          console.error('Failed to sync restaurant address from profile update:', err);
        }
      }

      setSaveFeedback({
        type: 'success',
        message: hasValidLocation
          ? 'Profile & delivery location saved! Redirecting to Order Now...'
          : 'Profile saved. Add or detect a delivery address to use distance-based delivery. Redirecting to Order Now...'
      });
      setTimeout(() => {
        navigate('/order');
      }, 900);
    } catch (error) {
      console.error('Error updating profile:', error);
      setSaveFeedback({
        type: 'error',
        message: 'Failed to update profile. Please check your connection and try again.'
      });
    } finally {
      setLoading(false);
    }
  };

  const handleConfirmDeleteAccount = async () => {
    setDeleting(true);
    setDeleteError(null);
    try {
      await deleteAccount();
      setShowDeleteModal(false);
      navigate('/', { replace: true });
    } catch (err: any) {
      console.error('Account deletion error:', err);
      setDeleteError(err?.message || 'Failed to delete account. Please try again.');
    } finally {
      setDeleting(false);
    }
  };

  const mapCenterLat = formData.lat !== 0 ? formData.lat : DEFAULT_OPERATIONAL_LOCATION.lat;
  const mapCenterLng = formData.lng !== 0 ? formData.lng : DEFAULT_OPERATIONAL_LOCATION.lng;

  return (
    <div className="max-w-2xl mx-auto px-4 py-12 relative">
      <AnimatePresence>
        {detecting && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[100] bg-white/80 backdrop-blur-md flex flex-col items-center justify-center text-center p-8"
          >
            <div className="w-20 h-20 bg-primary/10 text-primary rounded-full flex items-center justify-center mb-6 shadow-xl">
              <Loader2 className="animate-spin" size={40} />
            </div>
            <h2 className="text-2xl font-black text-text-main mb-2">Pinning your location...</h2>
            <p className="text-text-dim text-lg max-w-sm font-medium">
              Acquiring your GPS coordinates so drivers can find your exact doorstep.
            </p>
          </motion.div>
        )}
      </AnimatePresence>

      {showLocationWarning && (
        <motion.div
          initial={{ opacity: 0, y: -10 }}
          animate={{ opacity: 1, y: 0 }}
          className="mb-6 bg-amber-50 border-2 border-amber-300 p-5 rounded-3xl flex items-start justify-between gap-4 shadow-md"
        >
          <div className="flex items-start gap-3">
            <div className="bg-amber-100 p-2.5 rounded-2xl text-amber-600 shrink-0 border border-amber-200">
              <AlertTriangle size={22} />
            </div>
            <div>
              <h4 className="font-black text-amber-950 uppercase tracking-tight text-xs flex items-center gap-1.5">
                <Navigation size={12} className="text-amber-600" />
                Location Notice
              </h4>
              <p className="text-xs text-amber-900/90 font-medium mt-1 leading-relaxed">
                {warningMessage}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setShowLocationWarning(false)}
            className="p-1.5 text-amber-700 hover:text-amber-950 hover:bg-amber-100 rounded-xl transition-colors shrink-0"
            title="Dismiss"
          >
            <X size={16} />
          </button>
        </motion.div>
      )}

      <motion.div
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        className="mb-6 bg-amber-50 border-2 border-amber-200 p-6 rounded-3xl flex gap-5 items-start shadow-sm"
      >
        <div className="bg-amber-100 p-3 rounded-2xl text-amber-600 shrink-0">
          <House size={24} />
        </div>
        <div>
          <h3 className="font-black text-amber-900 uppercase tracking-tight mb-1 flex items-center gap-2">
            Set Your Home / Store Location
          </h3>
          <p className="text-sm text-amber-800/80 font-medium leading-relaxed">
            Use <span className="font-bold">Detect My Current Location</span>, search your street address below, or drag the pin directly on the map to lock in your exact coordinates.
          </p>
        </div>
      </motion.div>

      <div className="card">
        <h1 className="text-3xl font-extrabold mb-8 flex items-center gap-3 text-text-main">
          <UserIcon className="text-primary" />
          Your Profile
        </h1>

        {saveFeedback && (
          <div
            className={`mb-6 p-4 rounded-2xl border flex items-center gap-3 text-sm font-bold ${
              saveFeedback.type === 'success'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                : 'bg-red-50 border-red-200 text-red-800'
            }`}
          >
            {saveFeedback.type === 'success' ? (
              <CheckCircle className="text-emerald-600 shrink-0" size={20} />
            ) : (
              <AlertTriangle className="text-red-600 shrink-0" size={20} />
            )}
            <span>{saveFeedback.message}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-6">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div className="space-y-2">
              <label className="text-[11px] font-bold text-text-dim uppercase tracking-widest">First Name</label>
              <input
                type="text"
                required
                value={formData.firstName}
                onChange={(e) => setFormData({ ...formData, firstName: e.target.value })}
                className="w-full px-4 py-3 rounded-lg border border-border-custom focus:ring-2 focus:ring-primary focus:border-transparent outline-none transition-all text-sm"
                placeholder="John"
              />
            </div>
            <div className="space-y-2">
              <label className="text-[11px] font-bold text-text-dim uppercase tracking-widest">Last Name</label>
              <input
                type="text"
                required
                value={formData.lastName}
                onChange={(e) => setFormData({ ...formData, lastName: e.target.value })}
                className="w-full px-4 py-3 rounded-lg border border-border-custom focus:ring-2 focus:ring-primary focus:border-transparent outline-none transition-all text-sm"
                placeholder="Doe"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div className="space-y-2">
              <label className="text-[11px] font-bold text-text-dim uppercase tracking-widest">Phone Number</label>
              <div className="relative">
                <Phone className="absolute left-4 top-1/2 -translate-y-1/2 text-text-dim" size={16} />
                <input
                  type="tel"
                  required
                  value={formData.phone}
                  onChange={(e) => setFormData({ ...formData, phone: e.target.value })}
                  className="w-full pl-12 pr-4 py-3 rounded-lg border border-border-custom focus:ring-2 focus:ring-primary focus:border-transparent outline-none transition-all text-sm"
                  placeholder="071 234 5678"
                />
              </div>
            </div>

            <div className="space-y-2">
              <label className="text-[11px] font-bold text-text-dim uppercase tracking-widest">Postal Code</label>
              <input
                type="text"
                required
                value={formData.postalCode}
                onChange={(e) => setFormData({ ...formData, postalCode: e.target.value })}
                className="w-full px-4 py-3 rounded-lg border border-border-custom focus:ring-2 focus:ring-primary focus:border-transparent outline-none transition-all text-sm"
                placeholder="e.g. 0152"
              />
            </div>
          </div>

          <div className="space-y-4">
            <div className="flex flex-wrap justify-between items-center gap-2">
              <label className="text-[11px] font-bold text-text-dim uppercase tracking-widest block">
                Delivery Location & Map Pin
              </label>
              <div className="flex items-center gap-3">
                {accuracy && (
                  <span className="text-[10px] font-mono text-emerald-600 flex items-center gap-1">
                    <Navigation size={10} /> GPS ±{Math.round(accuracy)}m
                  </span>
                )}
                <button
                  type="button"
                  onClick={useLiveLocation}
                  disabled={detecting}
                  className="px-3 py-1.5 bg-primary/10 hover:bg-primary/20 text-primary rounded-lg text-xs font-bold flex items-center gap-1.5 transition-colors disabled:opacity-50 cursor-pointer"
                >
                  <Crosshair size={13} />
                  {detecting ? 'Detecting GPS...' : 'Detect My Current Location'}
                </button>
              </div>
            </div>

            {/* Address Search Input with Autocomplete */}
            <div className="relative z-20">
              <Search className="absolute left-4 top-1/2 -translate-y-1/2 text-text-dim" size={16} />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full pl-11 pr-10 py-2.5 rounded-xl border border-border-custom bg-stone-50/70 focus:bg-white focus:ring-2 focus:ring-primary focus:border-transparent outline-none transition-all text-xs font-medium"
                placeholder="Search street or suburb in South Africa (e.g. Rooimelkhout Street, Thorntree View)..."
              />
              {isSearchingAddress && (
                <Loader2 className="absolute right-3.5 top-1/2 -translate-y-1/2 animate-spin text-primary" size={15} />
              )}
              {!isSearchingAddress && searchQuery && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('');
                    setSearchResults([]);
                  }}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-stone-400 hover:text-stone-700"
                >
                  <X size={14} />
                </button>
              )}

              {searchResults.length > 0 && (
                <div className="absolute left-0 right-0 top-full mt-1 bg-white border border-stone-200 rounded-2xl shadow-xl overflow-hidden max-h-60 overflow-y-auto z-30">
                  {searchResults.map((item, idx) => (
                    <button
                      key={`${item.lat}-${item.lon}-${idx}`}
                      type="button"
                      onClick={() => handleSelectSearchResult(item)}
                      className="w-full text-left px-4 py-3 hover:bg-amber-50/80 transition-colors border-b border-stone-100 last:border-none flex items-start gap-2.5"
                    >
                      <MapPin size={15} className="text-primary shrink-0 mt-0.5" />
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-bold text-stone-800 truncate">{item.display_name}</p>
                        {item.postalCode && (
                          <p className="text-[10px] text-stone-500 font-medium">Postal Code: {item.postalCode}</p>
                        )}
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Interactive Leaflet Map */}
            <div className="h-60 bg-stone-50 rounded-2xl border border-border-custom relative overflow-hidden z-0">
              {isMounted ? (
                <MapContainer
                  center={[mapCenterLat, mapCenterLng]}
                  zoom={16}
                  style={{ height: '100%', width: '100%' }}
                  zoomControl={true}
                >
                  <TileLayer
                    url={getMapTileConfig().url}
                    attribution={getMapTileConfig().attribution}
                    maxZoom={19}
                  />
                  <Marker
                    position={[mapCenterLat, mapCenterLng]}
                    draggable={true}
                    eventHandlers={{
                      dragend: (e) => {
                        const marker = e.target;
                        const position = marker.getLatLng();
                        handlePinLocation(position.lat, position.lng);
                      }
                    }}
                  />
                  <RecenterMap lat={mapCenterLat} lng={mapCenterLng} />
                  <MapClickHandler onSelectLocation={handlePinLocation} />
                </MapContainer>
              ) : (
                <div className="flex flex-col items-center justify-center h-full gap-2 text-text-dim">
                  <Loader2 className="animate-spin text-primary" size={24} />
                  <span className="text-[10px] font-bold uppercase tracking-tighter">Loading Map...</span>
                </div>
              )}

              {geocodingPin && (
                <div className="absolute bottom-3 left-3 z-[400] bg-black/75 text-white px-3 py-1.5 rounded-xl text-[11px] font-bold flex items-center gap-2 backdrop-blur-sm">
                  <Loader2 size={12} className="animate-spin text-amber-400" />
                  Resolving street address...
                </div>
              )}
            </div>

            <p className="text-[11px] text-text-dim font-medium flex items-center gap-1.5">
              <MapPin size={12} className="text-primary shrink-0" />
              <span>
                <strong className="text-text-main font-bold">Interactive Pinning:</strong> Click anywhere on the map or drag the blue marker to pinpoint your exact street entrance.
              </span>
            </p>

            <div className="space-y-1.5">
              <label className="text-[11px] font-bold text-text-dim uppercase tracking-widest">
                Confirmed Street Address
              </label>
              <div className="relative">
                <MapPin className="absolute left-4 top-1/2 -translate-y-1/2 text-text-dim" size={16} />
                <input
                  type="text"
                  required
                  value={formData.address}
                  onChange={(e) => setFormData({ ...formData, address: e.target.value })}
                  className="w-full pl-12 pr-4 py-3 rounded-lg border border-border-custom focus:ring-2 focus:ring-primary focus:border-transparent outline-none transition-all text-sm"
                  placeholder="e.g. Rooimelkhout Street, Thorntree View, Soshanguve, 0152"
                />
              </div>
            </div>

            {typeof formData.lat === 'number' && typeof formData.lng === 'number' && formData.lat !== 0 && (
              <div className="mt-2 p-2.5 bg-emerald-50/70 rounded-xl border border-emerald-200/80 flex items-center justify-center gap-2">
                <div className="w-2 h-2 bg-emerald-500 rounded-full animate-pulse" />
                <span className="text-[11px] font-bold text-emerald-800 uppercase tracking-wider text-center">
                  Coordinates Locked: {formData.lat.toFixed(6)}, {formData.lng.toFixed(6)}
                </span>
              </div>
            )}
          </div>

          <button
            type="submit"
            disabled={loading}
            className="w-full py-4 bg-primary text-white rounded-xl font-bold text-lg hover:opacity-90 transition-all flex items-center justify-center gap-2 shadow-lg shadow-primary/20 cursor-pointer"
          >
            {loading ? <Loader2 className="animate-spin" /> : <Save size={20} />}
            Save Profile & Delivery Location
          </button>
        </form>

        {/* Danger Zone: Account Deletion */}
        <div className="mt-10 border-t border-red-100 pt-8">
          <div className="bg-red-50/80 border border-red-200/90 rounded-2xl p-6 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
            <div className="flex items-start gap-3.5">
              <div className="p-3 bg-red-100 text-red-600 rounded-xl shrink-0">
                <UserX size={22} />
              </div>
              <div>
                <h3 className="font-bold text-red-950 text-base">Delete Account</h3>
                <p className="text-xs text-red-800/80 font-medium mt-0.5 leading-relaxed">
                  Permanently delete your user profile, saved addresses, and Google account login from The Crave.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                setDeleteError(null);
                setShowDeleteModal(true);
              }}
              className="w-full sm:w-auto px-5 py-2.5 bg-red-600 hover:bg-red-700 text-white rounded-xl text-sm font-bold transition-all shadow-md shadow-red-600/20 shrink-0 flex items-center justify-center gap-2"
            >
              <Trash2 size={16} />
              Delete Account
            </button>
          </div>
        </div>
      </div>

      {/* Account Deletion Confirmation Modal */}
      <AnimatePresence>
        {showDeleteModal && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[120] bg-black/60 backdrop-blur-sm flex items-center justify-center p-4"
          >
            <motion.div
              initial={{ scale: 0.95, opacity: 0, y: 10 }}
              animate={{ scale: 1, opacity: 1, y: 0 }}
              exit={{ scale: 0.95, opacity: 0, y: 10 }}
              className="bg-white rounded-3xl p-6 max-w-md w-full shadow-2xl border border-red-100 text-stone-800 relative overflow-hidden"
            >
              <button
                onClick={() => {
                  if (!deleting) setShowDeleteModal(false);
                }}
                className="absolute top-4 right-4 text-stone-400 hover:text-stone-700 p-2 rounded-full hover:bg-stone-100 transition-colors"
                disabled={deleting}
              >
                <X size={20} />
              </button>

              <div className="w-14 h-14 bg-red-100 text-red-600 rounded-2xl flex items-center justify-center mb-4">
                <AlertTriangle size={28} />
              </div>

              <h3 className="text-xl font-extrabold text-stone-900 mb-2">Delete Your Account?</h3>

              <p className="text-sm text-stone-600 font-medium leading-relaxed mb-4">
                This action is <strong className="text-red-600">permanent and cannot be undone</strong>. Deleting your account will immediately:
              </p>

              <ul className="text-xs text-stone-700 space-y-2 mb-6 bg-red-50/70 border border-red-100 p-3.5 rounded-2xl font-medium">
                <li className="flex items-center gap-2">
                  <span className="w-1.5 h-1.5 bg-red-500 rounded-full shrink-0" />
                  Delete your profile document and saved addresses from Firestore.
                </li>
                <li className="flex items-center gap-2">
                  <span className="w-1.5 h-1.5 bg-red-500 rounded-full shrink-0" />
                  Delete your Google account credential & login access.
                </li>
                <li className="flex items-center gap-2">
                  <span className="w-1.5 h-1.5 bg-red-500 rounded-full shrink-0" />
                  Immediately sign you out of all sessions.
                </li>
              </ul>

              {deleteError && (
                <div className="mb-4 p-3 bg-red-100 border border-red-300 text-red-800 text-xs rounded-xl font-medium flex items-start gap-2">
                  <AlertTriangle size={16} className="shrink-0 text-red-600 mt-0.5" />
                  <span>{deleteError}</span>
                </div>
              )}

              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => setShowDeleteModal(false)}
                  disabled={deleting}
                  className="flex-1 py-3 px-4 border border-stone-200 text-stone-700 font-bold rounded-xl text-sm hover:bg-stone-50 transition-colors disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleConfirmDeleteAccount}
                  disabled={deleting}
                  className="flex-1 py-3 px-4 bg-red-600 hover:bg-red-700 text-white font-bold rounded-xl text-sm transition-all shadow-lg shadow-red-600/30 flex items-center justify-center gap-2 disabled:opacity-50"
                >
                  {deleting ? (
                    <>
                      <Loader2 size={16} className="animate-spin" />
                      Deleting...
                    </>
                  ) : (
                    <>
                      <Trash2 size={16} />
                      Confirm Delete
                    </>
                  )}
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

```

## `website/src/utils/assignment.ts`

```tsx
import { 
  collection, 
  query, 
  getDocs, 
  where, 
  updateDoc, 
  doc,
  getDoc
} from 'firebase/firestore';
import { Order, Restaurant } from '../types';
import { isValidCoordinates } from './locationService';

// Calculates distance between two coordinates in kilometers (Haversine formula)
export function getHaversineDistance(
  coords1: { lat: number; lng: number }, 
  coords2: { lat: number; lng: number }
): number {
  const R = 6371; // Earth radius in km
  const dLat = (coords2.lat - coords1.lat) * Math.PI / 180;
  const dLng = (coords2.lng - coords1.lng) * Math.PI / 180;
  const a = 
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(coords1.lat * Math.PI / 180) * 
    Math.cos(coords2.lat * Math.PI / 180) * 
    Math.sin(dLng / 2) * Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

// Calculates the heading bearing from start to end coordinate (0 to 360 degrees)
export function getBearing(
  start: { lat: number; lng: number }, 
  end: { lat: number; lng: number }
): number {
  const startLat = start.lat * Math.PI / 180;
  const startLng = start.lng * Math.PI / 180;
  const endLat = end.lat * Math.PI / 180;
  const endLng = end.lng * Math.PI / 180;

  const dLng = endLng - startLng;
  const y = Math.sin(dLng) * Math.cos(endLat);
  const x = Math.cos(startLat) * Math.sin(endLat) -
            Math.sin(startLat) * Math.cos(endLat) * Math.cos(dLng);
  const bearing = Math.atan2(y, x) * 180 / Math.PI;
  return (bearing + 360) % 360;
}

// Calculates the minimum difference between two bearings in degrees
export function getBearingDifference(b1: number, b2: number): number {
  const diff = Math.abs(b1 - b2);
  return diff > 180 ? 360 - diff : diff;
}

interface DriverCandidate {
  driverId: string;
  driverName: string;
  lat: number;
  lng: number;
  distance: number;
}

/**
 * Scans for nearby online drivers and starts the queue request state machine.
 */
export async function findAndQueueDrivers(
  db: any,
  order: Order,
  restaurant: Restaurant | null
): Promise<{ success: boolean; queue: string[]; message: string }> {
  try {
    // 1. Identify Restaurant/Pickup Coordinates
    const restaurantLoc = order.pickupLocation || {
      lat: restaurant?.lat || order.location.lat, // fallback to order dest
      lng: restaurant?.lng || order.location.lng
    };

    if (!isValidCoordinates(restaurantLoc.lat, restaurantLoc.lng)) {
      return { success: false, queue: [], message: 'Invalid restaurant location' };
    }

    // 2. Fetch all online drivers
    const driversSnapshot = await getDocs(
      query(collection(db, 'driver_locations'), where('status', '==', 'online'))
    );
    const onlineDrivers = driversSnapshot.docs.map(doc => ({
      driverId: doc.id,
      ...doc.data()
    })) as any[];

    if (onlineDrivers.length === 0) {
      await updateDoc(doc(db, 'orders', order.id), {
        status: 'ready_for_collection',
        assignmentCandidateId: null,
        assignmentStatus: 'no_drivers_available',
        candidateDriversQueue: [],
        candidateDriversIndex: 0
      });
      return { success: true, queue: [], message: 'No online drivers found in system' };
    }

    // 3. Filter drivers within 3-5km and tracking (valid coordinates)
    const candidatesWithinRange: DriverCandidate[] = [];
    for (const d of onlineDrivers) {
      const locationUpdatedAt = d.locationUpdatedAt;
      const locationUpdatedAtMs = typeof locationUpdatedAt?.toMillis === 'function'
        ? locationUpdatedAt.toMillis()
        : typeof locationUpdatedAt === 'number'
          ? locationUpdatedAt
          : Date.parse(locationUpdatedAt || '');
      if (!isValidCoordinates(d.lat, d.lng)) {
        continue; // Driver is online but not actively tracking
      }
      if (d.trackingActive !== true || !Number.isFinite(locationUpdatedAtMs) || Date.now() - locationUpdatedAtMs > 120000) {
        continue; // Never route an order using an old or inactive driver position
      }

      const dist = getHaversineDistance(restaurantLoc, { lat: d.lat, lng: d.lng });
      // "looks for drivers who are within 3-5km of the restaurant" -> we will search up to 5km
      if (dist <= 5) {
        candidatesWithinRange.push({
          driverId: d.driverId || d.id,
          driverName: d.driverName || 'Courier',
          lat: d.lat,
          lng: d.lng,
          distance: dist
        });
      }
    }

    if (candidatesWithinRange.length === 0) {
      await updateDoc(doc(db, 'orders', order.id), {
        status: 'ready_for_collection',
        assignmentCandidateId: null,
        assignmentStatus: 'no_drivers_available',
        candidateDriversQueue: [],
        candidateDriversIndex: 0
      });
      return { success: true, queue: [], message: 'No drivers within 5km radius of restaurant' };
    }

    // Convert straight-line Haversine distance to actual OSM route distance for each driver in range
    for (const c of candidatesWithinRange) {
      try {
        const response = await fetch(
          `https://router.project-osrm.org/route/v1/driving/${c.lng},${c.lat};${restaurantLoc.lng},${restaurantLoc.lat}?overview=false`
        );
        if (response.ok) {
          const data = await response.json();
          if (data.code === 'Ok' && data.routes && data.routes.length > 0) {
            c.distance = data.routes[0].distance / 1000;
          }
        }
      } catch (err) {
        console.warn(`Failed to fetch OSM distance for driver ${c.driverId}:`, err);
      }
    }

    // Check if the order is part of a 3-order batch
    let isThreeOrderBatch = false;
    if (order.batchId) {
      try {
        const batchSnapshot = await getDocs(
          query(collection(db, 'orders'), where('batchId', '==', order.batchId))
        );
        const batchOrdersCount = batchSnapshot.docs.filter(doc => {
          const data = doc.data();
          return data.status !== 'cancelled' && data.status !== 'delivered';
        }).length;
        if (batchOrdersCount === 3) {
          isThreeOrderBatch = true;
        }
      } catch (err) {
        console.error('Error checking batch size:', err);
      }
    }

    // Sort by OSM distance (nearest first)
    candidatesWithinRange.sort((a, b) => a.distance - b.distance);

    // 4. Fetch active deliveries to evaluate direction headings
    const activeOrdersSnapshot = await getDocs(
      query(collection(db, 'orders'), where('status', '==', 'out_for_delivery'))
    );
    const activeOrders = activeOrdersSnapshot.docs.map(doc => ({
      id: doc.id,
      ...doc.data()
    })) as Order[];

    // Calculate heading direction of the new order
    const newOrderBearing = getBearing(restaurantLoc, order.location);

    // Fetch all user profiles for candidates in range to filter based on vehicle type and preferences
    const driverProfiles: Record<string, any> = {};
    for (const c of candidatesWithinRange) {
      try {
        const uDoc = await getDoc(doc(db, 'users', c.driverId));
        if (uDoc.exists()) {
          driverProfiles[c.driverId] = uDoc.data();
        }
      } catch (err) {
        console.error(`Error fetching driver profile for ${c.driverId}:`, err);
      }
    }

    // Filter eligible candidates
    const eligibleCandidates: DriverCandidate[] = [];

    for (const d of candidatesWithinRange) {
      const activeDeliveries = activeOrders.filter(o => o.driverId === d.driverId);
      const activeDeliveriesCount = activeDeliveries.length;
      const dProfile = driverProfiles[d.driverId] || {};

      const isCar = dProfile.vehicleType === 'car';

      if (activeDeliveriesCount > 0) {
        // Batch order assignment (already has active deliveries)

        // Perimeter Constraint: The driver must still be within a 1 km radius/perimeter of the restaurant for another order to pop up and be added to their batch
        if (d.distance > 1) {
          continue;
        }

        // Drop-off Separateness: The drop-off (customer destination) locations of the orders within the batch must be at least a OSM 2.5 km or less away from each other to prevent overlapping drops.
        let dropOffsAtMost25Apart = true;
        for (const actOrder of activeDeliveries) {
          const distBetweenDropoffs = getHaversineDistance(order.location, actOrder.location);
          if (distBetweenDropoffs > 2.5) {
            dropOffsAtMost25Apart = false;
            break;
          }
        }
        if (!dropOffsAtMost25Apart) {
          continue;
        }

        // 3. Heading check: must be heading in the same direction (bearing diff <= 60 degrees)
        let headingSameDirection = true;
        for (const actOrder of activeDeliveries) {
          const activeOrderBearing = getBearing(restaurantLoc, actOrder.location);
          const diff = getBearingDifference(newOrderBearing, activeOrderBearing);
          if (diff > 60) {
            headingSameDirection = false;
            break;
          }
        }
        if (!headingSameDirection) {
          continue;
        }

        // All general batch constraints passed. Now check vehicle-specific preferences.
        if (isCar) {
          const op1 = !!dProfile.prefOption1;
          const op2 = !!dProfile.prefOption2;
          const op3 = !!dProfile.prefOption3;

          // If car is configured with options, any option is eligible since dropOffsAtLeast27Apart check is satisfied
          if (op1 || op2 || op3) {
            eligibleCandidates.push(d);
          } else {
            // Default fallback
            eligibleCandidates.push(d);
          }
        } else {
          // Motorcycle driver eligible for batches that pass general checks
          eligibleCandidates.push(d);
        }

      } else {
        // Single order assignment (driver is currently idle)
        if (isCar) {
          const op1 = !!dProfile.prefOption1;
          const op2 = !!dProfile.prefOption2;
          const op3 = !!dProfile.prefOption3;

          const restaurantPrice = order.items.reduce((sum, item) => sum + (item.price * item.quantity), 0);

          if (op1) {
            // Option 1 can receive all types of orders
            eligibleCandidates.push(d);
          } else if (op2) {
            // Option 2: Only eligible for single orders with subtotal 150+ or batched orders where the orders R150.
            if (restaurantPrice >= 150) {
              eligibleCandidates.push(d);
            }
          } else if (op3) {
            // Option 3 only receives batch deliveries (cannot receive a single order when idle)
          } else {
            // Default fallback if no preference is configured
            eligibleCandidates.push(d);
          }
        } else {
          // Motorcycle driver: normal flow
          eligibleCandidates.push(d);
        }
      }
    }

    // Sort default by OSM distance first
    eligibleCandidates.sort((a, b) => a.distance - b.distance);

    // If it is a 3-order batch, prioritize car drivers first (closest first), then bike/motorcycle drivers (closest first)
    if (isThreeOrderBatch) {
      eligibleCandidates.sort((a, b) => {
        const aProfile = driverProfiles[a.driverId] || {};
        const bProfile = driverProfiles[b.driverId] || {};
        const aIsCar = aProfile.vehicleType === 'car';
        const bIsCar = bProfile.vehicleType === 'car';

        if (aIsCar && !bIsCar) return -1;
        if (!aIsCar && bIsCar) return 1;
        return a.distance - b.distance;
      });
    }

    if (eligibleCandidates.length === 0) {
      await updateDoc(doc(db, 'orders', order.id), {
        status: 'ready_for_collection',
        assignmentCandidateId: null,
        assignmentStatus: 'no_drivers_available',
        candidateDriversQueue: [],
        candidateDriversIndex: 0
      });
      return { success: true, queue: [], message: 'Drivers are busy and heading in other directions' };
    }

    // 5. Establish queue and offer to the closest candidate first
    const queue = eligibleCandidates.map(c => c.driverId);
    const primaryCandidate = queue[0];

    await updateDoc(doc(db, 'orders', order.id), {
      status: 'ready_for_collection',
      assignmentCandidateId: primaryCandidate,
      assignmentStatus: 'offered',
      assignmentOfferTime: new Date().toISOString(),
      candidateDriversQueue: queue,
      candidateDriversIndex: 0
    });

    return { 
      success: true, 
      queue, 
      message: `Successfully offered to nearest eligible driver: ${eligibleCandidates[0].driverName} (${eligibleCandidates[0].distance.toFixed(2)}km)` 
    };
  } catch (error) {
    console.error('Error in driver assignment flow:', error);
    return { success: false, queue: [], message: 'Failed to compute driver assignments' };
  }
}

/**
 * Escolates the order offer to the next driver in the queue.
 */
export async function moveToNextDriver(db: any, order: Order): Promise<void> {
  try {
    const queue = order.candidateDriversQueue || [];
    const nextIndex = (order.candidateDriversIndex ?? 0) + 1;

    if (nextIndex < queue.length) {
      const nextDriverId = queue[nextIndex];
      await updateDoc(doc(db, 'orders', order.id), {
        assignmentCandidateId: nextDriverId,
        assignmentStatus: 'offered',
        assignmentOfferTime: new Date().toISOString(),
        candidateDriversIndex: nextIndex
      });
    } else {
      // Out of drivers in the queue
      await updateDoc(doc(db, 'orders', order.id), {
        assignmentCandidateId: null,
        assignmentStatus: 'no_drivers_available',
        candidateDriversIndex: nextIndex
      });
    }
  } catch (error) {
    console.error('Error shifting driver queue:', error);
  }
}

```

## `website/src/types.ts`

```tsx
export type UserRole = 'customer' | 'admin_junior' | 'admin_senior' | 'admin' | 'driver' | 'owner' | 'restaurant' | 'franchise' | 'accountant';

export interface UserProfile {
  uid: string;
  id?: string;
  firstName: string;
  lastName: string;
  displayName?: string;
  phone: string;
  email: string;
  location: {
    lat: number;
    lng: number;
    address: string;
    postalCode: string;
  };
  role: UserRole;
  restaurantId?: string;
  accessCodeVerified?: boolean;
  driverAgreementAccepted?: boolean;
  lastOrderDate?: string;
  isUnpaid?: boolean;
  isTestAccount?: boolean;
  createdAt: string;
  bankName?: string;
  accountHolder?: string;
  accountNumber?: string;
  branchCode?: string;
  craveCredits?: number;
  hasClaimedWelcomeCredits?: boolean;
  deviceFingerprint?: string;
  vehicleType?: 'car' | 'motorcycle';
  prefOption1?: boolean;
  prefOption2?: boolean;
  prefOption3?: boolean;
}

export interface AuthorizedUser {
  email: string;
  role: 'admin' | 'admin_junior' | 'admin_senior' | 'driver' | 'restaurant' | 'franchise';
  accessCode: string;
  restaurantId?: string;
}

export interface OperatingHours {
  open: string;
  close: string;
  isClosed?: boolean;
}

export interface OperatingSchedule {
  monday: OperatingHours;
  tuesday: OperatingHours;
  wednesday: OperatingHours;
  thursday: OperatingHours;
  friday: OperatingHours;
  saturday: OperatingHours;
  sunday: OperatingHours;
}

export interface InHouseDriver {
  id: string;
  email: string;
  name?: string;
  phone?: string;
  vehicleType: 'bicycle' | 'scooter' | 'motorbike';
  accessCode: string;
  restaurantId?: string;
  restaurantName?: string;
  assignedAt?: string;
  status?: 'active' | 'suspended' | 'inactive';
  createdAt?: string;
}

export interface Restaurant {
  id: string;
  name: string;
  description?: string;
  imageUrl?: string;
  category?: string;
  address?: string;
  rating?: number;
  ratingCount?: number;
  totalRatings?: number;
  deliveryTime?: string;
  isOpen?: boolean;
  manualStatus?: 'online' | 'offline';
  operatingSchedule?: OperatingSchedule;
  lat?: number;
  lng?: number;
  createdAt: string;
  paystackSubaccountCode?: string;
  commissionPercentage?: number;
  commissionRate?: number;
  pendingTakebackAmount?: number;
  penaltyDebt?: number;
  contractAccepted?: boolean;
  contractAcceptedAt?: string;
  contractRepresentativeName?: string;
  contractRepresentativeTitle?: string;
  contractIpAddress?: string;
  contractDriveFileId?: string;
  contractDriveFileUrl?: string;
  isFranchise?: boolean;
  franchiseId?: string;
  visibilityPerimeter?: number;
  isBatchingDisabled?: boolean;
  isInformalSpot?: boolean;
  spotType?: 'standard' | 'kota_spot' | 'franchise_or_independent';
  hasInHouseDrivers?: boolean; // Independent restaurant operates with in-house drivers & custom delivery fee
  customDeliveryFee?: number;
  deliveryFee?: number;
  inHouseDrivers?: InHouseDriver[];
  codEnabled?: boolean;
  codMode?: 'all' | 'selected';
  allowedCodEmails?: string[];
  pendingCodDebt?: number;
}

export interface MenuAddOnGroup {
  id: string;
  restaurantId: string;
  title: string;
  maxChoices: number;
  isRequired?: boolean;
  required?: boolean;
  options: string[];
  appliesToProductIds: string[];
  includeNoneOption?: boolean;
  createdAt?: any;
}

export interface MenuExtraItem {
  id: string;
  name: string;
  price: number;
}

export interface MenuExtraGroup {
  id: string;
  restaurantId: string;
  title: string;
  items: MenuExtraItem[];
  appliesToProductIds: string[];
  createdAt?: any;
}

export interface FoodProduct {
  id: string;
  name: string;
  price: number;
  salePrice?: number;
  saleEndDate?: string;
  description?: string;
  imageUrl?: string;
  category?: string;
  restaurantId: string;
  order?: number;
  isActive?: boolean;
  isAdultOnly?: boolean;
  createdAt?: any; // Using any for compatibility with Firestore serverTimestamp or ISO string
  updatedAt?: any;
}

export interface CartItem {
  cartItemId?: string;
  productId: string;
  name: string;
  price: number;
  basePrice?: number;
  quantity: number;
  restaurantId: string;
  restaurantName: string;
  imageUrl?: string;
  selectedAddOns?: string[];
  selectedExtras?: { name: string; price: number; quantity?: number }[];
  optionsText?: string;
}

export type PaymentMethod = 'online' | 'cash' | 'eft' | 'cod';
export type OrderStatus = 'pending' | 'preparing' | 'ready_for_collection' | 'out_for_delivery' | 'delivered' | 'cancelled' | 'paid';

export interface Order {
  id: string;
  customerId: string;
  customerName: string;
  customerEmail: string;
  customerPhone: string;
  restaurantId: string;
  restaurantName: string;
  items: {
    productId: string;
    name: string;
    quantity: number;
    price: number;
    optionsText?: string;
    selectedAddOns?: string[];
    selectedExtras?: { name: string; price: number }[];
  }[];
  totalAmount: number;
  paymentMethod: PaymentMethod;
  paymentStatus: 'pending' | 'completed' | 'pending_cash_collection';
  status: OrderStatus;
  location: {
    lat: number;
    lng: number;
    address: string;
    postalCode: string;
  };
  pickupLocation?: {
    lat: number;
    lng: number;
    address: string;
    postalCode: string;
  };
  specialInstructions?: string;
  allergiesAndSpecialRequests?: string;
  deliveryFee: number;
  serviceFee?: number;
  smallOrderFee?: number;
  tipAmount?: number;
  createdAt: string;
  deliveredAt?: string;
  paystackReference?: string;
  paystackSubaccountCode?: string;
  driverId?: string;
  driverName?: string;
  driverPhone?: string;
  driverEmail?: string;
  driverArrivedAt?: string;
  driverArrivedNotified?: boolean;
  driverArrivedCount?: number;
  assignmentCandidateId?: string;
  assignmentStatus?: 'pending' | 'offered' | 'accepted' | 'rejected' | 'timeout' | 'no_drivers_available';
  assignmentOfferTime?: string;
  candidateDriversQueue?: string[];
  candidateDriversIndex?: number;
  deliveryPin?: string;
  isTestOrder?: boolean;
  isTestPayment?: boolean;
  paymentMode?: 'live' | 'test';
  rating?: number;
  ratingComment?: string;
  ratedAt?: string;
  osmDistance?: number;
  driverVehicleType?: 'car' | 'motorcycle';
  driverPrefOption1?: boolean;
  driverPrefOption2?: boolean;
  driverPrefOption3?: boolean;
  batchId?: string;
  batchStatus?: 'pending' | 'ready';
  batchCreatedAt?: string;
  appliedCommissionPercentage?: number;
  isPotentialBatchOrder?: boolean;
  potentialCommissionPercentage?: number;
  batchAddedOrder?: boolean;
  isFirstInBatch?: boolean;
  splitFromThreeOrderBatchDueToNoCar?: boolean;
  isInformalSpot?: boolean;
  vatAmount?: number;
  isCollection?: boolean;
  orderType?: 'delivery' | 'collection';
  
  // Cash on Delivery (COD) & Handover PIN
  isCod?: boolean;
  codPlatformDebt?: number;
  debtRepaidInOrder?: number;
  codHandoverPin?: string;
  cashHandedOver?: boolean;
  cashHandedOverAt?: string;
  cashHandoverPinVerifiedByDriverId?: string;
  driverType?: 'in_house' | 'platform_fleet';
  driverPayShare?: number;
  restaurantCashCollectShare?: number;
}

export interface BankDetails {
  accountHolder: string;
  bankName: string;
  accountNumber: string;
  branchCode: string;
  paystackPublicKey?: string;
}

export interface CuisineOption {
  id: string;
  name: string;
  emoji: string;
  keywords?: string[];
}

export interface BusinessSettings {
  bankDetails: BankDetails;
  whatsappNumber?: string;
  deliveryFee?: number;
  deliveryBaseFee?: number;
  pabblyWebhookUrl?: string;
  pabblyApiKey?: string;
  adminDriveFolderId?: string;
  adminDriveFolderUrl?: string;
  deliveryPerKmRate?: number;
  monthlyResets?: Record<string, Record<string, string>>; // "YYYY-MM": { statKey: "ISO-Timestamp" }
  yearlyResets?: Record<string, Record<string, string>>; // "YYYY": { statKey: "ISO-Timestamp" }
  cuisines?: CuisineOption[];
  updatedAt: string;
}

export interface CancellationAlert {
  id: string;
  orderId: string;
  restaurantId: string;
  restaurantName: string;
  customerName: string;
  totalAmount: number;
  paystackReference?: string;
  reason?: string;
  status: 'pending' | 'resolved';
  resolvedAt?: string;
  createdAt: string;
}

export type SupportTicketType = 'enquiry' | 'refund';
export type SupportTicketStatus = 'open' | 'in-progress' | 'resolved' | 'rejected';

export interface SupportTicket {
  id: string;
  customerId: string;
  customerName: string;
  customerEmail: string;
  customerPhone: string;
  type: SupportTicketType;
  subject: string;
  message: string;
  status: SupportTicketStatus;
  
  // Refund specific fields
  orderId?: string;
  bankDetails?: {
    accountHolder: string;
    bankName: string;
    accountNumber: string;
    branchCode: string;
  };
  
  adminNotes?: string;
  createdAt: string;
  updatedAt: string;
}

declare global {
  interface Window {
    ReactNativeWebView?: {
      postMessage: (message: string) => void;
    };
    NATIVE_STATUS_BAR_PADDING?: number | string;
    handleNativeGoogleLogin?: (idToken: string | any, accessToken?: string) => void | Promise<any>;
    handleNativeAppleLogin?: (idToken: string | any, rawNonce?: string) => void | Promise<any>;
    __driverSessionState?: {
      isOnline: boolean;
      trackingActive: boolean;
    };
    handleNativeLocationUpdate?: (latitude: number, longitude: number, heading?: number, speed?: number) => void;
    __driverForegroundLocationReady?: boolean;
  }
}

```
