import { useState, useEffect } from 'react';
import { db, useAuth } from '../firebase';
import { collection, query, where, onSnapshot, doc, setDoc, serverTimestamp } from 'firebase/firestore';
import { playOrderAlarm, stopOrderAlarm } from '../lib/sound';
import { Order } from '../types';

export default function GlobalDriverListener() {
  const { user, isDriver } = useAuth();
  
  const [isOnline, setIsOnline] = useState<boolean>(() => {
    return localStorage.getItem('driver_is_online') === 'true';
  });

  const [trackingActive, setTrackingActive] = useState<boolean>(() => {
    return localStorage.getItem('driver_tracking_active') === 'true';
  });

  // Listen for online status toggles from DriverPortal or other components
  useEffect(() => {
    const handleSync = () => {
      const onlineSaved = localStorage.getItem('driver_is_online') === 'true';
      const trackingSaved = localStorage.getItem('driver_tracking_active') === 'true';
      setIsOnline(onlineSaved);
      setTrackingActive(trackingSaved);
    };

    window.addEventListener('driver_online_changed', handleSync);
    window.addEventListener('storage', handleSync);

    return () => {
      window.removeEventListener('driver_online_changed', handleSync);
      window.removeEventListener('storage', handleSync);
    };
  }, []);

  // Sync driver status and heartbeat in Firestore when online
  useEffect(() => {
    if (!user || !isDriver) return;

    const updateStatusInDb = async (status: 'online' | 'offline') => {
      try {
        await setDoc(doc(db, 'driver_locations', user.uid), {
          driverId: user.uid,
          driverName: user.displayName || 'Driver',
          status: status,
          lastUpdated: serverTimestamp()
        }, { merge: true });
      } catch (err) {
        console.error('Global driver status sync error:', err);
      }
    };

    if (isOnline) {
      updateStatusInDb('online');
      // Heartbeat every 90 seconds to ensure the driver stays online continuously
      const heartbeat = setInterval(() => {
        updateStatusInDb('online');
      }, 90000);

      return () => {
        clearInterval(heartbeat);
      };
    } else {
      updateStatusInDb('offline');
    }
  }, [user, isDriver, isOnline]);

  // Background Geolocation Tracking when online
  useEffect(() => {
    if (!user || !isDriver || !isOnline) return;

    let watchId: number | null = null;
    let lastUpdate = 0;
    const UPDATE_INTERVAL = 5000;

    if (navigator.geolocation) {
      watchId = navigator.geolocation.watchPosition(
        async (pos) => {
          const { latitude, longitude, heading, speed } = pos.coords;
          const now = Date.now();
          if (trackingActive && now - lastUpdate >= UPDATE_INTERVAL) {
            try {
              await setDoc(doc(db, 'driver_locations', user.uid), {
                driverId: user.uid,
                driverName: user.displayName || 'Driver',
                lat: latitude,
                lng: longitude,
                heading: heading || 0,
                speed: speed || 0,
                status: 'online',
                lastUpdated: serverTimestamp()
              }, { merge: true });
              lastUpdate = now;
            } catch (err) {
              console.error('Error broadcasting background location:', err);
            }
          }
        },
        (err) => {
          console.warn('Background geolocation watch error:', err);
        },
        { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 }
      );
    }

    return () => {
      if (watchId !== null) {
        navigator.geolocation.clearWatch(watchId);
      }
    };
  }, [user, isDriver, isOnline, trackingActive]);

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
