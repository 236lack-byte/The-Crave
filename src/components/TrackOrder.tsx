import React, { useState, useEffect } from 'react';
import { useAuth } from '../firebase';
import { db } from '../firebase';
import { collection, query, where, onSnapshot, orderBy, doc, updateDoc, getDoc } from 'firebase/firestore';
import { Link, useNavigate } from 'react-router-dom';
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
  AlertCircle
} from 'lucide-react';
import { cn } from '../lib/utils';
import { Order, OrderStatus } from '../types';
import { formatCurrency } from '../lib/utils';
import { motion, AnimatePresence } from 'motion/react';

interface DriverLocation {
  driverId: string;
  driverName: string;
  lat: number;
  lng: number;
  heading: number;
  speed: number;
  status: 'online' | 'offline';
  lastUpdated: any;
}

export default function TrackOrder() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [orders, setOrders] = useState<Order[]>([]);
  const [driverLocations, setDriverLocations] = useState<DriverLocation[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null);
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
        const restSnap = await getDoc(restRef);
        if (restSnap.exists()) {
          const rData = restSnap.data();
          const currentCount = rData.ratingCount || 0;
          const currentTotal = rData.totalRatings || ((rData.rating || 4.5) * (currentCount || 1));
          const newCount = currentCount + 1;
          const newTotal = currentTotal + ratingValue;
          const newAvg = Math.round((newTotal / newCount) * 10) / 10;
          await updateDoc(restRef, {
            rating: newAvg,
            ratingCount: newCount,
            totalRatings: newTotal
          });
        }
      }
    } catch (err) {
      console.error("Error submitting rating:", err);
      alert("Could not submit rating. Please try again.");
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
        
        // Auto-select the first active order if none is selected
        if (orderList.length > 0 && !selectedOrderId) {
          const firstActive = orderList.find(o => o.status !== 'delivered' && o.status !== 'cancelled');
          setSelectedOrderId(firstActive ? firstActive.id : orderList[0].id);
        }
        setLoading(false);
      },
      (error) => {
        console.error('Error fetching tracking orders:', error);
        setLoading(false);
      }
    );

    return () => unsubscribe();
  }, [user, selectedOrderId]);

  // Listen for active drivers for GPS tracking when food is out for delivery
  useEffect(() => {
    const q = query(collection(db, 'driver_locations'), where('status', '==', 'online'));
    const unsubscribe = onSnapshot(q, 
      (snapshot) => {
        const locs = snapshot.docs.map(doc => doc.data() as DriverLocation);
        setDriverLocations(locs);
      },
      (error) => console.error('Error listening to driver locations:', error)
    );
    return () => unsubscribe();
  }, []);

  if (loading) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center p-6 bg-[#0a0a0a] text-white">
        <Loader2 className="animate-spin text-primary" size={40} />
        <span className="text-xs font-bold uppercase tracking-wider text-white/40 mt-4 animate-pulse">Loading active tracks...</span>
      </div>
    );
  }

  const activeOrder = orders.find(o => o.id === selectedOrderId);
  const pastOrdersList = orders.filter(o => o.status === 'delivered' || o.status === 'cancelled');

  // Find nearby driver or broadcast driver info if order is out for delivery
  const primaryDriver = activeOrder?.status === 'out_for_delivery' 
    ? driverLocations[0] // Show an online tracking pointer safely
    : null;

  const getStatusStep = (status: OrderStatus) => {
    switch (status) {
      case 'pending':
      case 'paid':
        return 1;
      case 'preparing':
        return 2;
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

  const steps = [
    { title: 'Ordered', desc: 'Awaiting preparation', icon: ShoppingBag, val: 1 },
    { title: 'Kitchen', desc: 'Preparing culinary magic', icon: Utensils, val: 2 },
    { title: 'Ready', desc: 'Waiting for pickup', icon: PackageCheck, val: 3 },
    { title: 'Dispatch', desc: 'Out for delivery', icon: Truck, val: 4 },
    { title: 'Arrived', desc: 'Received & Enjoyed', icon: CheckCircle, val: 5 },
  ];

  const orderStep = activeOrder ? getStatusStep(activeOrder.status) : 0;

  return (
    <div className="relative min-h-screen text-white">
      {/* Background Layer */}
      <div className="fixed inset-0 z-0 bg-[#0a0a0a]">
        <div 
          className="absolute inset-0 bg-cover bg-center bg-no-repeat opacity-20 mix-blend-overlay"
          style={{ backgroundImage: `url('https://images.unsplash.com/photo-1555396273-367ea4eb4db5?auto=format&fit=crop&q=80&w=2074')` }}
        />
        <div className="absolute inset-0 bg-gradient-to-t from-black via-black/95 to-transparent" />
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
                        <h4 className="font-extrabold text-sm">#{item.id.slice(-6).toUpperCase()}</h4>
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
                        <div>
                          <h5 className="font-extrabold text-xs text-white capitalize">
                            {activeOrder.status === 'pending' || activeOrder.status === 'paid' ? 'Awaiting kitchen sign-off' : activeOrder.status.replace(/_/g, ' ')}
                          </h5>
                          <p className="text-[10px] text-white/40 font-medium">
                            {(activeOrder.status === 'pending' || activeOrder.status === 'paid') && 'We are notifying the restaurant partner to accept the preparation request.'}
                            {activeOrder.status === 'preparing' && 'The chef is busy preparing and packing your delicacies.'}
                            {activeOrder.status === 'ready_for_collection' && 'Ready for courier. A driver is on the way to pick it up.'}
                            {activeOrder.status === 'out_for_delivery' && 'A driver has secured your package and is on route to you.'}
                            {activeOrder.status === 'delivered' && 'Delivered successfully! Thank you for choosing The Crave.'}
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
                                    alert("Failed to update note.");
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

                {/* Map/Courier Tracking Details */}
                {!isCompressed && (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                  {/* Delivery Location Address details */}
                  <div className="bg-white/5 border border-white/10 rounded-[2rem] p-6 space-y-4">
                    <div className="flex items-center gap-1.5 text-[10px] font-bold text-white/30 uppercase tracking-widest mb-1">
                      <MapPin size={14} className="text-primary" /> Delivery Destination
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
                            {formatCurrency(activeOrder.serviceFee !== undefined ? activeOrder.serviceFee : 10)}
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
