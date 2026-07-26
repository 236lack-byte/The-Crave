import { useState, useEffect } from 'react';
import { db, useAuth } from '../firebase';
import { collection, query, where, onSnapshot, getDocs } from 'firebase/firestore';
import { playOrderAlarm, stopOrderAlarm, requestNotificationPermission } from '../lib/sound';
import { Order } from '../types';

export default function GlobalRestaurantListener() {
  const { user } = useAuth();
  const [restaurantIds, setRestaurantIds] = useState<string[]>([]);

  // Request system notification permission on mount
  useEffect(() => {
    requestNotificationPermission();
  }, []);

  // Fetch restaurant IDs associated with this logged-in account
  useEffect(() => {
    if (!user || !user.email) {
      setRestaurantIds([]);
      return;
    }

    let isMounted = true;

    const findRestaurantIds = async () => {
      try {
        const ids = new Set<string>();

        // 1. Query authorized_users
        try {
          const authQ = query(collection(db, 'authorized_users'), where('email', '==', user.email!));
          const authSnap = await getDocs(authQ);
          authSnap.docs.forEach(doc => {
            const data = doc.data();
            if (data.restaurantId) ids.add(data.restaurantId);
          });
        } catch (e) {
          // ignore error if collection doesn't exist
        }

        // 2. Query restaurants by email fields or ownerId
        const fields = ['ownerEmail', 'assignedEmail', 'email', 'createdBy'];
        for (const f of fields) {
          try {
            const rq = query(collection(db, 'restaurants'), where(f, '==', user.email!));
            const rSnap = await getDocs(rq);
            rSnap.docs.forEach(d => ids.add(d.id));
          } catch (e) {
            // ignore
          }
        }

        // 3. Admin / Senior Admin override (236lack@gmail.com)
        if (user.email === '236lack@gmail.com') {
          try {
            const allSnap = await getDocs(collection(db, 'restaurants'));
            allSnap.docs.forEach(d => ids.add(d.id));
          } catch (e) {
            // ignore
          }
        }

        if (isMounted) {
          setRestaurantIds(Array.from(ids));
        }
      } catch (err) {
        console.warn("GlobalRestaurantListener findRestaurantIds error:", err);
      }
    };

    findRestaurantIds();

    return () => {
      isMounted = false;
    };
  }, [user]);

  // Global background listener for incoming unresponded restaurant orders
  useEffect(() => {
    if (!user || restaurantIds.length === 0) {
      stopOrderAlarm();
      return;
    }

    const unsubs: (() => void)[] = [];
    const pendingOrdersMap = new Map<string, Order[]>();

    const checkAlarm = () => {
      let totalPending = 0;
      pendingOrdersMap.forEach(list => {
        totalPending += list.length;
      });

      if (totalPending > 0) {
        playOrderAlarm("NEW INCOMING RESTAURANT ORDER!");
      } else {
        stopOrderAlarm();
      }
    };

    // Firebase `in` queries support up to 30 items
    const chunks: string[][] = [];
    for (let i = 0; i < restaurantIds.length; i += 10) {
      chunks.push(restaurantIds.slice(i, i + 10));
    }

    chunks.forEach((chunk, chunkIdx) => {
      const q = query(
        collection(db, 'orders'),
        where('restaurantId', 'in', chunk),
        where('status', 'in', ['pending', 'paid'])
      );

      const unsub = onSnapshot(q, (snapshot) => {
        const incomingList = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as Order));
        pendingOrdersMap.set(`chunk_${chunkIdx}`, incomingList);
        checkAlarm();
      }, (err) => {
        console.warn('Global restaurant listener snapshot error:', err);
      });

      unsubs.push(unsub);
    });

    return () => {
      unsubs.forEach(u => u());
      stopOrderAlarm();
    };
  }, [user, restaurantIds]);

  return null;
}
