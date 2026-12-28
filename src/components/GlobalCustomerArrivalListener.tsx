import React, { useState, useEffect } from 'react';
import { db, useAuth } from '../firebase';
import { collection, query, where, onSnapshot, doc, updateDoc } from 'firebase/firestore';
import { sendCustomerArrivalNotification, requestNotificationPermission } from '../lib/sound';
import { Order, Restaurant } from '../types';
import { Key, Phone, MessageSquare, ExternalLink, X, MapPin, CheckCircle2, CloudRain, TriangleAlert } from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { useNavigate } from 'react-router-dom';
import { getEmergencyCopy } from '../utils/emergency';

const readPermanentDismissFlag = (key: string): boolean => {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage.getItem(key) === 'true';
    }
  } catch {
    // Ignore storage access errors
  }
  return false;
};

const writePermanentDismissFlag = (key: string) => {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(key, 'true');
    }
  } catch {
    // Ignore storage access errors
  }
};

export default function GlobalCustomerArrivalListener() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [activeArrivalModal, setActiveArrivalModal] = useState<Order | null>(null);
  const [activeOrderMessageBanner, setActiveOrderMessageBanner] = useState<Order | null>(null);
  const [activeOrders, setActiveOrders] = useState<Order[]>([]);
  const [weatherWarnedRestaurants, setWeatherWarnedRestaurants] = useState<Record<string, Restaurant>>({});
  const [dismissedWeatherAlertKey, setDismissedWeatherAlertKey] = useState<string | null>(null);

  // Ask for notification permission early (only on external web browsers)
  useEffect(() => {
    if (typeof window !== 'undefined' && !Boolean((window as any).ReactNativeWebView)) {
      requestNotificationPermission();
    }
  }, []);

  // Listen to customer orders in real-time
  useEffect(() => {
    if (!user) return;

    const q = query(
      collection(db, 'orders'),
      where('customerId', '==', user.uid)
    );

    const unsubscribe = onSnapshot(q, (snapshot) => {
      const currentActive = snapshot.docs
        .map((d) => ({ id: d.id, ...d.data() } as Order))
        .filter((o) => o.status !== 'delivered' && o.status !== 'cancelled');
      setActiveOrders(currentActive);

      snapshot.docChanges().forEach((change) => {
        const orderData = { id: change.doc.id, ...change.doc.data() } as Order;

        // 1. Driver arrival modal alert
        if (orderData.driverArrivedAt && orderData.status === 'out_for_delivery') {
          const alertKey = `crave_arrival_alerted_${orderData.id}_${orderData.driverArrivedAt}`;
          const alreadyAlerted = sessionStorage.getItem(alertKey);

          if (!alreadyAlerted) {
            sessionStorage.setItem(alertKey, 'true');

            if (typeof window !== 'undefined' && !Boolean((window as any).ReactNativeWebView)) {
              sendCustomerArrivalNotification(
                orderData.id,
                orderData.deliveryPin,
                orderData.driverName
              );
            }

            setActiveArrivalModal(orderData);
          }
        }

        // 2. Restaurant order message banner (when restaurant messages customer regarding an order)
        const isAlreadyDismissedInDb =
          Boolean(orderData.customerDismissedMessageAt) &&
          orderData.customerDismissedMessageAt === orderData.lastOrderMessageAt;

        if (
          orderData.hasRestaurantMessage &&
          orderData.lastOrderMessageSender === 'restaurant' &&
          (orderData.unreadForCustomerCount || 0) > 0 &&
          orderData.lastOrderMessageAt &&
          !isAlreadyDismissedInDb
        ) {
          const msgKey = `crave_order_msg_alerted_${orderData.id}_${orderData.lastOrderMessageAt}`;
          const permanentlyDismissed = readPermanentDismissFlag(msgKey);
          const alreadyShownInSession = sessionStorage.getItem(msgKey) === 'true';
          const onSameOrderTrack =
            typeof window !== 'undefined' &&
            window.location.pathname.startsWith('/track') &&
            window.location.search.includes(orderData.id);

          if (!permanentlyDismissed && !alreadyShownInSession && !onSameOrderTrack) {
            sessionStorage.setItem(msgKey, 'true');
            setActiveOrderMessageBanner(orderData);
          }
        } else {
          // If marked read/dismissed remotely (e.g. on TrackOrder or another device), clear active banner
          setActiveOrderMessageBanner((prev) => (prev && prev.id === orderData.id ? null : prev));
        }
      });
    }, (error) => {
      console.warn('GlobalCustomerArrivalListener sync error:', error);
    });

    return () => unsubscribe();
  }, [user]);

  // Listen to restaurants of active orders for live bad-weather delivery delay warnings
  useEffect(() => {
    const restIds: string[] = Array.from(
      new Set<string>(activeOrders.map((o) => o.restaurantId).filter((id): id is string => Boolean(id)))
    );

    if (restIds.length === 0) {
      setWeatherWarnedRestaurants({});
      return;
    }

    const unsubs = restIds.map((restId) =>
      onSnapshot(
        doc(db, 'restaurants', restId),
        (snap) => {
          setWeatherWarnedRestaurants((prev) => {
            const next = { ...prev };
            if (snap.exists()) {
              const data = { id: snap.id, ...snap.data() } as Restaurant;
              if (data.weatherEmergencyDelayWarning) {
                next[restId] = data;
              } else {
                delete next[restId];
              }
            } else {
              delete next[restId];
            }
            return next;
          });
        },
        () => {}
      )
    );

    return () => {
      unsubs.forEach((u) => u());
    };
  }, [activeOrders.map((o) => o.restaurantId).filter(Boolean).sort().join('|')]);

  const permanentlyDismissMessageBanner = (msgOrder: Order, navigateToTrack = false) => {
    const orderId = msgOrder.id;
    const msgAt = msgOrder.lastOrderMessageAt || new Date().toISOString();
    const msgKey = `crave_order_msg_alerted_${orderId}_${msgAt}`;

    writePermanentDismissFlag(msgKey);
    try {
      sessionStorage.setItem(msgKey, 'true');
    } catch {
      // Ignore storage errors
    }

    setActiveOrderMessageBanner(null);

    updateDoc(doc(db, 'orders', orderId), {
      unreadForCustomerCount: 0,
      customerDismissedMessageAt: msgAt
    }).catch((err) => {
      console.warn('Could not persist message dismissal to Firestore:', err);
    });

    if (navigateToTrack) {
      navigate(`/track?orderId=${encodeURIComponent(orderId)}&openChat=1`);
    }
  };

  const weatherDelayOrder = activeOrders.find((o) => Boolean(weatherWarnedRestaurants[o.restaurantId]));
  const weatherDelayRestaurant = weatherDelayOrder ? weatherWarnedRestaurants[weatherDelayOrder.restaurantId] : null;
  const weatherBannerKey = weatherDelayOrder && weatherDelayRestaurant
    ? `crave_weather_delay_${weatherDelayOrder.id}_${weatherDelayRestaurant.weatherEmergencyUpdatedAt || 'on'}`
    : null;
  const isWeatherBannerVisible = Boolean(
    weatherDelayOrder &&
    weatherDelayRestaurant &&
    weatherBannerKey &&
    dismissedWeatherAlertKey !== weatherBannerKey &&
    !readPermanentDismissFlag(weatherBannerKey) &&
    !(typeof window !== 'undefined' && window.location.pathname.startsWith('/track'))
  );

  if (!activeArrivalModal && !activeOrderMessageBanner && !isWeatherBannerVisible) return null;

  if (!activeArrivalModal && !activeOrderMessageBanner && isWeatherBannerVisible && weatherDelayOrder && weatherDelayRestaurant && weatherBannerKey) {
    const shortWeatherId = weatherDelayOrder.id.slice(-6).toUpperCase();
    const emergencyCopy = getEmergencyCopy({
      name: weatherDelayRestaurant.name || weatherDelayOrder.restaurantName,
      weatherEmergencyReason: weatherDelayRestaurant.weatherEmergencyReason,
    });
    const dismissWeatherBanner = (goTrack = false) => {
      writePermanentDismissFlag(weatherBannerKey);
      setDismissedWeatherAlertKey(weatherBannerKey);
      if (goTrack) {
        navigate(`/track?orderId=${encodeURIComponent(weatherDelayOrder.id)}`);
      }
    };
    return (
      <AnimatePresence>
        <motion.div
          initial={{ opacity: 0, y: -20 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -20 }}
          className="fixed top-4 left-1/2 -translate-x-1/2 z-[9998] w-[calc(100%-2rem)] max-w-md bg-[#121212]/95 backdrop-blur-md border-2 border-amber-500/60 rounded-2xl p-4 shadow-2xl text-white flex items-start gap-3"
        >
          <div className="w-10 h-10 rounded-xl bg-amber-500/25 border border-amber-400/40 flex items-center justify-center text-amber-300 shrink-0">
            {emergencyCopy.reason === 'weather' ? <CloudRain size={18} /> : <TriangleAlert size={18} />}
          </div>
          <div className="flex-1 min-w-0">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] font-black uppercase tracking-wider text-amber-300">
                {emergencyCopy.delayAlertHeader(shortWeatherId)}
              </span>
              <button
                type="button"
                onClick={() => dismissWeatherBanner(false)}
                className="text-white/50 hover:text-white cursor-pointer"
                aria-label="Close delay alert"
              >
                <X size={15} />
              </button>
            </div>
            <p className="text-xs text-white/90 font-medium mt-1 leading-snug">
              {emergencyCopy.delayCustomerShortBody}
            </p>
            <div className="mt-2.5 flex items-center gap-2">
              <button
                type="button"
                onClick={() => dismissWeatherBanner(true)}
                className="px-3.5 py-1.5 bg-amber-500 hover:bg-amber-400 text-stone-950 text-[11px] font-black uppercase tracking-wider rounded-xl transition-all cursor-pointer"
              >
                Track Order
              </button>
              <button
                type="button"
                onClick={() => dismissWeatherBanner(false)}
                className="px-3 py-1.5 bg-white/5 hover:bg-white/10 text-white/60 text-[11px] font-bold rounded-xl transition-all cursor-pointer"
              >
                Dismiss
              </button>
            </div>
          </div>
        </motion.div>
      </AnimatePresence>
    );
  }

  if (!activeArrivalModal && activeOrderMessageBanner) {
    const msgOrder = activeOrderMessageBanner;
    const shortMsgOrderId = msgOrder.id.slice(-6).toUpperCase();
    return (
      <AnimatePresence>
        <motion.div
          initial={{ opacity: 0, y: -20 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -20 }}
          className="fixed top-4 left-1/2 -translate-x-1/2 z-[9998] w-[calc(100%-2rem)] max-w-md bg-[#121212]/95 backdrop-blur-md border-2 border-indigo-500/60 rounded-2xl p-4 shadow-2xl text-white flex items-start gap-3"
        >
          <div className="w-10 h-10 rounded-xl bg-indigo-500/25 border border-indigo-400/40 flex items-center justify-center text-indigo-300 shrink-0">
            <MessageSquare size={18} />
          </div>
          <div className="flex-1 min-w-0">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] font-black uppercase tracking-wider text-indigo-300">
                Message from {msgOrder.restaurantName || 'Restaurant'} • #{shortMsgOrderId}
              </span>
              <button
                type="button"
                onClick={() => permanentlyDismissMessageBanner(msgOrder, false)}
                className="text-white/50 hover:text-white cursor-pointer"
                aria-label="Close message alert"
              >
                <X size={15} />
              </button>
            </div>
            <p className="text-xs text-white/90 font-medium line-clamp-2 mt-1">
              "{msgOrder.lastOrderMessageText}"
            </p>
            <div className="mt-2.5 flex items-center gap-2">
              <button
                type="button"
                onClick={() => permanentlyDismissMessageBanner(msgOrder, true)}
                className="px-3.5 py-1.5 bg-indigo-600 hover:bg-indigo-500 text-white text-[11px] font-black uppercase tracking-wider rounded-xl transition-all cursor-pointer"
              >
                View &amp; Reply
              </button>
              <button
                type="button"
                onClick={() => permanentlyDismissMessageBanner(msgOrder, false)}
                className="px-3 py-1.5 bg-white/5 hover:bg-white/10 text-white/60 text-[11px] font-bold rounded-xl transition-all cursor-pointer"
              >
                Dismiss
              </button>
            </div>
          </div>
        </motion.div>
      </AnimatePresence>
    );
  }

  if (!activeArrivalModal) return null;

  const order = activeArrivalModal;
  const shortId = order.id.slice(-6).toUpperCase();
  const driverName = order.driverName || 'Your Crave Driver';

  const handleDismiss = () => {
    setActiveArrivalModal(null);
  };

  const handleGoToTracking = () => {
    setActiveArrivalModal(null);
    navigate('/track');
  };

  const openDriverWhatsApp = (phone?: string) => {
    if (!phone) return;
    let cleanPhone = phone.replace(/\D/g, '');
    if (cleanPhone.startsWith('0')) {
      cleanPhone = '27' + cleanPhone.substring(1);
    } else if (!cleanPhone.startsWith('27') && cleanPhone.length === 9) {
      cleanPhone = '27' + cleanPhone;
    }
    const msg = encodeURIComponent(`Hi ${driverName}! I saw your notification that you are outside with Order #${shortId}. I'm heading out now! My PIN is ${order.deliveryPin || ''}.`);
    window.open(`https://wa.me/${cleanPhone}?text=${msg}`, '_blank');
  };

  return (
    <AnimatePresence>
      <div className="fixed inset-0 z-[9999] flex items-center justify-center p-4 bg-black/80 backdrop-blur-md">
        <motion.div
          initial={{ opacity: 0, scale: 0.9, y: 25 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.9, y: 25 }}
          className="relative w-full max-w-md bg-[#111111] border-2 border-emerald-500/50 rounded-3xl p-6 sm:p-8 shadow-2xl text-white overflow-hidden"
        >
          {/* Ambient Glow */}
          <div className="absolute -top-24 -left-24 w-56 h-56 bg-emerald-500/20 rounded-full blur-3xl pointer-events-none" />
          <div className="absolute -bottom-24 -right-24 w-56 h-56 bg-[#f58220]/20 rounded-full blur-3xl pointer-events-none" />

          {/* Close button */}
          <button
            onClick={handleDismiss}
            className="absolute top-4 right-4 p-2 text-white/50 hover:text-white rounded-full hover:bg-white/10 transition-colors cursor-pointer"
            title="Dismiss Alert"
          >
            <X size={20} />
          </button>

          {/* Top Pulsing Vehicle Beacon */}
          <div className="flex flex-col items-center text-center mb-6">
            <div className="relative mb-3">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-60" />
              <div className="relative w-20 h-20 bg-emerald-500 text-white rounded-3xl flex items-center justify-center shadow-xl shadow-emerald-500/30 text-3xl">
                🚗
              </div>
            </div>

            <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 text-[10px] font-black uppercase tracking-widest mb-2 animate-pulse">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" /> Driver Has Arrived Outside
            </div>

            <h2 className="text-2xl sm:text-3xl font-black text-white uppercase italic tracking-tight">
              I'm Outside!
            </h2>
            <p className="text-xs text-white/70 max-w-xs mt-1 leading-relaxed">
              <strong className="text-white">{driverName}</strong> has arrived outside with your Crave order #{shortId}.
            </p>
          </div>

          {/* Golden / Emerald PIN Box */}
          <div className="bg-gradient-to-br from-emerald-500/15 via-white/5 to-white/5 border-2 border-emerald-400/40 rounded-2xl p-5 mb-6 text-center shadow-inner">
            <div className="flex items-center justify-center gap-1.5 text-xs font-black uppercase tracking-wider text-emerald-400 mb-1.5">
              <Key size={16} /> Delivery Verification PIN
            </div>
            
            <div className="font-mono text-4xl sm:text-5xl font-black text-white tracking-[0.25em] py-2 text-center select-all drop-shadow-md">
              {order.deliveryPin || '1234'}
            </div>

            <p className="text-[11px] text-white/60 font-medium mt-1">
              Give this 4-digit PIN to the driver to securely receive your food package.
            </p>
          </div>

          {/* Delivery Address Reminder */}
          <div className="flex items-start gap-2.5 bg-white/5 border border-white/10 rounded-xl p-3 mb-6 text-xs text-white/70">
            <MapPin size={16} className="text-primary shrink-0 mt-0.5" />
            <span className="leading-snug">{order.location.address}</span>
          </div>

          {/* Action Buttons */}
          <div className="space-y-3">
            <button
              onClick={handleDismiss}
              className="w-full py-4 bg-emerald-500 hover:bg-emerald-400 text-stone-950 font-black text-sm uppercase tracking-wider rounded-xl shadow-lg shadow-emerald-500/30 transition-all flex items-center justify-center gap-2 cursor-pointer active:scale-[0.99]"
            >
              <CheckCircle2 size={18} />
              <span>I'm Heading Outside Now</span>
            </button>

            <div className="grid grid-cols-2 gap-2">
              {order.driverPhone ? (
                <>
                  <a
                    href={`tel:${order.driverPhone}`}
                    className="py-2.5 px-3 bg-white/10 hover:bg-white/15 border border-white/10 text-white font-bold text-xs rounded-xl flex items-center justify-center gap-1.5 transition-all text-center"
                  >
                    <Phone size={14} className="text-emerald-400" />
                    Call Driver
                  </a>
                  <button
                    onClick={() => openDriverWhatsApp(order.driverPhone)}
                    className="py-2.5 px-3 bg-[#25D366]/20 hover:bg-[#25D366]/30 border border-[#25D366]/40 text-[#25D366] font-bold text-xs rounded-xl flex items-center justify-center gap-1.5 transition-all cursor-pointer"
                  >
                    <MessageSquare size={14} />
                    WhatsApp
                  </button>
                </>
              ) : (
                <button
                  onClick={handleGoToTracking}
                  className="col-span-2 py-2.5 bg-white/10 hover:bg-white/15 border border-white/10 text-white font-bold text-xs rounded-xl flex items-center justify-center gap-1.5 transition-all cursor-pointer"
                >
                  <ExternalLink size={14} />
                  View Live on Map
                </button>
              )}
            </div>
          </div>
        </motion.div>
      </div>
    </AnimatePresence>
  );
}
