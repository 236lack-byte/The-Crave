import React, { useState, useEffect, useRef } from 'react';
import { useAuth, handleFirestoreError, OperationType } from '../firebase';
import { db } from '../firebase';
import { collection, query, where, onSnapshot, orderBy, doc, updateDoc, getDoc, getDocs, addDoc } from 'firebase/firestore';
import { dispatchOrderMessagePush } from '../services/pushNotificationService';
import { appToast } from '../context/DialogContext';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { 
  ShoppingBag, 
  Clock, 
  MapPin, 
  CheckCircle, 
  ChevronRight, 
  ChevronDown,
  ChevronUp,
  Loader2, 
  ArrowLeft, 
  Truck, 
  Utensils, 
  PackageCheck,
  Building,
  Shield,
  Lock,
  Key,
  Star,
  MessageSquare,
  AlertCircle,
  Store,
  Send,
  CloudRain,
  TriangleAlert,
  CreditCard,
  RotateCcw,
  Check,
  Navigation
} from 'lucide-react';
import { cn, getDistance, formatCurrency } from '../lib/utils';
import { getEmergencyCopy } from '../utils/emergency';
import { Order, OrderMessage, OrderStatus, Restaurant, DuplicatePaymentAlert } from '../types';
import { motion, AnimatePresence } from 'motion/react';
import { MapContainer, TileLayer, Marker, Popup, Polyline, useMap } from 'react-leaflet';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { getMapTileConfig, DEFAULT_OPERATIONAL_LOCATION, isValidCoordinates } from '../utils/mapConfig';
import { calculateOrderServiceFee } from '../utils/restaurantUtils';
import SmoothDriverMarker from './SmoothDriverMarker';

const createCustomerDestIcon = () =>
  L.divIcon({
    className: 'custom-div-icon',
    html: `<div style="background:#ef4444;color:#fff;width:32px;height:32px;border-radius:9999px;border:3px solid #fff;box-shadow:0 4px 12px rgba(0,0,0,0.45);display:flex;align-items:center;justify-content:center;font-weight:900;font-size:13px;">H</div>`,
    iconSize: [32, 32],
    iconAnchor: [16, 16]
  });

const createRestaurantPinIcon = () =>
  L.divIcon({
    className: 'custom-div-icon',
    html: `<div style="background:#005f73;color:#fff;width:28px;height:28px;border-radius:8px;border:2px solid #fff;box-shadow:0 4px 10px rgba(0,0,0,0.4);display:flex;align-items:center;justify-content:center;font-weight:900;font-size:11px;">R</div>`,
    iconSize: [28, 28],
    iconAnchor: [14, 14]
  });

const createCourierVehicleIcon = (heading = 0, vehicleType = 'motorcycle') => {
  const emoji =
    vehicleType === 'car'
      ? '🚗'
      : vehicleType === 'bicycle'
        ? '🚲'
        : '🛵';
  return L.divIcon({
    className: 'custom-div-icon',
    html: `<div style="position:relative;width:42px;height:42px;display:flex;align-items:center;justify-content:center;">
      <div style="position:absolute;inset:0;border-radius:9999px;background:rgba(16,185,129,0.22);border:2px solid rgba(16,185,129,0.75);"></div>
      <div style="background:#10b981;color:#fff;width:34px;height:34px;border-radius:9999px;border:2.5px solid #fff;box-shadow:0 4px 14px rgba(0,0,0,0.5);display:flex;align-items:center;justify-content:center;font-size:16px;transform:rotate(${Math.round(heading)}deg);transition:transform 0.35s ease;">${emoji}</div>
    </div>`,
    iconSize: [42, 42],
    iconAnchor: [21, 21]
  });
};

function FitTrackingBounds({
  points,
  fitKey,
  recenterVersion
}: {
  points: [number, number][];
  fitKey: string;
  recenterVersion: number;
}) {
  const map = useMap();
  const lastAppliedRef = useRef<string>('');

  useEffect(() => {
    const timer = setTimeout(() => {
      map.invalidateSize();
    }, 150);
    return () => clearTimeout(timer);
  }, [map, fitKey]);

  useEffect(() => {
    const currentSignature = `${fitKey}:${recenterVersion}`;
    if (lastAppliedRef.current === currentSignature) return;
    if (points.length === 0) return;

    lastAppliedRef.current = currentSignature;
    if (points.length >= 2) {
      const bounds = L.latLngBounds(points);
      map.fitBounds(bounds, { padding: [50, 50], maxZoom: 16 });
    } else if (points.length === 1) {
      map.setView(points[0], 15);
    }
    setTimeout(() => map.invalidateSize(), 150);
  }, [points, fitKey, recenterVersion, map]);

  return null;
}

interface DriverLocation {
  driverId: string;
  driverName: string;
  driverEmail?: string;
  inHouseDriverId?: string;
  vehicleType?: string;
  lat: number;
  lng: number;
  heading: number;
  speed: number;
  status: 'online' | 'offline';
  locationUpdatedAt?: any;
  locationUpdatedIso?: string;
  lastUpdated: any;
}

export default function TrackOrder() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const { orderId: paramOrderId } = useParams<{ orderId?: string }>();
  const [searchParams] = useSearchParams();
  const queryOrderId = searchParams.get('orderId') || searchParams.get('id');
  const targetOrderId = paramOrderId || queryOrderId;

  const [orders, setOrders] = useState<Order[]>([]);
  const [driverLocations, setDriverLocations] = useState<DriverLocation[]>([]);
  const [trackedRestaurant, setTrackedRestaurant] = useState<Restaurant | null>(null);
  const [loading, setLoading] = useState(true);
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(targetOrderId || null);

  useEffect(() => {
    if (targetOrderId) {
      setSelectedOrderId(targetOrderId);
    }
  }, [targetOrderId]);
  const [isCompressed, setIsCompressed] = useState(false);
  const [isMounted, setIsMounted] = useState(false);
  const [wakeLockStatus, setWakeLockStatus] = useState<'active' | 'inactive' | 'unsupported' | 'restricted'>('inactive');
  const [wakeLockSentinel, setWakeLockSentinel] = useState<any>(null);

  // Rating state
  const [selectedRating, setSelectedRating] = useState<number>(5);
  const [ratingHover, setRatingHover] = useState<number>(0);
  const [ratingComment, setRatingComment] = useState<string>('');
  const [submittingRating, setSubmittingRating] = useState<boolean>(false);

  // Special instructions / allergy editing state
  const [editingNotes, setEditingNotes] = useState(false);
  const [notesText, setNotesText] = useState('');
  const [savingNotes, setSavingNotes] = useState(false);

  // Order messaging state (reply button ONLY unlocked when restaurant messages first)
  const openChatRequested = searchParams.get('openChat') === '1';
  const [orderMessages, setOrderMessages] = useState<OrderMessage[]>([]);
  const [isReplyComposerOpen, setIsReplyComposerOpen] = useState<boolean>(openChatRequested);
  const [replyText, setReplyText] = useState('');
  const [sendingReply, setSendingReply] = useState(false);
  const [replyFeedback, setReplyFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);

  // Duplicate / extra Paystack payment alerts for customer decision
  const [duplicateAlerts, setDuplicateAlerts] = useState<DuplicatePaymentAlert[]>([]);
  const [submittingDupAlertId, setSubmittingDupAlertId] = useState<string | null>(null);
  const [dupDecisionError, setDupDecisionError] = useState<string | null>(null);
  const scannedDuplicateOrderIdsRef = useRef<Set<string>>(new Set());
  const [recenterVersion, setRecenterVersion] = useState(0);
  const [freshnessTick, setFreshnessTick] = useState(0);

  useEffect(() => {
    if (openChatRequested) {
      setIsReplyComposerOpen(true);
    }
  }, [openChatRequested, targetOrderId]);

  const handleRateOrder = async (orderId: string, restaurantId?: string, ratingValue?: number, comment?: string) => {
    if (!ratingValue || ratingValue < 1 || ratingValue > 5) return;
    setSubmittingRating(true);
    try {
      const orderRef = doc(db, 'orders', orderId);
      await updateDoc(orderRef, {
        rating: ratingValue,
        ratingComment: (comment || '').trim(),
        ratedAt: new Date().toISOString()
      });

      if (restaurantId) {
        const restRef = doc(db, 'restaurants', restaurantId);
        let computedCount = 0;
        let computedTotal = 0;

        try {
          const restOrdersSnap = await getDocs(
            query(collection(db, 'orders'), where('restaurantId', '==', restaurantId))
          );
          const ratedMap = new Map<string, number>();
          restOrdersSnap.docs.forEach((orderDoc) => {
            const val = Number(orderDoc.data()?.rating);
            if (!isNaN(val) && val >= 1 && val <= 5) {
              ratedMap.set(orderDoc.id, val);
            }
          });
          // Ensure the newly submitted rating is represented accurately without double-counting
          ratedMap.set(orderId, ratingValue);
          computedCount = ratedMap.size;
          ratedMap.forEach((val) => {
            computedTotal += val;
          });
        } catch (aggErr) {
          console.warn('Could not re-aggregate all order ratings, using incremental sum:', aggErr);
          const restSnap = await getDoc(restRef);
          if (restSnap.exists()) {
            const rData = restSnap.data();
            const currentCount = Number(rData.ratingCount || 0);
            const currentTotal = currentCount > 0
              ? (typeof rData.totalRatings === 'number' && rData.totalRatings > 0
                  ? rData.totalRatings
                  : (Number(rData.rating || 0) * currentCount))
              : 0;
            computedCount = currentCount + 1;
            computedTotal = currentTotal + ratingValue;
          } else {
            computedCount = 1;
            computedTotal = ratingValue;
          }
        }

        if (computedCount > 0) {
          const newAvg = Math.round((computedTotal / computedCount) * 10) / 10;
          await updateDoc(restRef, {
            rating: newAvg,
            ratingCount: computedCount,
            totalRatings: computedTotal
          });
        }
      }
    } catch (err) {
      console.error("Error submitting rating:", err);
      appToast("Could not submit rating. Please try again.");
    } finally {
      setSubmittingRating(false);
    }
  };

  // Determine if there is an active tracking session (orders that are not delivered/cancelled)
  const activeOrdersList = orders.filter(o => o.status !== 'delivered' && o.status !== 'cancelled');
  const hasActiveSession = activeOrdersList.length > 0;

  const requestWakeLock = async () => {
    if (!('wakeLock' in navigator)) {
      setWakeLockStatus('unsupported');
      return;
    }
    try {
      // Release any existing wake lock first
      if (wakeLockSentinel) {
        try {
          await wakeLockSentinel.release();
        } catch (e) {
          console.error('Error releasing old wake lock:', e);
        }
      }
      const sentinel = await (navigator as any).wakeLock.request('screen');
      setWakeLockSentinel(sentinel);
      setWakeLockStatus('active');
      console.log('Order Tracker Wake Lock acquired successfully');

      sentinel.addEventListener('release', () => {
        setWakeLockStatus('inactive');
        setWakeLockSentinel(null);
        console.log('Order Tracker Wake Lock released by system');
      });
    } catch (err: any) {
      console.warn('Order Tracker Wake Lock request failed:', err);
      if (err.name === 'NotAllowedError' || err.name === 'SecurityError' || err.message?.toLowerCase().includes('disallowed') || err.message?.toLowerCase().includes('policy')) {
        setWakeLockStatus('restricted');
      } else {
        setWakeLockStatus('inactive');
      }
    }
  };

  const releaseWakeLock = async () => {
    if (wakeLockSentinel) {
      try {
        await wakeLockSentinel.release();
      } catch (err) {
        console.error('Error releasing wake lock:', err);
      }
      setWakeLockSentinel(null);
    }
    setWakeLockStatus('inactive');
  };

  useEffect(() => {
    setIsMounted(true);
  }, []);

  // Effect to request or release wake lock depending on whether we have active orders
  useEffect(() => {
    if (isMounted && hasActiveSession) {
      requestWakeLock();
    } else if (isMounted && !hasActiveSession) {
      releaseWakeLock();
    }

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible' && hasActiveSession) {
        requestWakeLock();
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      if (wakeLockSentinel) {
        wakeLockSentinel.release().catch((e: any) => console.error('Clean release error:', e));
      }
    };
  }, [hasActiveSession, isMounted]);

  const formatSafely = (dateVal: any, isTime = false) => {
    try {
      if (!dateVal) return 'Pending...';
      let dateObj: Date;
      if (typeof dateVal.toDate === 'function') {
        dateObj = dateVal.toDate();
      } else if (typeof dateVal === 'object' && dateVal.seconds !== undefined) {
        dateObj = new Date(dateVal.seconds * 1000);
      } else {
        dateObj = new Date(dateVal);
      }
      
      if (isNaN(dateObj.getTime())) {
        return 'Pending...';
      }
      
      if (isTime) {
        return dateObj.toLocaleTimeString('en-ZA', { timeStyle: 'short' });
      }
      return dateObj.toLocaleDateString('en-ZA', { dateStyle: 'long' });
    } catch (e) {
      console.error("Error formatting date:", e);
      return 'Pending...';
    }
  };

  // Listen for customer's orders
  useEffect(() => {
    if (!user) return;

    const q = query(
      collection(db, 'orders'),
      where('customerId', '==', user.uid)
    );

    const unsubscribe = onSnapshot(q, 
      (snapshot) => {
        const orderList = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as Order));
        
        // Sort orders client side by createdAt (newest first) to avoid composite index requirements
        orderList.sort((a, b) => {
          const getMs = (val: any) => {
            if (!val) return 0;
            if (typeof val.toDate === 'function') return val.toDate().getTime();
            if (typeof val === 'object' && val.seconds !== undefined) return val.seconds * 1000;
            const ms = new Date(val).getTime();
            return isNaN(ms) ? 0 : ms;
          };
          return getMs(b.createdAt) - getMs(a.createdAt);
        });

        setOrders(orderList);
        
        // Auto-select requested targetOrderId or the first active order
        if (orderList.length > 0) {
          setSelectedOrderId(prev => {
            if (targetOrderId && orderList.some(o => o.id === targetOrderId)) {
              return targetOrderId;
            }
            if (prev && orderList.some(o => o.id === prev)) {
              return prev;
            }
            const firstActive = orderList.find(o => o.status !== 'delivered' && o.status !== 'cancelled');
            return firstActive ? firstActive.id : orderList[0].id;
          });
        }
        setLoading(false);
      },
      (error) => {
        console.error('Error fetching tracking orders:', error);
        setLoading(false);
      }
    );

    return () => unsubscribe();
  }, [user]);

  // Listen live to driver_locations for all drivers (platform fleet + in-house) so assigned out_for_delivery couriers update smoothly
  useEffect(() => {
    const unsubscribe = onSnapshot(
      collection(db, 'driver_locations'),
      (snapshot) => {
        const locs = snapshot.docs
          .map((d) => ({ ...(d.data() as DriverLocation), driverId: d.data().driverId || d.id }))
          .filter((d) => isValidCoordinates(d.lat, d.lng));
        setDriverLocations(locs);
      },
      (error) => console.error('Error listening to driver locations:', error)
    );
    return () => unsubscribe();
  }, []);

  const activeOrder = orders.find(o => o.id === selectedOrderId);
  const pastOrdersList = orders.filter(o => o.status === 'delivered' || o.status === 'cancelled');

  // Listen live to the active order's restaurant so bad weather delay warnings reach existing orders immediately
  useEffect(() => {
    if (!activeOrder?.restaurantId) {
      setTrackedRestaurant(null);
      return;
    }

    const unsubRest = onSnapshot(
      doc(db, 'restaurants', activeOrder.restaurantId),
      (snap) => {
        if (snap.exists()) {
          setTrackedRestaurant({ id: snap.id, ...snap.data() } as Restaurant);
        } else {
          setTrackedRestaurant(null);
        }
      },
      (err) => {
        console.warn('Could not listen to restaurant weather status:', err);
      }
    );

    return () => unsubRest();
  }, [activeOrder?.restaurantId]);

  // Listen to duplicate_payment_alerts for this customer
  useEffect(() => {
    if (!user?.uid) {
      setDuplicateAlerts([]);
      return;
    }

    const qDup = query(
      collection(db, 'duplicate_payment_alerts'),
      where('customerId', '==', user.uid)
    );

    const unsubscribe = onSnapshot(
      qDup,
      (snapshot) => {
        const list = snapshot.docs.map(d => ({ id: d.id, ...d.data() } as DuplicatePaymentAlert));
        list.sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime());
        setDuplicateAlerts(list);
      },
      (err) => {
        console.warn('Could not listen to duplicate_payment_alerts:', err);
      }
    );

    return () => unsubscribe();
  }, [user?.uid]);

  // Trigger server scan once per online order viewed so multi-charge Paystack attempts are surfaced immediately
  useEffect(() => {
    if (!user || !activeOrder?.id) return;
    if (activeOrder.paymentMethod !== 'online' || !activeOrder.paystackReference) return;
    if (activeOrder.status === 'cancelled') return;
    if (scannedDuplicateOrderIdsRef.current.has(activeOrder.id)) return;

    scannedDuplicateOrderIdsRef.current.add(activeOrder.id);
    let cancelled = false;

    (async () => {
      try {
        const idToken = await user.getIdToken();
        if (!idToken || cancelled) return;
        await fetch('/api/paystack/check-duplicates', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${idToken}`
          },
          body: JSON.stringify({ orderId: activeOrder.id })
        });
      } catch (err) {
        console.warn('Duplicate Paystack scan skipped:', err);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [user, activeOrder?.id, activeOrder?.paymentMethod, activeOrder?.paystackReference, activeOrder?.status]);

  const handleDuplicatePaymentDecision = async (
    alertId: string,
    decision: 'refund_requested' | 'intentional'
  ) => {
    if (!user || submittingDupAlertId) return;
    setSubmittingDupAlertId(alertId);
    setDupDecisionError(null);
    try {
      const idToken = await user.getIdToken();
      if (!idToken) {
        throw new Error('Please sign in again to confirm.');
      }
      const res = await fetch('/api/paystack/duplicate-decision', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`
        },
        body: JSON.stringify({ alertId, decision })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data.status !== 'ok') {
        throw new Error(data.message || 'Could not record your response.');
      }
    } catch (err: any) {
      setDupDecisionError(err?.message || 'Could not submit your response. Please try again.');
    } finally {
      setSubmittingDupAlertId(null);
    }
  };

  // Listen to restaurant <-> customer messages for the selected activeOrder
  useEffect(() => {
    if (!activeOrder?.id) {
      setOrderMessages([]);
      return;
    }

    const qMsgs = query(
      collection(db, 'orders', activeOrder.id, 'messages'),
      orderBy('createdAt', 'asc')
    );

    const unsubscribe = onSnapshot(
      qMsgs,
      (snapshot) => {
        const msgs = snapshot.docs.map(d => ({ id: d.id, ...d.data() } as OrderMessage));
        setOrderMessages(msgs);
        setTimeout(() => {
          messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
        }, 80);
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, `orders/${activeOrder.id}/messages`);
      }
    );

    return () => unsubscribe();
  }, [activeOrder?.id]);

  // Reset composer UI when switching orders unless deep-linked
  useEffect(() => {
    setReplyFeedback(null);
    setReplyText('');
    setIsReplyComposerOpen(openChatRequested);
  }, [activeOrder?.id, openChatRequested]);

  // Strict rule: Customer ONLY gets a Reply button if the restaurant has sent at least one message on this order
  const canCustomerReply = Boolean(
    activeOrder?.hasRestaurantMessage ||
    orderMessages.some(m => m.senderRole === 'restaurant')
  );

  // Clear unread count once customer opens/views the restaurant message section
  useEffect(() => {
    if (!activeOrder?.id || !canCustomerReply) return;
    if ((activeOrder.unreadForCustomerCount || 0) > 0 && isReplyComposerOpen) {
      updateDoc(doc(db, 'orders', activeOrder.id), {
        unreadForCustomerCount: 0
      }).catch((err) => console.warn('Could not clear unreadForCustomerCount:', err));
    }
  }, [activeOrder?.id, canCustomerReply, activeOrder?.unreadForCustomerCount, isReplyComposerOpen]);

  const handleSendCustomerReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeOrder || !canCustomerReply || sendingReply) return;
    const trimmed = replyText.trim();
    if (!trimmed) return;

    setSendingReply(true);
    setReplyFeedback(null);
    const nowIso = new Date().toISOString();
    const senderName = activeOrder.customerName || user?.displayName || 'Customer';

    try {
      await addDoc(collection(db, 'orders', activeOrder.id, 'messages'), {
        orderId: activeOrder.id,
        restaurantId: activeOrder.restaurantId || '',
        customerId: activeOrder.customerId || user?.uid || '',
        senderRole: 'customer',
        senderUid: user?.uid || '',
        senderName,
        senderEmail: user?.email || activeOrder.customerEmail || '',
        text: trimmed,
        createdAt: nowIso
      });

      await updateDoc(doc(db, 'orders', activeOrder.id), {
        customerReplyCount: (activeOrder.customerReplyCount || 0) + 1,
        lastOrderMessageText: trimmed,
        lastOrderMessageSender: 'customer',
        lastOrderMessageSenderName: senderName,
        lastOrderMessageAt: nowIso,
        unreadForRestaurantCount: (activeOrder.unreadForRestaurantCount || 0) + 1,
        unreadForCustomerCount: 0
      });

      setReplyText('');
      await dispatchOrderMessagePush({
        orderId: activeOrder.id,
        text: trimmed,
        senderRole: 'customer'
      });
      setReplyFeedback({
        type: 'success',
        text: 'Reply sent to the restaurant!'
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, `orders/${activeOrder.id}/messages`);
    } finally {
      setSendingReply(false);
    }
  };

  // Strict assigned driver lookup ONLY when order is actively out_for_delivery (no fallback to unrelated drivers)
  const isOutForDelivery = activeOrder?.status === 'out_for_delivery';

  const primaryDriver = (() => {
    if (!activeOrder || !isOutForDelivery) return null;
    const targetDriverId = activeOrder.driverId;
    const targetDriverEmail = activeOrder.driverEmail?.trim().toLowerCase();
    const targetDriverName = activeOrder.driverName?.trim().toLowerCase();

    return (
      driverLocations.find((d) => {
        if (targetDriverId && (d.driverId === targetDriverId || d.inHouseDriverId === targetDriverId)) {
          return true;
        }
        if (targetDriverEmail && d.driverEmail?.trim().toLowerCase() === targetDriverEmail) {
          return true;
        }
        if (targetDriverName && d.driverName?.trim().toLowerCase() === targetDriverName) {
          return true;
        }
        return false;
      }) || null
    );
  })();

  useEffect(() => {
    if (!isOutForDelivery) return;
    const timer = setInterval(() => {
      setFreshnessTick((t) => t + 1);
    }, 5000);
    return () => clearInterval(timer);
  }, [isOutForDelivery]);

  const isPickupActiveOrder = Boolean(
    activeOrder?.isCollection ||
    activeOrder?.orderType === 'collection' ||
    /\[(CUSTOMER PICK UP|IN-STORE COLLECTION)/i.test(String(activeOrder?.specialInstructions || ''))
  );

  const getStatusStep = (status: OrderStatus) => {
    switch (status) {
      case 'pending':
      case 'paid':
        return 1;
      case 'preparing':
        return 2;
      case 'ready_for_pickup':
      case 'ready_for_collection':
        return 3;
      case 'out_for_delivery':
        return 4;
      case 'delivered':
        return 5;
      default:
        return 0;
    }
  };

  const steps = isPickupActiveOrder
    ? [
        { title: 'Ordered', desc: 'Awaiting kitchen confirmation', icon: ShoppingBag, val: 1 },
        { title: 'Kitchen', desc: 'Preparing your meal', icon: Utensils, val: 2 },
        { title: 'Ready', desc: 'Ready for Pick Up', icon: PackageCheck, val: 3 },
        { title: 'Counter', desc: 'Waiting for you in-store', icon: Store, val: 4 },
        { title: 'Picked Up', desc: 'Collected & Enjoyed', icon: CheckCircle, val: 5 },
      ]
    : [
        { title: 'Ordered', desc: 'Awaiting preparation', icon: ShoppingBag, val: 1 },
        { title: 'Kitchen', desc: 'Preparing culinary magic', icon: Utensils, val: 2 },
        { title: 'Ready', desc: 'Waiting for pickup', icon: PackageCheck, val: 3 },
        { title: 'Dispatch', desc: 'Out for delivery', icon: Truck, val: 4 },
        { title: 'Arrived', desc: 'Received & Enjoyed', icon: CheckCircle, val: 5 },
      ];

  const orderStep = activeOrder ? getStatusStep(activeOrder.status) : 0;

  if (loading) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center p-6 bg-[#0a0a0a] text-white">
        <Loader2 className="animate-spin text-primary" size={40} />
        <span className="text-xs font-bold uppercase tracking-wider text-white/40 mt-4 animate-pulse">Loading active tracks...</span>
      </div>
    );
  }

  return (
    <div className="relative min-h-screen text-white">
      {/* Background Layer */}
      <div className="fixed inset-0 z-0 bg-[#0a0a0a] pointer-events-none">
        <div 
          className="absolute inset-0 bg-cover bg-center bg-no-repeat opacity-25"
          style={{ backgroundImage: `url('https://images.unsplash.com/photo-1555396273-367ea4eb4db5?auto=format&fit=crop&q=80&w=2074')` }}
        />
        <div className="absolute inset-0 bg-gradient-to-b from-black/75 via-stone-950/85 to-black/95" />
      </div>

      <div className="relative z-10 max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10 font-sans">
        <div className="flex flex-col lg:flex-row gap-8">
          {/* Left Side: Order Selector list */}
          <div className="w-full lg:w-80 shrink-0 space-y-6">
            <button 
              onClick={() => navigate('/order')}
              className="flex items-center gap-2 text-white/60 hover:text-white font-bold text-sm transition-all bg-white/5 px-4 py-2 rounded-xl border border-white/10"
            >
              <ArrowLeft size={16} /> Back to Menu
            </button>
            
            <div>
              <h1 className="text-3xl font-black text-white tracking-tight uppercase italic">Order Tracker</h1>
              <p className="text-xs text-white/40 font-bold uppercase tracking-wider mt-1">Real-time status of your food cravings</p>
            </div>

            {/* Screen Wake Lock Status */}
            {hasActiveSession && (
              <div className="bg-white/5 border border-white/10 rounded-[1.5rem] p-4 space-y-3 shadow-lg">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <span className="relative flex h-2.5 w-2.5">
                      <span className={`animate-ping absolute inline-flex h-full w-full rounded-full opacity-75 ${
                        wakeLockStatus === 'active' ? 'bg-emerald-400' :
                        wakeLockStatus === 'restricted' ? 'bg-amber-400' : 'bg-white/30'
                      }`}></span>
                      <span className={`relative inline-flex rounded-full h-2.5 w-2.5 ${
                        wakeLockStatus === 'active' ? 'bg-emerald-500' :
                        wakeLockStatus === 'restricted' ? 'bg-amber-500' : 'bg-white/40'
                      }`}></span>
                    </span>
                    <span className="text-[10px] font-black uppercase tracking-widest text-white/80 flex items-center gap-1">
                      <Lock size={10} /> Screen Wake Lock
                    </span>
                  </div>
                  <span className={`text-[8px] font-black uppercase tracking-wider px-2 py-0.5 rounded-full border ${
                    wakeLockStatus === 'active' ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/25' :
                    wakeLockStatus === 'restricted' ? 'bg-amber-500/10 text-amber-400 border-amber-500/25' :
                    'bg-white/10 text-white/50 border-white/5'
                  }`}>
                    {wakeLockStatus}
                  </span>
                </div>

                {wakeLockStatus === 'restricted' ? (
                  <div className="space-y-2">
                    <p className="text-[10px] text-white/50 leading-relaxed">
                      Wake Lock is restricted due to the browser's iframe security policy inside this preview window.
                    </p>
                    <div className="bg-amber-500/5 border border-amber-500/15 rounded-xl p-2.5 flex items-start gap-1.5">
                      <Shield size={12} className="text-amber-400 shrink-0 mt-0.5" />
                      <p className="text-[9px] text-amber-400/80 leading-snug">
                        To guarantee your screen stays active during live tracking, click <strong className="text-white">Open in New Tab</strong> on the top right bar of the AI Studio preview.
                      </p>
                    </div>
                  </div>
                ) : wakeLockStatus === 'active' ? (
                  <p className="text-[10px] text-white/50 leading-relaxed">
                    Screen is locked active. Your display will remain bright and responsive while you track your active delivery in real-time.
                  </p>
                ) : wakeLockStatus === 'unsupported' ? (
                  <p className="text-[10px] text-white/40 leading-relaxed">
                    Your current browser does not support the Screen Wake Lock API. Please keep your browser focus on this tab to continue tracking.
                  </p>
                ) : (
                  <div className="flex justify-between items-center">
                    <p className="text-[10px] text-white/40 leading-relaxed">
                      Screen wake lock is currently inactive.
                    </p>
                    <button 
                      onClick={requestWakeLock}
                      className="text-[9px] font-black text-primary hover:underline uppercase tracking-wider bg-primary/10 border border-primary/20 px-2 py-1 rounded-md"
                    >
                      Retry Lock
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* Active Orders Section */}
            <div className="space-y-3">
              <span className="text-[10px] font-bold text-white/30 uppercase tracking-widest block">Active Orders</span>
              {activeOrdersList.length === 0 ? (
                <div className="p-6 rounded-[2rem] bg-white/5 border border-dashed border-white/10 text-center">
                  <p className="text-xs text-white/40 font-bold">No active orders right now</p>
                  <Link to="/order" className="text-xs text-primary font-bold hover:underline block mt-2 uppercase tracking-wide">Order delicacies!</Link>
                </div>
              ) : (
                <div className="space-y-2">
                  {activeOrdersList.map(item => (
                    <button
                      key={item.id}
                      onClick={() => setSelectedOrderId(item.id)}
                      className={`w-full text-left p-4 rounded-[1.5rem] border transition-all flex justify-between items-center ${
                        selectedOrderId === item.id 
                          ? 'bg-primary/20 border-primary text-white shadow-lg' 
                          : 'bg-white/5 border-white/10 hover:border-white/25 hover:bg-white/[0.08] text-white/90'
                      }`}
                    >
                      <div>
                        <div className="flex items-center gap-2">
                          <h4 className="font-extrabold text-sm">#{item.id.slice(-6).toUpperCase()}</h4>
                          {(item.unreadForCustomerCount || 0) > 0 && item.hasRestaurantMessage && (
                            <span className="px-2 py-0.5 rounded-full bg-indigo-500 text-white text-[9px] font-black uppercase animate-pulse">
                              💬 {item.unreadForCustomerCount} New
                            </span>
                          )}
                        </div>
                        <p className="text-[10px] uppercase font-bold text-primary mt-0.5">{item.restaurantName}</p>
                        <p className="text-xs text-white/50 mt-1">{formatCurrency(item.totalAmount)}</p>
                      </div>
                      <span className="text-[10px] font-black uppercase tracking-wider px-2.5 py-1 bg-primary/20 text-primary border border-primary/30 rounded-full">
                        {item.status.replace(/_/g, ' ')}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Past Orders Section */}
            <div className="space-y-3">
              <span className="text-[10px] font-bold text-white/30 uppercase tracking-widest block">Past Orders</span>
              {pastOrdersList.length === 0 ? (
                <p className="text-xs text-white/30 italic">No previous orders found.</p>
              ) : (
                <div className="max-h-64 overflow-y-auto space-y-2 pr-1 scrollbar-thin">
                  {pastOrdersList.map(item => (
                    <button
                      key={item.id}
                      onClick={() => setSelectedOrderId(item.id)}
                      className={`w-full text-left p-3 rounded-xl border transition-all flex justify-between items-center ${
                        selectedOrderId === item.id 
                          ? 'bg-white/10 border-white/20 text-white' 
                          : 'bg-white/5 border-white/10 hover:bg-white/[0.08]'
                      }`}
                    >
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="font-bold text-xs">#{item.id.slice(-6).toUpperCase()}</span>
                          <span className={`text-[8px] font-extrabold px-1.5 py-0.5 rounded uppercase ${
                            item.status === 'delivered' ? 'bg-green-500/20 text-green-400 border border-green-500/30' : 'bg-white/10 text-white/50'
                          }`}>
                            {item.status}
                          </span>
                        </div>
                        <p className="text-[10px] text-white/40 mt-0.5">{item.restaurantName}</p>
                      </div>
                      <ChevronRight size={14} className="text-white/30" />
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Right Side: Visual Display panel for the currently selected order */}
          <div className="flex-1">
            {(() => {
              const relevantDuplicateAlerts = duplicateAlerts.filter((a) => {
                if (a.status === 'intentional_confirmed') return false;
                if (activeOrder && a.activeOrderId === activeOrder.id) return true;
                return a.status === 'pending_customer_choice';
              });
              if (relevantDuplicateAlerts.length === 0) return null;

              return (
                <div className="space-y-4 mb-6">
                  {relevantDuplicateAlerts.map((dup) => {
                    const isPendingChoice = dup.status === 'pending_customer_choice';
                    const isRefundRequested = dup.status === 'refund_requested';
                    const isRefunded = dup.status === 'refunded' || dup.status === 'resolved_manually';
                    const isBusy = submittingDupAlertId === dup.id;

                    return (
                      <div
                        key={dup.id}
                        className={cn(
                          "rounded-[1.75rem] p-5 sm:p-6 border-2 shadow-2xl transition-all",
                          isPendingChoice
                            ? "bg-amber-950/50 border-amber-400/60"
                            : isRefundRequested
                              ? "bg-indigo-950/50 border-indigo-400/50"
                              : "bg-emerald-950/50 border-emerald-400/50"
                        )}
                      >
                        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 mb-4">
                          <div className="flex items-start gap-3">
                            <div className={cn(
                              "w-11 h-11 rounded-2xl flex items-center justify-center shrink-0 border",
                              isPendingChoice
                                ? "bg-amber-500/20 border-amber-400/40 text-amber-300"
                                : isRefundRequested
                                  ? "bg-indigo-500/20 border-indigo-400/40 text-indigo-300"
                                  : "bg-emerald-500/20 border-emerald-400/40 text-emerald-300"
                            )}>
                              {isRefunded ? <CheckCircle size={22} /> : isRefundRequested ? <RotateCcw size={22} /> : <CreditCard size={22} />}
                            </div>
                            <div>
                              <span className={cn(
                                "text-[10px] font-black uppercase tracking-widest",
                                isPendingChoice ? "text-amber-300" : isRefundRequested ? "text-indigo-300" : "text-emerald-300"
                              )}>
                                {isPendingChoice
                                  ? "Extra Payment Detected"
                                  : isRefundRequested
                                    ? "Refund Request Submitted"
                                    : "Extra Payment Refunded"}
                              </span>
                              <h3 className="text-base sm:text-lg font-black text-white mt-0.5">
                                {isPendingChoice
                                  ? "Was this extra payment intentional?"
                                  : isRefundRequested
                                    ? `Refund requested for ${formatCurrency(dup.extraAmount)}`
                                    : `${formatCurrency(dup.refundAmount ?? dup.extraAmount)} Refunded`}
                              </h3>
                            </div>
                          </div>
                          <span className="font-black text-lg text-white shrink-0">
                            {formatCurrency(dup.extraAmount)}
                          </span>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-4 text-xs">
                          <div className="bg-black/40 border border-white/10 rounded-xl p-3 space-y-1">
                            <span className="text-[10px] font-black uppercase tracking-wider text-emerald-400 block">
                              Active Order (Kept Safe)
                            </span>
                            <div className="font-bold text-white">
                              Order #{dup.activeOrderId.slice(-6).toUpperCase()} • {dup.restaurantName}
                            </div>
                            <div className="text-white/60">
                              Amount: <span className="font-bold text-white">{formatCurrency(dup.activeOrderAmount)}</span>
                            </div>
                            <div className="text-[10px] font-mono text-white/40 truncate">
                              Ref: {dup.activeOrderReference}
                            </div>
                          </div>

                          <div className="bg-black/40 border border-amber-500/25 rounded-xl p-3 space-y-1">
                            <span className="text-[10px] font-black uppercase tracking-wider text-amber-300 block">
                              Extra Paystack Charge
                            </span>
                            <div className="font-bold text-white">
                              {formatCurrency(dup.extraAmount)} ({String(dup.channel || 'card').toUpperCase()})
                            </div>
                            <div className="text-white/60">
                              Paid: <span className="font-semibold text-white/90">{formatSafely(dup.paidAt, true)}</span>
                            </div>
                            <div className="text-[10px] font-mono text-amber-200/80 break-all">
                              Ref: {dup.extraPaystackReference}
                            </div>
                          </div>
                        </div>

                        {isPendingChoice && (
                          <>
                            <p className="text-xs text-white/80 leading-relaxed mb-4">
                              We detected an extra successful payment alongside your order (for example if a retry succeeded late after switching payment methods). Your active order <strong>#{dup.activeOrderId.slice(-6).toUpperCase()}</strong> stays active either way.
                            </p>
                            {dupDecisionError && (
                              <div className="mb-3 p-2.5 rounded-xl bg-red-500/20 border border-red-400/40 text-xs font-bold text-red-200">
                                {dupDecisionError}
                              </div>
                            )}
                            <div className="flex flex-col sm:flex-row gap-2.5">
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => handleDuplicatePaymentDecision(dup.id, 'refund_requested')}
                                className="flex-1 py-3 px-4 rounded-xl bg-red-600 hover:bg-red-700 text-white font-black text-xs uppercase tracking-wider flex items-center justify-center gap-2 shadow-lg transition-all cursor-pointer disabled:opacity-50"
                              >
                                {isBusy ? <Loader2 size={14} className="animate-spin" /> : <RotateCcw size={14} />}
                                No, Not Intended — Request Refund
                              </button>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => handleDuplicatePaymentDecision(dup.id, 'intentional')}
                                className="flex-1 py-3 px-4 rounded-xl bg-white/10 hover:bg-white/20 text-white border border-white/15 font-bold text-xs uppercase tracking-wider flex items-center justify-center gap-2 transition-all cursor-pointer disabled:opacity-50"
                              >
                                <Check size={14} />
                                Yes, It Was Intentional
                              </button>
                            </div>
                          </>
                        )}

                        {isRefundRequested && (
                          <p className="text-xs text-indigo-100/90 leading-relaxed">
                            Your refund request for <strong>{formatCurrency(dup.extraAmount)}</strong> (Paystack Ref: <span className="font-mono">{dup.extraPaystackReference}</span>) has been sent to our support team. Your active order <strong>#{dup.activeOrderId.slice(-6).toUpperCase()}</strong> will continue normally without any interruption.
                          </p>
                        )}

                        {isRefunded && (
                          <p className="text-xs text-emerald-100/90 leading-relaxed">
                            Your extra payment of <strong>{formatCurrency(dup.refundAmount ?? dup.extraAmount)}</strong> (Paystack Ref: <span className="font-mono">{dup.extraPaystackReference}</span>) has been refunded ({dup.refundStatus || 'processed'}). Banks usually reflect refunds within 3–10 business days.
                          </p>
                        )}
                      </div>
                    );
                  })}
                </div>
              );
            })()}
            {activeOrder ? (
              <div className="space-y-6">
                {/* Core Active Tracking Card */}
                <div className="bg-white/5 border border-white/10 rounded-[2rem] p-6 md:p-8">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-white/10 pb-6 mb-6">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="text-[10px] font-bold text-primary uppercase tracking-widest leading-none">Order Tracking Details</span>
                        {isCompressed && (
                          <span className="text-[9px] font-black uppercase tracking-wider px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-300 border border-amber-500/30">
                            Compressed Summary
                          </span>
                        )}
                      </div>
                      <h2 className="text-3xl font-black text-white mt-1 leading-none italic uppercase">
                        Order #{activeOrder.id.slice(-6).toUpperCase()}
                      </h2>
                      <p className="text-xs text-white/40 mt-2 font-medium">
                        Placed on {formatSafely(activeOrder.createdAt)} at{' '}
                        {formatSafely(activeOrder.createdAt, true)}
                      </p>
                    </div>
                    <div className="flex items-center gap-3 self-end sm:self-center">
                      <div className="text-right hidden sm:block">
                        <span className="text-[10px] font-bold text-white/30 uppercase tracking-widest">Grand Total</span>
                        <div className="text-2xl font-black text-white">{formatCurrency(activeOrder.totalAmount)}</div>
                        <span className="text-[10px] font-extrabold text-white/60 bg-white/10 border border-white/10 px-2 py-0.5 rounded-md inline-block mt-1">Paid on checkout</span>
                      </div>
                      <button
                        onClick={() => setIsCompressed(!isCompressed)}
                        className="p-2.5 rounded-2xl bg-white/10 hover:bg-white/20 text-white border border-white/15 transition-all flex items-center gap-2 cursor-pointer shadow-lg hover:border-primary/50"
                        title={isCompressed ? "Expand Order Details" : "Compress Order Details"}
                      >
                        <span className="text-xs font-extrabold uppercase tracking-wider pl-1">
                          {isCompressed ? 'Expand' : 'Compress'}
                        </span>
                        {isCompressed ? (
                          <ChevronDown size={22} className="text-primary animate-bounce" />
                        ) : (
                          <ChevronUp size={22} className="text-white/70" />
                        )}
                      </button>
                    </div>
                  </div>

                  {Boolean(trackedRestaurant?.weatherEmergencyDelayWarning) &&
                    activeOrder.status !== 'delivered' &&
                    activeOrder.status !== 'cancelled' && (() => {
                      const emergencyCopy = getEmergencyCopy({
                        name: trackedRestaurant?.name || activeOrder.restaurantName,
                        weatherEmergencyReason: trackedRestaurant?.weatherEmergencyReason,
                      });
                      return (
                        <div className="mb-6 p-4 sm:p-5 rounded-2xl bg-amber-500/15 border-2 border-amber-400/50 flex items-start gap-3.5 shadow-xl shadow-amber-950/30">
                          <div className="w-10 h-10 rounded-xl bg-amber-500/25 border border-amber-400/40 flex items-center justify-center text-amber-300 shrink-0 mt-0.5">
                            {emergencyCopy.reason === 'weather' ? (
                              <CloudRain size={20} />
                            ) : (
                              <TriangleAlert size={20} />
                            )}
                          </div>
                          <div className="min-w-0">
                            <div className="text-xs font-black uppercase tracking-wider text-amber-300">
                              {emergencyCopy.delayTitle}
                            </div>
                            <p className="text-xs sm:text-sm text-white/90 font-semibold mt-0.5 leading-relaxed">
                              {emergencyCopy.delayTrackingDescription}
                            </p>
                          </div>
                        </div>
                      );
                    })()}

                  {isCompressed ? (
                    /* Compressed View: Only showing Order ID/Number, Time, Status, and Name of Meal */
                    <div className="space-y-4 pt-2">
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 bg-stone-900/90 border border-white/15 rounded-2xl p-5 shadow-xl">
                        <div>
                          <span className="text-[10px] font-extrabold text-white/40 uppercase tracking-widest block">Order ID / Number</span>
                          <span className="text-lg font-black text-white font-mono tracking-tight mt-0.5 block">
                            #{activeOrder.id.slice(-6).toUpperCase()}
                          </span>
                        </div>
                        <div>
                          <span className="text-[10px] font-extrabold text-white/40 uppercase tracking-widest block">Time Placed</span>
                          <span className="text-sm font-bold text-white mt-0.5 block">
                            {formatSafely(activeOrder.createdAt, true)} ({formatSafely(activeOrder.createdAt)})
                          </span>
                        </div>
                        <div>
                          <span className="text-[10px] font-extrabold text-white/40 uppercase tracking-widest block">Order Status</span>
                          <span className="inline-block mt-1 px-3 py-1 bg-primary/20 text-primary border border-primary/40 font-black text-xs uppercase tracking-wider rounded-full shadow-sm">
                            {activeOrder.status.replace(/_/g, ' ')}
                          </span>
                        </div>
                      </div>

                      <div className="bg-stone-900/90 border border-white/15 rounded-2xl p-5 shadow-xl">
                        <span className="text-[10px] font-extrabold text-amber-400 uppercase tracking-widest block mb-1">
                          Name of Meal(s)
                        </span>
                        <div className="bg-amber-500/10 border border-amber-500/20 p-4 rounded-xl">
                          <p className="text-sm sm:text-base font-black text-amber-300 leading-relaxed">
                            {activeOrder.items.map(it => `${it.quantity}x ${it.name}`).join(', ')}
                          </p>
                        </div>
                      </div>
                    </div>
                  ) : (
                    <>
                      {/* Tracking Progress Steps */}
                      <div className="grid grid-cols-2 md:grid-cols-5 gap-4 md:gap-2 mb-10 relative">
                        {steps.map((step) => {
                          const isDone = orderStep >= step.val;
                          const isActiveFlag = orderStep === step.val;
                          const IconComp = step.icon;
                          return (
                            <div key={step.val} className="flex flex-col items-center text-center relative z-10 group">
                              <div className={`w-12 h-12 rounded-full flex items-center justify-center border-2 transition-all shadow-md ${
                                isDone 
                                  ? 'bg-primary border-primary text-white' 
                                  : 'bg-white/5 border-white/10 text-white/40'
                              } ${isActiveFlag ? 'ring-4 ring-primary/20 animate-pulse' : ''}`}>
                                <IconComp size={20} />
                              </div>
                              <h4 className={`text-xs font-black mt-3 leading-tight ${isDone ? 'text-white' : 'text-white/40'}`}>
                                {step.title}
                              </h4>
                              <p className="text-[10px] text-white/40 mt-0.5 leading-snug px-2 hidden md:block">
                                {step.desc}
                              </p>
                            </div>
                          );
                        })}
                      </div>

                      {/* Subtitle helper description */}
                      <div className="bg-white/5 border border-white/10 rounded-2xl p-4 flex gap-3 items-center">
                        <div className="w-8 h-8 rounded-full bg-primary/20 text-primary border border-primary/30 flex items-center justify-center shrink-0">
                          <Clock size={16} />
                        </div>
                        <div className="min-w-0">
                          <h5 className="font-extrabold text-xs text-white capitalize">
                            {activeOrder.status === 'pending' || activeOrder.status === 'paid' ? 'Awaiting kitchen sign-off' : activeOrder.status.replace(/_/g, ' ')}
                          </h5>
                          <p className="text-[10px] text-white/40 font-medium">
                            {(activeOrder.status === 'pending' || activeOrder.status === 'paid') && 'We are notifying the restaurant partner to accept the preparation request.'}
                            {activeOrder.status === 'preparing' && (() => {
                              void freshnessTick;
                              if (activeOrder.estimatedReadyAt) {
                                const readyMs = Date.parse(activeOrder.estimatedReadyAt);
                                if (Number.isFinite(readyMs)) {
                                  const remMins = Math.max(1, Math.ceil((readyMs - Date.now()) / 60000));
                                  const readyClock = new Date(readyMs).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
                                  return (
                                    <span>
                                      The chef is preparing your order —{' '}
                                      <span className="text-amber-300 font-mono tabular-nums font-bold">
                                        estimated ready in ~{remMins} min (at {readyClock})
                                      </span>
                                      .
                                    </span>
                                  );
                                }
                              }
                              return 'The chef is busy preparing and packing your delicacies.';
                            })()}
                            {activeOrder.status === 'ready_for_pickup' && 'Your order is ready! Please head to the restaurant counter to pick up your food.'}
                            {activeOrder.status === 'ready_for_collection' && (isPickupActiveOrder ? 'Your order is ready! Please head to the restaurant counter to pick up your food.' : 'Ready for courier. A driver is on the way to pick it up.')}
                            {activeOrder.status === 'out_for_delivery' && 'A driver has secured your package and is on route to you.'}
                            {activeOrder.status === 'delivered' && (isPickupActiveOrder ? 'Picked up successfully! Thank you for choosing The Crave.' : 'Delivered successfully! Thank you for choosing The Crave.')}
                            {activeOrder.status === 'cancelled' && 'This order was cancelled.'}
                          </p>
                        </div>
                      </div>

                      {/* Allergies & Special Requests Section */}
                      <div className="mt-4 bg-[#121212] border border-amber-500/30 rounded-2xl p-4 sm:p-5 space-y-3 shadow-lg">
                        <div className="flex items-center justify-between">
                          <div className="flex items-center gap-2.5 text-amber-400 font-extrabold text-xs uppercase tracking-wider">
                            <AlertCircle size={18} className="text-amber-400 shrink-0" />
                            <span>Allergies & Special Requests for Kitchen</span>
                          </div>
                          {activeOrder.status !== 'delivered' && activeOrder.status !== 'cancelled' && !editingNotes && (
                            <button
                              onClick={() => {
                                setNotesText(activeOrder.specialInstructions || activeOrder.allergiesAndSpecialRequests || '');
                                setEditingNotes(true);
                              }}
                              className="text-[10px] font-bold uppercase tracking-wider text-amber-400/90 hover:text-amber-300 bg-amber-400/10 px-3 py-1 rounded-lg border border-amber-400/20 transition-all cursor-pointer"
                            >
                              {activeOrder.specialInstructions || activeOrder.allergiesAndSpecialRequests ? 'Edit Note' : '+ Add Note'}
                            </button>
                          )}
                        </div>

                        {editingNotes ? (
                          <div className="space-y-3 pt-1">
                            <textarea
                              value={notesText}
                              onChange={(e) => setNotesText(e.target.value)}
                              placeholder="Type any food allergies, dietary restrictions, or custom cooking notes for the chef..."
                              rows={3}
                              className="w-full bg-black/60 border border-amber-500/40 rounded-xl p-3 text-xs text-white placeholder-white/30 focus:outline-none focus:border-amber-400 resize-none"
                            />
                            <div className="flex justify-end gap-2">
                              <button
                                type="button"
                                onClick={() => setEditingNotes(false)}
                                className="px-3 py-1.5 bg-white/5 hover:bg-white/10 text-white/60 text-xs font-bold rounded-lg transition-all cursor-pointer"
                              >
                                Cancel
                              </button>
                              <button
                                type="button"
                                disabled={savingNotes}
                                onClick={async () => {
                                  if (!activeOrder) return;
                                  setSavingNotes(true);
                                  try {
                                    const orderRef = doc(db, 'orders', activeOrder.id);
                                    await updateDoc(orderRef, {
                                      specialInstructions: notesText.trim(),
                                      allergiesAndSpecialRequests: notesText.trim()
                                    });
                                    setEditingNotes(false);
                                  } catch (err) {
                                    console.error("Error updating allergy note:", err);
                                    appToast("Failed to update note.");
                                  } finally {
                                    setSavingNotes(false);
                                  }
                                }}
                                className="px-4 py-1.5 bg-amber-400 hover:bg-amber-300 text-amber-950 font-black text-xs uppercase tracking-wider rounded-lg shadow-md transition-all flex items-center gap-1.5 cursor-pointer"
                              >
                                {savingNotes ? <Loader2 size={12} className="animate-spin" /> : <CheckCircle size={12} />}
                                <span>Save Note</span>
                              </button>
                            </div>
                          </div>
                        ) : (
                          <div>
                            {activeOrder.specialInstructions || activeOrder.allergiesAndSpecialRequests ? (
                              <div className="p-3 bg-amber-500/10 border border-amber-500/20 rounded-xl">
                                <p className="text-xs text-amber-200 font-semibold italic leading-relaxed">
                                  "{activeOrder.specialInstructions || activeOrder.allergiesAndSpecialRequests}"
                                </p>
                              </div>
                            ) : (
                              <p className="text-[11px] text-white/40 italic">
                                No allergies or special requests added for this order.
                              </p>
                            )}
                          </div>
                        )}
                      </div>

                      {/* Restaurant Messages & Conditional Reply (ONLY rendered if restaurant messaged the client on this order) */}
                      {canCustomerReply && (
                        <div className="mt-4 bg-indigo-950/35 border border-indigo-400/40 rounded-2xl p-4 sm:p-5 space-y-3 shadow-xl">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-2.5">
                              <div className="w-8 h-8 rounded-xl bg-indigo-500/25 border border-indigo-400/40 flex items-center justify-center text-indigo-300 shrink-0">
                                <MessageSquare size={16} />
                              </div>
                              <div>
                                <div className="flex items-center gap-2">
                                  <h5 className="font-black text-xs text-white uppercase tracking-wider">
                                    Messages from {activeOrder.restaurantName || 'Restaurant'}
                                  </h5>
                                  {(activeOrder.unreadForCustomerCount || 0) > 0 && (
                                    <span className="px-2 py-0.5 rounded-full bg-indigo-500 text-white text-[9px] font-black uppercase animate-pulse">
                                      {activeOrder.unreadForCustomerCount} New
                                    </span>
                                  )}
                                </div>
                                <p className="text-[10px] text-indigo-200/70 font-medium">
                                  Order update conversation regarding #{activeOrder.id.slice(-6).toUpperCase()}
                                </p>
                              </div>
                            </div>

                            {!isReplyComposerOpen && (
                              <button
                                type="button"
                                onClick={() => {
                                  setIsReplyComposerOpen(true);
                                  if ((activeOrder.unreadForCustomerCount || 0) > 0) {
                                    updateDoc(doc(db, 'orders', activeOrder.id), {
                                      unreadForCustomerCount: 0
                                    }).catch(() => {});
                                  }
                                }}
                                className="px-4 py-2 bg-indigo-600 hover:bg-indigo-500 text-white rounded-xl text-xs font-black uppercase tracking-wider transition-all flex items-center gap-1.5 shadow-md cursor-pointer"
                              >
                                <MessageSquare size={13} />
                                <span>Reply</span>
                              </button>
                            )}
                          </div>

                          {/* Thread Messages */}
                          <div className="space-y-2.5 max-h-60 overflow-y-auto bg-black/40 border border-white/10 rounded-xl p-3">
                            {orderMessages.length === 0 && activeOrder.lastOrderMessageText ? (
                              <div className="bg-indigo-500/20 border border-indigo-400/30 rounded-xl px-3.5 py-2.5 text-xs text-white font-medium">
                                <span className="block text-[10px] font-bold text-indigo-300 mb-0.5">
                                  {activeOrder.restaurantName || 'Restaurant'}
                                </span>
                                {activeOrder.lastOrderMessageText}
                              </div>
                            ) : (
                              orderMessages.map((msg) => {
                                const isCustomer = msg.senderRole === 'customer';
                                return (
                                  <div
                                    key={msg.id}
                                    className={cn(
                                      "flex flex-col max-w-[85%]",
                                      isCustomer ? "ml-auto items-end" : "mr-auto items-start"
                                    )}
                                  >
                                    <span className="text-[10px] font-bold text-white/45 mb-0.5 px-1">
                                      {isCustomer ? 'You' : `${msg.senderName || activeOrder.restaurantName || 'Restaurant'}`}
                                    </span>
                                    <div
                                      className={cn(
                                        "px-3.5 py-2 rounded-2xl text-xs leading-relaxed font-medium break-words",
                                        isCustomer
                                          ? "bg-primary text-white rounded-br-sm"
                                          : "bg-indigo-600/35 text-white border border-indigo-400/30 rounded-bl-sm"
                                      )}
                                    >
                                      {msg.text}
                                    </div>
                                    <span className="text-[9px] text-white/35 mt-0.5 px-1">
                                      {formatSafely(msg.createdAt, true)}
                                    </span>
                                  </div>
                                );
                              })
                            )}
                            <div ref={messagesEndRef} />
                          </div>

                          {/* Reply Composer */}
                          {isReplyComposerOpen && (
                            <form onSubmit={handleSendCustomerReply} className="space-y-2 pt-1">
                              {replyFeedback && (
                                <div className={cn(
                                  "px-3 py-1.5 rounded-lg text-[11px] font-bold border",
                                  replyFeedback.type === 'success'
                                    ? "bg-emerald-500/15 border-emerald-500/30 text-emerald-300"
                                    : "bg-red-500/15 border-red-500/30 text-red-300"
                                )}>
                                  {replyFeedback.text}
                                </div>
                              )}
                              <div className="flex items-end gap-2">
                                <textarea
                                  value={replyText}
                                  onChange={(e) => setReplyText(e.target.value)}
                                  placeholder={`Reply to ${activeOrder.restaurantName || 'the restaurant'}...`}
                                  rows={2}
                                  className="flex-1 bg-black/60 border border-indigo-400/40 focus:border-indigo-400 rounded-xl p-3 text-xs text-white placeholder-white/35 outline-none resize-none"
                                />
                                <div className="flex flex-col gap-1.5 shrink-0">
                                  <button
                                    type="submit"
                                    disabled={sendingReply || !replyText.trim()}
                                    className="px-4 py-2.5 bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white font-black text-xs uppercase tracking-wider rounded-xl shadow-md transition-all flex items-center justify-center gap-1.5 cursor-pointer"
                                  >
                                    {sendingReply ? <Loader2 size={13} className="animate-spin" /> : <Send size={13} />}
                                    <span>Send Reply</span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setIsReplyComposerOpen(false)}
                                    className="px-3 py-1 bg-white/5 hover:bg-white/10 text-white/60 text-[10px] font-bold rounded-lg transition-all cursor-pointer"
                                  >
                                    Close
                                  </button>
                                </div>
                              </div>
                            </form>
                          )}
                        </div>
                      )}

                      {/* Driver Arrival Notification Alert Banner */}
                      {activeOrder.driverArrivedAt && activeOrder.status !== 'delivered' && activeOrder.status !== 'cancelled' && (
                        <div className="mt-4 bg-gradient-to-r from-emerald-500/25 via-emerald-600/15 to-transparent border-2 border-emerald-500/50 rounded-2xl p-5 shadow-2xl relative overflow-hidden">
                          <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
                            <div className="flex items-center gap-3.5">
                              <div className="relative shrink-0">
                                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
                                <div className="relative w-12 h-12 rounded-2xl bg-emerald-500 text-white flex items-center justify-center text-2xl shadow-lg shadow-emerald-500/30">
                                  🚗
                                </div>
                              </div>
                              <div>
                                <div className="inline-flex items-center gap-1.5 text-[10px] font-black text-emerald-400 uppercase tracking-widest bg-emerald-500/20 px-2.5 py-0.5 rounded-full border border-emerald-500/30 mb-1">
                                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" /> DRIVER HAS ARRIVED OUTSIDE
                                </div>
                                <h4 className="text-lg font-black text-white uppercase italic tracking-tight">
                                  {activeOrder.driverName || 'Your Driver'} is Outside!
                                </h4>
                                <p className="text-xs text-white/70 font-medium mt-0.5">
                                  Please meet your driver outside with your 4-digit Delivery PIN.
                                </p>
                              </div>
                            </div>
                            <div className="bg-stone-950/80 border border-emerald-400/40 px-4 py-2.5 rounded-xl text-center shrink-0 w-full sm:w-auto">
                              <span className="text-[9px] font-black uppercase tracking-wider text-emerald-400 block">DELIVERY PIN</span>
                              <span className="font-mono text-2xl font-black text-white tracking-widest">{activeOrder.deliveryPin || '1234'}</span>
                            </div>
                          </div>
                        </div>
                      )}

                      {/* Secure Delivery PIN Section */}
                      {activeOrder.status !== 'delivered' && activeOrder.status !== 'cancelled' && (
                        <div className="mt-4 bg-primary/10 border border-primary/20 rounded-2xl p-4 flex flex-col sm:flex-row justify-between items-center gap-4">
                          <div className="flex gap-3 items-center">
                            <div className="w-10 h-10 rounded-full bg-primary/20 text-primary border border-primary/30 flex items-center justify-center shrink-0">
                              <Key size={18} />
                            </div>
                            <div>
                              <h5 className="font-extrabold text-xs text-white uppercase tracking-wider">
                                Secure Delivery PIN
                              </h5>
                              <p className="text-[10px] text-white/60 font-semibold max-w-xs mt-0.5">
                                Give this 4-digit PIN to the driver upon delivery to securely verify and confirm your order.
                              </p>
                            </div>
                          </div>
                          <div className="flex flex-col items-center sm:items-end shrink-0">
                            <div className="bg-primary px-5 py-2.5 rounded-xl font-mono text-xl font-black text-white tracking-widest shadow-md border border-white/10">
                              {activeOrder.deliveryPin || '1234'}
                            </div>
                            <span className="text-[8px] font-bold uppercase tracking-widest text-primary/80 mt-1">
                              Share upon receipt
                            </span>
                          </div>
                        </div>
                      )}

                      {/* Customer Rating Section after PIN verification / delivery */}
                      {activeOrder.status === 'delivered' && (
                        <div className="mt-4">
                          {activeOrder.rating ? (
                            <div className="bg-amber-500/10 border border-amber-500/20 rounded-2xl p-4 sm:p-5 space-y-2">
                              <div className="flex items-center justify-between flex-wrap gap-2">
                                <div className="flex items-center gap-2">
                                  <div className="p-2 bg-amber-400 text-amber-950 rounded-xl font-bold">
                                    <Star size={16} className="fill-amber-950" />
                                  </div>
                                  <div>
                                    <h5 className="font-extrabold text-xs text-white uppercase tracking-wider">
                                      Your Restaurant Rating
                                    </h5>
                                    <p className="text-[10px] text-amber-300 font-medium">
                                      Thanks for rating {activeOrder.restaurantName || 'the restaurant'}!
                                    </p>
                                  </div>
                                </div>
                                <div className="flex items-center gap-1 bg-black/40 px-3 py-1.5 rounded-xl border border-amber-400/20">
                                  {[1, 2, 3, 4, 5].map((star) => (
                                    <Star
                                      key={star}
                                      size={16}
                                      className={cn(
                                        star <= (activeOrder.rating || 0)
                                          ? "fill-amber-400 text-amber-400"
                                          : "text-white/20"
                                      )}
                                    />
                                  ))}
                                  <span className="ml-1 text-xs font-black text-amber-400">{activeOrder.rating}/5</span>
                                </div>
                              </div>
                              {activeOrder.ratingComment && (
                                <p className="text-xs text-white/80 bg-black/30 p-3 rounded-xl italic border border-white/5 mt-2">
                                  "{activeOrder.ratingComment}"
                                </p>
                              )}
                            </div>
                          ) : (
                            <div className="bg-gradient-to-br from-amber-500/15 via-amber-500/5 to-transparent border border-amber-500/30 rounded-2xl p-4 sm:p-5 space-y-4 shadow-xl">
                              <div className="flex items-center gap-3">
                                <div className="p-2.5 bg-amber-400 text-amber-950 rounded-2xl shadow-lg shrink-0">
                                  <Star size={20} className="fill-amber-950" />
                                </div>
                                <div>
                                  <h5 className="font-black text-sm text-white uppercase tracking-wider">
                                    Rate {activeOrder.restaurantName || 'the Restaurant'}
                                  </h5>
                                  <p className="text-[11px] text-amber-200/80 font-medium leading-tight">
                                    Your driver entered your delivery PIN and completed delivery. How was your experience?
                                  </p>
                                </div>
                              </div>

                              {/* Interactive Star Selection */}
                              <div className="flex flex-col items-center justify-center p-4 bg-black/40 rounded-2xl border border-white/10 space-y-2">
                                <div className="flex items-center gap-2">
                                  {[1, 2, 3, 4, 5].map((star) => {
                                    const active = star <= (ratingHover || selectedRating);
                                    return (
                                      <button
                                        key={star}
                                        type="button"
                                        onMouseEnter={() => setRatingHover(star)}
                                        onMouseLeave={() => setRatingHover(0)}
                                        onClick={() => setSelectedRating(star)}
                                        className="p-1 transition-transform hover:scale-125 focus:outline-none cursor-pointer"
                                      >
                                        <Star
                                          size={30}
                                          className={cn(
                                            "transition-colors duration-200",
                                            active
                                              ? "fill-amber-400 text-amber-400 drop-shadow-[0_0_8px_rgba(251,191,36,0.5)]"
                                              : "text-white/20 hover:text-white/40"
                                          )}
                                        />
                                      </button>
                                    );
                                  })}
                                </div>
                                <span className="text-xs font-black uppercase tracking-widest text-amber-300">
                                  {selectedRating === 5 && '⭐ Excellent - Delicious food!'}
                                  {selectedRating === 4 && '😊 Great - Very satisfied'}
                                  {selectedRating === 3 && '😐 Average - Good'}
                                  {selectedRating === 2 && '😕 Below Average'}
                                  {selectedRating === 1 && '😞 Poor'}
                                </span>
                              </div>

                              {/* Optional Review Comment */}
                              <div className="space-y-1">
                                <label className="text-[10px] font-bold text-white/50 uppercase tracking-wider block">
                                  Feedback / Review (Optional)
                                </label>
                                <textarea
                                  value={ratingComment}
                                  onChange={(e) => setRatingComment(e.target.value)}
                                  placeholder="Write a short review about food taste, packaging or portion size..."
                                  rows={2}
                                  className="w-full bg-black/40 border border-white/10 rounded-xl p-3 text-xs text-white placeholder-white/30 focus:outline-none focus:border-amber-400/50 resize-none"
                                />
                              </div>

                              {/* Submit Rating Button */}
                              <button
                                disabled={submittingRating}
                                onClick={() => handleRateOrder(activeOrder.id, activeOrder.restaurantId, selectedRating, ratingComment)}
                                className={cn(
                                  "w-full py-3 rounded-xl font-black text-xs uppercase tracking-widest transition-all flex items-center justify-center gap-2 shadow-lg cursor-pointer",
                                  !submittingRating
                                    ? "bg-amber-400 hover:bg-amber-300 text-amber-950 shadow-amber-400/20"
                                    : "bg-white/10 text-white/30 cursor-not-allowed"
                                )}
                              >
                                {submittingRating ? (
                                  <>
                                    <Loader2 size={16} className="animate-spin text-amber-950" />
                                    <span>Submitting Rating...</span>
                                  </>
                                ) : (
                                  <>
                                    <CheckCircle size={16} />
                                    <span>Submit Restaurant Rating</span>
                                  </>
                                )}
                              </button>
                            </div>
                          )}
                        </div>
                      )}

                      {/* Privacy Protection Notice */}
                      <div className="mt-4 bg-white/5 border border-white/10 rounded-2xl p-4 flex gap-3 items-start">
                        <div className="w-8 h-8 rounded-full bg-primary/20 text-primary border border-primary/30 flex items-center justify-center shrink-0">
                          <Shield size={16} />
                        </div>
                        <div>
                          <h5 className="font-extrabold text-xs text-white uppercase tracking-wider">
                            Your Privacy is Protected
                          </h5>
                          <p className="text-[10px] text-white/60 font-semibold leading-relaxed mt-1">
                            Drivers are strictly forbidden from contacting you privately after delivery. If a driver messages or calls you outside the active delivery window, please report it immediately via support for an immediate investigation.
                          </p>
                        </div>
                      </div>
                    </>
                  )}
                </div>

                {/* Live Courier & Delivery Tracking Map */}
                {!isCompressed && !isPickupActiveOrder && (
                  <div className="bg-white/5 border border-white/10 rounded-[2rem] p-5 space-y-4">
                    {(() => {
                      void freshnessTick;
                      const custLat =
                        activeOrder.location?.lat && activeOrder.location.lat !== 0
                          ? activeOrder.location.lat
                          : DEFAULT_OPERATIONAL_LOCATION.lat;
                      const custLng =
                        activeOrder.location?.lng && activeOrder.location.lng !== 0
                          ? activeOrder.location.lng
                          : DEFAULT_OPERATIONAL_LOCATION.lng;

                      const restLat = activeOrder.pickupLocation?.lat || trackedRestaurant?.lat;
                      const restLng = activeOrder.pickupLocation?.lng || trackedRestaurant?.lng;
                      const hasRestCoords = isValidCoordinates(restLat, restLng);

                      const hasDriverGps = Boolean(
                        isOutForDelivery &&
                          primaryDriver &&
                          isValidCoordinates(primaryDriver.lat, primaryDriver.lng)
                      );

                      const distanceKm = hasDriverGps
                        ? getDistance(primaryDriver!.lat, primaryDriver!.lng, custLat, custLng)
                        : null;

                      const etaMinutes = (() => {
                        if (distanceKm === null) return null;
                        if (distanceKm < 0.12) return 0;
                        const reportedSpeedKmh =
                          typeof primaryDriver?.speed === 'number' && primaryDriver.speed > 2
                            ? Math.min(50, Math.max(18, primaryDriver.speed * 3.6))
                            : primaryDriver?.vehicleType === 'bicycle'
                              ? 15
                              : 28;
                        return Math.max(1, Math.round((distanceKm / reportedSpeedKmh) * 60 + 1));
                      })();

                      const freshnessLabel = (() => {
                        if (!primaryDriver) return '';
                        const ts = primaryDriver.locationUpdatedAt || primaryDriver.locationUpdatedIso || primaryDriver.lastUpdated;
                        let ms = 0;
                        if (typeof ts?.toMillis === 'function') ms = ts.toMillis();
                        else if (typeof ts === 'string' || typeof ts === 'number') ms = new Date(ts).getTime();
                        if (!Number.isFinite(ms) || ms <= 0) return 'Live';
                        const ageSec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
                        if (ageSec < 10) return 'Live now';
                        if (ageSec < 60) return `Updated ${ageSec}s ago`;
                        const mins = Math.floor(ageSec / 60);
                        return `Updated ${mins}m ago`;
                      })();

                      const mapPoints: [number, number][] = [[custLat, custLng]];
                      if (hasDriverGps) {
                        mapPoints.push([primaryDriver!.lat, primaryDriver!.lng]);
                      } else if (hasRestCoords) {
                        mapPoints.push([Number(restLat), Number(restLng)]);
                      }

                      const fitKey = `${activeOrder.id}:${hasDriverGps ? 'live' : 'dest'}`;

                      return (
                        <>
                          <div className="flex flex-wrap items-center justify-between gap-3">
                            <div>
                              <h4 className="font-black text-xs text-white uppercase tracking-wider flex items-center gap-2">
                                <Navigation size={15} className="text-emerald-400" />
                                Live Delivery Tracking Map
                              </h4>
                              {isOutForDelivery && hasDriverGps ? (
                                <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-white/75 mt-1 tabular-nums">
                                  <span className="font-bold text-emerald-300">
                                    {primaryDriver!.driverName || activeOrder.driverName || 'Assigned Courier'}
                                  </span>
                                  <span aria-hidden="true" className="text-white/30">·</span>
                                  <span className="font-black text-amber-300">
                                    {distanceKm! < 1
                                      ? `${Math.round(distanceKm! * 1000)} m away`
                                      : `${distanceKm!.toFixed(1)} km away`}
                                  </span>
                                  <span aria-hidden="true" className="text-white/30">·</span>
                                  <span className="font-bold text-white">
                                    {etaMinutes === 0 ? 'Arriving now' : `~${etaMinutes} min ETA`}
                                  </span>
                                  <span aria-hidden="true" className="text-white/30">·</span>
                                  <span className="text-[11px] text-white/55">{freshnessLabel}</span>
                                </div>
                              ) : (
                                <p className="text-[11px] text-white/55 font-medium mt-1">
                                  {isOutForDelivery
                                    ? 'Waiting for live courier GPS coordinates...'
                                    : activeOrder.status === 'delivered'
                                      ? 'Order delivered to destination.'
                                      : 'Live courier location and distance appear once your order is out for delivery.'}
                                </p>
                              )}
                            </div>

                            <button
                              type="button"
                              onClick={() => setRecenterVersion((v) => v + 1)}
                              className="min-h-[44px] px-4 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-white border border-white/15 text-xs font-bold uppercase tracking-wider flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                            >
                              <Navigation size={13} />
                              Re-center Map
                            </button>
                          </div>

                          <div className="h-72 w-full rounded-2xl overflow-hidden border border-white/10 relative z-0">
                            <MapContainer
                              center={[custLat, custLng]}
                              zoom={15}
                              style={{ height: '100%', width: '100%' }}
                            >
                              <TileLayer
                                url={getMapTileConfig().url}
                                attribution={getMapTileConfig().attribution}
                                maxZoom={19}
                              />
                              <FitTrackingBounds
                                points={mapPoints}
                                fitKey={fitKey}
                                recenterVersion={recenterVersion}
                              />

                              {/* Restaurant Pickup Marker */}
                              {hasRestCoords && (
                                <Marker
                                  position={[Number(restLat), Number(restLng)]}
                                  icon={createRestaurantPinIcon()}
                                >
                                  <Popup>
                                    <div className="text-xs font-bold text-stone-900">
                                      {activeOrder.restaurantName || 'Restaurant'}
                                      <div className="text-[10px] font-normal text-stone-600 mt-0.5">
                                        Pickup Point
                                      </div>
                                    </div>
                                  </Popup>
                                </Marker>
                              )}

                              {/* Customer Drop-off Marker */}
                              <Marker position={[custLat, custLng]} icon={createCustomerDestIcon()}>
                                <Popup>
                                  <div className="text-xs font-bold text-stone-900">
                                    Delivery Destination
                                    <div className="text-[10px] font-normal text-stone-600 mt-0.5">
                                      {activeOrder.location?.address || 'Customer Address'}
                                    </div>
                                  </div>
                                </Popup>
                              </Marker>

                              {/* Active Driver Smooth Animated Marker & Route Polyline */}
                              {hasDriverGps && primaryDriver && (
                                <>
                                  <SmoothDriverMarker
                                    position={[primaryDriver.lat, primaryDriver.lng]}
                                    icon={createCourierVehicleIcon(
                                      primaryDriver.heading || 0,
                                      primaryDriver.vehicleType || activeOrder.driverVehicleType
                                    )}
                                  >
                                    <Popup>
                                      <div className="text-xs font-bold text-stone-900 space-y-0.5">
                                        <div>{primaryDriver.driverName || 'Courier'}</div>
                                        <div className="text-[11px] font-semibold text-emerald-700">
                                          {distanceKm! < 1
                                            ? `${Math.round(distanceKm! * 1000)} m away`
                                            : `${distanceKm!.toFixed(1)} km away`}
                                          {etaMinutes !== null &&
                                            ` · ${etaMinutes === 0 ? 'Arriving now' : `~${etaMinutes} min`}`}
                                        </div>
                                        <div className="text-[10px] text-stone-500">{freshnessLabel}</div>
                                      </div>
                                    </Popup>
                                  </SmoothDriverMarker>
                                  <Polyline
                                    positions={[
                                      [primaryDriver.lat, primaryDriver.lng],
                                      [custLat, custLng]
                                    ]}
                                    pathOptions={{ color: '#f59e0b', weight: 4, dashArray: '8, 8' }}
                                  />
                                </>
                              )}
                            </MapContainer>
                          </div>
                        </>
                      );
                    })()}
                  </div>
                )}

                {/* Map/Courier Tracking Details */}
                {!isCompressed && (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                  {/* Delivery / Pick Up Location Address details */}
                  <div className="bg-white/5 border border-white/10 rounded-[2rem] p-6 space-y-4">
                    <div className="flex items-center gap-1.5 text-[10px] font-bold text-white/30 uppercase tracking-widest mb-1">
                      <MapPin size={14} className="text-primary" /> {isPickupActiveOrder ? 'Pick Up Location' : 'Delivery Destination'}
                    </div>
                    <p className="text-sm font-bold text-white leading-relaxed">{activeOrder.location.address}</p>
                    <p className="text-xs text-white/40 font-bold">Postal Code: {activeOrder.location.postalCode}</p>
                    
                    {activeOrder.restaurantName && (
                      <div className="pt-4 border-t border-white/10 flex items-center gap-3">
                        <div className="w-8 h-8 rounded-full bg-white/5 border border-white/10 flex items-center justify-center shrink-0">
                          <Building size={14} className="text-white/60" />
                        </div>
                        <div>
                          <span className="text-[10px] font-bold text-white/30 uppercase tracking-wider block">Restaurant Partner</span>
                          <span className="text-xs font-bold text-white/80">{activeOrder.restaurantName}</span>
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Sub Details Panel */}
                  <div className="bg-white/5 border border-white/10 rounded-[2rem] p-6 space-y-4">
                    <h3 className="font-black text-sm text-white uppercase tracking-tight">Order Breakdown</h3>
                    
                    {/* Item List */}
                    <div className="space-y-2 max-h-40 overflow-y-auto pr-1 border-b border-white/10 pb-3 scrollbar-thin">
                      {activeOrder.items.map((it, idx) => (
                        <div key={idx} className="flex justify-between items-start text-xs text-white/80">
                          <span className="font-medium block">
                            {it.quantity}x <strong className="text-white font-bold">{it.name}</strong>
                          </span>
                          <span className="font-bold text-white">{formatCurrency(it.price * it.quantity)}</span>
                        </div>
                      ))}
                    </div>

                    {/* Pricing Overview */}
                    <div className="space-y-1.5 text-xs text-white/60">
                      <div className="flex justify-between">
                        <span>Subtotal</span>
                        <span className="font-bold text-white/80">
                          {formatCurrency(activeOrder.items.reduce((sum, item) => sum + (item.price * item.quantity), 0))}
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span>Delivery Fee</span>
                        <span className="font-bold text-white/80">
                          {formatCurrency(activeOrder.deliveryFee || 0)}
                        </span>
                      </div>
                      {(activeOrder.serviceFee !== undefined || activeOrder.createdAt > "2026-07") && (
                        <div className="flex justify-between">
                          <span>Service Fee</span>
                          <span className="font-bold text-white/80">
                            {formatCurrency(activeOrder.serviceFee !== undefined ? activeOrder.serviceFee : calculateOrderServiceFee(activeOrder.items.reduce((sum, item) => sum + (item.price * item.quantity), 0)))}
                          </span>
                        </div>
                      )}
                      {activeOrder.smallOrderFee !== undefined && activeOrder.smallOrderFee > 0 && (
                        <div className="flex justify-between text-amber-400">
                          <span>Small Order Fee</span>
                          <span className="font-bold">
                            {formatCurrency(activeOrder.smallOrderFee)}
                          </span>
                        </div>
                      )}
                      <div className="flex justify-between text-white font-black border-t border-white/10 pt-2 text-sm">
                        <span>Total</span>
                        <span>{formatCurrency(activeOrder.totalAmount)}</span>
                      </div>
                    </div>
                  </div>
                </div>
                )}
              </div>
            ) : (
              <div className="text-center p-16 bg-white/5 border border-white/10 rounded-[2rem] flex flex-col items-center justify-center">
                <ShoppingBag size={48} className="text-white/20 animate-pulse mb-4" />
                <h3 className="font-black text-lg text-white uppercase tracking-tight">Select an Order</h3>
                <p className="text-xs text-white/40 max-w-sm mx-auto mt-2">
                  Choose an order from the list on the left to see its live progress, courier status, and maps.
                </p>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
