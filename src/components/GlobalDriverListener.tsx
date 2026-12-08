import { useState, useEffect, useRef } from 'react';
import { db, useAuth } from '../firebase';
import { collection, query, where, onSnapshot, doc, getDoc, setDoc, serverTimestamp, deleteField } from 'firebase/firestore';
import { playOrderAlarm, stopOrderAlarm } from '../lib/sound';
import { Order } from '../types';
import { isNativeWebView, listenForNativeLocation } from '../utils/locationService';
import { isOwnerAccount236, isTheCraveRestaurant } from '../utils/ownerScoping';

export default function GlobalDriverListener() {
  const { user, profile, isDriver, isDriverHq, isAdmin } = useAuth();
  const [hasLocalInHouseSession, setHasLocalInHouseSession] = useState<boolean>(() => {
    try {
      return Boolean(localStorage.getItem('in_house_driver_session'));
    } catch {
      return false;
    }
  });

  useEffect(() => {
    const syncInHouse = () => {
      try {
        setHasLocalInHouseSession(Boolean(localStorage.getItem('in_house_driver_session')));
      } catch {
        setHasLocalInHouseSession(false);
      }
    };
    window.addEventListener('in_house_session_changed', syncInHouse);
    window.addEventListener('storage', syncInHouse);
    return () => {
      window.removeEventListener('in_house_session_changed', syncInHouse);
      window.removeEventListener('storage', syncInHouse);
    };
  }, []);

  const isLockedInHouse = Boolean(!isAdmin && (hasLocalInHouseSession || profile?.isInHouseDriver || profile?.inHouseRestaurantId));
  const isActualCourier = Boolean(isDriver && !profile?.isDriverHq && !isLockedInHouse);
  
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
    if (!user || !isActualCourier || hasCheckedDbRef.current) return;
    hasCheckedDbRef.current = true;

    const checkDbStatus = async () => {
      try {
        const storedOnline = localStorage.getItem('driver_is_online');
        if (storedOnline === null) {
          const snap = await getDoc(doc(db, 'driver_locations', user.uid));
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
    checkDbStatus();
  }, [user, isActualCourier]);

  // Sync driver status and heartbeat in Firestore ONLY when online/offline changes
  useEffect(() => {
    if (!user || !isActualCourier) return;

    const updateStatusInDb = async (status: 'online' | 'offline') => {
      try {
        const payload: any = {
          driverId: user.uid,
          driverName: user.displayName || (profile?.firstName ? `${profile.firstName} ${profile.lastName || ''}`.trim() : 'Driver'),
          ...(user.email ? { driverEmail: user.email.toLowerCase() } : {}),
          ...(profile?.phone ? { driverPhone: profile.phone } : {}),
          ...(profile?.driverHqId ? {
            hqId: profile.driverHqId,
            hqName: profile.driverHqName || '',
            hqEmail: profile.driverHqEmail || '',
          } : {}),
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
  }, [user, isActualCourier, isOnline, trackingActive, profile?.driverHqId, profile?.driverHqName, profile?.driverHqEmail, profile?.phone]);

  // Background Geolocation Tracking ONLY when both Online and Tracking are explicitly toggled ON
  useEffect(() => {
    if (!user || !isActualCourier || !isOnline || !trackingActive) {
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
          ...(user.email ? { driverEmail: user.email.toLowerCase() } : {}),
          ...(profile?.phone ? { driverPhone: profile.phone } : {}),
          ...(profile?.driverHqId ? {
            hqId: profile.driverHqId,
            hqName: profile.driverHqName || '',
            hqEmail: profile.driverHqEmail || '',
          } : {}),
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
    startNativeBackgroundTracking();
    window.addEventListener('driver_foreground_location_ready', startNativeBackgroundTracking);

    // Re-affirm native background tracking and refresh heartbeat on app resume / visibility return
    const handleAppResumeOrVisible = () => {
      if (isOnline && trackingActive) {
        startNativeBackgroundTracking();
        setDoc(doc(db, 'driver_locations', user.uid), {
          driverId: user.uid,
          driverName: resolvedDriverName,
          ...(user.email ? { driverEmail: user.email.toLowerCase() } : {}),
          ...(profile?.phone ? { driverPhone: profile.phone } : {}),
          ...(profile?.driverHqId ? {
            hqId: profile.driverHqId,
            hqName: profile.driverHqName || '',
            hqEmail: profile.driverHqEmail || '',
          } : {}),
          status: 'online',
          trackingActive: true,
          locationUpdatedAt: serverTimestamp(),
          lastUpdated: serverTimestamp()
        }, { merge: true }).catch(() => {});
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
  }, [user, isActualCourier, isOnline, trackingActive, profile]);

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

    const unsubscribe = onSnapshot(q, (snapshot) => {
      const restrictToCrave = isOwnerAccount236(user.email);
      const activeOffers = snapshot.docs
        .map(doc => ({ id: doc.id, ...doc.data() } as Order))
        .filter(
          o =>
            (o.status === 'preparing' || o.status === 'ready_for_collection') &&
            !o.isCollection &&
            o.orderType !== 'collection' &&
            (!restrictToCrave || isTheCraveRestaurant(o))
        );
      if (activeOffers.length > 0) {
        playOrderAlarm('NEW DELIVERY OFFER AVAILABLE!', '/driver', 'global-driver');
      } else {
        stopOrderAlarm('global-driver');
      }
    }, (err) => {
      console.warn('Global offer listener snapshot error:', err);
    });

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

    const unsubscribe = onSnapshot(qHq, (snapshot) => {
      const activeHqOffers = snapshot.docs
        .map(d => ({ id: d.id, ...d.data() } as Order))
        .filter(
          o =>
            (o.status === 'preparing' || o.status === 'ready_for_collection') &&
            !o.isCollection &&
            o.orderType !== 'collection'
        );
      if (activeHqOffers.length > 0) {
        playOrderAlarm('NEW HQ FLEET DELIVERY REQUEST!', '/driver-hq', 'global-driver-hq');
      } else {
        stopOrderAlarm('global-driver-hq');
      }
    }, (err) => {
      console.warn('Global HQ offer listener snapshot error:', err);
    });

    return () => {
      unsubscribe();
      stopOrderAlarm('global-driver-hq');
    };
  }, [user, isDriverHq, profile?.isDriverHq, profile?.driverHqId]);

  return null;
}
