import React, { useState, useEffect, useRef, useMemo } from 'react';
import { useAuth, db, handleFirestoreError, OperationType } from '../firebase';
import { 
  collection, 
  query, 
  onSnapshot, 
  doc, 
  updateDoc, 
  addDoc,
  where, 
  orderBy, 
  getDoc, 
  getDocs,
  setDoc, 
  deleteDoc,
  serverTimestamp 
} from 'firebase/firestore';
import { OperatingSchedule, OperatingHours, Order, Restaurant, FoodProduct, AuthorizedUser, MenuAddOnGroup, MenuExtraGroup, MenuExtraItem } from '../types';
import { findAndQueueDrivers, moveToNextDriver } from '../utils/assignment';
import { isRestaurantOpen, formatCurrency, cn, toISODate, getSaleInfo } from '../lib/utils';
import { calculatePaystackFee } from '../lib/payouts';
import { playOrderAlarm, stopOrderAlarm } from '../lib/sound';
import { 
  Store, 
  Package, 
  Clock, 
  CheckCircle, 
  ChefHat, 
  Utensils, 
  Loader2, 
  Settings, 
  LogOut,
  Bell,
  ArrowLeft,
  Info,
  MapPin,
  Zap,
  ArrowRight,
  LocateFixed,
  Plus,
  Edit2,
  Trash2,
  Upload,
  X,
  TriangleAlert,
  AlertCircle,
  ImagePlus,
  Percent,
  Sparkles,
  Tag,
  Layers
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import imageCompression from 'browser-image-compression';
import RestaurantAgreementGate from './RestaurantAgreementGate';

interface AdOption {
  id: string;
  price: number;
  label: string;
  activeFrom: Date;
  expiresAt: Date;
  periodText: string;
}

const getAdOptionsForDay = (date: Date = new Date()): AdOption[] => {
  const day = date.getDay(); // 0 = Sunday, 1 = Monday, 2 = Tuesday, 3 = Wednesday, 4 = Thursday, 5 = Friday, 6 = Saturday
  const options: AdOption[] = [];

  if (day >= 0 && day <= 3) {
    // Sunday to Wednesday: Launch your 2-day banner promo now! for R50
    // "Launch your 2-day banner promo now! for R50" post a burner image lasting 2 days only and gets automatically taken down thursday 23:59
    const start2Day = new Date(date); // starts now
    
    const exp2Day = new Date(date);
    // Find Thursday of current week. Thursday is day 4.
    exp2Day.setDate(date.getDate() + (4 - day));
    exp2Day.setHours(23, 59, 59, 999);

    options.push({
      id: '2day_promo',
      price: 50,
      label: 'Launch your 2-day banner promo now! for R50',
      activeFrom: start2Day,
      expiresAt: exp2Day,
      periodText: '2-Day Promo (R50)'
    });

    // Sunday or Monday add option underneath it: Or launch your 4-day banner promo now! for R150
    // "Or launch your 4-day banner promo now! for R150" post a burner image lasting 4 days only and gets automatically taken down thursday 23:59
    if (day === 0 || day === 1) {
      const start4Day = new Date(date); // starts now
      
      const exp4Day = new Date(date);
      exp4Day.setDate(date.getDate() + (4 - day));
      exp4Day.setHours(23, 59, 59, 999);

      options.push({
        id: '4day_promo',
        price: 150,
        label: 'Or launch your 4-day banner promo now! for R150',
        activeFrom: start4Day,
        expiresAt: exp4Day,
        periodText: '4-Day Promo (R150)'
      });
    }
  } else if (day === 4 || day === 5) {
    // Thursday & Friday: Launch your Friday-Sunday banner promo now for R150!
    // "Launch your Friday-Sunday banner promo now for R150!" post a burner image lasting 3 days only and get automatically taken down sunday 23:59
    const startFriSun = new Date(date); // starts now
    
    const expFriSun = new Date(date);
    // Find Sunday of current week. Thursday (4) to Sunday is 3 days. Friday (5) to Sunday is 2 days.
    expFriSun.setDate(date.getDate() + (7 - day));
    expFriSun.setHours(23, 59, 59, 999);

    options.push({
      id: 'frisun_promo',
      price: 150,
      label: 'Launch your Friday-Sunday banner promo now for R150!',
      activeFrom: startFriSun,
      expiresAt: expFriSun,
      periodText: 'Friday-Sunday Promo (R150)'
    });
  } else if (day === 6) {
    // Saturday: Launch your Sat-Sun banner promo now for R100!
    // "Launch your Sat-Sun banner promo now for R100!" post a burner image lasting 2 days only and gets automatically taken down sunday 23:59
    const startSatSun = new Date(date); // starts now
    
    const expSatSun = new Date(date);
    expSatSun.setDate(date.getDate() + 1); // Sunday of current week (tomorrow)
    expSatSun.setHours(23, 59, 59, 999);

    options.push({
      id: 'satsun_promo',
      price: 100,
      label: 'Launch your Sat-Sun banner promo now for R100!',
      activeFrom: startSatSun,
      expiresAt: expSatSun,
      periodText: 'Sat-Sun Promo (R100)'
    });
  }

  return options;
};

export default function RestaurantPortal() {
  const { user, profile, logout } = useAuth();
  
  const parseOrderDate = (val: any): Date => {
    if (!val) return new Date(0);
    if (typeof val.toDate === 'function') return val.toDate();
    if (typeof val === 'object' && val.seconds !== undefined) return new Date(val.seconds * 1000);
    const d = new Date(val);
    return isNaN(d.getTime()) ? new Date(0) : d;
  };

  const [restaurant, setRestaurant] = useState<Restaurant | null>(null);
  const [assignedRestaurants, setAssignedRestaurants] = useState<Restaurant[]>([]);
  const [showRestaurantModal, setShowRestaurantModal] = useState<boolean>(false);
  const [orders, setOrders] = useState<Order[]>([]);
  const [products, setProducts] = useState<FoodProduct[]>([]);
  const [driverLocations, setDriverLocations] = useState<any[]>([]);
  const [activeTab, setActiveTab] = useState<'orders' | 'menu' | 'settings'>('orders');
  const [ordersTab, setOrdersTab] = useState<'active' | 'history'>('active');
  const [dateRange, setDateRange] = useState<{ from: string; to: string }>({
    from: new Date(new Date().setDate(new Date().getDate() - 7)).toISOString().split('T')[0],
    to: new Date().toISOString().split('T')[0]
  });
  const [authUserInfo, setAuthUserInfo] = useState<AuthorizedUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [editingProduct, setEditingProduct] = useState<FoodProduct | null>(null);
  const [isAddingProduct, setIsAddingProduct] = useState(false);

  const [addOnGroups, setAddOnGroups] = useState<MenuAddOnGroup[]>([]);
  const [extraGroups, setExtraGroups] = useState<MenuExtraGroup[]>([]);
  const [editingAddOnGroup, setEditingAddOnGroup] = useState<MenuAddOnGroup | null>(null);
  const [isAddingAddOnGroup, setIsAddingAddOnGroup] = useState(false);
  const [editingExtraGroup, setEditingExtraGroup] = useState<MenuExtraGroup | null>(null);
  const [isAddingExtraGroup, setIsAddingExtraGroup] = useState(false);

  const [adImages, setAdImages] = useState<any[]>([]);
  const [isUploadingAd, setIsUploadingAd] = useState(false);
  const [adUploadError, setAdUploadError] = useState<string | null>(null);
  const [adUploadSuccess, setAdUploadSuccess] = useState<string | null>(null);
  const adFileInputRef = useRef<HTMLInputElement>(null);

  // Outlet / Restaurant free monthly ad posts tracking based on commission rate tier:
  // 18% commission = 8 free ad banners per month
  // 16% commission = 4 free ad banners per month
  // 13% commission = 2 free ad banners per month
  const currentCommissionRate = Number(restaurant?.commissionPercentage ?? 13);
  const freeMonthlyAllowance = useMemo(() => {
    if (currentCommissionRate >= 18) return 8;
    if (currentCommissionRate >= 16) return 4;
    return 2;
  }, [currentCommissionRate]);

  const currentMonthOutletAdPostsCount = useMemo(() => {
    const now = new Date();
    const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);
    return adImages.filter(ad => {
      const created = new Date(ad.createdAt);
      return !isNaN(created.getTime()) && created >= startOfMonth;
    }).length;
  }, [adImages]);

  const freeOutletAdsRemaining = Math.max(0, freeMonthlyAllowance - currentMonthOutletAdPostsCount);

  const [settings, setSettings] = useState<any>(null);
  const [activeAdOption, setActiveAdOption] = useState<AdOption | null>(null);
  const [pendingAdData, setPendingAdData] = useState<{
    imageUrl: string;
    price: number;
    activeFrom: Date;
    expiresAt: Date;
    periodText: string;
  } | null>(null);
  const [isPaying, setIsPaying] = useState(false);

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

  const [restaurantCommissionRate, setRestaurantCommissionRate] = useState<string>('13');
  const [commissionError, setCommissionError] = useState<string | null>(null);
  const [commissionSuccess, setCommissionSuccess] = useState<string | null>(null);

  useEffect(() => {
    if (restaurant) {
      setRestaurantCommissionRate(String(restaurant.commissionPercentage ?? 13));
    }
  }, [restaurant?.commissionPercentage]);

  const handleSaveCommissionRate = async () => {
    if (!restaurant) return;
    setCommissionError(null);
    setCommissionSuccess(null);
    const rate = Number(restaurantCommissionRate);
    if (isNaN(rate) || rate < 13 || rate > 18) {
      setCommissionError('Commission rate must be between 13% and 18%');
      return;
    }

    const currentRate = Number(restaurant.commissionPercentage ?? 13);

    // Anti-tinkering downgrade check:
    // If restaurant tries to reduce commission rate, verify they don't exceed the target tier's free banner allowance
    if (rate < currentRate) {
      const targetAllowance = rate >= 18 ? 8 : (rate >= 16 ? 4 : 2);
      if (currentMonthOutletAdPostsCount > targetAllowance) {
        const excess = currentMonthOutletAdPostsCount - targetAllowance;
        if (targetAllowance === 4) {
          setCommissionError(
            `Cannot reduce commission rate to 16%. You have used ${currentMonthOutletAdPostsCount} free ad banners this month (18% tier limit: 8). To reduce your rate to 16%, you must delete at least ${excess} ad banner(s) so that at most 4 remain.`
          );
        } else {
          setCommissionError(
            `Cannot reduce commission rate to 13%. You have used ${currentMonthOutletAdPostsCount} free ad banners this month. To reduce your rate to 13%, you must delete at least ${excess} ad banner(s) so that at most 2 remain.`
          );
        }
        return;
      }
    }

    try {
      await updateDoc(doc(db, 'restaurants', restaurant.id), {
        commissionPercentage: rate
      });
      setRestaurant({ ...restaurant, commissionPercentage: rate });
      setCommissionSuccess(
        rate > currentRate
          ? `Commission rate increased to ${rate}%! You now have access to ${rate >= 18 ? 8 : 4} free ad banners per month.`
          : 'Commission rate updated successfully!'
      );
    } catch (err: any) {
      setCommissionError(err.message || 'Failed to update commission rate');
    }
  };

  const handleSettlePenalty = async () => {
    if (!restaurant) return;
    try {
      await updateDoc(doc(db, 'restaurants', restaurant.id), {
        penaltyDebt: 0
      });
      setRestaurant({ ...restaurant, penaltyDebt: 0 });
      setBatchMessage({ type: 'success', text: 'Outstanding R5.00 penalty successfully cleared and settled!' });
    } catch (err: any) {
      console.error('Error settling penalty:', err);
      setBatchMessage({ type: 'error', text: err.message || 'Failed to settle penalty.' });
    }
  };

  const handleAdImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !restaurant) return;

    if (file.size > 20 * 1024 * 1024) {
      setAdUploadError('File is too large. Max size is 20MB.');
      return;
    }

    setIsUploadingAd(true);
    setAdUploadError(null);
    setAdUploadSuccess(null);

    try {
      const options = {
        maxSizeMB: 0.3, // ~300KB for high-quality compression and safe Firestore size
        maxWidthOrHeight: 1280,
        useWebWorker: true,
      };

      const compressedFile = await imageCompression(file, options);
      
      const reader = new FileReader();
      reader.readAsDataURL(compressedFile);
      reader.onloadend = async () => {
        try {
          const base64data = reader.result as string;
          const pricing = activeAdOption;
          
          if (!pricing) {
            setAdUploadError('No promotional ad option selected. Please select an option first.');
            setIsUploadingAd(false);
            return;
          }
          
          setPendingAdData({
            imageUrl: base64data,
            price: pricing.price,
            activeFrom: pricing.activeFrom,
            expiresAt: pricing.expiresAt,
            periodText: pricing.periodText
          });

          setIsUploadingAd(false);
          if (adFileInputRef.current) adFileInputRef.current.value = '';
        } catch (err: any) {
          console.error('Error preparing ad image:', err);
          setAdUploadError('Failed to prepare promotional image: ' + (err.message || ''));
          setIsUploadingAd(false);
        }
      };
    } catch (err: any) {
      console.error('Ad Compression error:', err);
      setAdUploadError('Failed to process image. Please try another one.');
      setIsUploadingAd(false);
    }
  };

  const handlePostFreeAdBanner = async () => {
    if (!pendingAdData || !restaurant) return;
    if (freeOutletAdsRemaining <= 0) {
      handlePaystackPayment();
      return;
    }

    setIsPaying(true);
    setAdUploadError(null);

    try {
      const adId = 'ad_' + Math.random().toString(36).substring(2, 9);
      await setDoc(doc(db, 'ad_images', adId), {
        id: adId,
        restaurantId: restaurant.id,
        restaurantName: restaurant.name,
        imageUrl: pendingAdData.imageUrl,
        status: 'pending',
        createdAt: new Date().toISOString(),
        activeFrom: pendingAdData.activeFrom.toISOString(),
        expiresAt: pendingAdData.expiresAt.toISOString(),
        pricePaid: 0,
        isFreePost: true,
        paystackReference: 'free_monthly_allowance'
      });

      const remainingAfter = Math.max(0, freeOutletAdsRemaining - 1);
      setAdUploadSuccess(`🎁 Free promotional ad banner posted & uploaded for owner approval successfully! (${remainingAfter} free posts remaining this month)`);
      setPendingAdData(null);
    } catch (err: any) {
      console.error('Error posting free ad banner:', err);
      setAdUploadError('Failed to post free ad banner: ' + (err.message || ''));
    } finally {
      setIsPaying(false);
    }
  };

  const handleDeleteAdImage = async (adId: string) => {
    if (!window.confirm('Are you sure you want to delete this promotional ad image?')) return;
    try {
      await deleteDoc(doc(db, 'ad_images', adId));
      setAdUploadSuccess('Promotional ad deleted successfully.');
    } catch (err: any) {
      console.error('Error deleting ad image:', err);
      setAdUploadError('Failed to delete promotional image: ' + (err.message || ''));
    }
  };

  const handlePaystackPayment = () => {
    if (!pendingAdData || !restaurant) return;
    
    const paystackKey = settings?.bankDetails?.paystackPublicKey || import.meta.env.VITE_PAYSTACK_PUBLIC_KEY;
    if (!paystackKey) {
      setAdUploadError('Paystack public key is not configured in the business settings.');
      return;
    }

    setIsPaying(true);
    setAdUploadError(null);

    const reference = 'ad_pay_' + new Date().getTime().toString() + '_' + Math.random().toString(36).substring(2, 5);

    try {
      if (!(window as any).PaystackPop) {
        // Fallback or script load if not yet fully loaded
        const script = document.createElement('script');
        script.src = 'https://js.paystack.co/v1/inline.js';
        script.async = true;
        script.onload = () => {
          triggerPaystackInline(paystackKey, reference);
        };
        script.onerror = () => {
          setIsPaying(false);
          setAdUploadError('Failed to load Paystack payment script. Please check your connection.');
        };
        document.body.appendChild(script);
      } else {
        triggerPaystackInline(paystackKey, reference);
      }
    } catch (err: any) {
      console.error('Paystack load error:', err);
      setIsPaying(false);
      setAdUploadError('Failed to trigger Paystack: ' + (err.message || ''));
    }
  };

  const triggerPaystackInline = (paystackKey: string, reference: string) => {
    try {
      const handler = (window as any).PaystackPop.setup({
        key: paystackKey,
        email: profile?.email || user?.email || 'restaurant@thecrave.co.za',
        amount: Math.round(pendingAdData.price * 100),
        currency: 'ZAR',
        ref: reference,
        callback: (response: any) => {
          setIsPaying(false);
          (async () => {
            try {
              // Verify payment
              const verifyResp = await fetch(`/api/paystack/verify/${response.reference}`);
              const verifyResult = await verifyResp.json();
              
              if (verifyResult.status === 'success') {
                const adId = 'ad_' + Math.random().toString(36).substring(2, 9);
                await setDoc(doc(db, 'ad_images', adId), {
                  id: adId,
                  restaurantId: restaurant.id,
                  restaurantName: restaurant.name,
                  imageUrl: pendingAdData.imageUrl,
                  status: 'pending',
                  createdAt: new Date().toISOString(),
                  activeFrom: pendingAdData.activeFrom.toISOString(),
                  expiresAt: pendingAdData.expiresAt.toISOString(),
                  pricePaid: pendingAdData.price,
                  paystackReference: response.reference
                });

                setAdUploadSuccess(`Promotional ad banner paid (R${pendingAdData.price}) & uploaded for owner approval successfully!`);
                setPendingAdData(null);
              } else {
                setAdUploadError('Payment verification failed: ' + (verifyResult.message || 'Please contact support.'));
              }
            } catch (verifyErr: any) {
              console.error('Error verifying paystack payment:', verifyErr);
              setAdUploadError('Payment verification failed. Please try again.');
            }
          })();
        },
        onClose: () => {
          setIsPaying(false);
        }
      });
      handler.openIframe();
    } catch (err: any) {
      console.error('Error in Paystack Pop Setup:', err);
      setIsPaying(false);
      setAdUploadError('Paystack initialization failed. Please contact admin.');
    }
  };

  const [selectedOrderIds, setSelectedOrderIds] = useState<string[]>([]);
  const [batchMessage, setBatchMessage] = useState<{ type: 'success' | 'error' | 'warning'; text: string } | null>(null);

  const calculateDistance = (lat1: number, lon1: number, lat2: number, lon2: number): number => {
    const R = 6371; // Radius of the earth in km
    const dLat = (lat2 - lat1) * Math.PI / 180;
    const dLon = (lon2 - lon1) * Math.PI / 180;
    const a = 
      Math.sin(dLat/2) * Math.sin(dLat/2) +
      Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) * 
      Math.sin(dLon/2) * Math.sin(dLon/2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1-a));
    return R * c; // Distance in km
  };

  const getBatchCountdown = (order: Order) => {
    if (!order.batchCreatedAt) return '';
    const elapsed = Math.floor((Date.now() - new Date(order.batchCreatedAt).getTime()) / 1000);
    const remaining = Math.max(0, 600 - elapsed);
    const mins = Math.floor(remaining / 60);
    const secs = remaining % 60;
    return `${mins}:${secs < 10 ? '0' : ''}${secs}`;
  };

  const handleBatchOrders = async () => {
    if (!restaurant) return;
    setBatchMessage(null);

    const ordersToBatch = activeOrders.filter(o => selectedOrderIds.includes(o.id));
    if (ordersToBatch.length < 2) {
      setBatchMessage({ type: 'error', text: 'Please select at least 2 orders to batch.' });
      return;
    }

    if (ordersToBatch.length > 3) {
      setBatchMessage({ type: 'error', text: 'Cannot batch: A single batch cannot exceed 3 orders.' });
      return;
    }

    // Validate status - can only batch pending/preparing/paid/ready_for_collection orders that are not already assigned to drivers
    const invalidStatusOrder = ordersToBatch.find(o => !['pending', 'preparing', 'paid', 'ready_for_collection'].includes(o.status));
    if (invalidStatusOrder) {
      setBatchMessage({ type: 'error', text: `Cannot batch: Order #${invalidStatusOrder.id.slice(-6).toUpperCase()} is already ${invalidStatusOrder.status}.` });
      return;
    }

    // Validate they aren't already assigned to a driver
    const alreadyAssigned = ordersToBatch.find(o => o.driverId);
    if (alreadyAssigned) {
      setBatchMessage({ type: 'error', text: `Cannot batch: Order #${alreadyAssigned.id.slice(-6).toUpperCase()} is already assigned to a driver.` });
      return;
    }

    // Validate they aren't already part of another batch
    const alreadyBatched = ordersToBatch.find(o => o.batchId);
    if (alreadyBatched) {
      setBatchMessage({ type: 'error', text: `Cannot batch: Order #${alreadyBatched.id.slice(-6).toUpperCase()} is already in another batch.` });
      return;
    }

    // Validate maximum customer distance constraint of 2.5km
    for (let i = 0; i < ordersToBatch.length; i++) {
      for (let j = i + 1; j < ordersToBatch.length; j++) {
        const o1 = ordersToBatch[i];
        const o2 = ordersToBatch[j];
        if (o1.location?.lat && o1.location?.lng && o2.location?.lat && o2.location?.lng) {
          const dist = calculateDistance(o1.location.lat, o1.location.lng, o2.location.lat, o2.location.lng);
          if (dist > 2.5) {
            setBatchMessage({ type: 'error', text: `Cannot batch: Distance between ${o1.customerName} and ${o2.customerName} is ${dist.toFixed(2)}km (maximum allowed is 2.5km).` });
            return;
          }
        }
      }
    }

    try {
      const newBatchId = 'batch_' + Math.random().toString(36).substring(2, 9);
      const batchCreatedAt = new Date().toISOString();
      const basePercentage = restaurant.commissionPercentage ?? 13;
      const outstandingPenalty = restaurant.penaltyDebt ?? 0;
      const hasOutstandingPenalty = outstandingPenalty > 0;

      // Calculate sum of product subtotals to see if we waive Small Order Fee (>= R150)
      const batchTotalSubtotal = ordersToBatch.reduce((sum, o) => {
        const subtotal = o.items.reduce((s, item) => s + (item.price * item.quantity), 0);
        return sum + subtotal;
      }, 0);

      const shouldWaiveSmallOrderFee = batchTotalSubtotal >= 150;

      // Batch and update in Firestore
      for (let idx = 0; idx < ordersToBatch.length; idx++) {
        const o = ordersToBatch[idx];
        const isFirst = idx === 0;

        // Structured Commission: First order stays at base rate. Additional orders drop to 10%
        // Ledger Priority Hierarchy: Outstanding penalties lock the 10% discount, keeping them at base rate.
        const appliedPercentage = isFirst
          ? basePercentage
          : (hasOutstandingPenalty ? basePercentage : 10);

        // Handle Small Order Fee waive adjustments
        let finalSmallOrderFee = o.smallOrderFee || 0;
        let newTotalAmount = o.totalAmount;
        if (shouldWaiveSmallOrderFee && o.smallOrderFee && o.smallOrderFee > 0) {
          finalSmallOrderFee = 0;
          newTotalAmount = o.totalAmount - o.smallOrderFee;
        }

        await updateDoc(doc(db, 'orders', o.id), {
          batchId: newBatchId,
          batchStatus: 'pending',
          batchCreatedAt,
          isFirstInBatch: isFirst,
          batchAddedOrder: !isFirst,
          appliedCommissionPercentage: appliedPercentage,
          smallOrderFee: finalSmallOrderFee,
          totalAmount: newTotalAmount,
          splitFromThreeOrderBatchDueToNoCar: false
        });
      }

      setSelectedOrderIds([]);
      
      let message = `Batch created successfully! ${ordersToBatch.length} orders batched.`;
      if (shouldWaiveSmallOrderFee) {
        message += ` Small Order Fee waived for this batch!`;
      }
      if (hasOutstandingPenalty) {
        message += ` Note: Batch discounts (10%) remain LOCKED due to R${outstandingPenalty.toFixed(2)} outstanding penalty debt.`;
        setBatchMessage({ type: 'warning', text: message });
      } else {
        setBatchMessage({ type: 'success', text: message });
      }
    } catch (err: any) {
      console.error('Error creating batch:', err);
      setBatchMessage({ type: 'error', text: err.message || 'Failed to create batch.' });
    }
  };

  const handleDissolveBatch = async (targetBatchId: string) => {
    if (!restaurant) return;
    setBatchMessage(null);

    // Get all orders that have this batch ID
    const batchOrders = orders.filter(o => o.batchId === targetBatchId);
    if (batchOrders.length === 0) return;

    // Check if the batch is ready or if ready to collect was pressed.
    // If orders are still in pending batch status and haven't reached 'ready' / 'ready_for_collection',
    // show a clear message instead of attempting invalid update or failing security rules.
    const isAutoTimeout = batchOrders.every(o => {
      if (!o.batchCreatedAt) return false;
      const elapsed = Math.floor((Date.now() - new Date(o.batchCreatedAt).getTime()) / 1000);
      return elapsed >= 600;
    });

    const isAnyNotReady = batchOrders.some(o => o.batchStatus !== 'ready' && o.status !== 'ready_for_collection');

    if (isAnyNotReady && !isAutoTimeout) {
      setBatchMessage({
        type: 'error',
        text: 'Cannot separate without pressing ready to collect in order to match the security rules.'
      });
      return;
    }

    try {
      let takebackAccumulator = 0;
      let activeDiscountReturnAccumulator = 0;
      let wasSmallOrderFeeWaived = false;
      const basePercentage = restaurant.commissionPercentage ?? 13;

      for (const o of batchOrders) {
        // Calculate the 3% discount amount for this order
        const appliedPercentage = o.appliedCommissionPercentage ?? basePercentage;
        const subtotal = o.items.reduce((s, item) => s + (item.price * item.quantity), 0);
        const discountAmount = appliedPercentage < basePercentage
          ? (subtotal * (basePercentage - appliedPercentage)) / 100
          : 0;

        if (['delivered', 'paid'].includes(o.status) && appliedPercentage < basePercentage) {
          takebackAccumulator += discountAmount;
        } else if (appliedPercentage < basePercentage) {
          activeDiscountReturnAccumulator += discountAmount;
        }

        // Revert Small Order Fee if its individual subtotal is < R150 and it was waived
        let restoredSmallOrderFee = o.smallOrderFee || 0;
        let restoredTotalAmount = o.totalAmount;
        const individualSubtotal = o.items.reduce((s, item) => s + (item.price * item.quantity), 0);
        if (individualSubtotal < 150 && (!o.smallOrderFee || o.smallOrderFee === 0)) {
          // Standard Small Order Fee is R5.00 in checkout
          restoredSmallOrderFee = 5;
          restoredTotalAmount = o.totalAmount + 5;
          wasSmallOrderFeeWaived = true;
        }

        await updateDoc(doc(db, 'orders', o.id), {
          batchId: null,
          batchStatus: null,
          batchCreatedAt: null,
          isFirstInBatch: null,
          batchAddedOrder: null,
          appliedCommissionPercentage: null,
          smallOrderFee: restoredSmallOrderFee,
          totalAmount: restoredTotalAmount
        });

        // If the order was ready for collection, re-trigger driver queue search for this now-separated order
        if (o.status === 'ready_for_collection') {
          const updatedOrderForQueue = {
            ...o,
            batchId: undefined,
            batchStatus: undefined,
            isFirstInBatch: undefined,
            batchAddedOrder: undefined,
            appliedCommissionPercentage: undefined,
            smallOrderFee: restoredSmallOrderFee,
            totalAmount: restoredTotalAmount
          } as Order;
          await findAndQueueDrivers(db, updatedOrderForQueue, restaurant);
        }
      }

      // Discount Return Engine: Restaurants are allowed to choose not to batch orders.
      // If a batch is dissolved, only take back the discount given to them (adjusting commission back to baseline).
      let penaltyAccumulator = 0;
      if (wasSmallOrderFeeWaived) {
        // Only return the discount given (no flat R5 clawback penalty charged)
        penaltyAccumulator = takebackAccumulator + activeDiscountReturnAccumulator;
        // Do not double-add delivered takebacks to pendingTakebackAmount
        takebackAccumulator = 0;
      }

      const currentTakeback = restaurant.pendingTakebackAmount ?? 0;
      const newTakeback = currentTakeback + takebackAccumulator;

      const currentPenalty = restaurant.penaltyDebt ?? 0;
      const newPenalty = currentPenalty + penaltyAccumulator;

      const updatePayload: any = {};
      if (takebackAccumulator > 0) {
        updatePayload.pendingTakebackAmount = newTakeback;
      }
      if (penaltyAccumulator > 0) {
        updatePayload.penaltyDebt = newPenalty;
      }

      if (Object.keys(updatePayload).length > 0) {
        await updateDoc(doc(db, 'restaurants', restaurant.id), updatePayload);
        setRestaurant({
          ...restaurant,
          ...updatePayload
        });

        let successMessage = `Batch dissolved.`;
        if (takebackAccumulator > 0) {
          successMessage += ` Recovered R${takebackAccumulator.toFixed(2)} in commission takeback.`;
        }
        if (penaltyAccumulator > 0) {
          successMessage += ` The promotional discount given (R${penaltyAccumulator.toFixed(2)}) has been taken back as orders are no longer batched.`;
        }
        setBatchMessage({ type: 'success', text: successMessage });
      } else {
        setBatchMessage({ type: 'success', text: 'Batch dissolved successfully.' });
      }
    } catch (err: any) {
      console.error('Error dissolving batch:', err);
      const isPermissionOrRuleError = err?.message?.includes('permission') || err?.code === 'permission-denied';
      setBatchMessage({
        type: 'error',
        text: isPermissionOrRuleError
          ? 'Cannot separate without pressing ready to collect in order to match the security rules.'
          : (err.message || 'Cannot separate without pressing ready to collect in order to match the security rules.')
      });
    }
  };

  const handleMarkBatchReady = async (targetBatchId: string) => {
    if (!restaurant) return;
    setBatchMessage(null);

    const batchOrders = orders.filter(o => o.batchId === targetBatchId && o.status !== 'cancelled');
    if (batchOrders.length === 0) return;

    try {
      // Update all orders in the batch to ready_for_collection and status = ready
      for (const bo of batchOrders) {
        await updateDoc(doc(db, 'orders', bo.id), {
          status: 'ready_for_collection',
          batchStatus: 'ready'
        });
      }

      // Trigger automatic driver assignment on the first order representing the batch
      const firstOrder = batchOrders.find(o => o.isFirstInBatch) || batchOrders[0];
      if (firstOrder) {
        await findAndQueueDrivers(db, firstOrder, restaurant);
      }

      setBatchMessage({ type: 'success', text: 'All orders in batch marked Ready for Collection!' });
    } catch (err: any) {
      console.error('Error marking batch ready:', err);
      setBatchMessage({ type: 'error', text: err.message || 'Failed to mark batch ready.' });
    }
  };

  useEffect(() => {
    const q = query(collection(db, 'driver_locations'), where('status', '==', 'online'));
    const unsubDrivers = onSnapshot(q, (snapshot) => {
      setDriverLocations(snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() })));
    });
    return () => unsubDrivers();
  }, []);

  useEffect(() => {
    const interval = setInterval(() => {
      const processedBatches = new Set<string>();
      orders.forEach((order) => {
        // Driver offer timeout
        if (
          order.status === 'ready_for_collection' &&
          order.assignmentStatus === 'offered' &&
          order.assignmentOfferTime
        ) {
          const offerTime = new Date(order.assignmentOfferTime).getTime();
          const elapsed = Math.floor((Date.now() - offerTime) / 1000);
          if (elapsed >= 60) {
            moveToNextDriver(db, order);
          }
        }

        // Automatic batch countdown check (strict 5-minute/300s dissolution for pending batches)
        if (order.batchId && order.batchStatus === 'pending' && order.batchCreatedAt && !processedBatches.has(order.batchId)) {
          processedBatches.add(order.batchId);
          const createdAtTime = new Date(order.batchCreatedAt).getTime();
          const elapsed = Math.floor((Date.now() - createdAtTime) / 1000);
          if (elapsed >= 300) { // 5 minutes
            console.log(`Automatic 5-minute timeout: Dissolving batch ${order.batchId}`);
            handleDissolveBatch(order.batchId);
          }
        }
      });
    }, 1000);
    return () => clearInterval(interval);
  }, [orders, restaurant]);

  const selectRestaurant = (selectedRest: Restaurant) => {
    setRestaurant(selectedRest);
    if (user?.email) {
      localStorage.setItem(`crave_selected_restaurant_${user.email}`, selectedRest.id);
    }
    setShowRestaurantModal(false);
  };

  useEffect(() => {
    if (!user?.email) return;

    const fetchAuthAndRestaurants = async () => {
      try {
        setLoading(true);
        let authData: AuthorizedUser | null = null;
        const authDoc = await getDoc(doc(db, 'authorized_users', user.email!));
        if (authDoc.exists()) {
          authData = authDoc.data() as AuthorizedUser;
          setAuthUserInfo(authData);
        } else {
          const qAuth = query(collection(db, 'authorized_users'), where('email', '==', user.email!));
          const snapAuth = await getDocs(qAuth);
          if (!snapAuth.empty) {
            authData = snapAuth.docs[0].data() as AuthorizedUser;
            setAuthUserInfo(authData);
          }
        }

        // Fetch user profile
        const qProfile = query(collection(db, 'users'), where('email', '==', user.email!));
        const snapProfile = await getDocs(qProfile);
        const userProfile = !snapProfile.empty ? snapProfile.docs[0].data() as any : null;

        const restaurantMap = new Map<string, Restaurant>();

        // 1. Direct restaurantId from authorized_users or userProfile
        const linkedIds = [authData?.restaurantId, userProfile?.restaurantId].filter(Boolean) as string[];
        for (const rid of linkedIds) {
          try {
            const restDoc = await getDoc(doc(db, 'restaurants', rid));
            if (restDoc.exists()) {
              restaurantMap.set(restDoc.id, { id: restDoc.id, ...restDoc.data() } as Restaurant);
            }
          } catch (e) {
            console.warn("Error fetching linked restaurant doc:", e);
          }
        }

        // 2. Query restaurants where ownerEmail, assignedEmail, or email matches user.email
        const emailFields = ['ownerEmail', 'assignedEmail', 'email', 'createdBy'];
        for (const field of emailFields) {
          try {
            const q = query(collection(db, 'restaurants'), where(field, '==', user.email!));
            const snap = await getDocs(q);
            snap.docs.forEach(d => {
              restaurantMap.set(d.id, { id: d.id, ...d.data() } as Restaurant);
            });
          } catch (e) {
            // Field might not be indexed or query might fail silently
          }
        }

        // 3. Admin / Senior Admin / Owner access to all restaurants
        const authRole = authData?.role as string | undefined;
        const profRole = userProfile?.role as string | undefined;
        const isAdminOrOwner = user.email === '236lack@gmail.com' || 
          authRole === 'admin' || 
          authRole === 'admin_senior' || 
          authRole === 'owner' || 
          profRole === 'admin' || 
          profRole === 'admin_senior' || 
          profRole === 'owner';

        if (isAdminOrOwner) {
          try {
            const allRestSnap = await getDocs(collection(db, 'restaurants'));
            allRestSnap.docs.forEach(d => {
              restaurantMap.set(d.id, { id: d.id, ...d.data() } as Restaurant);
            });
          } catch (e) {
            console.warn("Error fetching all restaurants for admin:", e);
          }
        }

        // 4. Franchise HQ child outlets
        const currentFound = Array.from(restaurantMap.values());
        for (const r of currentFound) {
          if (r.isFranchise && !r.franchiseId) {
            try {
              const qOutlets = query(collection(db, 'restaurants'), where('franchiseId', '==', r.id));
              const snapOutlets = await getDocs(qOutlets);
              snapOutlets.docs.forEach(d => {
                restaurantMap.set(d.id, { id: d.id, ...d.data() } as Restaurant);
              });
            } catch (e) {
              console.warn("Error fetching franchise outlets:", e);
            }
          }
        }

        const restaurantList = Array.from(restaurantMap.values());
        setAssignedRestaurants(restaurantList);

        if (restaurantList.length > 0) {
          if (!authData) {
            setAuthUserInfo({
              email: user.email!,
              role: (userProfile?.role as any) || 'restaurant',
              accessCode: '',
              restaurantId: restaurantList[0].id
            });
          }

          const savedId = localStorage.getItem(`crave_selected_restaurant_${user.email!}`);
          const match = restaurantList.find(r => r.id === savedId);
          if (match) {
            setRestaurant(match);
          } else {
            setRestaurant(restaurantList[0]);
          }
        }

        setLoading(false);
      } catch (error) {
        console.error('Error fetching restaurant info:', error);
        setLoading(false);
      }
    };

    fetchAuthAndRestaurants();
  }, [user]);

  // Sync restaurant address with linked account profile if needed
  useEffect(() => {
    // If the user has a restaurantId that matches this restaurant, we can sync
    if (restaurant && profile && (profile.restaurantId === restaurant.id)) {
      const profileAddress = profile.location?.address;
      const profileLat = profile.location?.lat;
      const profileLng = profile.location?.lng;

      // Use a more stable check to avoid infinite loops with floats or NaN
      const isDifferent = (
        (profileAddress && profileAddress !== restaurant.address) ||
        (typeof profileLat === 'number' && !isNaN(profileLat) && Math.abs(profileLat - (restaurant.lat || 0)) > 0.000001) ||
        (typeof profileLng === 'number' && !isNaN(profileLng) && Math.abs(profileLng - (restaurant.lng || 0)) > 0.000001)
      );

      if (isDifferent && profileAddress) {
        const updateData: any = {
          address: profileAddress,
        };
        if (typeof profileLat === 'number') updateData.lat = profileLat;
        if (typeof profileLng === 'number') updateData.lng = profileLng;

        updateDoc(doc(db, 'restaurants', restaurant.id), updateData)
          .catch(err => console.error('Error syncing restaurant location:', err));
        
        // Update local status to reflect sync
        setRestaurant(prev => prev ? { ...prev, ...updateData } : null);
      }
    }
  }, [restaurant?.id, profile?.location?.address, profile?.location?.lat, profile?.location?.lng]);

  useEffect(() => {
    const currentRestaurantId = restaurant?.id || authUserInfo?.restaurantId;
    if (!currentRestaurantId) return;

    const targetRestaurantId = restaurant?.franchiseId || currentRestaurantId;

    const qOrders = query(
      collection(db, 'orders'), 
      where('restaurantId', '==', currentRestaurantId),
      orderBy('createdAt', 'desc')
    );
    
    const unsubOrders = onSnapshot(qOrders, 
      (snapshot) => {
        setOrders(snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as Order)));
      },
      (error) => handleFirestoreError(error, OperationType.LIST, 'orders')
    );

    const qProducts = query(
      collection(db, 'products'),
      where('restaurantId', '==', targetRestaurantId),
      orderBy('order', 'asc')
    );

    const unsubProducts = onSnapshot(qProducts,
      (snapshot) => {
        setProducts(snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as FoodProduct)));
      },
      (error) => handleFirestoreError(error, OperationType.LIST, 'products')
    );

    const qAddOns = query(
      collection(db, 'menu_add_ons'),
      where('restaurantId', '==', targetRestaurantId)
    );
    const unsubAddOns = onSnapshot(qAddOns,
      (snapshot) => {
        setAddOnGroups(snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as MenuAddOnGroup)));
      },
      (error) => console.warn("Error listening to menu_add_ons:", error)
    );

    const qExtras = query(
      collection(db, 'menu_extras'),
      where('restaurantId', '==', targetRestaurantId)
    );
    const unsubExtras = onSnapshot(qExtras,
      (snapshot) => {
        setExtraGroups(snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as MenuExtraGroup)));
      },
      (error) => console.warn("Error listening to menu_extras:", error)
    );

    const qAdImages = query(
      collection(db, 'ad_images'),
      where('restaurantId', '==', currentRestaurantId),
      orderBy('createdAt', 'desc')
    );

    const unsubAdImages = onSnapshot(qAdImages,
      (snapshot) => {
        const ads = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() })) as any[];
        const now = new Date();
        ads.forEach(ad => {
          if (ad.expiresAt && new Date(ad.expiresAt) < now) {
            deleteDoc(doc(db, 'ad_images', ad.id)).catch(err => console.warn("Error deleting expired ad banner:", err));
          }
        });
        setAdImages(ads.filter(ad => !ad.expiresAt || new Date(ad.expiresAt) >= now));
      },
      (error) => handleFirestoreError(error, OperationType.LIST, 'ad_images')
    );

    const settingsPath = 'settings/business';
    const unsubSettings = onSnapshot(doc(db, settingsPath), (snap) => {
      if (snap.exists()) {
        setSettings(snap.data());
      }
    }, (error) => {
      console.warn('Error listening to business settings:', error);
    });

    return () => {
      unsubOrders();
      unsubProducts();
      unsubAddOns();
      unsubExtras();
      unsubAdImages();
      unsubSettings();
    };
  }, [authUserInfo, restaurant?.id, restaurant?.franchiseId]);

  const updateOrderStatus = async (orderId: string, status: string) => {
    try {
      await updateDoc(doc(db, 'orders', orderId), { status });

      // Trigger automatic driver assignment if restaurant sets status to ready_for_collection
      if (status === 'ready_for_collection') {
        const orderToAssign = orders.find(o => o.id === orderId);
        if (orderToAssign) {
          await findAndQueueDrivers(db, orderToAssign, restaurant);
        }
      }

      // If cancelled, create a notification for the admin
      if (status === 'cancelled') {
        const orderToCancel = orders.find(o => o.id === orderId);
        if (orderToCancel) {
          const alertId = `alert_${Date.now()}`;
          await setDoc(doc(db, 'cancellation_alerts', alertId), {
            id: alertId,
            orderId: orderToCancel.id,
            restaurantId: orderToCancel.restaurantId,
            restaurantName: restaurant?.name || orderToCancel.restaurantName,
            customerName: orderToCancel.customerName,
            totalAmount: orderToCancel.totalAmount,
            paystackReference: orderToCancel.paystackReference || '',
            status: 'pending',
            createdAt: new Date().toISOString()
          });
        }
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `orders/${orderId}`);
    }
  };

  const toggleRestaurantStatus = async () => {
    if (!restaurant) return;
    try {
      const currentManual = restaurant.manualStatus || (restaurant.isOpen ? 'online' : 'offline');
      const newStatus = currentManual === 'online' ? 'offline' : 'online';
      await updateDoc(doc(db, 'restaurants', restaurant.id), { 
        manualStatus: newStatus,
        // Keep isOpen for backward compatibility if needed, but we'll prefer manualStatus
        isOpen: newStatus === 'online'
      });
      setRestaurant({ ...restaurant, manualStatus: newStatus, isOpen: newStatus === 'online' });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `restaurants/${restaurant.id}`);
    }
  };

  const handleSaveProduct = async (productData: Partial<FoodProduct>) => {
    if (!authUserInfo?.restaurantId) return;
    
    const productId = productData.id || `prod_${Date.now()}`;
    const productRef = doc(db, 'products', productId);
    
    try {
      if (productData.id) {
        // Update
        await updateDoc(productRef, {
          ...productData,
          updatedAt: serverTimestamp()
        });
      } else {
        // Create
        await setDoc(productRef, {
          ...productData,
          id: productId,
          restaurantId: authUserInfo.restaurantId,
          order: products.length,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        });
      }
      setEditingProduct(null);
      setIsAddingProduct(false);
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, `products/${productId}`);
    }
  };

  const handleDeleteProduct = async (productId: string) => {
    if (!confirm('Are you sure you want to delete this menu item?')) return;
    try {
      await deleteDoc(doc(db, 'products', productId));
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, `products/${productId}`);
    }
  };

  const handleSaveAddOnGroup = async (groupData: Partial<MenuAddOnGroup>) => {
    if (!restaurant?.id) return;
    try {
      if (groupData.id) {
        await updateDoc(doc(db, 'menu_add_ons', groupData.id), {
          ...groupData,
          restaurantId: restaurant.id,
          updatedAt: new Date().toISOString()
        });
      } else {
        await addDoc(collection(db, 'menu_add_ons'), {
          ...groupData,
          restaurantId: restaurant.id,
          createdAt: new Date().toISOString()
        });
      }
      setEditingAddOnGroup(null);
      setIsAddingAddOnGroup(false);
    } catch (error) {
      console.error('Error saving add-on group:', error);
      alert('Failed to save add-on group. Please try again.');
    }
  };

  const handleDeleteAddOnGroup = async (groupId: string) => {
    if (!confirm('Are you sure you want to delete this Add-On group?')) return;
    try {
      await deleteDoc(doc(db, 'menu_add_ons', groupId));
    } catch (error) {
      console.error('Error deleting add-on group:', error);
    }
  };

  const handleSaveExtraGroup = async (groupData: Partial<MenuExtraGroup>) => {
    if (!restaurant?.id) return;
    try {
      if (groupData.id) {
        await updateDoc(doc(db, 'menu_extras', groupData.id), {
          ...groupData,
          restaurantId: restaurant.id,
          updatedAt: new Date().toISOString()
        });
      } else {
        await addDoc(collection(db, 'menu_extras'), {
          ...groupData,
          restaurantId: restaurant.id,
          createdAt: new Date().toISOString()
        });
      }
      setEditingExtraGroup(null);
      setIsAddingExtraGroup(false);
    } catch (error) {
      console.error('Error saving extra group:', error);
      alert('Failed to save extra group. Please try again.');
    }
  };

  const handleDeleteExtraGroup = async (groupId: string) => {
    if (!confirm('Are you sure you want to delete this Extra group?')) return;
    try {
      await deleteDoc(doc(db, 'menu_extras', groupId));
    } catch (error) {
      console.error('Error deleting extra group:', error);
    }
  };

  const batchQualificationMap = React.useMemo(() => {
    const active = orders.filter(o => o.status !== 'delivered' && o.status !== 'cancelled');
    const map: { [orderId: string]: { label: string; bgClass: string; partnerOrderIds: string[] } } = {};
    const unbatched = active.filter(o => !o.batchId && ['pending', 'paid', 'preparing', 'ready_for_collection'].includes(o.status));
    if (unbatched.length < 2) return map;

    const clusters: Order[][] = [];
    const visited = new Set<string>();

    for (let i = 0; i < unbatched.length; i++) {
      const o1 = unbatched[i];
      if (visited.has(o1.id)) continue;

      const currentCluster: Order[] = [o1];
      visited.add(o1.id);

      const t1 = parseOrderDate(o1.createdAt).getTime();

      for (let j = i + 1; j < unbatched.length; j++) {
        const o2 = unbatched[j];
        if (visited.has(o2.id)) continue;

        const t2 = parseOrderDate(o2.createdAt).getTime();
        const diffMins = Math.abs(t1 - t2) / (1000 * 60);

        if (diffMins <= 30) {
          currentCluster.push(o2);
          visited.add(o2.id);
          if (currentCluster.length >= 3) break;
        }
      }

      if (currentCluster.length >= 2) {
        clusters.push(currentCluster);
      }
    }

    const badgeStyles = [
      { bgClass: 'bg-amber-400 border-amber-300 text-stone-950 shadow-md font-black', label: 'B(1)' },
      { bgClass: 'bg-cyan-400 border-cyan-300 text-stone-950 shadow-md font-black', label: 'B(2)' },
      { bgClass: 'bg-purple-500 border-purple-300 text-white shadow-md font-black', label: 'B(3)' },
      { bgClass: 'bg-emerald-400 border-emerald-300 text-stone-950 shadow-md font-black', label: 'B(4)' },
    ];

    clusters.forEach((cluster, idx) => {
      const style = badgeStyles[idx % badgeStyles.length];
      const ids = cluster.map(c => c.id);
      cluster.forEach(order => {
        map[order.id] = {
          label: style.label,
          bgClass: style.bgClass,
          partnerOrderIds: ids.filter(id => id !== order.id)
        };
      });
    });

    return map;
  }, [orders]);

  const hasUnrespondedIncomingOrder = React.useMemo(() => {
    return orders.some(o => o.status === 'pending' || o.status === 'paid');
  }, [orders]);

  useEffect(() => {
    if (hasUnrespondedIncomingOrder) {
      playOrderAlarm("NEW INCOMING RESTAURANT ORDER!");
    } else {
      stopOrderAlarm();
    }
    return () => {
      stopOrderAlarm();
    };
  }, [hasUnrespondedIncomingOrder]);

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#0a0a0a] text-white">
        <Loader2 className="animate-spin text-primary" size={48} />
      </div>
    );
  }

  if (!authUserInfo || authUserInfo.role !== 'restaurant') {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center bg-[#0a0a0a] text-white p-4">
        <div className="bg-[#141414] border border-white/10 p-8 rounded-[2rem] shadow-xl max-w-md w-full text-center">
          <div className="w-16 h-16 bg-red-500/20 border border-red-500/30 rounded-full flex items-center justify-center mx-auto mb-6 text-red-500">
            <Info size={40} />
          </div>
          <h1 className="text-2xl font-black uppercase italic tracking-tight mb-4 text-white">Access Denied</h1>
          <p className="text-white/40 text-xs font-bold uppercase tracking-wider mb-8">This portal is only accessible to authorized restaurant administrators.</p>
          <button 
            onClick={() => window.location.href = '/'}
            className="w-full py-4 bg-primary text-white rounded-xl font-bold hover:opacity-95 transition-all flex items-center justify-center gap-2"
          >
            <ArrowLeft size={18} />
            Back to Home
          </button>
        </div>
      </div>
    );
  }

  if (!restaurant) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center bg-[#0a0a0a] text-white p-4">
        <div className="bg-[#141414] border border-white/10 p-8 rounded-[2rem] shadow-xl max-w-md w-full text-center">
          <div className="w-16 h-16 bg-amber-500/20 border border-amber-500/30 rounded-full flex items-center justify-center mx-auto mb-6 text-amber-500">
            <Info size={40} />
          </div>
          <h1 className="text-2xl font-black uppercase italic tracking-tight mb-4 text-white">No Restaurant Profile</h1>
          <p className="text-white/40 text-xs font-bold uppercase tracking-wider mb-8">
            Your account is authorized, but no matching restaurant profile is currently configured. Please contact support.
          </p>
          <button 
            onClick={() => logout()}
            className="w-full py-4 bg-[#005f73] text-white rounded-xl font-bold hover:opacity-95 transition-all flex items-center justify-center gap-2"
          >
            <LogOut size={18} />
            Logout
          </button>
        </div>
      </div>
    );
  }

  if (restaurant.contractAccepted !== true) {
    return (
      <RestaurantAgreementGate 
        restaurant={restaurant}
        user={user}
        onSigned={(updatedRest) => setRestaurant(updatedRest)}
        onLogout={logout}
      />
    );
  }

  const activeOrders = orders.filter(o => o.status !== 'delivered' && o.status !== 'cancelled');
  const historyOrders = orders.filter(o => {
    if (o.status !== 'delivered' && o.status !== 'cancelled') return false;
    const orderDate = toISODate(o.createdAt);
    if (!orderDate) return true; // Show it if no date is available to be safe
    return orderDate >= dateRange.from && orderDate <= dateRange.to;
  });

  const displayOrders = ordersTab === 'active' ? activeOrders : historyOrders;

  return (
    <div className="relative min-h-screen text-white font-sans bg-[#0a0a0a] pb-20 overflow-x-hidden">
      {/* Background Layer */}
      <div className="fixed inset-0 z-0 bg-[#0a0a0a]">
        <div 
          className="absolute inset-0 bg-cover bg-center bg-no-repeat opacity-15 mix-blend-overlay"
          style={{ backgroundImage: `url('https://images.unsplash.com/photo-1555396273-367ea4eb4db5?auto=format&fit=crop&q=80&w=2074')` }}
        />
        <div className="absolute inset-0 bg-gradient-to-t from-black via-black/95 to-transparent" />
      </div>

      <div className="relative z-10">
        {/* Header */}
        <header className="bg-black/40 backdrop-blur-md border-b border-white/10 sticky top-0 z-30">
          <div className="max-w-7xl mx-auto px-4 h-20 flex items-center justify-between">
            <div className="flex items-center gap-4">
              <div className="w-12 h-12 bg-primary/20 border border-primary/30 rounded-2xl flex items-center justify-center text-primary shrink-0">
                <Utensils size={24} />
              </div>
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <h1 className="text-xl font-black text-white uppercase italic line-clamp-1">
                    {restaurant?.name || 'Restaurant Portal'}
                  </h1>
                  {assignedRestaurants.length > 1 && (
                    <button 
                      onClick={() => setShowRestaurantModal(true)}
                      className="flex items-center gap-1.5 px-3 py-1 bg-primary/20 hover:bg-primary/30 border border-primary/40 rounded-xl text-primary text-xs font-bold transition-all cursor-pointer shrink-0"
                      title="Switch restaurant"
                    >
                      <Store size={13} />
                      Switch ({assignedRestaurants.length})
                    </button>
                  )}
                </div>
                <div className="flex items-center gap-2 mt-0.5">
                  <span className={`w-2 h-2 rounded-full ${restaurant?.isOpen ? 'bg-green-500 animate-pulse' : 'bg-red-500'}`} />
                  <span className="text-[10px] font-black uppercase tracking-widest text-white/40">
                    {restaurant?.isOpen ? 'Accepting Orders' : 'Offline'}
                  </span>
                  {restaurant?.address && (
                    <span className="text-[10px] text-white/30 font-medium truncate max-w-[200px] hidden sm:inline">
                      • {restaurant.address}
                    </span>
                  )}
                </div>
              </div>
            </div>

            <div className="flex items-center gap-3">
              {assignedRestaurants.length > 1 && (
                <button 
                  onClick={() => setShowRestaurantModal(true)}
                  className="hidden md:flex items-center gap-2 px-3.5 py-2 bg-white/5 hover:bg-white/10 border border-white/10 rounded-xl text-xs font-bold text-white/80 transition-colors cursor-pointer"
                >
                  <Store size={15} className="text-primary" />
                  <span>Choose Restaurant</span>
                </button>
              )}
              <button className="p-2 text-white/60 hover:text-white rounded-xl relative">
                <Bell size={20} />
                {orders.filter(o => o.status === 'pending').length > 0 && (
                  <span className="absolute top-1 right-1 w-4 h-4 bg-primary text-white text-[10px] font-bold rounded-full flex items-center justify-center animate-pulse">
                    {orders.filter(o => o.status === 'pending').length}
                  </span>
                )}
              </button>
              <button 
                onClick={() => logout()}
                className="p-2 text-white/60 hover:text-red-400 rounded-xl transition-colors"
                title="Logout"
              >
                <LogOut size={20} />
              </button>
            </div>
          </div>
        </header>

        <main className="max-w-7xl mx-auto px-4 py-8">
          {/* Navigation Tabs */}
          <div className="flex bg-white/5 border border-white/10 p-1 rounded-2xl shadow-sm mb-8 max-w-fit overflow-x-auto">
            <button 
              onClick={() => setActiveTab('orders')}
              className={cn(
                "px-6 py-3 rounded-xl text-sm font-bold flex items-center gap-2 transition-all",
                activeTab === 'orders' ? "bg-primary text-white shadow-lg" : "text-white/60 hover:text-white"
              )}
            >
              <Package size={18} />
              Orders
            </button>
            <button 
              onClick={() => setActiveTab('menu')}
              className={cn(
                "px-6 py-3 rounded-xl text-sm font-bold flex items-center gap-2 transition-all",
                activeTab === 'menu' ? "bg-primary text-white shadow-lg" : "text-white/60 hover:text-white"
              )}
            >
              <ChefHat size={18} />
              Menu
            </button>
            <button 
              onClick={() => setActiveTab('settings')}
              className={cn(
                "px-6 py-3 rounded-xl text-sm font-bold flex items-center gap-2 transition-all",
                activeTab === 'settings' ? "bg-primary text-white shadow-lg" : "text-white/60 hover:text-white"
              )}
            >
              <Settings size={18} />
              Settings & Schedule
            </button>
          </div>

          <AnimatePresence mode="wait">
            {activeTab === 'orders' && (
              <motion.div 
                key="orders"
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -10 }}
                className="space-y-6"
              >
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-6">
                  <div className="bg-white/5 border border-white/10 p-6 rounded-[2rem] shadow-sm">
                    <div className="text-[10px] font-black uppercase text-white/40 tracking-widest mb-1">Active Orders</div>
                    <div className="text-3xl font-black text-white">
                      {orders.filter(o => o.status !== 'delivered' && o.status !== 'cancelled').length}
                    </div>
                  </div>
                  <div className="bg-white/5 border border-white/10 p-6 rounded-[2rem] shadow-sm">
                    <div className="text-[10px] font-black uppercase text-white/40 tracking-widest mb-1">Today's Product Sales (Gross)</div>
                    <div className="text-3xl font-black text-white/80">
                      {formatCurrency(orders.filter(o => {
                        const date = parseOrderDate(o.createdAt);
                        return date.getTime() !== 0 && date.toDateString() === new Date().toDateString() && o.status !== 'cancelled';
                      }).reduce((sum, o) => {
                        const sub = o.items.reduce((s, item) => s + (item.price * item.quantity), 0);
                        return sum + sub;
                      }, 0))}
                    </div>
                  </div>
                  <div className="bg-white/5 border border-white/10 p-6 rounded-[2rem] shadow-sm border-emerald-500/20">
                    <div className="text-[10px] font-black uppercase text-emerald-400 tracking-widest mb-1">Today's Net Payout (87%)</div>
                    <div className="text-3xl font-black text-emerald-400">
                      {formatCurrency(orders.filter(o => {
                        const date = parseOrderDate(o.createdAt);
                        return date.getTime() !== 0 && date.toDateString() === new Date().toDateString() && o.status !== 'cancelled';
                      }).reduce((sum, o) => {
                        const sub = o.items.reduce((s, item) => s + (item.price * item.quantity), 0);
                        return sum + (sub * 0.87);
                      }, 0))}
                    </div>
                  </div>
                  <div className="bg-white/5 border border-white/10 p-6 rounded-[2rem] shadow-sm">
                    <div className="text-[10px] font-black uppercase text-white/40 tracking-widest mb-1">Completed</div>
                    <div className="text-3xl font-black text-green-400">
                      {orders.filter(o => o.status === 'delivered').length}
                    </div>
                  </div>
                </div>

                <div className="flex bg-white/5 border border-white/10 p-1 rounded-2xl shadow-sm mb-6 max-w-fit">
                  <button 
                    onClick={() => setOrdersTab('active')}
                    className={cn(
                      "px-6 py-2 rounded-xl text-xs font-bold transition-all",
                      ordersTab === 'active' ? "bg-primary text-white" : "text-white/60 hover:text-white"
                    )}
                  >
                    Active ({activeOrders.length})
                  </button>
                  <button 
                    onClick={() => setOrdersTab('history')}
                    className={cn(
                      "px-6 py-2 rounded-xl text-xs font-bold transition-all",
                      ordersTab === 'history' ? "bg-primary text-white" : "text-white/60 hover:text-white"
                    )}
                  >
                    History
                  </button>
                </div>

                {ordersTab === 'history' && (
                  <div className="flex flex-wrap items-center gap-4 bg-white/5 border border-white/10 p-6 rounded-[2rem] shadow-sm mb-6">
                    <div className="flex flex-col gap-1">
                      <label className="text-[10px] font-black uppercase text-white/40 tracking-widest">From</label>
                      <input 
                        type="date" 
                        value={dateRange.from}
                        onChange={(e) => setDateRange(prev => ({ ...prev, from: e.target.value }))}
                        className="px-4 py-2 bg-[#0c0c0c] border border-white/10 text-white rounded-xl text-xs font-bold outline-none"
                      />
                    </div>
                    <div className="flex flex-col gap-1">
                      <label className="text-[10px] font-black uppercase text-white/40 tracking-widest">To</label>
                      <input 
                        type="date" 
                        value={dateRange.to}
                        onChange={(e) => setDateRange(prev => ({ ...prev, to: e.target.value }))}
                        className="px-4 py-2 bg-[#0c0c0c] border border-white/10 text-white rounded-xl text-xs font-bold outline-none"
                      />
                    </div>
                  </div>
                )}

              {/* Batching Message Banner */}
              {batchMessage && (
                <div className={cn(
                  "p-4 rounded-[2rem] flex items-center justify-between gap-3 text-xs font-bold uppercase tracking-wider mb-4 border",
                  batchMessage.type === 'success' 
                    ? 'bg-green-500/10 border-green-500/20 text-green-400' 
                    : batchMessage.type === 'warning'
                    ? 'bg-amber-500/10 border-amber-500/20 text-amber-400'
                    : 'bg-red-500/10 border-red-500/20 text-red-400'
                )}>
                  <div className="flex items-center gap-2">
                    <Info size={16} />
                    <span>{batchMessage.text}</span>
                  </div>
                  <button onClick={() => setBatchMessage(null)} className="text-white/40 hover:text-white">✕</button>
                </div>
              )}

              {/* Batching Control Panel */}
              {ordersTab === 'active' && activeOrders.length > 0 && (
                <div className="bg-white/5 border border-white/10 p-6 rounded-[2rem] flex flex-wrap items-center justify-between gap-4 mb-4">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 bg-primary/20 border border-primary/30 rounded-2xl flex items-center justify-center text-primary">
                      <Percent size={18} />
                    </div>
                    <div>
                      <div className="text-xs font-black uppercase tracking-wider text-white">Batch Orders Panel</div>
                      <p className="text-[10px] text-white/40 font-bold uppercase tracking-widest mt-0.5">Select multiple orders to combine with a commission discount</p>
                    </div>
                  </div>
                  <div className="flex items-center gap-3">
                    {selectedOrderIds.length > 0 && (
                      <span className="text-xs font-bold text-amber-400">
                        {selectedOrderIds.length} Selected
                      </span>
                    )}
                    <button
                      onClick={handleBatchOrders}
                      disabled={selectedOrderIds.length < 2}
                      className={cn(
                        "px-6 py-3 rounded-xl text-xs font-black uppercase tracking-widest transition-all shadow-md flex items-center gap-2",
                        selectedOrderIds.length >= 2
                          ? "bg-primary text-white hover:opacity-95 shadow-primary/20"
                          : "bg-white/5 text-white/20 border border-white/5 cursor-not-allowed"
                      )}
                    >
                      <Percent size={14} />
                      Batch Selected
                    </button>
                    {selectedOrderIds.length > 0 && (
                      <button
                        onClick={() => setSelectedOrderIds([])}
                        className="px-4 py-3 bg-[#0c0c0c] hover:bg-white/5 border border-white/10 text-white rounded-xl text-xs font-bold transition-all"
                      >
                        Clear
                      </button>
                    )}
                  </div>
                </div>
              )}

              <div className="space-y-4">
                {displayOrders.length === 0 ? (
                  <div className="py-20 bg-white/5 rounded-[2rem] border-2 border-dashed border-white/10 text-center flex flex-col items-center gap-4">
                    <Package size={48} className="text-white/20" />
                    <p className="text-white/40 font-bold uppercase tracking-wider text-xs">No orders found.</p>
                  </div>
                ) : (
                  displayOrders.map(order => (
                    <div key={order.id} className={cn(
                      "bg-white/5 p-6 rounded-[2rem] border transition-all shadow-sm hover:border-white/20",
                      order.batchId ? "border-primary/20 bg-primary/[0.01]" : "border-white/10"
                    )}>
                      {order.batchId && (
                        <div className="mb-6 bg-primary/5 border border-primary/10 p-4 rounded-2xl flex flex-wrap items-center justify-between gap-4">
                          <div className="flex items-center gap-2">
                            <span className="px-2.5 py-1 bg-primary text-stone-950 font-black text-[9px] rounded-lg tracking-wider uppercase">
                              BATCH #{order.batchId.slice(-4).toUpperCase()}
                            </span>
                            {order.batchStatus === 'pending' && (
                              <span className="text-[10px] font-black uppercase text-amber-400 flex items-center gap-1 bg-amber-500/10 px-2 py-0.5 rounded-lg border border-amber-500/20">
                                <Clock size={12} className="animate-pulse" />
                                Dissolving in {getBatchCountdown(order)}
                              </span>
                            )}
                            {order.batchStatus === 'ready' && (
                              <span className="text-[10px] font-black uppercase text-green-400 flex items-center gap-1 bg-green-500/10 px-2 py-0.5 rounded-lg border border-green-500/20">
                                <CheckCircle size={12} /> Ready
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-2">
                            {order.batchStatus === 'pending' && (
                              <>
                                <button
                                  onClick={() => handleMarkBatchReady(order.batchId!)}
                                  className="px-3 py-1.5 bg-green-600 hover:bg-green-500 text-white rounded-xl text-[9px] font-black uppercase tracking-wider transition-all flex items-center gap-1"
                                >
                                  Ready to Collect
                                </button>
                                <button
                                  onClick={() => handleDissolveBatch(order.batchId!)}
                                  className="px-3 py-1.5 bg-red-500/10 hover:bg-red-500/20 text-red-400 border border-red-500/20 rounded-xl text-[9px] font-black uppercase tracking-wider transition-all"
                                >
                                  Separate Batch
                                </button>
                              </>
                            )}
                            {order.batchStatus === 'ready' && (
                              <button
                                onClick={() => handleDissolveBatch(order.batchId!)}
                                className="px-3 py-1.5 bg-amber-500/10 hover:bg-amber-500/20 text-amber-400 border border-amber-500/20 rounded-xl text-[9px] font-black uppercase tracking-wider transition-all"
                              >
                                Separate Batch
                              </button>
                            )}
                          </div>
                        </div>
                      )}
                      <div className="flex flex-col md:flex-row justify-between gap-6">
                        <div className="flex-1">
                          <div className="flex flex-wrap items-center gap-2 mb-4">
                            {ordersTab === 'active' && !order.batchId && (
                              <button
                                onClick={() => {
                                  if (selectedOrderIds.includes(order.id)) {
                                    setSelectedOrderIds(prev => prev.filter(id => id !== order.id));
                                  } else {
                                    setSelectedOrderIds(prev => [...prev, order.id]);
                                  }
                                }}
                                className={cn(
                                  "w-5 h-5 rounded-md border flex items-center justify-center transition-all shrink-0",
                                  selectedOrderIds.includes(order.id)
                                    ? "bg-primary border-primary text-stone-950 font-black"
                                    : "border-white/20 hover:border-white/40 bg-white/5"
                                )}
                              >
                                {selectedOrderIds.includes(order.id) && <span className="text-[10px]">✓</span>}
                              </button>
                            )}
                            <div className="px-3 py-1 bg-white/10 rounded-full font-mono text-[10px] font-bold text-white">
                              #{order.id.slice(-6).toUpperCase()}
                            </div>
                            <span className={cn(
                              "px-3 py-1 rounded-full text-[10px] font-black uppercase tracking-widest border",
                              order.status === 'pending' ? 'bg-amber-500/10 border-amber-500/20 text-amber-400' :
                              order.status === 'preparing' ? 'bg-orange-500/10 border-orange-500/20 text-orange-400' :
                              order.status === 'ready_for_collection' ? 'bg-green-500/10 border-green-500/20 text-green-400' :
                              order.status === 'out_for_delivery' ? 'bg-blue-500/10 border-blue-500/20 text-blue-400' :
                              order.status === 'paid' ? 'bg-blue-500/10 border-blue-500/20 text-blue-400' :
                              order.status === 'delivered' ? 'bg-emerald-500/10 border-emerald-500/20 text-emerald-400' :
                              'bg-white/10 border-white/15 text-white/60'
                            )}>
                              {order.status.replace(/_/g, ' ')}
                            </span>

                            {/* Placement Time Badge */}
                            <div className="px-3 py-1 bg-white/5 border border-white/10 rounded-full text-[11px] font-mono text-white/80 font-bold flex items-center gap-1.5">
                              <Clock size={12} className="text-primary shrink-0" />
                              <span>
                                {parseOrderDate(order.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
                                <span className="text-white/40 text-[9px] ml-1">({parseOrderDate(order.createdAt).toLocaleDateString()})</span>
                              </span>
                            </div>

                            {/* Batch Linking or Qualification Badge */}
                            {order.batchId ? (
                              <div className="px-3 py-1 bg-emerald-500/20 border border-emerald-500/40 text-emerald-400 text-[10px] font-black rounded-full flex items-center gap-1.5 shadow-sm">
                                <span className="w-2 h-2 rounded-full bg-emerald-400 animate-ping"></span>
                                <span>Batched Order</span>
                                <ArrowRight size={12} className="text-emerald-400" />
                                <span className="font-mono text-[9px]">#{order.batchId.slice(-4).toUpperCase()}</span>
                              </div>
                            ) : batchQualificationMap[order.id] ? (
                              <div className={cn("px-3 py-1 rounded-full text-[10px] font-black border flex items-center gap-1.5 transition-all shadow-md", batchQualificationMap[order.id].bgClass)}>
                                <Zap size={12} className="animate-bounce" />
                                <span className="tracking-wider">{batchQualificationMap[order.id].label} Batch Eligible</span>
                                <ArrowRight size={12} className="animate-pulse" />
                                <span className="font-mono opacity-80 text-[9px]">
                                  (Match #{batchQualificationMap[order.id].partnerOrderIds.map(id => id.slice(-4).toUpperCase()).join(', #')})
                                </span>
                              </div>
                            ) : null}
                          </div>
                          
                          {(order.specialInstructions || order.allergiesAndSpecialRequests) && (
                            <div className="mb-4 bg-amber-500/15 border border-amber-500/40 p-3.5 rounded-2xl flex items-start gap-3 shadow-lg shadow-amber-500/5">
                              <AlertCircle size={18} className="text-amber-400 shrink-0 mt-0.5" />
                              <div className="space-y-0.5">
                                <span className="text-[10px] font-black uppercase tracking-wider text-amber-400 block">
                                  ⚠️ Kitchen Alert: Allergies & Special Requests
                                </span>
                                <p className="text-xs text-white font-bold leading-relaxed">
                                  {order.specialInstructions || order.allergiesAndSpecialRequests}
                                </p>
                              </div>
                            </div>
                          )}

                          <div className="space-y-2 mb-6">
                            {order.items.map((item, idx) => (
                              <div key={idx} className="flex justify-between items-center text-sm">
                                <span className="font-bold text-white/90">
                                  {item.quantity}x {item.name}
                                </span>
                                <span className="text-white/60">{formatCurrency(item.price * item.quantity)}</span>
                              </div>
                            ))}
                            {order.deliveryFee > 0 && (
                              <div className="flex justify-between items-center text-xs text-white/50">
                                <span>Delivery Fee</span>
                                <span>{formatCurrency(order.deliveryFee)}</span>
                              </div>
                            )}
                            {(order.serviceFee !== undefined || order.createdAt > "2026-07") && (
                              <div className="flex justify-between items-center text-xs text-white/50">
                                <span>Service Fee</span>
                                <span>{formatCurrency(order.serviceFee !== undefined ? order.serviceFee : 10)}</span>
                              </div>
                            )}
                            {order.smallOrderFee !== undefined && order.smallOrderFee > 0 && (
                              <div className="flex justify-between items-center text-xs text-amber-400">
                                <span>Small Order Fee</span>
                                <span>{formatCurrency(order.smallOrderFee)}</span>
                              </div>
                            )}
                            <div className="pt-2 border-t border-white/10 flex justify-between items-center bg-white/5 p-3 rounded-xl">
                              <span className="text-xs font-bold uppercase tracking-wider text-white/40">Total Amount</span>
                              <span className="text-lg font-black text-primary">{formatCurrency(order.totalAmount)}</span>
                            </div>
                            {(() => {
                              const productSubtotal = order.items.reduce((sum, item) => sum + (item.price * item.quantity), 0);
                              const commRate = order.appliedCommissionPercentage !== undefined ? order.appliedCommissionPercentage : (restaurant?.commissionPercentage ?? 13);
                              const commFraction = commRate / 100;
                              const serviceRenderedShare = productSubtotal * commFraction;
                              const isOnline = order.paymentMethod === 'online';
                              const totalPaystack = isOnline ? calculatePaystackFee(order.totalAmount) : 0;
                              const paystackShare = totalPaystack / 2;
                              const restaurantShare = (productSubtotal * (1 - commFraction)) - paystackShare;
                              return (
                                <div className="mt-4 bg-white/[0.02] border border-white/5 p-4 rounded-2xl space-y-2">
                                  <div className="text-[9px] font-black uppercase text-white/40 tracking-widest border-b border-white/5 pb-2 flex justify-between">
                                    <span>Revenue Allocation Breakdown</span>
                                    {order.batchId && (
                                      <span className="text-primary text-[8px] font-black">BATCH DISCOUNT</span>
                                    )}
                                  </div>
                                  <div className="flex justify-between items-center text-xs">
                                    <span className="text-white/50">Food/Product Subtotal</span>
                                    <span className="text-white font-bold">{formatCurrency(productSubtotal)}</span>
                                  </div>
                                  <div className="flex justify-between items-center text-xs text-amber-500">
                                    <span>Service Rendered ({commRate.toFixed(1)}%)</span>
                                    <span className="font-bold">-{formatCurrency(serviceRenderedShare)}</span>
                                  </div>
                                  {isOnline && (
                                    <>
                                      <div className="flex justify-between items-center text-xs text-amber-500">
                                        <span>Total Paystack Fee:</span>
                                        <span className="font-bold">{formatCurrency(totalPaystack)}</span>
                                      </div>
                                      <div className="flex justify-between items-center text-xs text-red-400">
                                        <span>Your 1/2 Share of Fee (50%):</span>
                                        <span className="font-bold">-{formatCurrency(paystackShare)}</span>
                                      </div>
                                    </>
                                  )}
                                  <div className="flex justify-between items-center text-xs text-emerald-400 border-t border-white/5 pt-2">
                                    <span className="font-bold">Restaurant Earnings</span>
                                    <span className="font-extrabold">{formatCurrency(restaurantShare)}</span>
                                  </div>
                                </div>
                              );
                            })()}
                          </div>

                          <div className="flex flex-wrap gap-4 items-center">
                            <div className="flex items-center gap-2 text-white/40">
                              <Clock size={16} />
                              <span className="text-xs font-medium">
                                {(() => {
                                  const date = parseOrderDate(order.createdAt);
                                  return date.getTime() === 0 ? 'Pending...' : date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
                                })()}
                              </span>
                            </div>
                            <div className="flex items-center gap-2 text-white/40">
                              <Utensils size={16} />
                              <span className="text-xs font-medium">{order.customerName}</span>
                            </div>
                          </div>
                        </div>

                        <div className="flex md:flex-col gap-2 shrink-0 self-center md:self-stretch">
                          {(order.status === 'pending' || order.status === 'paid') && (
                            <div className="flex flex-col gap-2">
                              <button 
                                onClick={() => updateOrderStatus(order.id, 'preparing')}
                                className="px-6 py-3 bg-primary text-white rounded-2xl text-xs font-black uppercase tracking-widest hover:opacity-95 transition-all shadow-lg shadow-primary/20"
                              >
                                Accept & Prepare
                              </button>
                              <button 
                                onClick={() => updateOrderStatus(order.id, 'ready_for_collection')}
                                className="px-6 py-3 bg-green-600 text-white rounded-2xl text-xs font-black uppercase tracking-widest hover:opacity-95 transition-all shadow-lg shadow-green-900/20 flex items-center justify-center gap-2"
                              >
                                <CheckCircle size={14} />
                                Ready for Collection
                              </button>
                              {order.status === 'pending' && (
                                <button 
                                  onClick={() => updateOrderStatus(order.id, 'paid')}
                                  className="px-6 py-3 bg-white/5 border border-white/10 text-white rounded-2xl text-xs font-bold hover:bg-white/10 transition-colors"
                                >
                                  Mark as Paid
                                </button>
                              )}
                            </div>
                          )}
                          {order.status === 'preparing' && (
                            <button 
                              onClick={() => updateOrderStatus(order.id, 'ready_for_collection')}
                              className="px-6 py-3 bg-green-600 text-white rounded-2xl text-xs font-black uppercase tracking-widest hover:opacity-95 transition-all shadow-lg shadow-green-900/20 flex items-center justify-center gap-2"
                            >
                              <CheckCircle size={14} />
                              Ready for Collection
                            </button>
                          )}
                          {order.status === 'ready_for_collection' && (() => {
                            const assignedDriver = order.driverId 
                              ? driverLocations.find(d => d.id === order.driverId || d.driverId === order.driverId)
                              : null;
                            const candidateDriver = order.assignmentCandidateId
                              ? driverLocations.find(d => d.id === order.assignmentCandidateId || d.driverId === order.assignmentCandidateId)
                              : null;

                            if (order.driverId) {
                              return (
                                <div className="p-4 bg-emerald-500/10 border border-emerald-500/20 rounded-2xl text-center">
                                  <p className="text-[10px] font-black text-emerald-400 uppercase tracking-widest mb-1 flex items-center justify-center gap-1">
                                    <CheckCircle size={12} /> Assigned to Courier
                                  </p>
                                  <p className="text-xs font-bold text-white uppercase italic">
                                    {assignedDriver?.driverName || 'Courier Assigned'}
                                  </p>
                                </div>
                              );
                            }

                            if (order.assignmentStatus === 'offered') {
                              return (
                                <div className="p-4 bg-amber-500/10 border border-amber-500/20 rounded-2xl text-center space-y-2">
                                  <p className="text-[10px] font-black text-amber-400 uppercase tracking-widest animate-pulse flex items-center justify-center gap-1">
                                    <Clock size={12} className="animate-spin" /> Offering to Nearby Driver
                                  </p>
                                  <p className="text-xs font-bold text-white">
                                    Candidate: {candidateDriver?.driverName || 'Scanning...'}
                                  </p>
                                </div>
                              );
                            }

                            if (order.assignmentStatus === 'no_drivers_available') {
                              return (
                                <div className="p-4 bg-rose-500/10 border border-rose-500/20 rounded-2xl text-center space-y-3">
                                  <p className="text-[10px] font-black text-rose-400 uppercase tracking-widest mb-1">
                                    No Drivers Available
                                  </p>
                                  <p className="text-[10px] text-white/50 leading-tight">
                                    All drivers in a 5km radius are offline or delivering in other directions.
                                  </p>
                                  <button
                                    onClick={() => findAndQueueDrivers(db, order, restaurant)}
                                    className="w-full py-2 bg-rose-600 text-white rounded-xl text-[9px] font-black uppercase tracking-widest hover:opacity-90 transition-all flex items-center justify-center gap-1"
                                  >
                                    Retry Dispatch Scan
                                  </button>
                                </div>
                              );
                            }

                            return (
                              <div className="text-center p-3 bg-green-500/10 border border-green-500/25 rounded-2xl">
                                 <p className="text-[10px] font-black text-green-400 uppercase tracking-widest">Awaiting Driver Assignment</p>
                              </div>
                            );
                          })()}
                          {order.status === 'out_for_delivery' && (
                            <div className="text-center p-3 bg-blue-500/10 border border-blue-500/25 rounded-2xl">
                               <p className="text-[10px] font-black text-blue-400 uppercase tracking-widest font-bold">En Route</p>
                            </div>
                          )}
                          {order.status !== 'cancelled' && order.status !== 'delivered' && (
                            <button 
                              onClick={() => updateOrderStatus(order.id, 'cancelled')}
                              className="px-6 py-3 bg-[#111] border border-white/10 text-white/60 rounded-2xl text-xs font-bold hover:text-white transition-colors"
                            >
                              Cancel
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </motion.div>
          )}

          {activeTab === 'menu' && (
            <motion.div 
              key="menu"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
              className="space-y-6"
            >
              {restaurant?.franchiseId && (
                <div className="p-4 bg-amber-500/10 border border-amber-500/20 text-amber-200 rounded-3xl text-xs font-bold flex items-center gap-3">
                  <TriangleAlert size={18} className="shrink-0 text-amber-400" />
                  <span>This restaurant is a franchise outlet. Your menu products are managed centrally by your Franchise Headquarters. Any updates here are view-only.</span>
                </div>
              )}

              <div className="flex flex-wrap justify-between items-center gap-4 mb-4">
                <div>
                  <h2 className="text-2xl font-black text-white uppercase italic tracking-tight">Menu Management</h2>
                  <p className="text-xs text-white/40 mt-1">Manage your dishes, prices, standard add-ons and paid extras.</p>
                </div>
                {!restaurant?.franchiseId && (
                  <div className="flex flex-wrap items-center gap-2">
                    <button 
                      onClick={() => setIsAddingAddOnGroup(true)}
                      className="flex items-center gap-1.5 px-4 py-2.5 bg-emerald-600 hover:bg-emerald-500 text-white rounded-2xl text-xs font-black uppercase tracking-wider transition-all shadow-lg cursor-pointer"
                    >
                      <Sparkles size={14} />
                      + Add-Ons
                    </button>
                    <button 
                      onClick={() => setIsAddingExtraGroup(true)}
                      className="flex items-center gap-1.5 px-4 py-2.5 bg-amber-600 hover:bg-amber-500 text-white rounded-2xl text-xs font-black uppercase tracking-wider transition-all shadow-lg cursor-pointer"
                    >
                      <Plus size={14} />
                      + Add Extras
                    </button>
                    <button 
                      onClick={() => setIsAddingProduct(true)}
                      className="flex items-center gap-1.5 px-4 py-2.5 bg-primary hover:opacity-95 text-white rounded-2xl text-xs font-black uppercase tracking-wider transition-all shadow-lg cursor-pointer"
                    >
                      <Plus size={14} />
                      Add Item
                    </button>
                  </div>
                )}
              </div>

              {/* Configured Add-Ons & Extras Summary Cards */}
              {(addOnGroups.length > 0 || extraGroups.length > 0) && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-6">
                  {/* Standard Add-Ons */}
                  <div className="bg-white/5 border border-emerald-500/20 rounded-3xl p-5 space-y-3">
                    <div className="flex justify-between items-center">
                      <div className="flex items-center gap-2 text-emerald-400 font-extrabold text-xs uppercase tracking-wider">
                        <Sparkles size={14} />
                        Standard Add-Ons (Free of Charge)
                      </div>
                      <span className="text-[10px] font-bold text-white/40 font-mono">{addOnGroups.length} Active</span>
                    </div>

                    {addOnGroups.length === 0 ? (
                      <p className="text-xs text-white/40 italic">No free add-ons configured yet. Click "+ Add-Ons" above to create one.</p>
                    ) : (
                      <div className="space-y-2 max-h-48 overflow-y-auto pr-1">
                        {addOnGroups.map(group => {
                          const attachedCount = group.appliesToProductIds?.length || 0;
                          return (
                            <div key={group.id} className="p-3 bg-white/5 border border-white/10 rounded-2xl flex justify-between items-center text-xs">
                              <div>
                                <div className="font-bold text-white">{group.title}</div>
                                <div className="text-[10px] text-emerald-400/90 mt-0.5">
                                  {group.options?.join(', ')} • Choose {group.maxChoices}
                                </div>
                                <div className="text-[9px] text-white/40 mt-0.5">
                                  Attached to {attachedCount} menu item{attachedCount === 1 ? '' : 's'}
                                </div>
                              </div>
                              {!restaurant?.franchiseId && (
                                <div className="flex items-center gap-1.5 shrink-0 ml-2">
                                  <button
                                    onClick={() => setEditingAddOnGroup(group)}
                                    className="p-1.5 bg-white/10 hover:bg-white/20 text-white rounded-lg transition-colors cursor-pointer"
                                  >
                                    <Edit2 size={12} />
                                  </button>
                                  <button
                                    onClick={() => handleDeleteAddOnGroup(group.id)}
                                    className="p-1.5 bg-red-600/80 hover:bg-red-600 text-white rounded-lg transition-colors cursor-pointer"
                                  >
                                    <Trash2 size={12} />
                                  </button>
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  {/* Paid Extras */}
                  <div className="bg-white/5 border border-amber-500/20 rounded-3xl p-5 space-y-3">
                    <div className="flex justify-between items-center">
                      <div className="flex items-center gap-2 text-amber-400 font-extrabold text-xs uppercase tracking-wider">
                        <Plus size={14} />
                        Paid Extras (Drinks, Sides, Desserts)
                      </div>
                      <span className="text-[10px] font-bold text-white/40 font-mono">{extraGroups.length} Active</span>
                    </div>

                    {extraGroups.length === 0 ? (
                      <p className="text-xs text-white/40 italic">No paid extras configured yet. Click "+ Add Extras" above to create one.</p>
                    ) : (
                      <div className="space-y-2 max-h-48 overflow-y-auto pr-1">
                        {extraGroups.map(group => {
                          const attachedCount = group.appliesToProductIds?.length || 0;
                          return (
                            <div key={group.id} className="p-3 bg-white/5 border border-white/10 rounded-2xl flex justify-between items-center text-xs">
                              <div>
                                <div className="font-bold text-white">{group.title}</div>
                                <div className="text-[10px] text-amber-400/90 mt-0.5">
                                  {group.items?.map(i => `${i.name} (${formatCurrency(i.price)})`).join(', ')}
                                </div>
                                <div className="text-[9px] text-white/40 mt-0.5">
                                  Attached to {attachedCount} menu item{attachedCount === 1 ? '' : 's'}
                                </div>
                              </div>
                              {!restaurant?.franchiseId && (
                                <div className="flex items-center gap-1.5 shrink-0 ml-2">
                                  <button
                                    onClick={() => setEditingExtraGroup(group)}
                                    className="p-1.5 bg-white/10 hover:bg-white/20 text-white rounded-lg transition-colors cursor-pointer"
                                  >
                                    <Edit2 size={12} />
                                  </button>
                                  <button
                                    onClick={() => handleDeleteExtraGroup(group.id)}
                                    className="p-1.5 bg-red-600/80 hover:bg-red-600 text-white rounded-lg transition-colors cursor-pointer"
                                  >
                                    <Trash2 size={12} />
                                  </button>
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                {products.map(product => {
                  const attachedAddOns = addOnGroups.filter(g => g.appliesToProductIds?.includes(product.id));
                  const attachedExtras = extraGroups.filter(g => g.appliesToProductIds?.includes(product.id));

                  return (
                    <div key={product.id} className="bg-white/5 border border-white/10 rounded-[2rem] overflow-hidden flex flex-col group hover:border-white/20 transition-all relative">
                      <div className="h-40 bg-white/5 relative overflow-hidden">
                        {product.imageUrl ? (
                          <img 
                            src={product.imageUrl} 
                            alt={product.name} 
                            className="w-full h-full object-cover group-hover:scale-110 transition-transform duration-500"
                            referrerPolicy="no-referrer"
                          />
                        ) : (
                          <div className="w-full h-full flex items-center justify-center text-white/20">
                            <ChefHat size={48} />
                          </div>
                        )}
                        
                        {!restaurant?.franchiseId && (
                          <div className="absolute top-2 right-2 flex gap-2 opacity-0 group-hover:opacity-100 transition-opacity">
                            <button 
                              onClick={() => setEditingProduct(product)}
                              className="p-2 bg-[#141414] border border-white/15 text-white rounded-xl shadow-sm hover:bg-[#222]"
                            >
                              <Edit2 size={14} />
                            </button>
                            <button 
                              onClick={() => handleDeleteProduct(product.id)}
                              className="p-2 bg-red-600 text-white rounded-xl shadow-sm hover:bg-red-700"
                            >
                              <Trash2 size={14} />
                            </button>
                          </div>
                        )}
                      </div>
                      <div className="p-6 flex-1 flex flex-col text-white">
                        <div className="flex justify-between items-start mb-2">
                          <h3 className="font-bold text-white text-lg">{product.name}</h3>
                          {(() => {
                            const saleInfo = getSaleInfo(product);
                            return saleInfo.isOnSale ? (
                              <div className="text-right">
                                <div className="flex items-center gap-1.5 justify-end">
                                  <span className="line-through text-white/40 text-xs font-mono">{formatCurrency(saleInfo.originalPrice)}</span>
                                  <span className="font-black text-amber-400 font-mono text-base">{formatCurrency(saleInfo.effectivePrice)}</span>
                                </div>
                                <div className="text-[9px] font-extrabold text-emerald-400 uppercase tracking-tight">
                                  Save {formatCurrency(saleInfo.savings)}
                                </div>
                              </div>
                            ) : (
                              <span className="font-black text-primary font-mono">{formatCurrency(product.price)}</span>
                            );
                          })()}
                        </div>
                        <p className="text-xs text-white/40 mb-3 line-clamp-2">
                          {product.description || 'No description available.'}
                        </p>

                        <div className="mt-auto pt-4 border-t border-white/10 flex flex-wrap items-center gap-1.5">
                          {(() => {
                            const saleInfo = getSaleInfo(product);
                            return saleInfo.isOnSale ? (
                              <span className="text-[9px] font-black uppercase text-amber-300 bg-amber-500/20 border border-amber-500/30 px-2 py-0.5 rounded flex items-center gap-1">
                                <Tag size={10} />
                                SALE • {saleInfo.timeRemainingText}
                              </span>
                            ) : null;
                          })()}
                          <span className="text-[10px] font-black uppercase text-white/50 tracking-tighter bg-white/10 border border-white/15 px-2 py-0.5 rounded">
                            {product.category || 'General'}
                          </span>
                          {attachedAddOns.length > 0 && (
                            <span className="text-[9px] font-bold uppercase text-emerald-400 bg-emerald-500/10 border border-emerald-500/20 px-2 py-0.5 rounded flex items-center gap-1">
                              <Sparkles size={10} />
                              {attachedAddOns.length} Add-On{attachedAddOns.length === 1 ? '' : 's'}
                            </span>
                          )}
                          {attachedExtras.length > 0 && (
                            <span className="text-[9px] font-bold uppercase text-amber-400 bg-amber-500/10 border border-amber-500/20 px-2 py-0.5 rounded flex items-center gap-1">
                              <Plus size={10} />
                              {attachedExtras.length} Extra{attachedExtras.length === 1 ? '' : 's'}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
              
              {products.length === 0 && (
                <div className="py-20 bg-white/5 rounded-[2rem] border-2 border-dashed border-white/10 text-center flex flex-col items-center gap-4">
                  <ChefHat size={48} className="text-white/20" />
                  <p className="text-white/40 font-bold">Your menu is empty.</p>
                  <button 
                    onClick={() => setIsAddingProduct(true)}
                    className="text-primary font-black uppercase tracking-widest text-xs flex items-center gap-2"
                  >
                    <Plus size={14} />
                    Create your first item
                  </button>
                </div>
              )}
            </motion.div>
          )}

          {activeTab === 'settings' && (
            <motion.div 
              key="settings"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
              className="max-w-2xl"
            >
              <div className="bg-white/5 border border-white/10 p-8 rounded-[2rem] shadow-sm space-y-8">
                <div className="flex justify-between items-center">
                  <h2 className="text-2xl font-black text-white uppercase italic tracking-tight">Restaurant Settings</h2>
                  <div className="flex items-center gap-2">
                    <span className={cn(
                      "w-2 h-2 rounded-full",
                      isRestaurantOpen(restaurant) ? "bg-green-500 animate-pulse" : "bg-red-500"
                    )} />
                    <span className="text-[10px] font-black uppercase tracking-widest text-white/40">
                      Currently {isRestaurantOpen(restaurant) ? 'Open' : 'Closed'}
                    </span>
                  </div>
                </div>
                
                <div className="space-y-6">
                  <div className="flex items-center justify-between p-4 bg-white/5 rounded-2xl border border-white/10">
                    <div className="flex items-center gap-4">
                      <div className={cn(
                        "p-3 rounded-xl transition-colors border",
                        (restaurant?.manualStatus === 'online' || (!restaurant?.manualStatus && restaurant?.isOpen)) 
                          ? 'bg-green-500/10 border-green-500/20 text-green-400' 
                          : 'bg-red-500/10 border-red-500/20 text-red-500'
                      )}>
                        <Store size={24} />
                      </div>
                      <div>
                        <div className="text-sm font-black text-white">Ordering Status</div>
                        <div className="text-xs text-white/40">
                          {(restaurant?.manualStatus === 'online' || (!restaurant?.manualStatus && restaurant?.isOpen)) 
                            ? 'Currently accepting orders' 
                            : 'Currently offline'}
                        </div>
                      </div>
                    </div>
                    <button 
                      onClick={toggleRestaurantStatus}
                      className={cn(
                        "px-6 py-2 rounded-xl text-xs font-black uppercase tracking-widest transition-all border",
                        (restaurant?.manualStatus === 'online' || (!restaurant?.manualStatus && restaurant?.isOpen))
                          ? "bg-red-500/10 border-red-500/25 text-red-400 hover:bg-red-500/15" 
                          : "bg-green-500/10 border-green-500/25 text-green-400 hover:bg-green-500/15"
                      )}
                    >
                      {(restaurant?.manualStatus === 'online' || (!restaurant?.manualStatus && restaurant?.isOpen)) ? 'Go Offline' : 'Go Online'}
                    </button>
                  </div>

                  {/* Operating Hours Section */}
                  <div className="pt-6 border-t border-white/10">
                    <div className="flex items-center gap-2 mb-4">
                      <Clock size={18} className="text-primary" />
                      <h3 className="text-lg font-black text-white">Operating Hours</h3>
                    </div>
                    <p className="text-xs text-white/40 mb-6 uppercase tracking-wider font-bold">Set your daily opening and closing times. The store will automatically close outside these hours unless manually overridden.</p>
                    
                    <OperatingScheduleEditor 
                      schedule={restaurant?.operatingSchedule} 
                      onSave={async (newSchedule) => {
                        if (!restaurant) return;
                        try {
                          await updateDoc(doc(db, 'restaurants', restaurant.id), { 
                            operatingSchedule: newSchedule 
                          });
                          setRestaurant({ ...restaurant, operatingSchedule: newSchedule });
                        } catch (error) {
                          handleFirestoreError(error, OperationType.UPDATE, `restaurants/${restaurant.id}`);
                        }
                      }}
                    />
                  </div>

                  <div className="space-y-4">
                    <div>
                      <label className="block text-[10px] font-black uppercase text-white/40 tracking-widest mb-2">Restaurant Name</label>
                      <div className="p-4 bg-white/5 rounded-xl font-bold text-white border border-white/10">
                        {restaurant?.name}
                      </div>
                    </div>
                    <div>
                      <label className="block text-[10px] font-black uppercase text-white/40 tracking-widest mb-2">Store Address</label>
                      <div className="p-4 bg-white/5 rounded-xl border border-white/10 space-y-3">
                        <div className="flex items-start gap-3">
                          <MapPin size={16} className="text-primary mt-0.5 shrink-0" />
                          <div className="text-sm font-bold text-white">
                            {profile?.location?.address || restaurant?.address || 'Not specified'}
                          </div>
                        </div>
                        {((profile?.location?.lat && profile.location.lat !== 0) || (restaurant?.lat && restaurant.lat !== 0)) && (
                          <div className="flex items-center gap-3 pt-2 border-t border-white/10">
                            <LocateFixed size={14} className="text-green-400 shrink-0" />
                            <div className="text-[10px] font-medium text-white/40 flex gap-2">
                              <span>Lat: <span className="text-white font-mono">{Number(profile?.location?.lat || restaurant?.lat || 0).toFixed(6)}</span></span>
                              <span>Lng: <span className="text-white font-mono">{Number(profile?.location?.lng || restaurant?.lng || 0).toFixed(6)}</span></span>
                            </div>
                          </div>
                        )}
                      </div>
                      <p className="mt-2 text-[9px] font-medium text-white/30 italic">
                        * Address and coordinates are automatically pulled from your linked profile.
                      </p>
                    </div>
                    <div>
                      <label className="block text-[10px] font-black uppercase text-white/40 tracking-widest mb-2">Category</label>
                      <div className="p-4 bg-white/5 rounded-xl font-bold text-white border border-white/10">
                        {restaurant?.category}
                      </div>
                    </div>
                    <div>
                      <label className="block text-[10px] font-black uppercase text-white/40 tracking-widest mb-2">Paystack Subaccount</label>
                      <div className="p-4 bg-white/5 rounded-xl font-bold text-white border border-white/10">
                        {restaurant?.paystackSubaccountCode || 'Not configured'}
                      </div>
                    </div>
                    
                    {/* Commission Configuration Section */}
                    <div className="pt-6 border-t border-white/10 space-y-4">
                      <div className="flex items-center gap-2">
                        <Percent size={18} className="text-primary" />
                        <h3 className="text-lg font-black text-white">Commission Configuration</h3>
                      </div>
                      <p className="text-xs text-white/40 uppercase tracking-wider font-bold">
                        Adjust your commission percentage. Higher commission tiers include more free promotional ad banners per month.
                      </p>

                      {/* Tier Allowance Summary Cards */}
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                        <div className={cn(
                          "p-3 rounded-xl border text-center transition-all",
                          currentCommissionRate >= 18 ? "bg-primary/20 border-primary text-white" : "bg-white/5 border-white/10 text-white/50"
                        )}>
                          <div className="text-xs font-black uppercase">18% Commission</div>
                          <div className="text-sm font-extrabold text-emerald-400 mt-0.5">8 Free Ads / mo</div>
                          {currentCommissionRate >= 18 && (
                            <span className="inline-block mt-1 bg-primary text-white text-[8px] font-black uppercase px-2 py-0.5 rounded-full">Current Tier</span>
                          )}
                        </div>
                        <div className={cn(
                          "p-3 rounded-xl border text-center transition-all",
                          currentCommissionRate >= 16 && currentCommissionRate < 18 ? "bg-primary/20 border-primary text-white" : "bg-white/5 border-white/10 text-white/50"
                        )}>
                          <div className="text-xs font-black uppercase">16% Commission</div>
                          <div className="text-sm font-extrabold text-emerald-400 mt-0.5">4 Free Ads / mo</div>
                          {currentCommissionRate >= 16 && currentCommissionRate < 18 && (
                            <span className="inline-block mt-1 bg-primary text-white text-[8px] font-black uppercase px-2 py-0.5 rounded-full">Current Tier</span>
                          )}
                        </div>
                        <div className={cn(
                          "p-3 rounded-xl border text-center transition-all",
                          currentCommissionRate < 16 ? "bg-primary/20 border-primary text-white" : "bg-white/5 border-white/10 text-white/50"
                        )}>
                          <div className="text-xs font-black uppercase">13% Commission</div>
                          <div className="text-sm font-extrabold text-emerald-400 mt-0.5">2 Free Ads / mo</div>
                          {currentCommissionRate < 16 && (
                            <span className="inline-block mt-1 bg-primary text-white text-[8px] font-black uppercase px-2 py-0.5 rounded-full">Current Tier</span>
                          )}
                        </div>
                      </div>

                      <div className="flex flex-col md:flex-row items-start md:items-center gap-4 bg-white/5 p-4 rounded-xl border border-white/10">
                        <div className="flex-1">
                          <label className="block text-[9px] font-black uppercase text-white/40 tracking-widest mb-1.5">Commission Rate (%)</label>
                          <div className="flex items-center gap-2">
                            <input 
                              type="number"
                              min="13"
                              max="18"
                              step="0.1"
                              value={restaurantCommissionRate}
                              onChange={e => setRestaurantCommissionRate(e.target.value)}
                              className="bg-white/5 border border-white/10 rounded-lg px-3 py-1.5 text-sm text-white font-bold w-24 outline-none focus:ring-2 focus:ring-primary/20"
                            />
                            <button
                              onClick={handleSaveCommissionRate}
                              className="px-4 py-1.5 bg-primary text-white text-xs font-black uppercase rounded-lg hover:bg-opacity-90 transition-all cursor-pointer"
                            >
                              Update Rate
                            </button>
                          </div>
                          {commissionError && (
                            <p className="text-[10px] text-red-400 font-bold mt-1.5">{commissionError}</p>
                          )}
                          {commissionSuccess && (
                            <p className="text-[10px] text-green-400 font-bold mt-1.5">{commissionSuccess}</p>
                          )}
                        </div>
                        {restaurant?.pendingTakebackAmount !== undefined && restaurant.pendingTakebackAmount > 0 && (
                          <div className="text-right bg-amber-500/10 p-3.5 rounded-xl border border-amber-500/20 max-w-[200px]">
                            <div className="text-[10px] font-black text-amber-400 uppercase tracking-wider">Pending Batch Takeback</div>
                            <div className="text-sm font-black text-amber-300 font-mono mt-0.5">R {(restaurant.pendingTakebackAmount ?? 0).toFixed(2)}</div>
                            <div className="text-[8px] text-white/40 mt-0.5 leading-tight">Will be recovered from future order commissions.</div>
                          </div>
                        )}
                        {restaurant?.penaltyDebt !== undefined && restaurant.penaltyDebt > 0 && (
                          <div className="text-right bg-red-500/10 p-3.5 rounded-xl border border-red-500/20 max-w-[200px] flex flex-col items-end">
                            <div className="text-[10px] font-black text-red-400 uppercase tracking-wider">Outstanding Penalty & 3% Debt</div>
                            <div className="text-sm font-black text-red-300 font-mono mt-0.5">R {(restaurant.penaltyDebt ?? 0).toFixed(2)}</div>
                            <div className="text-[8px] text-white/40 mt-0.5 mb-2 leading-tight">Locks future 10% batch discounts.</div>
                            <button
                              onClick={handleSettlePenalty}
                              className="px-3 py-1 bg-red-600 hover:bg-red-700 text-white text-[9px] font-black uppercase rounded-lg transition-all cursor-pointer shadow-sm"
                            >
                              Settle Penalty
                            </button>
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Customer Batch Window Toggle Section */}
                    <div className="pt-6 border-t border-white/10 space-y-3">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-4 bg-white/5 border border-white/10 rounded-2xl">
                        <div className="space-y-1">
                          <div className="flex items-center gap-2">
                            <Layers size={18} className="text-primary" />
                            <h4 className="text-sm font-black text-white uppercase tracking-wider">
                              Customer Batch Countdown Window
                            </h4>
                            <span className={cn(
                              "px-2 py-0.5 rounded-md text-[9px] font-black uppercase tracking-wider border",
                              restaurant?.isBatchingDisabled
                                ? "bg-red-500/10 text-red-400 border-red-500/20"
                                : "bg-emerald-500/10 text-emerald-400 border-emerald-500/20"
                            )}>
                              {restaurant?.isBatchingDisabled ? "Disabled (OFF)" : "Active (ON)"}
                            </span>
                          </div>
                          <p className="text-xs text-white/60 font-medium">
                            {restaurant?.isBatchingDisabled
                              ? "The 5-minute customer checkout batch countdown window is turned OFF. Ideal for slow-cooking items like steaks. Active orders in your portal remain batchable if prepared simultaneously to receive batch commission discounts."
                              : "Customers are automatically presented with a 5-minute active batch countdown window at checkout to combine delivery runs."}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={async () => {
                            if (!restaurant) return;
                            const nextState = !restaurant.isBatchingDisabled;
                            try {
                              await updateDoc(doc(db, 'restaurants', restaurant.id), { isBatchingDisabled: nextState });
                              setRestaurant({ ...restaurant, isBatchingDisabled: nextState });
                            } catch (err: any) {
                              alert('Failed to update batch countdown setting: ' + err.message);
                            }
                          }}
                          className={cn(
                            "px-4 py-2.5 rounded-xl text-xs font-black uppercase tracking-wider transition-all cursor-pointer border shrink-0",
                            restaurant?.isBatchingDisabled
                              ? "bg-emerald-500 hover:bg-emerald-600 text-black border-emerald-400"
                              : "bg-red-500/20 hover:bg-red-500/30 text-red-300 border-red-500/30"
                          )}
                        >
                          {restaurant?.isBatchingDisabled ? "Enable Batch Window" : "Turn OFF Batch Window"}
                        </button>
                      </div>
                    </div>

                    {/* Promotional Ad Banners Section */}
                    <div className="pt-6 border-t border-white/10 space-y-4">
                      <div className="flex items-center gap-2">
                        <ImagePlus size={18} className="text-primary" />
                        <h3 className="text-lg font-black text-white">Promotional Ad Banners</h3>
                      </div>
                      <p className="text-xs text-white/40 uppercase tracking-wider font-bold">
                        Upload custom promotional ad banners for your restaurant. Approved banners will appear to customers within 6km.
                      </p>

                      {/* Outlet Monthly Free Allowance Badge Banner */}
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 bg-white/5 border border-white/10 rounded-2xl">
                        <div className="flex items-center gap-3">
                          <div className="p-2 bg-primary text-white rounded-xl">
                            <Sparkles size={18} />
                          </div>
                          <div>
                            <h4 className="text-xs font-black text-white uppercase tracking-wider">
                              {currentCommissionRate}% Commission Allowance Tier
                            </h4>
                            <p className="text-[11px] text-white/60 font-medium mt-0.5">
                              Receives <strong>{freeMonthlyAllowance} free ad banner posts</strong> per calendar month.
                            </p>
                          </div>
                        </div>
                        <div className="flex items-center gap-2 self-start sm:self-auto">
                          <span className="text-xs font-black text-white font-mono">
                            {currentMonthOutletAdPostsCount} / {freeMonthlyAllowance} Used
                          </span>
                          <span className={cn(
                            "px-2.5 py-1 rounded-full text-[10px] font-black uppercase tracking-wider",
                            freeOutletAdsRemaining > 0 ? "bg-emerald-500/20 text-emerald-300 border border-emerald-500/30" : "bg-amber-500/20 text-amber-300 border border-amber-500/30"
                          )}>
                            {freeOutletAdsRemaining > 0 ? `${freeOutletAdsRemaining} Free Remaining` : 'Limit Reached (Paid)'}
                          </span>
                        </div>
                      </div>

                      {/* Dynamic Promotional Ad Banner Options */}
                      <div className="space-y-4">
                        <div className="grid grid-cols-1 gap-3">
                          {getAdOptionsForDay().map((option) => (
                            <div
                              key={option.id}
                              className="bg-white/5 hover:bg-white/10 border border-white/10 hover:border-primary/40 rounded-2xl p-5 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 transition-all"
                            >
                              <div className="space-y-1.5 flex-1">
                                <h4 className="text-sm font-black uppercase tracking-wider text-white flex items-center gap-2">
                                  {option.label}
                                  {freeOutletAdsRemaining > 0 && (
                                    <span className="bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 px-2 py-0.5 rounded text-[9px] font-bold">
                                      🎁 FREE ALLOWANCE
                                    </span>
                                  )}
                                </h4>
                                <div className="flex flex-wrap gap-x-4 gap-y-1 text-[10px] text-white/50 font-mono">
                                  <div className="flex items-center gap-1">
                                    <span className="text-white/30">Starts:</span>
                                    <span className="text-green-400 font-bold">
                                      {option.activeFrom.toLocaleDateString()} {option.activeFrom.toLocaleTimeString([], {hour: '2-digit', minute:'2-digit'})}
                                    </span>
                                  </div>
                                  <div className="flex items-center gap-1">
                                    <span className="text-white/30">Expires & Deletes:</span>
                                    <span className="text-red-400 font-bold">
                                      {option.expiresAt.toLocaleDateString()} {option.expiresAt.toLocaleTimeString([], {hour: '2-digit', minute:'2-digit'})}
                                    </span>
                                  </div>
                                </div>
                              </div>
                              <button
                                type="button"
                                onClick={() => {
                                  setActiveAdOption(option);
                                  setTimeout(() => adFileInputRef.current?.click(), 50);
                                }}
                                disabled={isUploadingAd}
                                className={cn(
                                  "w-full sm:w-auto px-5 py-3 text-white font-black text-xs uppercase tracking-widest rounded-xl transition-all shadow-lg hover:scale-[1.02] active:scale-[0.98] flex items-center justify-center gap-2 cursor-pointer",
                                  freeOutletAdsRemaining > 0 ? "bg-emerald-600 hover:bg-emerald-500 shadow-emerald-600/20" : "bg-primary disabled:bg-primary/50 shadow-primary/20"
                                )}
                              >
                                {isUploadingAd && activeAdOption?.id === option.id ? (
                                  <>
                                    <Loader2 size={14} className="animate-spin" />
                                    Processing...
                                  </>
                                ) : freeOutletAdsRemaining > 0 ? (
                                  <>
                                    <Sparkles size={14} />
                                    Upload (🎁 FREE - {freeOutletAdsRemaining} Left)
                                  </>
                                ) : (
                                  <>
                                    <Upload size={14} />
                                    Upload & Pay R{option.price}
                                  </>
                                )}
                              </button>
                            </div>
                          ))}
                        </div>
                      </div>
                      
                      <div className="bg-white/5 p-4 rounded-xl border border-white/10 space-y-4">
                        <div className="flex flex-col sm:flex-row items-center gap-4">
                          <input 
                            type="file"
                            ref={adFileInputRef}
                            onChange={handleAdImageUpload}
                            accept="image/*"
                            className="hidden"
                          />
                          <p className="text-[10px] text-white/40 font-medium">
                            * Max file size: 20MB. Image will be automatically resized for perfect business-presentable quality and fast loading.
                          </p>
                        </div>

                        {adUploadError && (
                          <p className="text-[10px] text-red-400 font-bold">{adUploadError}</p>
                        )}
                        {adUploadSuccess && (
                          <p className="text-[10px] text-green-400 font-bold">{adUploadSuccess}</p>
                        )}

                        {/* Paystack Checkout Modal Overlay */}
                        <AnimatePresence>
                          {pendingAdData && (
                            <motion.div
                              initial={{ opacity: 0 }}
                              animate={{ opacity: 1 }}
                              exit={{ opacity: 0 }}
                              className="fixed inset-0 z-50 bg-black/85 backdrop-blur-md flex items-center justify-center p-4"
                            >
                              <motion.div
                                initial={{ scale: 0.95, y: 20 }}
                                animate={{ scale: 1, y: 0 }}
                                exit={{ scale: 0.95, y: 20 }}
                                className="bg-[#111111] border border-white/10 rounded-3xl p-6 max-w-md w-full space-y-6 relative overflow-hidden"
                              >
                                <div className="flex items-center justify-between">
                                  <h3 className="text-lg font-black text-white uppercase italic tracking-wider">Ad Promotion Checkout</h3>
                                  <button
                                    onClick={() => setPendingAdData(null)}
                                    disabled={isPaying}
                                    className="p-1.5 hover:bg-white/10 text-white/60 hover:text-white rounded-lg transition-all"
                                  >
                                    <X size={18} />
                                  </button>
                                </div>

                                <div className="space-y-4">
                                  <div className="aspect-[16/9] w-full rounded-2xl overflow-hidden bg-black/50 border border-white/10 relative">
                                    <img
                                      src={pendingAdData.imageUrl}
                                      alt="Ad Banner Preview"
                                      className="w-full h-full object-cover"
                                      referrerPolicy="no-referrer"
                                    />
                                    <div className="absolute inset-0 bg-gradient-to-t from-black/60 to-transparent flex items-end p-3">
                                      <span className="text-[10px] font-black uppercase tracking-wider bg-primary text-white px-2 py-0.5 rounded-full">
                                        Ad Preview
                                      </span>
                                    </div>
                                  </div>

                                  <div className="space-y-2.5">
                                    <div className="flex items-center justify-between text-xs py-2 border-b border-white/5">
                                      <span className="text-white/40">Promo Rate Type</span>
                                      <span className="text-white font-bold">{pendingAdData.periodText}</span>
                                    </div>
                                    <div className="flex items-center justify-between text-xs py-2 border-b border-white/5">
                                      <span className="text-white/40">Amount Due</span>
                                      <span className="text-green-400 font-black text-sm">
                                        {freeOutletAdsRemaining > 0 ? (
                                          `🎁 FREE (${freeOutletAdsRemaining} Free Left)`
                                        ) : (
                                          `R ${(pendingAdData.price ?? 0).toFixed(2)}`
                                        )}
                                      </span>
                                    </div>
                                    <div className="flex items-center justify-between text-xs py-2 border-b border-white/5">
                                      <span className="text-white/40">Schedule Starts</span>
                                      <span className="text-white font-mono font-bold">
                                        {pendingAdData.activeFrom.toLocaleString([], { dateStyle: 'short', timeStyle: 'short' })}
                                      </span>
                                    </div>
                                    <div className="flex items-center justify-between text-xs py-2 border-b border-white/5">
                                      <span className="text-white/40">Schedule Ends & Deletes</span>
                                      <span className="text-red-400 font-mono font-bold">
                                        {pendingAdData.expiresAt.toLocaleString([], { dateStyle: 'short', timeStyle: 'short' })}
                                      </span>
                                    </div>
                                  </div>

                                  <p className="text-[10px] text-white/40 text-center leading-relaxed font-medium">
                                    {freeOutletAdsRemaining > 0 
                                      ? `* Covered under your outlet's monthly ${freeMonthlyAllowance} free ad banner posts allowance (${currentCommissionRate}% commission tier).`
                                      : "* Payment is secured and processed by Paystack. Your promotion banner will activate automatically upon successful checkout."}
                                  </p>
                                </div>

                                <div className="flex gap-3">
                                  <button
                                    type="button"
                                    disabled={isPaying}
                                    onClick={() => setPendingAdData(null)}
                                    className="flex-1 py-3 border border-white/10 hover:bg-white/5 text-white text-xs font-black uppercase rounded-xl transition-all"
                                  >
                                    Cancel
                                  </button>
                                  <button
                                    type="button"
                                    disabled={isPaying}
                                    onClick={freeOutletAdsRemaining > 0 ? handlePostFreeAdBanner : handlePaystackPayment}
                                    className={cn(
                                      "flex-1 py-3 text-white text-xs font-black uppercase rounded-xl transition-all flex items-center justify-center gap-2 cursor-pointer shadow-lg",
                                      freeOutletAdsRemaining > 0 ? "bg-emerald-600 hover:bg-emerald-500" : "bg-primary disabled:bg-primary/50 hover:bg-opacity-90"
                                    )}
                                  >
                                    {isPaying ? (
                                      <>
                                        <Loader2 size={14} className="animate-spin" />
                                        {freeOutletAdsRemaining > 0 ? 'Submitting Free Ad...' : 'Securing...'}
                                      </>
                                    ) : freeOutletAdsRemaining > 0 ? (
                                      <>
                                        <Sparkles size={14} />
                                        Submit Free Banner
                                      </>
                                    ) : (
                                      `Pay R ${pendingAdData.price}`
                                    )}
                                  </button>
                                </div>
                              </motion.div>
                            </motion.div>
                          )}
                        </AnimatePresence>

                        {/* Existing Ad Banners List */}
                        {adImages.length > 0 ? (
                          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-4 pt-2">
                            {adImages.map((ad) => (
                              <div key={ad.id} className="relative bg-white/5 border border-white/10 rounded-xl overflow-hidden flex flex-col">
                                <div className="relative aspect-[16/9] w-full bg-black/40">
                                  <img 
                                    src={ad.imageUrl} 
                                    alt="Promotional Banner" 
                                    className="w-full h-full object-cover"
                                    referrerPolicy="no-referrer"
                                  />
                                  <div className="absolute top-2 left-2">
                                    {ad.status === 'pending' && (
                                      <span className="px-2 py-0.5 bg-amber-500 text-black text-[9px] font-black uppercase rounded-full">
                                        Pending Approval
                                      </span>
                                    )}
                                    {ad.status === 'approved' && (
                                      <span className="px-2 py-0.5 bg-green-500 text-white text-[9px] font-black uppercase rounded-full">
                                        Approved
                                      </span>
                                    )}
                                    {ad.status === 'rejected' && (
                                      <span className="px-2 py-0.5 bg-red-500 text-white text-[9px] font-black uppercase rounded-full">
                                        Rejected
                                      </span>
                                    )}
                                  </div>
                                </div>
                                <div className="p-3 flex items-center justify-between gap-2 mt-auto border-t border-white/5 bg-black/20">
                                  <span className="text-[9px] text-white/40 font-mono">
                                    {ad.createdAt ? new Date(ad.createdAt).toLocaleDateString() : ''}
                                  </span>
                                  <button
                                    onClick={() => handleDeleteAdImage(ad.id)}
                                    className="p-1.5 bg-red-500/10 hover:bg-red-500 text-red-400 hover:text-white rounded-lg transition-all"
                                    title="Delete Banner"
                                  >
                                    <Trash2 size={12} />
                                  </button>
                                </div>
                              </div>
                            ))}
                          </div>
                        ) : (
                          <div className="text-center py-6 border border-dashed border-white/10 rounded-xl text-white/30 text-xs">
                            No promotional ad banners uploaded yet.
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                </div>

                <div className="pt-6 border-t border-white/10">
                  <div className="flex items-start gap-4 p-4 bg-blue-500/10 text-blue-400 border border-blue-500/20 rounded-2xl text-xs leading-relaxed">
                    <Info size={16} className="shrink-0 mt-0.5" />
                    <div>
                      To update your restaurant's profile details (logo, address, category etc.), please contact the platform administration.
                    </div>
                  </div>
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </main>
      </div>

      {/* Product Editor Modal */}
      <AnimatePresence>
        {(isAddingProduct || editingProduct) && (
          <ProductEditor 
            initialData={editingProduct || undefined}
            onSave={handleSaveProduct}
            onCancel={() => {
              setEditingProduct(null);
              setIsAddingProduct(false);
            }}
          />
        )}
      </AnimatePresence>

      {/* Add-On Group Editor Modal */}
      <AnimatePresence>
        {(isAddingAddOnGroup || editingAddOnGroup) && (
          <AddOnGroupEditor
            initialData={editingAddOnGroup || undefined}
            products={products}
            onSave={handleSaveAddOnGroup}
            onCancel={() => {
              setEditingAddOnGroup(null);
              setIsAddingAddOnGroup(false);
            }}
          />
        )}
      </AnimatePresence>

      {/* Extra Group Editor Modal */}
      <AnimatePresence>
        {(isAddingExtraGroup || editingExtraGroup) && (
          <ExtraGroupEditor
            initialData={editingExtraGroup || undefined}
            products={products}
            onSave={handleSaveExtraGroup}
            onCancel={() => {
              setEditingExtraGroup(null);
              setIsAddingExtraGroup(false);
            }}
          />
        )}
      </AnimatePresence>

      {/* Restaurant Selection Modal */}
      <AnimatePresence>
        {showRestaurantModal && (
          <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-md flex items-center justify-center p-4">
            <motion.div 
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="bg-[#141414] border border-white/10 rounded-[2.5rem] p-6 sm:p-8 max-w-2xl w-full max-h-[90vh] overflow-y-auto space-y-6 shadow-2xl custom-scrollbar"
            >
              <div className="flex justify-between items-start">
                <div>
                  <div className="text-[10px] font-black uppercase text-primary tracking-widest mb-1 flex items-center gap-1.5">
                    <Store size={14} /> Assigned Outlets
                  </div>
                  <h2 className="text-2xl font-black text-white italic uppercase tracking-tight">Select Restaurant</h2>
                  <p className="text-xs text-white/50 mt-1">
                    Choose which assigned restaurant portal you want to open for <span className="text-white font-bold">{user?.email}</span>.
                  </p>
                </div>
                <button 
                  onClick={() => setShowRestaurantModal(false)}
                  className="p-2 hover:bg-white/10 text-white/60 hover:text-white rounded-full transition-colors cursor-pointer"
                >
                  <X size={20} />
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {assignedRestaurants.map((rest) => {
                  const isSelected = restaurant?.id === rest.id;
                  return (
                    <div 
                      key={rest.id}
                      onClick={() => selectRestaurant(rest)}
                      className={`p-5 rounded-2xl border transition-all cursor-pointer text-left flex flex-col justify-between group ${
                        isSelected 
                          ? 'bg-primary/15 border-primary shadow-lg shadow-primary/10' 
                          : 'bg-white/5 border-white/10 hover:border-white/30 hover:bg-white/10'
                      }`}
                    >
                      <div>
                        <div className="flex items-center justify-between mb-3">
                          <div className="w-10 h-10 rounded-xl overflow-hidden bg-white/10 flex items-center justify-center text-primary font-bold">
                            {rest.imageUrl ? (
                              <img src={rest.imageUrl} alt={rest.name} className="w-full h-full object-cover" />
                            ) : (
                              <Store size={20} />
                            )}
                          </div>
                          <span className={`text-[10px] font-black uppercase px-2 py-0.5 rounded-full ${
                            rest.isOpen ? 'bg-green-500/20 text-green-400 border border-green-500/30' : 'bg-red-500/20 text-red-400 border border-red-500/30'
                          }`}>
                            {rest.isOpen ? 'Online' : 'Offline'}
                          </span>
                        </div>
                        <h3 className="text-base font-black text-white group-hover:text-primary transition-colors italic uppercase line-clamp-1">
                          {rest.name}
                        </h3>
                        {rest.address && (
                          <p className="text-xs text-white/50 mt-1 line-clamp-2 flex items-start gap-1">
                            <MapPin size={12} className="shrink-0 mt-0.5 text-white/40" />
                            {rest.address}
                          </p>
                        )}
                        {rest.category && (
                          <div className="mt-2 text-[10px] font-bold text-white/40 uppercase tracking-wider">
                            {rest.category}
                          </div>
                        )}
                      </div>

                      <div className="mt-4 pt-3 border-t border-white/10 flex items-center justify-between">
                        <span className="text-xs font-bold text-white/60">
                          {isSelected ? 'Active' : 'Click to select'}
                        </span>
                        <span className={`text-xs font-black px-3 py-1.5 rounded-xl transition-colors ${
                          isSelected ? 'bg-primary text-white' : 'bg-white/10 group-hover:bg-primary group-hover:text-white text-white/80'
                        }`}>
                          {isSelected ? 'Current Store' : 'Open Store →'}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
}

function OperatingScheduleEditor({ schedule, onSave }: { 
  schedule?: OperatingSchedule; 
  onSave: (schedule: OperatingSchedule) => Promise<void>; 
}) {
  const days: (keyof OperatingSchedule)[] = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];
  const [localSchedule, setLocalSchedule] = useState<OperatingSchedule>(schedule || {
    monday: { open: '08:00', close: '22:00' },
    tuesday: { open: '08:00', close: '22:00' },
    wednesday: { open: '08:00', close: '22:00' },
    thursday: { open: '08:00', close: '22:00' },
    friday: { open: '08:00', close: '23:00' },
    saturday: { open: '08:00', close: '23:00' },
    sunday: { open: '09:00', close: '21:00' },
  });
  const [saving, setSaving] = useState(false);

  const handleChange = (day: keyof OperatingSchedule, field: keyof OperatingHours, value: any) => {
    setLocalSchedule(prev => ({
      ...prev,
      [day]: {
        ...prev[day],
        [field]: value
      }
    }));
  };

  const handleSave = async () => {
    setSaving(true);
    await onSave(localSchedule);
    setSaving(false);
  };

  return (
    <div className="space-y-4">
      <div className="space-y-3 bg-white/5 border border-white/10 rounded-2xl p-4">
        {days.map(day => ( localSchedule[day] && (
          <div key={day} className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 p-3 bg-white/5 rounded-xl border border-white/10 shadow-sm text-white">
            <div className="flex items-center gap-3 w-32">
              <input 
                type="checkbox" 
                id={`closed-${day}`}
                checked={!localSchedule[day].isClosed}
                onChange={(e) => handleChange(day, 'isClosed', !e.target.checked)}
                className="w-4 h-4 rounded text-primary focus:ring-primary"
              />
              <label htmlFor={`closed-${day}`} className="text-xs font-black uppercase text-white capitalize">
                {day}
              </label>
            </div>
            
            <div className={cn(
               "flex items-center gap-4 transition-opacity",
               localSchedule[day].isClosed ? "opacity-30 pointer-events-none" : "opacity-100"
            )}>
              <div className="flex flex-col gap-1">
                <span className="text-[8px] font-black uppercase text-white/40 px-1">Open</span>
                <input 
                  type="time" 
                  value={localSchedule[day].open}
                  onChange={(e) => handleChange(day, 'open', e.target.value)}
                  className="px-3 py-2 bg-[#0c0c0c] border border-white/10 rounded-lg text-xs font-bold text-white outline-none focus:border-primary"
                />
              </div>
              <div className="h-4 w-[1px] bg-white/10 mt-4 sm:block hidden" />
              <div className="flex flex-col gap-1">
                <span className="text-[8px] font-black uppercase text-white/40 px-1">Close</span>
                <input 
                  type="time" 
                  value={localSchedule[day].close}
                  onChange={(e) => handleChange(day, 'close', e.target.value)}
                  className="px-3 py-2 bg-[#0c0c0c] border border-white/10 rounded-lg text-xs font-bold text-white outline-none focus:border-primary"
                />
              </div>
            </div>

            {localSchedule[day].isClosed && (
              <span className="text-[10px] font-black uppercase text-red-500 tracking-widest italic ml-auto mr-4">Closed</span>
            )}
          </div>
        )))}
      </div>
      <button 
        onClick={handleSave}
        disabled={saving}
        className="w-full py-4 bg-primary text-white rounded-2xl font-black uppercase tracking-widest hover:opacity-95 transition-all shadow-lg flex items-center justify-center gap-2"
      >
        {saving ? <Loader2 className="animate-spin" size={18} /> : 'Save Operating Schedule'}
      </button>
    </div>
  );
}

function ProductEditor({ initialData, onSave, onCancel }: { 
  initialData?: FoodProduct; 
  onSave: (data: Partial<FoodProduct>) => Promise<void>; 
  onCancel: () => void;
}) {
  const [formData, setFormData] = useState<Partial<FoodProduct>>({
    name: initialData?.name || '',
    description: initialData?.description || '',
    price: initialData?.price || 0,
    category: initialData?.category || '',
    imageUrl: initialData?.imageUrl || '',
    isActive: initialData?.isActive ?? true,
    ...initialData
  });
  const [isCompressing, setIsCompressing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    // Allow selecting files up to 20MB, but target compression to 0.5MB
    if (file.size > 20 * 1024 * 1024) {
      setError('File is too large. Max size is 20MB.');
      return;
    }

    setIsCompressing(true);
    setError(null);

    try {
      // Configuration for compression
      // We want to target around 500KB to stay safely within Firestore's 1MB limit
      const options = {
        maxSizeMB: 0.5, // 500KB target
        maxWidthOrHeight: 1280,
        useWebWorker: true,
      };

      const compressedFile = await imageCompression(file, options);
      
      // Convert to base64
      const reader = new FileReader();
      reader.readAsDataURL(compressedFile);
      reader.onloadend = () => {
        const base64data = reader.result as string;
        setFormData(prev => ({ ...prev, imageUrl: base64data }));
        setIsCompressing(false);
      };
    } catch (err) {
      console.error('Compression error:', err);
      setError('Failed to process image. Please try another one.');
      setIsCompressing(false);
    }
  };

  return (
    <motion.div 
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm"
    >
      <motion.div 
        initial={{ scale: 0.9, y: 20 }}
        animate={{ scale: 1, y: 0 }}
        exit={{ scale: 0.9, y: 20 }}
        className="bg-[#121212] border border-white/10 w-full max-w-lg rounded-[2.5rem] overflow-hidden shadow-2xl text-white"
      >
        <div className="p-8 border-b border-white/10 flex justify-between items-center bg-white/5">
          <h2 className="text-xl font-black text-white uppercase italic tracking-tight">
            {initialData ? 'Edit Menu Item' : 'Add New Menu Item'}
          </h2>
          <button onClick={onCancel} className="p-2 hover:bg-white/10 rounded-full transition-colors text-white/60 hover:text-white">
            <X size={20} />
          </button>
        </div>

        <div className="p-8 space-y-6 max-h-[70vh] overflow-y-auto">
          {error && (
            <div className="p-4 bg-red-500/15 border border-red-500/20 text-red-400 rounded-2xl flex items-center gap-3 text-xs font-bold animate-shake">
              <TriangleAlert size={16} />
              {error}
            </div>
          )}

          <div className="space-y-4">
            <div>
              <label className="block text-[10px] font-black uppercase text-white/40 tracking-widest mb-2">Image</label>
              <div 
                onClick={() => fileInputRef.current?.click()}
                className="group relative h-48 bg-white/5 rounded-3xl overflow-hidden cursor-pointer border-2 border-dashed border-white/10 hover:border-primary transition-all"
              >
                {formData.imageUrl ? (
                  <>
                    <img 
                      src={formData.imageUrl} 
                      alt="Preview" 
                      className="w-full h-full object-cover" 
                      referrerPolicy="no-referrer"
                    />
                    <div className="absolute inset-0 bg-black/60 opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity">
                      <div className="flex items-center gap-2 text-white font-bold text-xs">
                        <Upload size={16} />
                        Change Image
                      </div>
                    </div>
                  </>
                ) : (
                  <div className="w-full h-full flex flex-col items-center justify-center text-white/40 gap-2">
                    {isCompressing ? (
                      <>
                        <Loader2 className="animate-spin text-primary" size={32} />
                        <span className="text-[10px] font-black uppercase tracking-widest text-primary">Optimizing...</span>
                      </>
                    ) : (
                      <>
                        <ImagePlus size={32} />
                        <span className="text-[10px] font-black uppercase tracking-widest">Upload Photo</span>
                        <span className="text-[8px] text-white/30 max-w-[150px] text-center italic">Auto-compressing all images (Up to 20MB selection)</span>
                      </>
                    )}
                  </div>
                )}
                <input 
                  type="file" 
                  ref={fileInputRef} 
                  onChange={handleImageUpload} 
                  className="hidden" 
                  accept="image/*"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div className="col-span-2">
                <label className="block text-[10px] font-black uppercase text-white/40 tracking-widest mb-2">Item Name</label>
                <input 
                  type="text"
                  value={formData.name}
                  onChange={e => setFormData({ ...formData, name: e.target.value })}
                  placeholder="e.g. Signature Ribs"
                  className="w-full p-4 bg-[#0c0c0c] border border-white/10 text-white rounded-2xl focus:border-primary outline-none font-bold"
                />
              </div>
              <div>
                <label className="block text-[10px] font-black uppercase text-white/40 tracking-widest mb-2">Price (KSh)</label>
                <input 
                  type="number"
                  value={formData.price}
                  onChange={e => setFormData({ ...formData, price: Number(e.target.value) })}
                  className="w-full p-4 bg-[#0c0c0c] border border-white/10 text-white rounded-2xl focus:border-primary outline-none font-bold"
                />
              </div>
              <div>
                <label className="block text-[10px] font-black uppercase text-white/40 tracking-widest mb-2">Category</label>
                <input 
                  type="text"
                  value={formData.category}
                  onChange={e => setFormData({ ...formData, category: e.target.value })}
                  placeholder="e.g. Mains, Sides"
                  className="w-full p-4 bg-[#0c0c0c] border border-white/10 text-white rounded-2xl focus:border-primary outline-none font-bold"
                />
              </div>
            </div>

            <div>
              <label className="block text-[10px] font-black uppercase text-white/40 tracking-widest mb-2">Description</label>
              <textarea 
                value={formData.description}
                onChange={e => setFormData({ ...formData, description: e.target.value })}
                placeholder="Delicious slow-cooked ribs..."
                rows={3}
                className="w-full p-4 bg-[#0c0c0c] border border-white/10 text-white rounded-2xl focus:border-primary outline-none font-bold resize-none"
              />
            </div>

            {/* Promotional Sale Section */}
            <div className="bg-amber-500/10 border border-amber-500/30 rounded-3xl p-5 space-y-4">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-xl bg-amber-500/20 text-amber-400 flex items-center justify-center shrink-0">
                  <Tag size={16} />
                </div>
                <div>
                  <h4 className="text-xs font-black uppercase tracking-wider text-amber-400">Promotional Sale (Optional)</h4>
                  <p className="text-[10px] text-white/50">Set a temporary discounted price. Will automatically revert after the sale end date.</p>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-1">
                <div>
                  <label className="block text-[10px] font-black uppercase text-amber-300/80 tracking-widest mb-2">
                    Sale Price (KSh / R)
                  </label>
                  <input 
                    type="number"
                    value={formData.salePrice || ''}
                    onChange={e => {
                      const val = e.target.value === '' ? undefined : Number(e.target.value);
                      setFormData({ ...formData, salePrice: val });
                    }}
                    placeholder="e.g. 120"
                    className="w-full p-3.5 bg-black/60 border border-amber-500/30 text-white rounded-2xl focus:border-amber-400 outline-none font-bold text-xs"
                  />
                </div>

                <div>
                  <label className="block text-[10px] font-black uppercase text-amber-300/80 tracking-widest mb-2">
                    Sale End Date
                  </label>
                  <input 
                    type="date"
                    value={formData.saleEndDate || ''}
                    onChange={e => setFormData({ ...formData, saleEndDate: e.target.value })}
                    min={new Date().toISOString().split('T')[0]}
                    className="w-full p-3.5 bg-black/60 border border-amber-500/30 text-white rounded-2xl focus:border-amber-400 outline-none font-bold text-xs"
                  />
                </div>
              </div>

              {formData.salePrice != null && formData.salePrice > 0 && (
                <div className="pt-2 border-t border-amber-500/20">
                  {formData.salePrice >= (formData.price || 0) ? (
                    <p className="text-[10px] font-bold text-red-400">
                      ⚠️ Sale price must be lower than the original price ({formatCurrency(formData.price || 0)})
                    </p>
                  ) : !formData.saleEndDate ? (
                    <p className="text-[10px] font-bold text-amber-400">
                      ⚠️ Please set a sale end date so the price can automatically revert after the promotion.
                    </p>
                  ) : (
                    <div className="flex items-center justify-between text-xs font-bold text-emerald-400 bg-emerald-500/10 p-3 rounded-xl border border-emerald-500/20">
                      <span className="flex items-center gap-1.5">
                        <Sparkles size={14} />
                        Save {formatCurrency((formData.price || 0) - formData.salePrice)} ({Math.round((((formData.price || 0) - formData.salePrice) / (formData.price || 1)) * 100)}% OFF)
                      </span>
                      <span className="text-[10px] text-white/60 font-mono">Until {formData.saleEndDate}</span>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>

        <div className="p-8 bg-white/5 border-t border-white/10 flex gap-4">
          <button 
            onClick={onCancel}
            className="flex-1 py-4 text-white/60 font-bold hover:bg-white/5 rounded-2xl transition-all"
          >
            Cancel
          </button>
          <button 
            onClick={() => onSave(formData)}
            disabled={!formData.name || !formData.price || isCompressing}
            className="flex-[2] py-4 bg-primary text-white rounded-2xl font-black uppercase tracking-widest hover:opacity-95 disabled:opacity-50 disabled:cursor-not-allowed transition-all shadow-lg"
          >
            {isCompressing ? 'Processing...' : (initialData ? 'Update Item' : 'Add to Menu')}
          </button>
        </div>
      </motion.div>
    </motion.div>
  );
}

function MenuItemSelector({
  products,
  selectedProductIds,
  onChange,
}: {
  products: FoodProduct[];
  selectedProductIds: string[];
  onChange: (selectedIds: string[]) => void;
}) {
  const [isOpen, setIsOpen] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');

  const filteredProducts = products.filter(p =>
    p.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
    (p.category || '').toLowerCase().includes(searchTerm.toLowerCase())
  );

  const toggleAll = () => {
    if (selectedProductIds.length === products.length) {
      onChange([]);
    } else {
      onChange(products.map(p => p.id));
    }
  };

  const toggleProduct = (id: string) => {
    if (selectedProductIds.includes(id)) {
      onChange(selectedProductIds.filter(item => item !== id));
    } else {
      onChange([...selectedProductIds, id]);
    }
  };

  return (
    <div className="space-y-2">
      <div className="flex justify-between items-center">
        <label className="block text-[10px] font-black uppercase text-white/40 tracking-widest">
          Applies to Menu Items ({selectedProductIds.length} of {products.length} selected)
        </label>
        {products.length > 0 && (
          <button
            type="button"
            onClick={toggleAll}
            className="text-[10px] font-bold text-primary hover:underline uppercase tracking-wider cursor-pointer"
          >
            {selectedProductIds.length === products.length ? 'Deselect All' : 'Select All Items'}
          </button>
        )}
      </div>

      <div className="relative">
        <button
          type="button"
          onClick={() => setIsOpen(!isOpen)}
          className="w-full px-4 py-3 bg-white/5 border border-white/10 rounded-2xl text-left flex justify-between items-center text-xs font-bold text-white hover:bg-white/10 transition-all cursor-pointer"
        >
          <span className="truncate">
            {selectedProductIds.length === 0
              ? 'Click to choose menu items for this option...'
              : selectedProductIds.length === products.length
              ? 'All Menu Items Selected'
              : `${selectedProductIds.length} Menu Items Selected`}
          </span>
          <span className="text-white/40 text-xs ml-2">▼</span>
        </button>

        {isOpen && (
          <div className="absolute z-50 mt-2 w-full bg-[#18181b] border border-white/15 rounded-2xl shadow-2xl p-4 max-h-60 overflow-y-auto space-y-3">
            <input
              type="text"
              placeholder="Search dishes..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="w-full px-3 py-2 bg-white/5 border border-white/10 rounded-xl text-xs text-white placeholder-white/40 focus:outline-none focus:border-primary"
            />

            {filteredProducts.length === 0 ? (
              <p className="text-[11px] text-white/40 italic py-2 text-center">No menu items found.</p>
            ) : (
              <div className="space-y-1.5">
                {filteredProducts.map(product => {
                  const isChecked = selectedProductIds.includes(product.id);
                  return (
                    <label
                      key={product.id}
                      onClick={(e) => {
                        e.stopPropagation();
                        toggleProduct(product.id);
                      }}
                      className={cn(
                        "flex items-center gap-3 p-2.5 rounded-xl text-xs font-bold transition-all cursor-pointer border",
                        isChecked
                          ? "bg-primary/20 border-primary/40 text-white"
                          : "bg-white/5 border-transparent text-white/70 hover:bg-white/10"
                      )}
                    >
                      <input
                        type="checkbox"
                        checked={isChecked}
                        onChange={() => {}}
                        className="rounded accent-primary w-4 h-4 cursor-pointer"
                      />
                      <span className="flex-1 truncate">{product.name}</span>
                      <span className="text-[10px] text-white/50 font-mono">{formatCurrency(product.price)}</span>
                    </label>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function AddOnGroupEditor({
  initialData,
  products,
  onSave,
  onCancel,
}: {
  initialData?: MenuAddOnGroup | null;
  products: FoodProduct[];
  onSave: (data: Partial<MenuAddOnGroup>) => Promise<void>;
  onCancel: () => void;
}) {
  const [formData, setFormData] = useState<Partial<MenuAddOnGroup>>({
    title: initialData?.title || '',
    maxChoices: initialData?.maxChoices || 1,
    isRequired: initialData?.isRequired ?? true,
    options: initialData?.options || [],
    appliesToProductIds: initialData?.appliesToProductIds || [],
    ...initialData,
  });
  const [newOptionInput, setNewOptionInput] = useState('');
  const [error, setError] = useState<string | null>(null);

  const addOption = () => {
    if (!newOptionInput.trim()) return;
    setFormData(prev => ({
      ...prev,
      options: [...(prev.options || []), newOptionInput.trim()]
    }));
    setNewOptionInput('');
  };

  const removeOption = (index: number) => {
    setFormData(prev => ({
      ...prev,
      options: (prev.options || []).filter((_, i) => i !== index)
    }));
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!formData.title?.trim()) {
      setError('Please enter a title for the Add-On group.');
      return;
    }
    const validOptions = (formData.options || []).filter(o => o.trim().length > 0);
    if (validOptions.length === 0) {
      setError('Please add at least one free option (e.g., Garlic Sauce).');
      return;
    }
    if ((formData.appliesToProductIds || []).length === 0) {
      setError('Please select at least one menu item this add-on applies to.');
      return;
    }

    onSave({
      ...formData,
      options: validOptions,
    });
  };

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm"
    >
      <motion.div
        initial={{ scale: 0.9, y: 20 }}
        animate={{ scale: 1, y: 0 }}
        exit={{ scale: 0.9, y: 20 }}
        className="bg-[#121212] border border-white/10 w-full max-w-lg rounded-[2.5rem] overflow-hidden shadow-2xl text-white flex flex-col max-h-[90vh]"
      >
        <div className="p-6 border-b border-white/10 flex justify-between items-center bg-white/5">
          <div className="flex items-center gap-2">
            <Sparkles className="text-emerald-400" size={20} />
            <h2 className="text-lg font-black text-white uppercase italic tracking-tight">
              {initialData ? 'Edit Standard Add-On' : 'Add Standard Add-On (Free)'}
            </h2>
          </div>
          <button onClick={onCancel} className="p-2 hover:bg-white/10 rounded-full transition-colors text-white/60 hover:text-white cursor-pointer">
            <X size={18} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-5 overflow-y-auto flex-1">
          {error && (
            <div className="p-3 bg-red-500/15 border border-red-500/20 text-red-400 rounded-xl text-xs font-bold">
              {error}
            </div>
          )}

          <div>
            <label className="block text-[10px] font-black uppercase text-white/40 tracking-widest mb-1.5">
              Add-On Title / Name
            </label>
            <input
              type="text"
              placeholder="e.g. Choose Your Free Sauce, Side Choice"
              value={formData.title}
              onChange={(e) => setFormData(prev => ({ ...prev, title: e.target.value }))}
              className="w-full px-4 py-3 bg-white/5 border border-white/10 rounded-2xl text-xs text-white placeholder-white/30 focus:outline-none focus:border-emerald-500"
            />
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-[10px] font-black uppercase text-white/40 tracking-widest mb-1.5">
                Selection Limit
              </label>
              <select
                value={formData.maxChoices}
                onChange={(e) => setFormData(prev => ({ ...prev, maxChoices: parseInt(e.target.value) || 1 }))}
                className="w-full px-3 py-3 bg-white/5 border border-white/10 rounded-2xl text-xs text-white focus:outline-none focus:border-emerald-500"
              >
                <option value={1} className="bg-[#18181b]">Choose 1 Option</option>
                <option value={2} className="bg-[#18181b]">Choose 2 Options</option>
                <option value={3} className="bg-[#18181b]">Choose 3 Options</option>
                <option value={4} className="bg-[#18181b]">Choose Up to 4 Options</option>
              </select>
            </div>

            <div className="flex flex-col justify-end">
              <label className="flex items-center gap-2 p-3 bg-white/5 border border-white/10 rounded-2xl cursor-pointer hover:bg-white/10 transition-all">
                <input
                  type="checkbox"
                  checked={formData.isRequired}
                  onChange={(e) => setFormData(prev => ({ ...prev, isRequired: e.target.checked }))}
                  className="rounded accent-emerald-500 w-4 h-4 cursor-pointer"
                />
                <span className="text-[11px] font-bold text-white/80">Required choice</span>
              </label>
            </div>
          </div>

          <div>
            <label className="block text-[10px] font-black uppercase text-white/40 tracking-widest mb-1.5">
              Free Options List (Included in item price)
            </label>
            <div className="flex gap-2 mb-3">
              <input
                type="text"
                placeholder="Type option name (e.g. Garlic Sauce)..."
                value={newOptionInput}
                onChange={(e) => setNewOptionInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    addOption();
                  }
                }}
                className="flex-1 px-3 py-2.5 bg-white/5 border border-white/10 rounded-xl text-xs text-white placeholder-white/30 focus:outline-none focus:border-emerald-500"
              />
              <button
                type="button"
                onClick={addOption}
                className="px-4 py-2.5 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl text-xs font-bold uppercase tracking-wider cursor-pointer"
              >
                Add
              </button>
            </div>

            <div className="flex flex-wrap gap-2 max-h-32 overflow-y-auto p-2 bg-white/5 rounded-2xl border border-white/10 min-h-[50px]">
              {(formData.options || []).map((opt, idx) => (
                <div key={idx} className="flex items-center gap-1.5 px-3 py-1.5 bg-emerald-500/20 border border-emerald-500/30 text-emerald-300 rounded-xl text-xs font-bold">
                  <span>{opt}</span>
                  <button type="button" onClick={() => removeOption(idx)} className="text-emerald-400 hover:text-white ml-1 cursor-pointer">
                    <X size={12} />
                  </button>
                </div>
              ))}
              {(formData.options || []).length === 0 && (
                <span className="text-[11px] text-white/30 italic">No free options added yet.</span>
              )}
            </div>
          </div>

          <MenuItemSelector
            products={products}
            selectedProductIds={formData.appliesToProductIds || []}
            onChange={(selectedIds) => setFormData(prev => ({ ...prev, appliesToProductIds: selectedIds }))}
          />

          <div className="pt-4 border-t border-white/10 flex justify-end gap-3">
            <button
              type="button"
              onClick={onCancel}
              className="px-5 py-2.5 bg-white/10 hover:bg-white/20 text-white rounded-2xl text-xs font-bold uppercase cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="px-6 py-2.5 bg-emerald-600 hover:bg-emerald-500 text-white rounded-2xl text-xs font-black uppercase tracking-wider shadow-lg cursor-pointer"
            >
              Save Add-On
            </button>
          </div>
        </form>
      </motion.div>
    </motion.div>
  );
}

function ExtraGroupEditor({
  initialData,
  products,
  onSave,
  onCancel,
}: {
  initialData?: MenuExtraGroup | null;
  products: FoodProduct[];
  onSave: (data: Partial<MenuExtraGroup>) => Promise<void>;
  onCancel: () => void;
}) {
  const [formData, setFormData] = useState<Partial<MenuExtraGroup>>({
    title: initialData?.title || '',
    items: initialData?.items || [{ id: Math.random().toString(), name: '', price: 0 }],
    appliesToProductIds: initialData?.appliesToProductIds || [],
    ...initialData,
  });
  const [error, setError] = useState<string | null>(null);

  const addExtraItem = () => {
    setFormData(prev => ({
      ...prev,
      items: [...(prev.items || []), { id: Math.random().toString(), name: '', price: 0 }]
    }));
  };

  const removeExtraItem = (id: string) => {
    setFormData(prev => ({
      ...prev,
      items: (prev.items || []).filter(item => item.id !== id)
    }));
  };

  const updateExtraItem = (id: string, field: 'name' | 'price', value: any) => {
    setFormData(prev => ({
      ...prev,
      items: (prev.items || []).map(item =>
        item.id === id ? { ...item, [field]: field === 'price' ? parseFloat(value) || 0 : value } : item
      )
    }));
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!formData.title?.trim()) {
      setError('Please enter a title for the Extra group.');
      return;
    }
    const validItems = (formData.items || []).filter(i => i.name.trim().length > 0);
    if (validItems.length === 0) {
      setError('Please add at least one paid extra item (e.g., 330ml Coca-Cola).');
      return;
    }
    if ((formData.appliesToProductIds || []).length === 0) {
      setError('Please select at least one menu item these extras apply to.');
      return;
    }

    onSave({
      ...formData,
      items: validItems,
    });
  };

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm"
    >
      <motion.div
        initial={{ scale: 0.9, y: 20 }}
        animate={{ scale: 1, y: 0 }}
        exit={{ scale: 0.9, y: 20 }}
        className="bg-[#121212] border border-white/10 w-full max-w-lg rounded-[2.5rem] overflow-hidden shadow-2xl text-white flex flex-col max-h-[90vh]"
      >
        <div className="p-6 border-b border-white/10 flex justify-between items-center bg-white/5">
          <div className="flex items-center gap-2">
            <Plus className="text-amber-400" size={20} />
            <h2 className="text-lg font-black text-white uppercase italic tracking-tight">
              {initialData ? 'Edit Paid Extras' : 'Add Paid Extras (Drinks, Sides, etc.)'}
            </h2>
          </div>
          <button onClick={onCancel} className="p-2 hover:bg-white/10 rounded-full transition-colors text-white/60 hover:text-white cursor-pointer">
            <X size={18} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-5 overflow-y-auto flex-1">
          {error && (
            <div className="p-3 bg-red-500/15 border border-red-500/20 text-red-400 rounded-xl text-xs font-bold">
              {error}
            </div>
          )}

          <div>
            <label className="block text-[10px] font-black uppercase text-white/40 tracking-widest mb-1.5">
              Extra Category / Group Title
            </label>
            <input
              type="text"
              placeholder="e.g. Drinks & Extras, Sides & Desserts"
              value={formData.title}
              onChange={(e) => setFormData(prev => ({ ...prev, title: e.target.value }))}
              className="w-full px-4 py-3 bg-white/5 border border-white/10 rounded-2xl text-xs text-white placeholder-white/30 focus:outline-none focus:border-amber-500"
            />
          </div>

          <div>
            <div className="flex justify-between items-center mb-2">
              <label className="block text-[10px] font-black uppercase text-white/40 tracking-widest">
                Paid Extra Items
              </label>
              <button
                type="button"
                onClick={addExtraItem}
                className="text-[10px] font-bold text-amber-400 hover:underline uppercase tracking-wider cursor-pointer"
              >
                + Add Item
              </button>
            </div>

            <div className="space-y-2 max-h-48 overflow-y-auto p-1">
              {(formData.items || []).map((item) => (
                <div key={item.id} className="flex items-center gap-2 bg-white/5 border border-white/10 p-2.5 rounded-2xl">
                  <input
                    type="text"
                    placeholder="Item name (e.g. 330ml Coke)"
                    value={item.name}
                    onChange={(e) => updateExtraItem(item.id, 'name', e.target.value)}
                    className="flex-1 px-3 py-2 bg-white/5 border border-white/10 rounded-xl text-xs text-white placeholder-white/30 focus:outline-none focus:border-amber-500"
                  />
                  <div className="flex items-center gap-1 w-28 bg-white/5 border border-white/10 rounded-xl px-2 py-2">
                    <span className="text-[11px] text-amber-400 font-black">R</span>
                    <input
                      type="number"
                      step="0.50"
                      min="0"
                      placeholder="Price"
                      value={item.price || ''}
                      onChange={(e) => updateExtraItem(item.id, 'price', e.target.value)}
                      className="w-full bg-transparent text-xs text-white font-mono focus:outline-none"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => removeExtraItem(item.id)}
                    className="p-2 text-red-400 hover:text-white rounded-lg transition-colors cursor-pointer"
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              ))}
            </div>
          </div>

          <MenuItemSelector
            products={products}
            selectedProductIds={formData.appliesToProductIds || []}
            onChange={(selectedIds) => setFormData(prev => ({ ...prev, appliesToProductIds: selectedIds }))}
          />

          <div className="pt-4 border-t border-white/10 flex justify-end gap-3">
            <button
              type="button"
              onClick={onCancel}
              className="px-5 py-2.5 bg-white/10 hover:bg-white/20 text-white rounded-2xl text-xs font-bold uppercase cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="px-6 py-2.5 bg-amber-600 hover:bg-amber-500 text-white rounded-2xl text-xs font-black uppercase tracking-wider shadow-lg cursor-pointer"
            >
              Save Extras
            </button>
          </div>
        </form>
      </motion.div>
    </motion.div>
  );
}
