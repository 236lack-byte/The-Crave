import { useState, useEffect, useRef, useMemo } from 'react';
import { db, useAuth } from '../firebase';
import { collection, query, where, onSnapshot, doc, getDoc, setDoc, serverTimestamp, deleteField } from 'firebase/firestore';
import { playOrderAlarm, stopOrderAlarm } from '../lib/sound';
import { Order } from '../types';
import { isNativeWebView, isValidCoordinates, listenForNativeLocation } from '../utils/locationService';
import { getBearing, getHaversineDistance } from '../utils/assignment';
import { isOwnerAccount236, isTheCraveRestaurant } from '../utils/ownerScoping';
import { getActiveExpoPushToken } from '../services/pushNotificationService';

interface StoredInHouseSession {
  driverId?: string;
  restaurantId: string;
  restaurantName?: string;
  driverEmail: string;
  driverName?: string;
  driverPhone?: string;
  vehicleType?: string;
  accessCode?: string;
}

function readLocalInHouseSession(): StoredInHouseSession | null {
  try {
    const raw = localStorage.getItem('in_house_driver_session');
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && parsed.restaurantId && parsed.driverEmail) {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

export default function GlobalDriverListener() {
  const { user, profile, isDriver, isDriverHq, isAdmin } = useAuth();
  const [localInHouseSession, setLocalInHouseSession] = useState<StoredInHouseSession | null>(() => readLocalInHouseSession());

  useEffect(() => {
    const syncInHouse = () => {
      setLocalInHouseSession(readLocalInHouseSession());
    };
    window.addEventListener('in_house_session_changed', syncInHouse);
    window.addEventListener('storage', syncInHouse);
    return () => {
      window.removeEventListener('in_house_session_changed', syncInHouse);
      window.removeEventListener('storage', syncInHouse);
    };
  }, []);

  const isLockedInHouse = Boolean(
    !isAdmin &&
      (localInHouseSession || profile?.isInHouseDriver || profile?.inHouseRestaurantId)
  );
  // Both platform couriers AND active in-house drivers should broadcast GPS globally whenever toggled online
  const isTrackableDriver = Boolean(
    (isDriver && !profile?.isDriverHq) || isLockedInHouse
  );
  const isActualCourier = Boolean(isDriver && !profile?.isDriverHq && !isLockedInHouse);

  const activeLocationDocId = useMemo(() => {
    if (user?.uid) return user.uid;
    if (localInHouseSession?.restaurantId && localInHouseSession?.driverEmail) {
      return `inhouse_${localInHouseSession.restaurantId}_${localInHouseSession.driverEmail.toLowerCase().replace(/[^a-z0-9]/g, '_')}`;
    }
    if (profile?.inHouseRestaurantId && (profile?.inHouseDriverEmail || profile?.email)) {
      const email = String(profile.inHouseDriverEmail || profile.email).toLowerCase();
      return `inhouse_${profile.inHouseRestaurantId}_${email.replace(/[^a-z0-9]/g, '_')}`;
    }
    return null;
  }, [
    user?.uid,
    localInHouseSession?.restaurantId,
    localInHouseSession?.driverEmail,
    profile?.inHouseRestaurantId,
    profile?.inHouseDriverEmail,
    profile?.email
  ]);

  // Online and tracking states persist until manually changed by the driver in the Driver Portal
  const [isOnline, setIsOnline] = useState<boolean>(() => {
    try {
      const stored = localStorage.getItem('driver_is_online');
      if (stored !== null) return stored === 'true';
      return Boolean(window.__driverSessionState?.isOnline);
    } catch {
      return false;
    }
  });

  const [trackingActive, setTrackingActive] = useState<boolean>(() => {
    try {
      const onlineStored = localStorage.getItem('driver_is_online');
      const isOnlineNow = onlineStored !== null ? onlineStored === 'true' : Boolean(window.__driverSessionState?.isOnline);
      const trackStored = localStorage.getItem('driver_tracking_active');
      if (trackStored !== null) return isOnlineNow && trackStored === 'true';
      return Boolean(window.__driverSessionState?.isOnline && window.__driverSessionState?.trackingActive);
    } catch {
      return false;
    }
  });

  const cachedIdTokenRef = useRef<string>('');
  const lastBroadcastCoordRef = useRef<{ lat: number; lng: number; timeMs: number; heading: number } | null>(null);
  const lastBroadcastWriteMsRef = useRef<number>(0);

  // Cache Firebase ID token for keepalive background HTTP location relay
  useEffect(() => {
    if (!user) {
      cachedIdTokenRef.current = '';
      return;
    }
    let cancelled = false;
    const refreshToken = async () => {
      try {
        const tok = await user.getIdToken();
        if (!cancelled && tok) cachedIdTokenRef.current = tok;
      } catch {}
    };
    void refreshToken();
    const interval = setInterval(refreshToken, 10 * 60 * 1000);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [user]);

  // Keep window.__driverSessionState in sync with current state
  useEffect(() => {
    window.__driverSessionState = {
      isOnline,
      trackingActive
    };
  }, [isOnline, trackingActive]);

  // Listen for manual toggles from DriverPortal
  useEffect(() => {
    const handleSync = () => {
      try {
        const onlineStored = localStorage.getItem('driver_is_online');
        const onlineNow = onlineStored !== null ? onlineStored === 'true' : Boolean(window.__driverSessionState?.isOnline);
        const trackStored = localStorage.getItem('driver_tracking_active');
        const trackingNow = onlineNow && (trackStored !== null ? trackStored === 'true' : Boolean(window.__driverSessionState?.trackingActive));
        setIsOnline(onlineNow);
        setTrackingActive(trackingNow);
      } catch {}
    };

    window.addEventListener('driver_online_changed', handleSync);
    return () => {
      window.removeEventListener('driver_online_changed', handleSync);
    };
  }, []);

  // Sync initial online status from Firestore if localStorage had no explicit value yet
  const hasCheckedDbRef = useRef(false);
  useEffect(() => {
    if (!activeLocationDocId || !isTrackableDriver || hasCheckedDbRef.current) return;
    hasCheckedDbRef.current = true;

    const checkDbStatus = async () => {
      try {
        const storedOnline = localStorage.getItem('driver_is_online');
        if (storedOnline === null) {
          const snap = await getDoc(doc(db, 'driver_locations', activeLocationDocId));
          if (snap.exists()) {
            const data = snap.data();
            if (data.status === 'online') {
              const active = Boolean(data.trackingActive ?? true);
              localStorage.setItem('driver_is_online', 'true');
              localStorage.setItem('driver_tracking_active', String(active));
              window.__driverSessionState = { isOnline: true, trackingActive: active };
              setIsOnline(true);
              setTrackingActive(active);
              window.dispatchEvent(new Event('driver_online_changed'));
            }
          }
        }
      } catch (err) {
        console.warn('Initial driver status check notice:', err);
      }
    };
    void checkDbStatus();
  }, [activeLocationDocId, isTrackableDriver]);

  const driverMeta = useMemo(() => {
    const resolvedName =
      localInHouseSession?.driverName ||
      user?.displayName ||
      (profile?.firstName ? `${profile.firstName} ${profile.lastName || ''}`.trim() : 'Driver');
    const resolvedEmail = String(
      localInHouseSession?.driverEmail || profile?.inHouseDriverEmail || user?.email || profile?.email || ''
    )
      .trim()
      .toLowerCase();
    const vehicleType = String(localInHouseSession?.vehicleType || profile?.vehicleType || 'motorcycle');
    const inHouseRestaurantId = localInHouseSession?.restaurantId || profile?.inHouseRestaurantId || '';
    const inHouseDriverId = localInHouseSession?.driverId || resolvedEmail || '';

    return {
      resolvedName,
      resolvedEmail,
      vehicleType,
      isInHouse: isLockedInHouse,
      inHouseRestaurantId,
      inHouseDriverId,
      inHouseAccessCode: localInHouseSession?.accessCode || ''
    };
  }, [localInHouseSession, user?.displayName, user?.email, profile, isLockedInHouse]);

  const sendLocationKeepaliveRelay = (params: {
    docId: string;
    status: 'online' | 'offline';
    tracking: boolean;
    lat?: number;
    lng?: number;
    heading?: number;
    speed?: number;
    heartbeatOnly?: boolean;
  }) => {
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      const idToken = cachedIdTokenRef.current;
      if (idToken) {
        headers['X-Firebase-Auth'] = idToken;
      }
      if (!idToken && !(driverMeta.isInHouse && driverMeta.inHouseAccessCode)) {
        return;
      }

      const activePushToken = params.status === 'online' && params.tracking ? getActiveExpoPushToken() : null;

      fetch('/api/driver/location', {
        method: 'POST',
        keepalive: true,
        headers,
        body: JSON.stringify({
          driverId: params.docId,
          driverName: driverMeta.resolvedName,
          driverEmail: driverMeta.resolvedEmail,
          driverPhone: profile?.phone || localInHouseSession?.driverPhone || '',
          vehicleType: driverMeta.vehicleType,
          isInHouseDriver: driverMeta.isInHouse,
          inHouseRestaurantId: driverMeta.inHouseRestaurantId,
          inHouseDriverId: driverMeta.inHouseDriverId,
          inHouseAccessCode: driverMeta.inHouseAccessCode,
          hqId: profile?.driverHqId || '',
          hqName: profile?.driverHqName || '',
          hqEmail: profile?.driverHqEmail || '',
          status: params.status,
          trackingActive: params.tracking,
          lat: params.lat,
          lng: params.lng,
          heading: params.heading ?? 0,
          speed: params.speed ?? 0,
          heartbeatOnly: Boolean(params.heartbeatOnly),
          activePushToken: activePushToken || null,
          ...(idToken ? { firebaseIdToken: idToken } : {})
        })
      }).catch(() => {});
    } catch {}
  };

  // Sync driver status and heartbeat in Firestore without clearing or overwriting live coordinates while online
  useEffect(() => {
    if (!activeLocationDocId || !isTrackableDriver) return;

    const updateStatusInDb = async (status: 'online' | 'offline') => {
      try {
        const nowIso = new Date().toISOString();
        const payload: any = {
          driverId: activeLocationDocId,
          driverName: driverMeta.resolvedName,
          vehicleType: driverMeta.vehicleType,
          ...(driverMeta.resolvedEmail ? { driverEmail: driverMeta.resolvedEmail } : {}),
          ...(driverMeta.isInHouse
            ? {
                isInHouseDriver: true,
                inHouseRestaurantId: driverMeta.inHouseRestaurantId,
                inHouseDriverId: driverMeta.inHouseDriverId
              }
            : {
                ...(profile?.phone ? { driverPhone: profile.phone } : {}),
                ...(profile?.driverHqId
                  ? {
                      hqId: profile.driverHqId,
                      hqName: profile.driverHqName || '',
                      hqEmail: profile.driverHqEmail || ''
                    }
                  : {})
              }),
          status,
          trackingActive: status === 'online' && trackingActive,
          lastUpdated: serverTimestamp(),
          lastPingIso: nowIso
        };
        const activePushToken = status === 'online' && trackingActive ? getActiveExpoPushToken() : null;
        if (status === 'online' && trackingActive && activePushToken) {
          payload.activePushToken = activePushToken;
          payload.activePushTokenUpdatedAt = nowIso;
        }
        if (status !== 'online' || !trackingActive) {
          payload.lat = deleteField();
          payload.lng = deleteField();
          payload.heading = deleteField();
          payload.speed = deleteField();
          payload.locationUpdatedAt = deleteField();
          payload.locationUpdatedIso = deleteField();
          payload.lastMoveLat = deleteField();
          payload.lastMoveLng = deleteField();
          payload.lastMovedAtIso = deleteField();
          payload.activePushToken = deleteField();
          payload.activePushTokenUpdatedAt = deleteField();
          lastBroadcastCoordRef.current = null;
        }
        await setDoc(doc(db, 'driver_locations', activeLocationDocId), payload, { merge: true });
        sendLocationKeepaliveRelay({
          docId: activeLocationDocId,
          status,
          tracking: status === 'online' && trackingActive,
          heartbeatOnly: true
        });
      } catch (err) {
        console.error('Global driver status sync error:', err);
      }
    };

    if (isOnline) {
      void updateStatusInDb('online');
      // Heartbeat every 60s keeps connection/presence fresh until driver manually toggles off
      const heartbeat = setInterval(() => {
        void updateStatusInDb('online');
      }, 60000);

      return () => {
        clearInterval(heartbeat);
      };
    } else {
      void updateStatusInDb('offline');
    }
  }, [activeLocationDocId, isTrackableDriver, isOnline, trackingActive, driverMeta, profile?.phone, profile?.driverHqId, profile?.driverHqName, profile?.driverHqEmail, localInHouseSession?.driverPhone]);

  // Keep driver_locations.activePushToken updated immediately if native push token arrives after driver goes online
  useEffect(() => {
    if (!activeLocationDocId || !isTrackableDriver || !isOnline || !trackingActive) return;

    let lastSyncedToken: string | null = null;
    const syncActiveDriverPushToken = () => {
      const token = getActiveExpoPushToken();
      if (!token || token === lastSyncedToken) return;
      lastSyncedToken = token;
      const nowIso = new Date().toISOString();
      setDoc(
        doc(db, 'driver_locations', activeLocationDocId),
        {
          activePushToken: token,
          activePushTokenUpdatedAt: nowIso
        },
        { merge: true }
      ).catch(() => {});
      sendLocationKeepaliveRelay({
        docId: activeLocationDocId,
        status: 'online',
        tracking: true,
        heartbeatOnly: true
      });
    };

    syncActiveDriverPushToken();
    const interval = setInterval(syncActiveDriverPushToken, 5000);
    window.addEventListener('nativeAppResume', syncActiveDriverPushToken);
    return () => {
      clearInterval(interval);
      window.removeEventListener('nativeAppResume', syncActiveDriverPushToken);
    };
  }, [activeLocationDocId, isTrackableDriver, isOnline, trackingActive]);

  // Background Geolocation Tracking ONLY when both Online and Tracking are explicitly toggled ON
  useEffect(() => {
    if (!activeLocationDocId || !isTrackableDriver || !isOnline || !trackingActive) {
      if (typeof window !== 'undefined' && window.ReactNativeWebView?.postMessage) {
        try {
          window.ReactNativeWebView.postMessage(
            JSON.stringify({
              type: 'STOP_BACKGROUND_LOCATION',
              driverId: activeLocationDocId || null,
              isOnline: Boolean(isOnline),
              trackingActive: false
            })
          );
        } catch {}
      }
      return;
    }

    let watchId: number | null = null;
    const UPDATE_INTERVAL = 3000;

    const broadcastLocation = async (rawLat: number, rawLng: number, rawHeading = 0, rawSpeed = 0) => {
      if (!isValidCoordinates(rawLat, rawLng)) return;

      const now = Date.now();
      const prev = lastBroadcastCoordRef.current;

      // Infer speed (m/s) and heading bearing from coordinate displacement when mobile OS omits them
      let resolvedSpeed = typeof rawSpeed === 'number' && Number.isFinite(rawSpeed) && rawSpeed > 0 ? rawSpeed : 0;
      let resolvedHeading =
        typeof rawHeading === 'number' && Number.isFinite(rawHeading) && rawHeading >= 0 && rawHeading <= 360 && rawHeading !== 0
          ? rawHeading
          : prev?.heading ?? 0;

      if (prev) {
        const distMeters = getHaversineDistance({ lat: prev.lat, lng: prev.lng }, { lat: rawLat, lng: rawLng }) * 1000;
        const dtSeconds = Math.max(0.5, (now - prev.timeMs) / 1000);
        if (distMeters >= 4) {
          resolvedHeading = Math.round(getBearing({ lat: prev.lat, lng: prev.lng }, { lat: rawLat, lng: rawLng }));
          if (resolvedSpeed <= 0) {
            resolvedSpeed = Math.min(45, Math.round((distMeters / dtSeconds) * 10) / 10);
          }
        }
      }

      const elapsedMs = now - lastBroadcastWriteMsRef.current;
      const movedSignificantly =
        !prev || getHaversineDistance({ lat: prev.lat, lng: prev.lng }, { lat: rawLat, lng: rawLng }) * 1000 >= 8;

      if (elapsedMs < UPDATE_INTERVAL && !movedSignificantly) {
        return;
      }

      lastBroadcastWriteMsRef.current = now;
      lastBroadcastCoordRef.current = {
        lat: rawLat,
        lng: rawLng,
        timeMs: now,
        heading: resolvedHeading
      };

      const nowIso = new Date(now).toISOString();

      // Always dispatch keepalive HTTP relay so minimized / screen-locked WebViews flush GPS reliably
      sendLocationKeepaliveRelay({
        docId: activeLocationDocId,
        status: 'online',
        tracking: true,
        lat: rawLat,
        lng: rawLng,
        heading: resolvedHeading,
        speed: resolvedSpeed
      });

      const activePushToken = getActiveExpoPushToken();

      try {
        await setDoc(
          doc(db, 'driver_locations', activeLocationDocId),
          {
            driverId: activeLocationDocId,
            driverName: driverMeta.resolvedName,
            vehicleType: driverMeta.vehicleType,
            ...(driverMeta.resolvedEmail ? { driverEmail: driverMeta.resolvedEmail } : {}),
            ...(driverMeta.isInHouse
              ? {
                  isInHouseDriver: true,
                  inHouseRestaurantId: driverMeta.inHouseRestaurantId,
                  inHouseDriverId: driverMeta.inHouseDriverId
                }
              : {
                  ...(profile?.phone ? { driverPhone: profile.phone } : {}),
                  ...(profile?.driverHqId
                    ? {
                        hqId: profile.driverHqId,
                        hqName: profile.driverHqName || '',
                        hqEmail: profile.driverHqEmail || ''
                      }
                    : {})
                }),
            lat: rawLat,
            lng: rawLng,
            heading: resolvedHeading,
            speed: resolvedSpeed,
            status: 'online',
            trackingActive: true,
            ...(activePushToken
              ? {
                  activePushToken,
                  activePushTokenUpdatedAt: nowIso
                }
              : {}),
            locationUpdatedAt: serverTimestamp(),
            locationUpdatedIso: nowIso,
            lastUpdated: serverTimestamp(),
            lastPingIso: nowIso
          },
          { merge: true }
        );
      } catch (err) {
        console.error('Error broadcasting background location:', err);
      }
    };

    const publishForPortal = (latitude: number, longitude: number, heading = 0, speed = 0) => {
      if (!isValidCoordinates(latitude, longitude)) return;
      window.dispatchEvent(
        new CustomEvent('driver_location_update', {
          detail: { lat: latitude, lng: longitude, heading, speed }
        })
      );
      void broadcastLocation(latitude, longitude, heading, speed);
    };

    const startNativeBackgroundTracking = () => {
      if (!window.ReactNativeWebView?.postMessage) return;
      try {
        window.ReactNativeWebView.postMessage(
          JSON.stringify({
            type: 'START_BACKGROUND_LOCATION',
            driverId: activeLocationDocId,
            driverName: driverMeta.resolvedName,
            isOnline: true,
            trackingActive: true
          })
        );
      } catch {}
    };
    startNativeBackgroundTracking();
    window.addEventListener('driver_foreground_location_ready', startNativeBackgroundTracking);

    // On resume / foreground visibility return, re-affirm background task & heartbeat without fabricating locationUpdatedAt
    const handleAppResumeOrVisible = () => {
      if (isOnline && trackingActive) {
        startNativeBackgroundTracking();
        const resumePushToken = getActiveExpoPushToken();
        const resumeNowIso = new Date().toISOString();
        setDoc(
          doc(db, 'driver_locations', activeLocationDocId),
          {
            driverId: activeLocationDocId,
            driverName: driverMeta.resolvedName,
            vehicleType: driverMeta.vehicleType,
            status: 'online',
            trackingActive: true,
            ...(resumePushToken
              ? {
                  activePushToken: resumePushToken,
                  activePushTokenUpdatedAt: resumeNowIso
                }
              : {}),
            lastUpdated: serverTimestamp(),
            lastPingIso: resumeNowIso
          },
          { merge: true }
        ).catch(() => {});
        sendLocationKeepaliveRelay({
          docId: activeLocationDocId,
          status: 'online',
          tracking: true,
          heartbeatOnly: true
        });
      }
    };

    window.addEventListener('nativeAppResume', handleAppResumeOrVisible);
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        handleAppResumeOrVisible();
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('focus', handleAppResumeOrVisible);

    // Expo injects background updates via window.handleNativeLocationUpdate AND postMessage
    const handleNativeLocationUpdate = (latitude: number, longitude: number, heading = 0, speed = 0) => {
      if (isValidCoordinates(latitude, longitude)) {
        publishForPortal(latitude, longitude, heading, speed);
      }
    };
    window.handleNativeLocationUpdate = handleNativeLocationUpdate;

    const handleDirectSeed = (event: Event) => {
      const detail = (event as CustomEvent).detail;
      if (detail && isValidCoordinates(detail.lat, detail.lng)) {
        publishForPortal(detail.lat, detail.lng, detail.heading || 0, detail.speed || 0);
      }
    };
    window.addEventListener('driver_seed_location', handleDirectSeed);

    const removeNativeListener = listenForNativeLocation((location) => {
      publishForPortal(location.lat, location.lng, location.heading || 0, location.speed || 0);
    });

    // Inside native Expo WebView, WKWebView geolocation is unreliable; Expo wrapper owns native GPS.
    if (!isNativeWebView() && navigator.geolocation) {
      watchId = navigator.geolocation.watchPosition(
        (pos) => {
          const { latitude, longitude, heading, speed } = pos.coords;
          publishForPortal(latitude, longitude, heading || 0, speed || 0);
        },
        (err) => {
          console.warn('Browser geolocation watch error:', err);
        },
        { enableHighAccuracy: true, timeout: 15000, maximumAge: 5000 }
      );
    }

    return () => {
      removeNativeListener();
      window.removeEventListener('driver_seed_location', handleDirectSeed);
      window.removeEventListener('driver_foreground_location_ready', startNativeBackgroundTracking);
      window.removeEventListener('nativeAppResume', handleAppResumeOrVisible);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('focus', handleAppResumeOrVisible);
      if (window.handleNativeLocationUpdate === handleNativeLocationUpdate) {
        delete window.handleNativeLocationUpdate;
      }
      window.dispatchEvent(new Event('driver_location_tracking_stopped'));
      if (watchId !== null) {
        navigator.geolocation.clearWatch(watchId);
      }
    };
  }, [activeLocationDocId, isTrackableDriver, isOnline, trackingActive, driverMeta, profile?.phone, profile?.driverHqId, profile?.driverHqName, profile?.driverHqEmail]);

  // Global background listener for incoming delivery offers with sound alarm
  useEffect(() => {
    if (!user || !isActualCourier || !isOnline) {
      stopOrderAlarm('global-driver');
      return;
    }

    const q = query(
      collection(db, 'orders'),
      where('assignmentCandidateId', '==', user.uid),
      where('assignmentStatus', '==', 'offered')
    );

    const unsubscribe = onSnapshot(
      q,
      (snapshot) => {
        const restrictToCrave = isOwnerAccount236(user.email);
        const activeOffers = snapshot.docs
          .map((d) => ({ id: d.id, ...d.data() } as Order))
          .filter(
            (o) =>
              (
                o.status === 'preparing' ||
                o.status === 'ready_for_collection' ||
                (o.status === 'out_for_delivery' && o.handoffType === 'mechanical_breakdown' && o.handoffStatus === 'searching')
              ) &&
              !o.isCollection &&
              o.orderType !== 'collection' &&
              (!restrictToCrave || isTheCraveRestaurant(o))
          );
        if (activeOffers.length > 0) {
          const hasRescue = activeOffers.some(
            (o) => o.handoffType === 'mechanical_breakdown' && o.handoffStatus === 'searching'
          );
          playOrderAlarm(
            hasRescue ? 'ROADSIDE RESCUE PICKUP OFFER AVAILABLE!' : 'NEW DELIVERY OFFER AVAILABLE!',
            '/driver',
            'global-driver'
          );
        } else {
          stopOrderAlarm('global-driver');
        }
      },
      (err) => {
        console.warn('Global offer listener snapshot error:', err);
      }
    );

    return () => {
      unsubscribe();
      stopOrderAlarm('global-driver');
    };
  }, [user, isActualCourier, isOnline]);

  // Global background listener for HQ Admin incoming fleet delivery offers
  useEffect(() => {
    if (!user || !isDriverHq || !profile?.isDriverHq || !profile?.driverHqId) {
      stopOrderAlarm('global-driver-hq');
      return;
    }

    const qHq = query(
      collection(db, 'orders'),
      where('assignmentCandidateHqId', '==', profile.driverHqId),
      where('assignmentStatus', '==', 'offered')
    );

    const unsubscribe = onSnapshot(
      qHq,
      (snapshot) => {
        const activeHqOffers = snapshot.docs
          .map((d) => ({ id: d.id, ...d.data() } as Order))
          .filter(
            (o) =>
              (o.status === 'preparing' || o.status === 'ready_for_collection') &&
              !o.isCollection &&
              o.orderType !== 'collection'
          );
        if (activeHqOffers.length > 0) {
          playOrderAlarm('NEW HQ FLEET DELIVERY REQUEST!', '/driver-hq', 'global-driver-hq');
        } else {
          stopOrderAlarm('global-driver-hq');
        }
      },
      (err) => {
        console.warn('Global HQ offer listener snapshot error:', err);
      }
    );

    return () => {
      unsubscribe();
      stopOrderAlarm('global-driver-hq');
    };
  }, [user, isDriverHq, profile?.isDriverHq, profile?.driverHqId]);

  return null;
}
