import { useState, useEffect } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { db, useAuth, isSystemOwnerEmail } from '../firebase';
import { collection, query, where, onSnapshot, getDocs, doc, getDoc } from 'firebase/firestore';
import {
  playOrderAlarm,
  stopOrderAlarm,
  requestNotificationPermission,
  unlockOrderAlarmAudio,
  isOrderAlarmAudioBlocked,
} from '../lib/sound';
import { Order } from '../types';
import { Bell, Volume2 } from 'lucide-react';
import {
  OWNER_TEST_EMAIL,
  isOwnerAccount236,
  isTheCraveRestaurant,
  shouldOwner236RingForRestaurant,
} from '../utils/ownerScoping';

const ALARM_SOURCE_ID = 'global-restaurant';

export default function GlobalRestaurantListener() {
  const { user, profile } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const [restaurantIds, setRestaurantIds] = useState<string[]>([]);
  const [pendingOrders, setPendingOrders] = useState<Order[]>([]);
  const [audioBlocked, setAudioBlocked] = useState<boolean>(() => isOrderAlarmAudioBlocked());
  const [selectionVersion, setSelectionVersion] = useState(0);

  // Request system notification permission on mount
  useEffect(() => {
    requestNotificationPermission();
  }, []);

  // Track audio block state & RestaurantPortal restaurant switches
  useEffect(() => {
    const handleAlarmState = (e: any) => {
      setAudioBlocked(Boolean(e?.detail?.audioBlocked));
    };
    const handleRestaurantSelected = () => {
      setSelectionVersion((v) => v + 1);
    };
    window.addEventListener('crave_alarm_state_changed', handleAlarmState);
    window.addEventListener('crave_restaurant_selected', handleRestaurantSelected);
    window.addEventListener('storage', handleRestaurantSelected);
    return () => {
      window.removeEventListener('crave_alarm_state_changed', handleAlarmState);
      window.removeEventListener('crave_restaurant_selected', handleRestaurantSelected);
      window.removeEventListener('storage', handleRestaurantSelected);
    };
  }, []);

  // Fetch restaurant IDs associated with this logged-in account
  useEffect(() => {
    if (!user || !user.email) {
      setRestaurantIds([]);
      return;
    }

    // For owner test account 236lack@gmail.com:
    // ONLY monitor "The Crave" test restaurant OR restaurants not yet assigned to any other email.
    if (isOwnerAccount236(user.email)) {
      let isMounted = true;
      let latestRestaurants: any[] = [];
      let latestAuthUsers: Array<{ id: string; data: any }> = [];
      let latestAssignedUsers: any[] = [];
      let hasRestaurants = false;
      let hasAuthUsers = false;
      let hasUsers = false;

      const recomputeOwnerAllowedIds = () => {
        if (!isMounted || !hasRestaurants || !hasAuthUsers || !hasUsers) return;

        const otherAssignedIds = new Set<string>();
        for (const item of latestAuthUsers) {
          const rid = typeof item.data?.restaurantId === 'string' ? item.data.restaurantId.trim() : '';
          const em = String(item.data?.email || item.id || '').trim().toLowerCase();
          if (rid && em && em !== OWNER_TEST_EMAIL) {
            otherAssignedIds.add(rid);
          }
        }
        for (const u of latestAssignedUsers) {
          const rid = typeof u?.restaurantId === 'string' ? u.restaurantId.trim() : '';
          const em = String(u?.email || '').trim().toLowerCase();
          if (rid && em && em !== OWNER_TEST_EMAIL) {
            otherAssignedIds.add(rid);
          }
        }

        const allowedIds = new Set<string>(['the-crave']);
        for (const rest of latestRestaurants) {
          if (shouldOwner236RingForRestaurant(rest, otherAssignedIds)) {
            if (rest.id) allowedIds.add(rest.id);
          }
        }

        setRestaurantIds(Array.from(allowedIds));
      };

      const unsubRestaurants = onSnapshot(
        collection(db, 'restaurants'),
        (snap) => {
          latestRestaurants = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
          hasRestaurants = true;
          recomputeOwnerAllowedIds();
        },
        (err) => {
          console.warn('GlobalRestaurantListener restaurants error:', err);
          hasRestaurants = true;
          recomputeOwnerAllowedIds();
        }
      );

      const unsubAuthUsers = onSnapshot(
        collection(db, 'authorized_users'),
        (snap) => {
          latestAuthUsers = snap.docs.map((d) => ({ id: d.id, data: d.data() }));
          hasAuthUsers = true;
          recomputeOwnerAllowedIds();
        },
        (err) => {
          console.warn('GlobalRestaurantListener authorized_users error:', err);
          hasAuthUsers = true;
          recomputeOwnerAllowedIds();
        }
      );

      const unsubUsers = onSnapshot(
        query(collection(db, 'users'), where('restaurantId', '!=', '')),
        (snap) => {
          latestAssignedUsers = snap.docs.map((d) => d.data());
          hasUsers = true;
          recomputeOwnerAllowedIds();
        },
        (err) => {
          console.warn('GlobalRestaurantListener users error:', err);
          hasUsers = true;
          recomputeOwnerAllowedIds();
        }
      );

      return () => {
        isMounted = false;
        unsubRestaurants();
        unsubAuthUsers();
        unsubUsers();
      };
    }

    const isOwnerOrAdminRole =
      isSystemOwnerEmail(user?.email) ||
      profile?.role === 'owner' ||
      profile?.role === 'admin' ||
      profile?.role === 'admin_senior' ||
      profile?.role === 'admin_junior';

    let isMounted = true;

    const findRestaurantIds = async () => {
      try {
        const ids = new Set<string>();
        const emailVariants = Array.from(
          new Set([user.email!, user.email!.trim(), user.email!.trim().toLowerCase()])
        );

        if (profile?.restaurantId) {
          ids.add(profile.restaurantId);
        }

        // Include actively selected restaurant from RestaurantPortal if saved
        try {
          for (const em of emailVariants) {
            const savedSelected = localStorage.getItem(`crave_selected_restaurant_${em}`);
            if (savedSelected) ids.add(savedSelected);
          }
        } catch {}

        // 1. Query authorized_users (by doc ID and email query)
        for (const em of emailVariants) {
          try {
            const directDoc = await getDoc(doc(db, 'authorized_users', em));
            if (directDoc.exists()) {
              const data = directDoc.data();
              if (data?.restaurantId) ids.add(data.restaurantId);
            }
          } catch {}
          try {
            const authQ = query(collection(db, 'authorized_users'), where('email', '==', em));
            const authSnap = await getDocs(authQ);
            authSnap.docs.forEach((docSnap) => {
              const data = docSnap.data();
              if (data?.restaurantId) ids.add(data.restaurantId);
            });
          } catch {}
        }

        // 2. Query restaurants directly assigned to this user's email
        const fields = isOwnerOrAdminRole
          ? ['ownerEmail', 'assignedEmail', 'email']
          : ['ownerEmail', 'assignedEmail', 'email', 'createdBy'];
        for (const f of fields) {
          for (const em of emailVariants) {
            try {
              const rq = query(collection(db, 'restaurants'), where(f, '==', em));
              const rSnap = await getDocs(rq);
              rSnap.docs.forEach((d) => ids.add(d.id));
            } catch {}
          }
        }

        // 2b. Include franchise child outlets
        for (const baseId of Array.from(ids)) {
          try {
            const fq = query(collection(db, 'restaurants'), where('franchiseId', '==', baseId));
            const fSnap = await getDocs(fq);
            fSnap.docs.forEach((d) => ids.add(d.id));
          } catch {}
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
  }, [user, profile?.restaurantId, profile?.role, selectionVersion]);

  // Global background listener for incoming unresponded restaurant orders across ALL pages
  useEffect(() => {
    if (!user || restaurantIds.length === 0) {
      setPendingOrders([]);
      stopOrderAlarm(ALARM_SOURCE_ID);
      return;
    }

    const restaurantIdSet = new Set(restaurantIds);
    const isRestrictedOwner = isOwnerAccount236(user.email);

    // Single-field `in` query requires no composite index and avoids Firestore double-`in` limitations
    const q = query(
      collection(db, 'orders'),
      where('status', 'in', ['pending', 'paid'])
    );

    const unsub = onSnapshot(
      q,
      (snapshot) => {
        const incomingList = snapshot.docs
          .map((docSnap) => ({ id: docSnap.id, ...docSnap.data() } as Order))
          .filter((o) =>
            Boolean(
              (o.restaurantId && restaurantIdSet.has(o.restaurantId)) ||
              (isRestrictedOwner && isTheCraveRestaurant(o))
            )
          );

        setPendingOrders(incomingList);

        if (incomingList.length > 0) {
          playOrderAlarm("NEW INCOMING RESTAURANT ORDER!", "/restaurant", ALARM_SOURCE_ID);
        } else {
          stopOrderAlarm(ALARM_SOURCE_ID);
        }
      },
      (err) => {
        console.warn('Global restaurant listener snapshot error:', err);
      }
    );

    return () => {
      unsub();
      stopOrderAlarm(ALARM_SOURCE_ID);
    };
  }, [user, restaurantIds]);

  const isOnRestaurantPortal = location.pathname.startsWith('/restaurant');
  if (pendingOrders.length === 0 || (isOnRestaurantPortal && !audioBlocked)) {
    return null;
  }

  return (
    <div className="fixed bottom-4 left-4 right-4 sm:left-auto sm:right-6 sm:max-w-sm z-[9990]">
      <div className="bg-stone-950 border-2 border-[#f58220] text-white rounded-2xl p-4 shadow-2xl shadow-black/60 flex items-center justify-between gap-3 animate-pulse">
        <button
          type="button"
          onClick={() => {
            void unlockOrderAlarmAudio();
            if (!isOnRestaurantPortal) {
              navigate('/restaurant');
            }
          }}
          className="flex items-center gap-3 text-left flex-1 min-w-0 cursor-pointer"
        >
          <div className="w-10 h-10 rounded-xl bg-[#f58220] text-white flex items-center justify-center shrink-0">
            {audioBlocked ? <Volume2 size={20} /> : <Bell size={20} />}
          </div>
          <div className="min-w-0">
            <p className="text-xs font-black uppercase tracking-wider text-[#f58220] truncate">
              {pendingOrders.length} Incoming Restaurant Order{pendingOrders.length === 1 ? '' : 's'}!
            </p>
            <p className="text-[11px] font-semibold text-white/80 truncate">
              {audioBlocked
                ? 'Tap here to enable ringing sound & view order'
                : 'Tap to open Restaurant Portal'}
            </p>
          </div>
        </button>
      </div>
    </div>
  );
}
