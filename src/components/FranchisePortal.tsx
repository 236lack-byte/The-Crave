import React, { useState, useEffect, useRef, useMemo } from 'react';
import { compressImage } from '../utils/imageCompressor';
import { useAuth, db, handleFirestoreError, OperationType } from '../firebase';
import { 
  collection, 
  query, 
  onSnapshot, 
  doc, 
  updateDoc, 
  deleteDoc, 
  orderBy, 
  addDoc, 
  setDoc, 
  getDocs, 
  where 
} from 'firebase/firestore';
import { Order, FoodProduct, Restaurant, RestaurantMenu, BusinessSettings, CuisineOption, MenuAddOnGroup, MenuExtraGroup, MenuExtraItem, MenuPopUpExtra } from '../types';
import { formatCurrency, cn, isRestaurantOpen, formatRestaurantRating, calculateCommissionFeeAmount, calculatePriceWithCommission, getEffectiveCommissionPercentage, getMenuPageAvailability, MENU_WEEKDAYS, normalizeAvailableDays, formatMenuDaysSummary, EXTRAS_COMMISSION_PERCENTAGE, getExtraPricingWithTenPercentFee } from '../lib/utils';
import { notifyAdminsForPendingBanner } from '../services/adminNotificationService';
import { appToast, appConfirm } from '../context/DialogContext';
import { 
  Store, 
  Utensils, 
  Upload, 
  ImagePlus, 
  Plus, 
  Edit2, 
  Trash2, 
  Save, 
  X, 
  Loader2, 
  ArrowLeft, 
  RefreshCw, 
  BarChart3, 
  Star, 
  Percent, 
  Sparkles, 
  LogOut, 
  CheckCircle,
  TriangleAlert,
  QrCode,
  BookOpen,
  Calendar,
  Clock,
  Zap
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import imageCompression from 'browser-image-compression';
import { useNavigate } from 'react-router-dom';
import RestaurantQrPromotions from './RestaurantQrPromotions';

interface AdOption {
  id: string;
  price: number;
  label: string;
  activeFrom: Date;
  expiresAt: Date;
  periodText: string;
}

const getAdOptionsForFranchise = (date: Date = new Date()): AdOption[] => {
  const day = date.getDay(); // 0 = Sunday, 1 = Monday, ..., 6 = Saturday
  const options: AdOption[] = [];

  if (day >= 0 && day <= 3) {
    // Sunday to Wednesday: Launch 2-day banner promo now for R400
    const start2Day = new Date(date);
    const exp2Day = new Date(date);
    exp2Day.setDate(date.getDate() + (4 - day));
    exp2Day.setHours(23, 59, 59, 999);

    options.push({
      id: '2day_promo',
      price: 400,
      label: 'Launch your 2-day banner promo now! for R400',
      activeFrom: start2Day,
      expiresAt: exp2Day,
      periodText: '2-Day Promo (R400)'
    });

    if (day === 0 || day === 1) {
      // Sunday or Monday: Launch 4-day banner promo now for R800
      const start4Day = new Date(date);
      const exp4Day = new Date(date);
      exp4Day.setDate(date.getDate() + (4 - day));
      exp4Day.setHours(23, 59, 59, 999);

      options.push({
        id: '4day_promo',
        price: 800,
        label: 'Or launch your 4-day banner promo now! for R800',
        activeFrom: start4Day,
        expiresAt: exp4Day,
        periodText: '4-Day Promo (R800)'
      });
    }
  } else if (day === 4 || day === 5) {
    // Thursday & Friday: Launch Friday-Sunday banner promo now for R800
    const startFriSun = new Date(date);
    const expFriSun = new Date(date);
    expFriSun.setDate(date.getDate() + (7 - day));
    expFriSun.setHours(23, 59, 59, 999);

    options.push({
      id: 'frisun_promo',
      price: 800,
      label: 'Launch your Friday-Sunday banner promo now for R800!',
      activeFrom: startFriSun,
      expiresAt: expFriSun,
      periodText: 'Friday-Sunday Promo (R800)'
    });
  } else if (day === 6) {
    // Saturday: Launch Sat-Sun banner promo now for R600
    const startSatSun = new Date(date);
    const expSatSun = new Date(date);
    expSatSun.setDate(date.getDate() + 1);
    expSatSun.setHours(23, 59, 59, 999);

    options.push({
      id: 'satsun_promo',
      price: 600,
      label: 'Launch your Sat-Sun banner promo now for R600!',
      activeFrom: startSatSun,
      expiresAt: expSatSun,
      periodText: 'Sat-Sun Promo (R600)'
    });
  }

  return options;
};

export default function FranchisePortal() {
  const { user, profile, logout, isAdmin } = useAuth();
  const navigate = useNavigate();

  // Handle Admin Simulation
  const simulatedId = localStorage.getItem('admin_simulated_franchise_id') || localStorage.getItem('admin_franchise_id');
  const isSimulated = isAdmin && !!simulatedId;
  const franchiseId = isSimulated ? simulatedId : profile?.restaurantId;

  const [franchise, setFranchise] = useState<Restaurant | null>(null);
  const [outlets, setOutlets] = useState<Restaurant[]>([]);
  const [products, setProducts] = useState<FoodProduct[]>([]);
  const [hasLoadedProducts, setHasLoadedProducts] = useState<boolean>(false);
  const [adImages, setAdImages] = useState<any[]>([]);
  const [settings, setSettings] = useState<BusinessSettings | null>(null);

  const [activeTab, setActiveTab] = useState<'stats' | 'menu' | 'ads' | 'promo'>('stats');

  // Menu management state
  const [editingProduct, setEditingProduct] = useState<Partial<FoodProduct> | null>(null);
  const [isAddingProduct, setIsAddingProduct] = useState(false);
  const [defaultProductMenuId, setDefaultProductMenuId] = useState<string>('');
  const [editingMenu, setEditingMenu] = useState<RestaurantMenu | null>(null);
  const [isAddingMenu, setIsAddingMenu] = useState(false);
  const [selectedMenuFilter, setSelectedMenuFilter] = useState<string>('all');

  const [addOnGroups, setAddOnGroups] = useState<MenuAddOnGroup[]>([]);
  const [extraGroups, setExtraGroups] = useState<MenuExtraGroup[]>([]);
  const [popUpExtras, setPopUpExtras] = useState<MenuPopUpExtra[]>([]);
  const [editingAddOnGroup, setEditingAddOnGroup] = useState<MenuAddOnGroup | null>(null);
  const [isAddingAddOnGroup, setIsAddingAddOnGroup] = useState(false);
  const [editingExtraGroup, setEditingExtraGroup] = useState<MenuExtraGroup | null>(null);
  const [isAddingExtraGroup, setIsAddingExtraGroup] = useState(false);
  const [editingPopUpExtra, setEditingPopUpExtra] = useState<MenuPopUpExtra | null>(null);
  const [isAddingPopUpExtra, setIsAddingPopUpExtra] = useState(false);

  const franchiseMenus = useMemo<RestaurantMenu[]>(() => {
    const raw = franchise?.menus || [];
    return [...raw].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  }, [franchise?.menus]);

  // Ad banner state
  const [isUploadingAd, setIsUploadingAd] = useState(false);
  const [adUploadError, setAdUploadError] = useState<string | null>(null);
  const [adUploadSuccess, setAdUploadSuccess] = useState<string | null>(null);
  const [activeAdOption, setActiveAdOption] = useState<AdOption | null>(null);
  const [pendingAdData, setPendingAdData] = useState<{
    imageUrl: string;
    price: number;
    activeFrom: Date;
    expiresAt: Date;
    periodText: string;
  } | null>(null);
  const [isPaying, setIsPaying] = useState(false);

  const adFileInputRef = useRef<HTMLInputElement>(null);

  // Fetch Business Settings for Paystack Public Key
  useEffect(() => {
    const unsubSettings = onSnapshot(doc(db, 'settings/business'), (snap) => {
      if (snap.exists()) {
        setSettings(snap.data() as BusinessSettings);
      }
    });
    return () => unsubSettings();
  }, []);

  const paystackPublicKey = settings?.bankDetails?.paystackPublicKey || import.meta.env.VITE_PAYSTACK_PUBLIC_KEY;

  // Dynamically load Paystack Pop SDK
  useEffect(() => {
    if (paystackPublicKey && !document.getElementById('paystack-sdk-script')) {
      const script = document.createElement('script');
      script.id = 'paystack-sdk-script';
      script.src = 'https://js.paystack.co/v1/inline.js';
      script.async = true;
      document.body.appendChild(script);
    }
  }, [paystackPublicKey]);

  // Sync Franchise Data
  useEffect(() => {
    if (!franchiseId) return;
    setHasLoadedProducts(false);

    const unsubFranchise = onSnapshot(doc(db, 'restaurants', franchiseId), (snap) => {
      if (snap.exists()) {
        setFranchise({ id: snap.id, ...snap.data() } as Restaurant);
      }
    }, (error) => handleFirestoreError(error, OperationType.GET, `restaurants/${franchiseId}`));

    const qOutlets = query(collection(db, 'restaurants'), where('franchiseId', '==', franchiseId));
    const unsubOutlets = onSnapshot(qOutlets, (snap) => {
      setOutlets(snap.docs.map(docSnap => ({ id: docSnap.id, ...docSnap.data() } as Restaurant)));
    }, (error) => handleFirestoreError(error, OperationType.LIST, 'restaurants'));

    const qProducts = query(collection(db, 'products'), where('restaurantId', '==', franchiseId));
    const unsubProducts = onSnapshot(qProducts, (snap) => {
      const prods = snap.docs.map(docSnap => ({ id: docSnap.id, ...docSnap.data() } as FoodProduct));
      prods.sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
      setProducts(prods);
      setHasLoadedProducts(true);
    }, (error) => {
      handleFirestoreError(error, OperationType.LIST, 'products');
      setHasLoadedProducts(true);
    });

    const qAddOns = query(collection(db, 'menu_add_ons'), where('restaurantId', '==', franchiseId));
    const unsubAddOns = onSnapshot(qAddOns, (snap) => {
      setAddOnGroups(snap.docs.map(docSnap => ({ id: docSnap.id, ...docSnap.data() } as MenuAddOnGroup)));
    }, (error) => console.warn("Error listening to menu_add_ons:", error));

    const qExtras = query(collection(db, 'menu_extras'), where('restaurantId', '==', franchiseId));
    const unsubExtras = onSnapshot(qExtras, (snap) => {
      setExtraGroups(snap.docs.map(docSnap => ({ id: docSnap.id, ...docSnap.data() } as MenuExtraGroup)));
    }, (error) => console.warn("Error listening to menu_extras:", error));

    const qPopUpExtras = query(collection(db, 'menu_pop_up_extras'), where('restaurantId', '==', franchiseId));
    const unsubPopUpExtras = onSnapshot(qPopUpExtras, (snap) => {
      setPopUpExtras(snap.docs.map(docSnap => ({ id: docSnap.id, ...docSnap.data() } as MenuPopUpExtra)));
    }, (error) => console.warn("Error listening to menu_pop_up_extras:", error));

    const qAds = query(collection(db, 'ad_images'), where('restaurantId', '==', franchiseId));
    const unsubAds = onSnapshot(qAds, (snap) => {
      setAdImages(snap.docs.map(docSnap => ({ id: docSnap.id, ...docSnap.data() })));
    }, (error) => handleFirestoreError(error, OperationType.LIST, 'ad_images'));

    return () => {
      unsubFranchise();
      unsubOutlets();
      unsubProducts();
      unsubAddOns();
      unsubExtras();
      unsubPopUpExtras();
      unsubAds();
    };
  }, [franchiseId]);

  // Statistics Computations
  const stats = useMemo(() => {
    const totalOutlets = outlets.length;
    const activeOutlets = outlets.filter(o => isRestaurantOpen(o)).length;
    
    let totalRatings = 0;
    let ratingCount = 0;
    outlets.forEach(o => {
      const count = Number(o.ratingCount || 0);
      if (count > 0 && typeof o.rating === 'number' && o.rating > 0) {
        ratingCount += count;
        totalRatings += (typeof o.totalRatings === 'number' && o.totalRatings > 0)
          ? o.totalRatings
          : (o.rating * count);
      }
    });
    const avgRating = ratingCount > 0 ? Math.round((totalRatings / ratingCount) * 10) / 10 : 0;

    return {
      totalOutlets,
      activeOutlets,
      avgRating
    };
  }, [outlets]);

  // Ad selection options for today
  const adOptions = useMemo(() => getAdOptionsForFranchise(new Date()), []);

  // Franchise free monthly ad posts tracking (16 free ad banner posts per month)
  const currentMonthAdPostsCount = useMemo(() => {
    const now = new Date();
    const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);
    return adImages.filter(ad => {
      const created = new Date(ad.createdAt);
      return !isNaN(created.getTime()) && created >= startOfMonth;
    }).length;
  }, [adImages]);

  const freeFranchiseAdsRemaining = Math.max(0, 16 - currentMonthAdPostsCount);

  const handleSaveMenu = async (menuData: Partial<RestaurantMenu>) => {
    if (!franchiseId || !menuData.name?.trim()) return;
    const existingMenus = franchise?.menus || [];
    const menuId = menuData.id || `menu_${Date.now()}`;
    const trimmedName = menuData.name.trim();
    const dayScheduleEnabled = Boolean(menuData.dayScheduleEnabled);
    const cleanedMenu: RestaurantMenu = {
      id: menuId,
      name: trimmedName,
      emoji: menuData.emoji?.trim() || '🍽️',
      description: menuData.description?.trim() || '',
      imageUrl: menuData.imageUrl || '',
      order: menuData.order ?? existingMenus.length,
      availabilityEnabled: Boolean(menuData.availabilityEnabled),
      availableFrom: menuData.availabilityEnabled ? (menuData.availableFrom || '06:00') : '',
      availableUntil: menuData.availabilityEnabled ? (menuData.availableUntil || '11:00') : '',
      dayScheduleEnabled,
      availableDays: dayScheduleEnabled ? normalizeAvailableDays(menuData.availableDays) : [],
      createdAt: menuData.createdAt || new Date().toISOString()
    };

    const exists = existingMenus.some(m => m.id === menuId);
    const updatedMenus = exists
      ? existingMenus.map(m => (m.id === menuId ? cleanedMenu : m))
      : [...existingMenus, cleanedMenu];

    try {
      await updateDoc(doc(db, 'restaurants', franchiseId), {
        menus: updatedMenus
      });
      if (exists) {
        const affectedProducts = products.filter(p => p.menuId === menuId && p.menuName !== trimmedName);
        for (const prod of affectedProducts) {
          await updateDoc(doc(db, 'products', prod.id), {
            menuName: trimmedName,
            updatedAt: new Date().toISOString()
          });
        }
      }
      setEditingMenu(null);
      setIsAddingMenu(false);
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `restaurants/${franchiseId}`);
    }
  };

  const handleDeleteMenu = async (menuId: string) => {
    if (!franchiseId) return;
    if (!(await appConfirm('Delete this menu page? Shared products inside it will remain as unassigned.'))) return;
    const updatedMenus = (franchise?.menus || []).filter(m => m.id !== menuId);
    try {
      await updateDoc(doc(db, 'restaurants', franchiseId), {
        menus: updatedMenus
      });
      const affectedProducts = products.filter(p => p.menuId === menuId);
      for (const prod of affectedProducts) {
        await updateDoc(doc(db, 'products', prod.id), {
          menuId: '',
          menuName: '',
          updatedAt: new Date().toISOString()
        });
      }
      if (selectedMenuFilter === menuId) {
        setSelectedMenuFilter('all');
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `restaurants/${franchiseId}`);
    }
  };

  // Product CRUD Handlers
  const handleSaveProduct = async (product: Partial<FoodProduct>) => {
    if (!franchiseId) return;
    try {
      const resolvedMenu = franchiseMenus.find(m => m.id === product.menuId);
      const activeRate = getEffectiveCommissionPercentage(franchise);
      const baseOriginal = typeof product.originalPrice === 'number' && product.originalPrice > 0
        ? product.originalPrice
        : Number(product.price || 0);
      const computedPrice = baseOriginal > 0
        ? calculatePriceWithCommission(baseOriginal, activeRate)
        : Number(product.price || 0);
      const normalizedProduct: Partial<FoodProduct> = {
        ...product,
        originalPrice: baseOriginal,
        price: computedPrice,
        appliedCommissionPercentage: activeRate,
        menuId: resolvedMenu ? resolvedMenu.id : '',
        menuName: resolvedMenu ? resolvedMenu.name : ''
      };
      const cleanProduct = Object.fromEntries(
        Object.entries(normalizedProduct).filter(([_, v]) => v !== undefined)
      );
      if (product.id) {
        await setDoc(doc(db, 'products', product.id), {
          ...cleanProduct,
          id: product.id,
          restaurantId: franchiseId,
          updatedAt: new Date().toISOString()
        }, { merge: true });
      } else {
        delete cleanProduct.id;
        const docRef = await addDoc(collection(db, 'products'), {
          ...cleanProduct,
          restaurantId: franchiseId,
          isActive: true,
          order: products.length,
          createdAt: new Date().toISOString()
        });
        await updateDoc(docRef, { id: docRef.id });
      }
      setEditingProduct(null);
      setIsAddingProduct(false);
      setDefaultProductMenuId('');
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, 'products');
    }
  };

  const handleDeleteProduct = async (productId: string) => {
    if (!(await appConfirm('Are you sure you want to delete this menu product? This will remove it from ALL restaurants in this franchise.'))) return;
    try {
      await deleteDoc(doc(db, 'products', productId));
    } catch (error) {
      console.error('Error deleting product:', error);
      appToast('Failed to delete product.');
    }
  };

  const handleSaveAddOnGroup = async (groupData: Partial<MenuAddOnGroup>) => {
    if (!franchiseId) return;
    try {
      const cleanGroup = Object.fromEntries(
        Object.entries(groupData).filter(([_, v]) => v !== undefined)
      );
      if (groupData.id) {
        await updateDoc(doc(db, 'menu_add_ons', groupData.id), {
          ...cleanGroup,
          restaurantId: franchiseId,
          updatedAt: new Date().toISOString()
        });
      } else {
        delete cleanGroup.id;
        await addDoc(collection(db, 'menu_add_ons'), {
          ...cleanGroup,
          restaurantId: franchiseId,
          createdAt: new Date().toISOString()
        });
      }
      setEditingAddOnGroup(null);
      setIsAddingAddOnGroup(false);
    } catch (error) {
      console.error('Error saving add-on group:', error);
      appToast('Failed to save add-on group. Please try again.');
    }
  };

  const handleDeleteAddOnGroup = async (groupId: string) => {
    if (!(await appConfirm('Are you sure you want to delete this Add-On group?'))) return;
    try {
      await deleteDoc(doc(db, 'menu_add_ons', groupId));
    } catch (error) {
      console.error('Error deleting add-on group:', error);
    }
  };

  const handleSaveExtraGroup = async (groupData: Partial<MenuExtraGroup>) => {
    if (!franchiseId) return;
    try {
      const activeRate = EXTRAS_COMMISSION_PERCENTAGE;
      const normalizedItems = (groupData.items || []).map((item) => {
        const baseOriginal = typeof item.originalPrice === 'number' && item.originalPrice > 0
          ? item.originalPrice
          : Number(item.price || 0);
        const computedPrice = baseOriginal > 0
          ? calculatePriceWithCommission(baseOriginal, activeRate)
          : Number(item.price || 0);
        return {
          ...item,
          originalPrice: baseOriginal,
          price: computedPrice,
          appliedCommissionPercentage: activeRate,
        };
      });
      const cleanGroup = Object.fromEntries(
        Object.entries({ ...groupData, items: normalizedItems }).filter(([_, v]) => v !== undefined)
      );
      if (groupData.id) {
        await updateDoc(doc(db, 'menu_extras', groupData.id), {
          ...cleanGroup,
          restaurantId: franchiseId,
          updatedAt: new Date().toISOString()
        });
      } else {
        delete cleanGroup.id;
        await addDoc(collection(db, 'menu_extras'), {
          ...cleanGroup,
          restaurantId: franchiseId,
          createdAt: new Date().toISOString()
        });
      }
      setEditingExtraGroup(null);
      setIsAddingExtraGroup(false);
    } catch (error) {
      console.error('Error saving extra group:', error);
      appToast('Failed to save extra group. Please try again.');
    }
  };

  const handleDeleteExtraGroup = async (groupId: string) => {
    if (!(await appConfirm('Are you sure you want to delete this Extra group?'))) return;
    try {
      await deleteDoc(doc(db, 'menu_extras', groupId));
    } catch (error) {
      console.error('Error deleting extra group:', error);
    }
  };

  const handleSavePopUpExtra = async (popUpData: Partial<MenuPopUpExtra>) => {
    if (!franchiseId) return;
    try {
      const activeRate = EXTRAS_COMMISSION_PERCENTAGE;
      const baseOriginal = typeof popUpData.originalPrice === 'number' && popUpData.originalPrice > 0
        ? popUpData.originalPrice
        : Number(popUpData.price || 0);
      const computedPrice = baseOriginal > 0
        ? calculatePriceWithCommission(baseOriginal, activeRate)
        : Number(popUpData.price || 0);
      const cleanData = Object.fromEntries(
        Object.entries({
          ...popUpData,
          originalPrice: baseOriginal,
          price: computedPrice,
          appliedCommissionPercentage: activeRate,
        }).filter(([_, v]) => v !== undefined)
      );
      if (popUpData.id) {
        await updateDoc(doc(db, 'menu_pop_up_extras', popUpData.id), {
          ...cleanData,
          restaurantId: franchiseId,
          updatedAt: new Date().toISOString()
        });
      } else {
        delete cleanData.id;
        await addDoc(collection(db, 'menu_pop_up_extras'), {
          ...cleanData,
          restaurantId: franchiseId,
          isActive: popUpData.isActive !== false,
          createdAt: new Date().toISOString()
        });
      }
      setEditingPopUpExtra(null);
      setIsAddingPopUpExtra(false);
    } catch (error) {
      console.error('Error saving pop-up extra:', error);
    }
  };

  const handleDeletePopUpExtra = async (popUpId: string) => {
    try {
      await deleteDoc(doc(db, 'menu_pop_up_extras', popUpId));
    } catch (error) {
      console.error('Error deleting pop-up extra:', error);
    }
  };

  // Compression & upload of ad image
  const handleAdImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (!activeAdOption) {
      setAdUploadError('No promotional ad option selected. Please select an option first.');
      return;
    }

    if (file.size > 20 * 1024 * 1024) {
      setAdUploadError('File is too large. Max size is 20MB.');
      return;
    }

    setIsUploadingAd(true);
    setAdUploadError(null);
    setAdUploadSuccess(null);

    try {
      const base64data = await compressImage(file, { maxWidth: 1000, maxHeight: 1000, quality: 0.82 });
      setPendingAdData({
        imageUrl: base64data,
        price: activeAdOption.price,
        activeFrom: activeAdOption.activeFrom,
        expiresAt: activeAdOption.expiresAt,
        periodText: activeAdOption.periodText
      });
      setIsUploadingAd(false);
    } catch (err: any) {
      console.error('Ad compression error:', err);
      setAdUploadError('Failed to process image. Please try another one.');
      setIsUploadingAd(false);
    }
  };

  const handlePaystackPayment = () => {
    if (!pendingAdData || !franchise) return;

    if (!paystackPublicKey) {
      setAdUploadError('Paystack public key is not configured in the business settings.');
      return;
    }

    setIsPaying(true);
    setAdUploadError(null);

    const reference = 'ad_pay_' + new Date().getTime().toString() + '_' + Math.random().toString(36).substring(2, 5);

    try {
      if (!(window as any).PaystackPop) {
        const script = document.createElement('script');
        script.src = 'https://js.paystack.co/v1/inline.js';
        script.async = true;
        script.onload = () => {
          triggerPaystackInline(paystackPublicKey, reference);
        };
        script.onerror = () => {
          setIsPaying(false);
          setAdUploadError('Failed to load Paystack payment script.');
        };
        document.body.appendChild(script);
      } else {
        triggerPaystackInline(paystackPublicKey, reference);
      }
    } catch (err: any) {
      console.error('Paystack triggering error:', err);
      setIsPaying(false);
      setAdUploadError('Failed to trigger Paystack: ' + (err.message || ''));
    }
  };

  const triggerPaystackInline = (key: string, reference: string) => {
    try {
      const handler = (window as any).PaystackPop.setup({
        key,
        email: profile?.email || user?.email || 'franchise@thecrave.co.za',
        amount: Math.round(pendingAdData!.price * 100),
        currency: 'ZAR',
        ref: reference,
        callback: (response: any) => {
          setIsPaying(false);
          (async () => {
            try {
              const verifyResp = await fetch(`/api/paystack/verify/${response.reference}`);
              const verifyResult = await verifyResp.json();
              
              if (verifyResult.status === 'success') {
                const isVerifiedLiveGateway =
                  verifyResult?.isLiveGateway === true &&
                  verifyResult?.gatewayMode === 'live' &&
                  verifyResult?.data?.domain !== 'test' &&
                  Boolean(key?.trim().startsWith('pk_live_'));
                const adId = 'ad_' + Math.random().toString(36).substring(2, 9);
                await setDoc(doc(db, 'ad_images', adId), {
                  id: adId,
                  restaurantId: franchiseId,
                  restaurantName: franchise.name,
                  imageUrl: pendingAdData!.imageUrl,
                  message: pendingAdData!.message || `🔥 Special offer from ${franchise.name}! Tap to open menu and order now.`,
                  status: 'pending',
                  createdAt: new Date().toISOString(),
                  activeFrom: pendingAdData!.activeFrom.toISOString(),
                  expiresAt: pendingAdData!.expiresAt.toISOString(),
                  pricePaid: pendingAdData!.price,
                  paystackReference: response.reference,
                  paymentMode: isVerifiedLiveGateway ? 'live' : 'test',
                  isTestPayment: !isVerifiedLiveGateway
                });

                notifyAdminsForPendingBanner({
                  bannerId: adId,
                  restaurantName: franchise.name,
                  imageUrl: pendingAdData!.imageUrl,
                  pricePaid: pendingAdData!.price
                }).catch(err => console.warn('Admin notification error:', err));

                setAdUploadSuccess(`Promotional ad banner paid (R${pendingAdData!.price}) & uploaded for owner approval successfully!`);
                setPendingAdData(null);
                setActiveAdOption(null);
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
      console.error('Paystack Pop Setup error:', err);
      setIsPaying(false);
      setAdUploadError('Failed to open payment modal.');
    }
  };

  const handleSubmitAdBanner = async () => {
    if (!pendingAdData || !franchise) return;

    setIsPaying(true);
    setAdUploadError(null);

    try {
      const isFree = freeFranchiseAdsRemaining > 0;
      const adId = 'ad_' + Math.random().toString(36).substring(2, 9);
      await setDoc(doc(db, 'ad_images', adId), {
        id: adId,
        restaurantId: franchiseId,
        restaurantName: franchise.name,
        imageUrl: pendingAdData.imageUrl,
        message: pendingAdData.message || `🔥 Special offer from ${franchise.name}! Tap to open menu and order now.`,
        status: 'pending',
        createdAt: new Date().toISOString(),
        activeFrom: pendingAdData.activeFrom.toISOString(),
        expiresAt: pendingAdData.expiresAt.toISOString(),
        pricePaid: isFree ? 0 : (pendingAdData.price || 0),
        isFreePost: isFree,
        paystackReference: isFree ? 'free_monthly_allowance' : 'submitted_for_admin_approval'
      });

      notifyAdminsForPendingBanner({
        bannerId: adId,
        restaurantName: franchise.name,
        imageUrl: pendingAdData.imageUrl,
        pricePaid: isFree ? 0 : (pendingAdData.price || 0)
      }).catch(err => console.warn('Admin notification error:', err));

      const remainingAfter = isFree ? Math.max(0, freeFranchiseAdsRemaining - 1) : freeFranchiseAdsRemaining;
      setAdUploadSuccess(`🎁 Ad banner submitted to admin for approval! Your banner is now waiting for admin approval. You can continue managing your store while waiting.`);
      setPendingAdData(null);
      setActiveAdOption(null);
    } catch (err: any) {
      console.error('Error submitting ad banner:', err);
      setAdUploadError('Failed to submit ad banner: ' + (err.message || ''));
    } finally {
      setIsPaying(false);
    }
  };

  const handlePostFreeAdBanner = async () => {
    await handleSubmitAdBanner();
  };

  const handleDeleteAdImage = async (adId: string) => {
    if (!(await appConfirm('Are you sure you want to delete this promotional ad image?'))) return;
    try {
      await deleteDoc(doc(db, 'ad_images', adId));
      setAdUploadSuccess('Promotional ad deleted successfully.');
    } catch (err: any) {
      console.error('Error deleting ad:', err);
      setAdUploadError('Failed to delete promotional image.');
    }
  };

  const handleExitSimulation = () => {
    localStorage.removeItem('admin_simulated_franchise_id');
    localStorage.removeItem('admin_franchise_id');
    navigate('/admin');
  };

  if (!franchiseId) {
    return (
      <div className="min-h-[70vh] flex flex-col items-center justify-center p-6 text-center">
        <Store size={48} className="text-stone-300 mb-4 animate-pulse" />
        <h3 className="text-xl font-bold">No Franchise Assigned</h3>
        <p className="text-stone-500 max-w-sm mt-1">This account has not been linked to a Franchise yet. Please contact administrative staff.</p>
        <button onClick={logout} className="mt-6 px-6 py-2.5 bg-stone-900 text-white rounded-xl font-bold hover:bg-stone-800 transition-colors">
          Sign Out
        </button>
      </div>
    );
  }

  if (!franchise) {
    return (
      <div className="min-h-[70vh] flex items-center justify-center">
        <div className="flex flex-col items-center gap-3">
          <Loader2 className="animate-spin text-primary" size={40} />
          <span className="text-sm text-stone-500 font-bold uppercase tracking-widest">Loading Franchise Portal...</span>
        </div>
      </div>
    );
  }

  return (
    <div className="relative min-h-screen text-white font-sans">
      {/* Background Layer */}
      <div className="fixed inset-0 z-0 bg-[#0a0a0a] pointer-events-none">
        <div 
          className="absolute inset-0 bg-cover bg-center bg-no-repeat opacity-25"
          style={{ backgroundImage: `url('https://images.unsplash.com/photo-1555396273-367ea4eb4db5?auto=format&fit=crop&q=80&w=2074')` }}
        />
        <div className="absolute inset-0 bg-gradient-to-b from-black/75 via-stone-950/85 to-black/95" />
      </div>

      <div className="relative z-10 max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10">
      {/* Simulation Banner */}
      {isSimulated && (
        <div className="mb-8 p-4 bg-amber-50 border border-amber-200 rounded-3xl flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 bg-amber-100 rounded-full flex items-center justify-center text-amber-700 shrink-0">
              <Sparkles size={20} />
            </div>
            <div>
              <h4 className="font-extrabold text-amber-900 text-sm">Owner Portal Preview Mode</h4>
              <p className="text-xs text-amber-700">You are accessing the <strong>{franchise.name}</strong> portal directly because it has no owner email assigned yet.</p>
            </div>
          </div>
          <button 
            onClick={handleExitSimulation}
            className="px-4 py-2 bg-amber-900 hover:bg-amber-950 text-white font-extrabold text-xs uppercase tracking-widest rounded-2xl cursor-pointer flex items-center gap-2 transition-all border-0 shadow-sm shrink-0"
          >
            <ArrowLeft size={14} />
            Exit Portal
          </button>
        </div>
      )}

      {/* Header */}
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-6 mb-10">
        <div className="flex items-center gap-5">
          {franchise.imageUrl ? (
            <div className="w-20 h-20 rounded-3xl overflow-hidden border border-stone-100 shadow-sm">
              <img src={franchise.imageUrl} alt={franchise.name} className="w-full h-full object-cover" referrerPolicy="no-referrer" />
            </div>
          ) : (
            <div className="w-20 h-20 bg-primary/10 rounded-3xl flex items-center justify-center text-primary font-bold text-3xl">
              <Store size={32} />
            </div>
          )}
          <div>
            <div className="flex items-center gap-3">
              <h1 className="text-3xl font-black text-stone-900 tracking-tight">{franchise.name}</h1>
              <span className="px-3 py-1 bg-primary/10 text-primary text-xs font-black uppercase rounded-full border border-primary/20">
                Franchise Portal
              </span>
            </div>
            <p className="text-stone-500 text-sm max-w-xl mt-1">{franchise.description || 'Franchise Head Office Management Portal'}</p>
          </div>
        </div>

        {!isSimulated && (
          <button 
            onClick={logout}
            className="flex items-center gap-2 px-5 py-2.5 bg-stone-100 hover:bg-stone-200 text-stone-700 rounded-2xl font-black text-xs uppercase tracking-wider transition-all"
          >
            <LogOut size={16} />
            Sign Out
          </button>
        )}
      </div>

      {/* Navigation tabs */}
      <div className="flex border-b border-stone-200 mb-8 gap-4 overflow-x-auto pb-1">
        <button 
          onClick={() => setActiveTab('stats')}
          className={`pb-4 px-2 font-bold text-sm uppercase tracking-wider border-b-2 transition-all cursor-pointer whitespace-nowrap ${activeTab === 'stats' ? 'border-primary text-primary' : 'border-transparent text-stone-400 hover:text-stone-600'}`}
        >
          📈 Portal Stats
        </button>
        <button 
          onClick={() => setActiveTab('menu')}
          className={`pb-4 px-2 font-bold text-sm uppercase tracking-wider border-b-2 transition-all cursor-pointer whitespace-nowrap ${activeTab === 'menu' ? 'border-primary text-primary' : 'border-transparent text-stone-400 hover:text-stone-600'}`}
        >
          🍔 Menu & Products
        </button>
        <button 
          onClick={() => setActiveTab('ads')}
          className={`pb-4 px-2 font-bold text-sm uppercase tracking-wider border-b-2 transition-all cursor-pointer whitespace-nowrap ${activeTab === 'ads' ? 'border-primary text-primary' : 'border-transparent text-stone-400 hover:text-stone-600'}`}
        >
          ✨ Promotional Ads
        </button>
        <button 
          onClick={() => setActiveTab('promo')}
          className={`pb-4 px-2 font-bold text-sm uppercase tracking-wider border-b-2 transition-all cursor-pointer whitespace-nowrap ${activeTab === 'promo' ? 'border-primary text-primary' : 'border-transparent text-stone-400 hover:text-stone-600'}`}
        >
          <QrCode size={16} className="inline mr-1.5 -mt-0.5" />
          QR Code & Links
        </button>
      </div>

      {/* Stats Tab */}
      {activeTab === 'stats' && (
        <div className="space-y-8">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            <div className="bg-white p-6 rounded-3xl border border-stone-200 shadow-sm flex items-center gap-5">
              <div className="w-12 h-12 bg-primary/10 text-primary rounded-2xl flex items-center justify-center shrink-0">
                <Store size={24} />
              </div>
              <div>
                <span className="text-[10px] font-black uppercase text-stone-400 tracking-widest">Total Outlets</span>
                <h3 className="text-3xl font-black text-stone-900 mt-1">{stats.totalOutlets}</h3>
                <p className="text-[10px] text-stone-500 font-bold mt-0.5">{stats.activeOutlets} currently open for orders</p>
              </div>
            </div>

            <div className="bg-white p-6 rounded-3xl border border-stone-200 shadow-sm flex items-center gap-5">
              <div className="w-12 h-12 bg-amber-50 text-amber-500 rounded-2xl flex items-center justify-center shrink-0">
                <Star size={24} className="fill-amber-400 stroke-amber-500" />
              </div>
              <div>
                <span className="text-[10px] font-black uppercase text-stone-400 tracking-widest">Average User Rating</span>
                <h3 className="text-3xl font-black text-stone-900 mt-1">{stats.avgRating.toFixed(1)} <span className="text-sm font-normal text-stone-400">/ 5.0</span></h3>
                <p className="text-[10px] text-stone-500 font-bold mt-0.5">Average across all your restaurants</p>
              </div>
            </div>

            <div className="bg-white p-6 rounded-3xl border border-stone-200 shadow-sm flex items-center gap-5">
              <div className="w-12 h-12 bg-[#f58220]/10 text-[#f58220] rounded-2xl flex items-center justify-center shrink-0">
                <Utensils size={24} />
              </div>
              <div>
                <span className="text-[10px] font-black uppercase text-stone-400 tracking-widest">Shared Menu Items</span>
                <h3 className="text-3xl font-black text-stone-900 mt-1">{products.length}</h3>
                <p className="text-[10px] text-stone-500 font-bold mt-0.5">Appears automatically across all outlets</p>
              </div>
            </div>
          </div>

          {/* Outlets Directory List */}
          <div className="bg-white rounded-3xl border border-stone-200 overflow-hidden shadow-sm">
            <div className="px-6 py-5 border-b border-stone-100 bg-stone-50/50 flex justify-between items-center">
              <div>
                <h3 className="font-extrabold text-stone-900 text-base">Our Franchise Outlets</h3>
                <p className="text-xs text-stone-500 mt-0.5">These outlets share this headquarters' menu, name, and logo</p>
              </div>
            </div>
            
            {outlets.length === 0 ? (
              <div className="p-10 text-center text-stone-400">
                <Store size={36} className="mx-auto mb-3 opacity-30" />
                <p className="font-bold text-sm">No Active Outlets Found</p>
                <p className="text-xs mt-1">Please create outlets from the Master Administrative Panel.</p>
              </div>
            ) : (
              <div className="divide-y divide-stone-100">
                {outlets.map(outlet => (
                  <div key={outlet.id} className="p-6 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 hover:bg-stone-50/50 transition-colors">
                    <div>
                      <div className="flex items-center gap-2">
                        <h4 className="font-extrabold text-stone-900 text-sm">{franchise.name} — {outlet.address?.split(',')[0] || 'Unknown Address'}</h4>
                        <span className={`px-2 py-0.5 text-[8px] font-black uppercase rounded ${isRestaurantOpen(outlet) ? 'bg-green-100 text-green-700' : 'bg-red-100 text-red-700'}`}>
                          {isRestaurantOpen(outlet) ? 'Open' : 'Closed'}
                        </span>
                      </div>
                      <p className="text-xs text-stone-500 mt-1">📍 {outlet.address || 'Address pending verification'}</p>
                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 mt-2 text-[11px] text-stone-400">
                        <span>🕒 Delivery Time: <strong className="text-stone-600 font-bold">{outlet.deliveryTime || '20-30 min'}</strong></span>
                        <span>💰 Comm Rate: <strong className="text-stone-600 font-bold">{outlet.commissionPercentage ?? 7}%</strong></span>
                        <span>🔑 Subaccount: <strong className="text-stone-600 font-bold">{outlet.paystackSubaccountCode || 'N/A'}</strong></span>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 bg-stone-50 px-3.5 py-2 rounded-2xl border border-stone-200/50">
                      <Star size={14} className="fill-amber-400 stroke-amber-500 shrink-0" />
                      <span className="font-extrabold text-xs text-stone-700 shrink-0">{formatRestaurantRating(outlet)} Rating</span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Menu & Products Tab */}
      {activeTab === 'menu' && (
        <div className="space-y-6">
          <div className="flex flex-wrap justify-between items-center gap-4">
            <div>
              <h3 className="font-extrabold text-stone-900 text-base">Shared Franchise Menu</h3>
              <p className="text-xs text-stone-500 mt-0.5">Manage products, free add-ons, and paid extras that appear across ALL your outlets synchronously.</p>
            </div>
            {!isAddingProduct && !editingProduct && (
              <div className="flex flex-wrap items-center gap-2">
                <button 
                  onClick={() => {
                    setEditingMenu(null);
                    setIsAddingMenu(true);
                  }}
                  className="flex items-center gap-1.5 px-4 py-2.5 bg-indigo-600 hover:bg-indigo-500 text-white rounded-2xl text-xs font-black uppercase tracking-wider transition-all shadow-sm cursor-pointer"
                >
                  <BookOpen size={14} />
                  + New Menu Page
                </button>
                <button 
                  onClick={() => setIsAddingAddOnGroup(true)}
                  className="flex items-center gap-1.5 px-4 py-2.5 bg-emerald-600 hover:bg-emerald-500 text-white rounded-2xl text-xs font-black uppercase tracking-wider transition-all shadow-sm cursor-pointer"
                >
                  <Sparkles size={14} />
                  + Add-Ons
                </button>
                <button 
                  onClick={() => setIsAddingExtraGroup(true)}
                  className="flex items-center gap-1.5 px-4 py-2.5 bg-amber-600 hover:bg-amber-500 text-white rounded-2xl text-xs font-black uppercase tracking-wider transition-all shadow-sm cursor-pointer"
                >
                  <Plus size={14} />
                  + Add Extras
                </button>
                <button 
                  onClick={() => {
                    setEditingPopUpExtra(null);
                    setIsAddingPopUpExtra(true);
                  }}
                  className="flex items-center gap-1.5 px-4 py-2.5 bg-purple-600 hover:bg-purple-500 text-white rounded-2xl text-xs font-black uppercase tracking-wider transition-all shadow-sm cursor-pointer"
                >
                  <Zap size={14} />
                  + Pop Up Extras
                </button>
                <button 
                  onClick={() => {
                    setDefaultProductMenuId(
                      selectedMenuFilter !== 'all' && selectedMenuFilter !== 'unassigned'
                        ? selectedMenuFilter
                        : ''
                    );
                    setEditingProduct(null);
                    setIsAddingProduct(true);
                  }}
                  className="btn-primary flex items-center gap-2"
                >
                  <Plus size={16} />
                  Add Shared Product
                </button>
              </div>
            )}
          </div>

          {/* Customer Menu Pages Section */}
          {!isAddingProduct && !editingProduct && (
            <div className="bg-indigo-50/60 border border-indigo-200 rounded-3xl p-5 space-y-4">
              <div className="flex flex-wrap justify-between items-center gap-3">
                <div>
                  <div className="flex items-center gap-2 text-indigo-900 font-extrabold text-xs uppercase tracking-wider">
                    <BookOpen size={15} className="text-indigo-600" />
                    Customer Menu Pages ({franchiseMenus.length})
                  </div>
                  <p className="text-[11px] text-indigo-800/70 mt-0.5">
                    Create separate menu pages (e.g. Kota, Burgers, Fries, Sides) synced to all franchise outlets.
                  </p>
                </div>
                <button
                  onClick={() => {
                    setEditingMenu(null);
                    setIsAddingMenu(true);
                  }}
                  className="px-3.5 py-2 bg-indigo-600 hover:bg-indigo-500 text-white rounded-xl text-[11px] font-black uppercase tracking-wider flex items-center gap-1.5 transition-all cursor-pointer shadow-sm"
                >
                  <Plus size={13} />
                  Create Menu Page
                </button>
              </div>

              {franchiseMenus.length === 0 ? (
                <div className="p-4 bg-white border border-dashed border-indigo-200 rounded-2xl text-xs text-stone-500 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <span>No separate menu pages created yet. All dishes appear on a single page for customers.</span>
                  <button
                    onClick={() => {
                      setEditingMenu(null);
                      setIsAddingMenu(true);
                    }}
                    className="text-indigo-600 hover:text-indigo-700 font-black uppercase tracking-wider text-[10px] shrink-0 cursor-pointer"
                  >
                    + Create Menu Page
                  </button>
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  {franchiseMenus.map(menu => {
                    const itemCount = products.filter(p => p.menuId === menu.id).length;
                    const isSelected = selectedMenuFilter === menu.id;
                    return (
                      <div
                        key={menu.id}
                        onClick={() => setSelectedMenuFilter(isSelected ? 'all' : menu.id)}
                        className={cn(
                          "p-4 rounded-2xl border transition-all cursor-pointer flex flex-col justify-between gap-3 bg-white shadow-sm",
                          isSelected ? "border-indigo-500 ring-2 ring-indigo-500/20" : "border-indigo-200/80 hover:border-indigo-300"
                        )}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex items-center gap-3 min-w-0">
                            <div className="w-10 h-10 rounded-xl bg-indigo-50 border border-indigo-100 overflow-hidden flex items-center justify-center text-lg shrink-0">
                              {menu.imageUrl ? (
                                <img src={menu.imageUrl} alt={menu.name} className="w-full h-full object-cover" referrerPolicy="no-referrer" />
                              ) : (
                                <span>{menu.emoji || '🍽️'}</span>
                              )}
                            </div>
                            <div className="min-w-0">
                              <h4 className="font-bold text-stone-900 text-sm truncate">{menu.name}</h4>
                              <span className="text-[10px] font-bold text-indigo-600 font-mono">
                                {itemCount} {itemCount === 1 ? 'dish' : 'dishes'}
                              </span>
                            </div>
                          </div>
                          <div className="flex items-center gap-1 shrink-0" onClick={e => e.stopPropagation()}>
                            <button
                              onClick={() => setEditingMenu(menu)}
                              className="p-1.5 bg-stone-100 hover:bg-stone-200 text-stone-700 rounded-lg transition-colors cursor-pointer"
                            >
                              <Edit2 size={12} />
                            </button>
                            <button
                              onClick={() => handleDeleteMenu(menu.id)}
                              className="p-1.5 bg-red-100 hover:bg-red-200 text-red-700 rounded-lg transition-colors cursor-pointer"
                            >
                              <Trash2 size={12} />
                            </button>
                          </div>
                        </div>
                        {menu.description && (
                          <p className="text-[11px] text-stone-500 line-clamp-2">{menu.description}</p>
                        )}
                        {(() => {
                          const avail = getMenuPageAvailability(menu);
                          if (!avail.hasSchedule) return null;
                          return (
                            <div className={cn(
                              "flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl border text-[10px] font-bold",
                              avail.isAvailable
                                ? "bg-emerald-50 border-emerald-200 text-emerald-700"
                                : "bg-amber-50 border-amber-200 text-amber-800"
                            )}>
                              <span className="flex items-center gap-1.5 min-w-0">
                                {avail.hasDaySchedule && !avail.hasTimeSchedule ? (
                                  <Calendar size={11} className="shrink-0" />
                                ) : (
                                  <Clock size={11} className="shrink-0" />
                                )}
                                <span className="truncate">{avail.windowLabel}</span>
                              </span>
                              <span className="uppercase tracking-wider text-[9px] font-black shrink-0">
                                {avail.isAvailable ? 'Active' : 'Locked'}
                              </span>
                            </div>
                          );
                        })()}
                        <div className="flex items-center justify-between pt-2 border-t border-stone-100">
                          <span className="text-[10px] font-bold uppercase text-stone-400">
                            {isSelected ? 'Filtering Items' : 'Click to filter'}
                          </span>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setDefaultProductMenuId(menu.id);
                              setEditingProduct(null);
                              setIsAddingProduct(true);
                            }}
                            className="text-[10px] font-black uppercase tracking-wider text-indigo-600 hover:text-indigo-800 flex items-center gap-1 cursor-pointer"
                          >
                            <Plus size={11} />
                            Add Dish Here
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* Configured Add-Ons, Extras & Pop-Up Extras Summary Cards */}
          {!isAddingProduct && !editingProduct && (addOnGroups.length > 0 || extraGroups.length > 0 || popUpExtras.length > 0) && (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {/* Standard Add-Ons */}
              <div className="bg-emerald-50/60 border border-emerald-200 rounded-3xl p-5 space-y-3">
                <div className="flex justify-between items-center">
                  <div className="flex items-center gap-2 text-emerald-800 font-extrabold text-xs uppercase tracking-wider">
                    <Sparkles size={14} className="text-emerald-600" />
                    Standard Add-Ons (Free of Charge)
                  </div>
                  <span className="text-[10px] font-bold text-emerald-600 font-mono">{addOnGroups.length} Active</span>
                </div>

                {addOnGroups.length === 0 ? (
                  <p className="text-xs text-emerald-700/60 italic">No free add-ons configured yet. Click "+ Add-Ons" above to create one.</p>
                ) : (
                  <div className="space-y-2 max-h-48 overflow-y-auto pr-1">
                    {addOnGroups.map(group => {
                      const attachedCount = group.appliesToProductIds?.length || 0;
                      return (
                        <div key={group.id} className="p-3 bg-white border border-emerald-200/80 rounded-2xl flex justify-between items-center text-xs shadow-sm">
                          <div>
                            <div className="font-bold text-stone-900">{group.title}</div>
                            <div className="text-[10px] text-emerald-700 font-medium mt-0.5">
                              {group.options?.join(', ')} • Choose {group.maxChoices}
                            </div>
                            <div className="text-[9px] text-stone-400 mt-0.5">
                              Attached to {attachedCount} menu item{attachedCount === 1 ? '' : 's'}
                            </div>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0 ml-2">
                            <button
                              onClick={() => setEditingAddOnGroup(group)}
                              className="p-1.5 bg-stone-100 hover:bg-stone-200 text-stone-700 rounded-lg transition-colors cursor-pointer"
                            >
                              <Edit2 size={12} />
                            </button>
                            <button
                              onClick={() => handleDeleteAddOnGroup(group.id)}
                              className="p-1.5 bg-red-100 hover:bg-red-200 text-red-700 rounded-lg transition-colors cursor-pointer"
                            >
                              <Trash2 size={12} />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Paid Extras */}
              <div className="bg-amber-50/60 border border-amber-200 rounded-3xl p-5 space-y-3">
                <div className="flex justify-between items-center">
                  <div className="flex items-center gap-2 text-amber-900 font-extrabold text-xs uppercase tracking-wider">
                    <Plus size={14} className="text-amber-600" />
                    Paid Extras (Drinks, Sides, Desserts)
                  </div>
                  <span className="text-[10px] font-bold text-amber-600 font-mono">{extraGroups.length} Active</span>
                </div>

                {extraGroups.length === 0 ? (
                  <p className="text-xs text-amber-800/60 italic">No paid extras configured yet. Click "+ Add Extras" above to create one.</p>
                ) : (
                  <div className="space-y-2 max-h-48 overflow-y-auto pr-1">
                    {extraGroups.map(group => {
                      const attachedCount = group.appliesToProductIds?.length || 0;
                      return (
                        <div key={group.id} className="p-3 bg-white border border-amber-200/80 rounded-2xl flex justify-between items-center text-xs shadow-sm">
                          <div className="flex-1 pr-2">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="font-bold text-stone-900">{group.title}</span>
                              {group.isAdultOnly && (
                                <span className="px-1.5 py-0.2 bg-red-600 text-white font-black text-[9px] uppercase rounded">
                                  +18 Category
                                </span>
                              )}
                            </div>
                            <div className="flex flex-wrap gap-1 mt-1">
                              {group.items?.map(i => {
                                const pricing = getExtraPricingWithTenPercentFee(i);
                                return (
                                  <span key={i.id} className="inline-flex items-center gap-1 bg-amber-50/80 border border-amber-200/60 px-2 py-0.5 rounded-lg text-[10px]">
                                    <span className="text-stone-800 font-medium">{i.name}</span>
                                    <span className="text-amber-800 font-mono font-bold">({formatCurrency(pricing.customerPrice)})</span>
                                    {pricing.originalPrice > 0 && (
                                      <span className="text-[9px] text-stone-400 font-mono">
                                        [Base {formatCurrency(pricing.originalPrice)} + {pricing.commissionPercentage}%]
                                      </span>
                                    )}
                                    {(i.isAdultOnly || group.isAdultOnly) && (
                                      <span className="bg-red-600 text-white px-1 py-0.2 rounded text-[8px] font-black uppercase">
                                        +18
                                      </span>
                                    )}
                                  </span>
                                );
                              })}
                            </div>
                            <div className="text-[9px] text-stone-400 mt-1">
                              Attached to {attachedCount} menu item{attachedCount === 1 ? '' : 's'}
                            </div>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0 ml-2">
                            <button
                              onClick={() => setEditingExtraGroup(group)}
                              className="p-1.5 bg-stone-100 hover:bg-stone-200 text-stone-700 rounded-lg transition-colors cursor-pointer"
                            >
                              <Edit2 size={12} />
                            </button>
                            <button
                              onClick={() => handleDeleteExtraGroup(group.id)}
                              className="p-1.5 bg-red-100 hover:bg-red-200 text-red-700 rounded-lg transition-colors cursor-pointer"
                            >
                              <Trash2 size={12} />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Pop-Up Extras */}
              <div className="bg-purple-50/60 border border-purple-200 rounded-3xl p-5 space-y-3">
                <div className="flex justify-between items-center">
                  <div className="flex items-center gap-2 text-purple-900 font-extrabold text-xs uppercase tracking-wider">
                    <Zap size={14} className="text-purple-600" />
                    Pop-Up Extras (Prompt on Add)
                  </div>
                  <span className="text-[10px] font-bold text-purple-600 font-mono">{popUpExtras.length} Active</span>
                </div>

                {popUpExtras.length === 0 ? (
                  <p className="text-xs text-purple-800/60 italic">No pop-up extras configured yet. Click "+ Pop Up Extras" above to create one.</p>
                ) : (
                  <div className="space-y-2 max-h-48 overflow-y-auto pr-1">
                    {popUpExtras.map(popUp => {
                      const attachedCount = popUp.appliesToProductIds?.length || 0;
                      return (
                        <div key={popUp.id} className="p-3 bg-white border border-purple-200/80 rounded-2xl flex justify-between items-center text-xs shadow-sm gap-2">
                          <div className="flex items-center gap-2.5 min-w-0 flex-1">
                            <div className="w-9 h-9 rounded-xl bg-purple-50 border border-purple-100 overflow-hidden flex items-center justify-center shrink-0">
                              {popUp.imageUrl ? (
                                <img src={popUp.imageUrl} alt={popUp.productName} className="w-full h-full object-cover" referrerPolicy="no-referrer" />
                              ) : (
                                <Zap size={14} className="text-purple-500" />
                              )}
                            </div>
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span className="font-bold text-stone-900 truncate">{popUp.productName}</span>
                                {(() => {
                                  const pricing = getExtraPricingWithTenPercentFee(popUp);
                                  return (
                                    <>
                                      <span className="text-purple-700 font-mono font-bold">({formatCurrency(pricing.customerPrice)})</span>
                                      {pricing.originalPrice > 0 && (
                                        <span className="text-[9px] text-stone-400 font-mono">
                                          Base {formatCurrency(pricing.originalPrice)} + {pricing.commissionPercentage}%
                                        </span>
                                      )}
                                    </>
                                  );
                                })()}
                                {popUp.isAdultOnly && (
                                  <span className="bg-red-600 text-white px-1 py-0.2 rounded text-[8px] font-black uppercase">
                                    +18
                                  </span>
                                )}
                              </div>
                              <div className="text-[9px] text-stone-400 mt-0.5 truncate">
                                {attachedCount === 0
                                  ? 'Prompts on All Menu Items'
                                  : `Prompts on ${attachedCount} menu item${attachedCount === 1 ? '' : 's'}`}
                              </div>
                            </div>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              onClick={() => setEditingPopUpExtra(popUp)}
                              className="p-1.5 bg-stone-100 hover:bg-stone-200 text-stone-700 rounded-lg transition-colors cursor-pointer"
                            >
                              <Edit2 size={12} />
                            </button>
                            <button
                              onClick={() => handleDeletePopUpExtra(popUp.id)}
                              className="p-1.5 bg-red-100 hover:bg-red-200 text-red-700 rounded-lg transition-colors cursor-pointer"
                            >
                              <Trash2 size={12} />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          )}

          {(isAddingProduct || editingProduct) ? (
            <div className="card border-2 border-primary/20 bg-primary/5 p-6 rounded-3xl">
              <h4 className="font-black text-lg text-stone-950 mb-4">
                {editingProduct ? 'Edit Menu Product' : 'Add New Menu Product'}
              </h4>
              <ProductForm 
                initialData={editingProduct || undefined}
                menus={franchiseMenus}
                defaultMenuId={defaultProductMenuId}
                commissionPercentage={getEffectiveCommissionPercentage(franchise)}
                onSave={handleSaveProduct}
                onCancel={() => {
                  setEditingProduct(null);
                  setIsAddingProduct(false);
                  setDefaultProductMenuId('');
                }}
              />
            </div>
          ) : (
            <>
              {franchiseMenus.length > 0 && (
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    onClick={() => setSelectedMenuFilter('all')}
                    className={cn(
                      "px-3.5 py-2 rounded-xl text-xs font-black uppercase tracking-wider border transition-all cursor-pointer",
                      selectedMenuFilter === 'all'
                        ? "bg-primary text-white border-primary shadow-sm"
                        : "bg-white text-stone-600 border-stone-200 hover:border-stone-300"
                    )}
                  >
                    All Items ({products.length})
                  </button>
                  {franchiseMenus.map(m => {
                    const count = products.filter(p => p.menuId === m.id).length;
                    return (
                      <button
                        key={m.id}
                        onClick={() => setSelectedMenuFilter(m.id)}
                        className={cn(
                          "px-3.5 py-2 rounded-xl text-xs font-black uppercase tracking-wider border transition-all cursor-pointer flex items-center gap-1.5",
                          selectedMenuFilter === m.id
                            ? "bg-indigo-600 text-white border-indigo-600 shadow-sm"
                            : "bg-white text-stone-600 border-stone-200 hover:border-stone-300"
                        )}
                      >
                        <span>{m.emoji || '🍽️'}</span>
                        <span>{m.name}</span>
                        <span className="opacity-75 font-mono">({count})</span>
                      </button>
                    );
                  })}
                  {(() => {
                    const validIds = new Set(franchiseMenus.map(m => m.id));
                    const unassignedCount = products.filter(p => !p.menuId || !validIds.has(p.menuId)).length;
                    if (unassignedCount === 0) return null;
                    return (
                      <button
                        onClick={() => setSelectedMenuFilter('unassigned')}
                        className={cn(
                          "px-3.5 py-2 rounded-xl text-xs font-black uppercase tracking-wider border transition-all cursor-pointer",
                          selectedMenuFilter === 'unassigned'
                            ? "bg-amber-600 text-white border-amber-600 shadow-sm"
                            : "bg-white text-stone-600 border-stone-200 hover:border-stone-300"
                        )}
                      >
                        Unassigned ({unassignedCount})
                      </button>
                    );
                  })()}
                </div>
              )}

              {(() => {
                const validMenuIds = new Set(franchiseMenus.map(m => m.id));
                const displayedProducts = products.filter(p => {
                  if (selectedMenuFilter === 'all') return true;
                  if (selectedMenuFilter === 'unassigned') return !p.menuId || !validMenuIds.has(p.menuId);
                  return p.menuId === selectedMenuFilter;
                });

                return (
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                    {displayedProducts.length === 0 ? (
                      !hasLoadedProducts ? (
                        <div className="col-span-full bg-white border border-stone-200 rounded-3xl p-12 text-center text-stone-500">
                          <Loader2 size={36} className="mx-auto mb-3 text-primary animate-spin" />
                          <p className="font-bold text-sm">Loading menu...</p>
                        </div>
                      ) : (
                        <div className="col-span-full bg-white border border-stone-200 rounded-3xl p-12 text-center text-stone-400">
                          <Utensils size={40} className="mx-auto mb-3 opacity-30" />
                          <p className="font-bold text-sm">
                            {products.length === 0 ? 'No Shared Products Yet' : 'No Products in This Menu Page'}
                          </p>
                          <p className="text-xs mt-1">Create items to publish them across all your outlets instantly.</p>
                        </div>
                      )
                    ) : (
                      displayedProducts.map(product => {
                        const attachedAddOns = addOnGroups.filter(g => g.appliesToProductIds?.includes(product.id));
                        const attachedExtras = extraGroups.filter(g => g.appliesToProductIds?.includes(product.id));
                        const attachedPopUpExtras = popUpExtras.filter(p => (p.appliesToProductIds?.length || 0) === 0 || p.appliesToProductIds?.includes(product.id));
                        const assignedMenu = franchiseMenus.find(m => m.id === product.menuId);

                        return (
                          <div key={product.id} className="bg-white border border-stone-200 rounded-3xl overflow-hidden shadow-sm flex flex-col justify-between hover:shadow-md transition-all">
                            <div>
                              {product.imageUrl ? (
                                <div className="h-44 bg-stone-100 overflow-hidden relative">
                                  <img src={product.imageUrl} alt={product.name} className="w-full h-full object-cover" referrerPolicy="no-referrer" />
                                </div>
                              ) : (
                                <div className="h-44 bg-stone-50 flex items-center justify-center text-stone-300">
                                  <Utensils size={36} />
                                </div>
                              )}
                              <div className="p-5">
                                <div className="flex justify-between items-start gap-2 mb-2">
                                  <div className="flex items-center gap-1.5 min-w-0">
                                    <h4 className="font-extrabold text-stone-900 text-sm line-clamp-1">{product.name}</h4>
                                    {product.isAdultOnly && (
                                      <span className="px-1.5 py-0.5 bg-red-600 text-white rounded text-[9px] font-black uppercase shrink-0">
                                        +18
                                      </span>
                                    )}
                                  </div>
                                  <div className="text-right shrink-0">
                                    <span className="text-sm font-black text-primary">R {(product.price ?? 0).toFixed(2)}</span>
                                    {typeof product.originalPrice === 'number' && product.originalPrice > 0 && (
                                      <div className="text-[9px] text-stone-400 font-mono">
                                        Base R {product.originalPrice.toFixed(2)} + {product.appliedCommissionPercentage ?? getEffectiveCommissionPercentage(franchise)}%
                                      </div>
                                    )}
                                  </div>
                                </div>
                                <p className="text-xs text-stone-500 line-clamp-2">{product.description || 'No description provided'}</p>
                                
                                <div className="flex flex-wrap items-center gap-1.5 mt-3">
                                  {assignedMenu ? (
                                    <span className="px-2 py-0.5 bg-indigo-100 text-indigo-800 border border-indigo-200 rounded text-[9px] font-black uppercase flex items-center gap-1">
                                      <span>{assignedMenu.emoji || '🍽️'}</span>
                                      <span>{assignedMenu.name}</span>
                                    </span>
                                  ) : franchiseMenus.length > 0 ? (
                                    <span className="px-2 py-0.5 bg-amber-50 text-amber-700 border border-amber-200 rounded text-[9px] font-bold uppercase">
                                      Unassigned Menu
                                    </span>
                                  ) : null}
                                  {product.isAdultOnly && (
                                    <span className="px-2 py-0.5 bg-red-100 text-red-700 border border-red-200 rounded text-[9px] font-black uppercase">
                                      +18 Restricted
                                    </span>
                                  )}
                                  {product.category && (
                                    <span className="px-2 py-0.5 bg-stone-100 text-stone-600 rounded text-[9px] font-bold uppercase">
                                      {product.category}
                                    </span>
                                  )}
                                  {attachedAddOns.length > 0 && (
                                    <span className="text-[9px] font-bold uppercase text-emerald-700 bg-emerald-100 border border-emerald-200 px-2 py-0.5 rounded flex items-center gap-1">
                                      <Sparkles size={10} />
                                      {attachedAddOns.length} Add-On{attachedAddOns.length === 1 ? '' : 's'}
                                    </span>
                                  )}
                                  {attachedExtras.length > 0 && (
                                    <span className="text-[9px] font-bold uppercase text-amber-700 bg-amber-100 border border-amber-200 px-2 py-0.5 rounded flex items-center gap-1">
                                      <Plus size={10} />
                                      {attachedExtras.length} Extra{attachedExtras.length === 1 ? '' : 's'}
                                    </span>
                                  )}
                                  {attachedPopUpExtras.length > 0 && (
                                    <span className="text-[9px] font-bold uppercase text-purple-700 bg-purple-100 border border-purple-200 px-2 py-0.5 rounded flex items-center gap-1">
                                      <Zap size={10} />
                                      {attachedPopUpExtras.length} Pop-Up{attachedPopUpExtras.length === 1 ? '' : 's'}
                                    </span>
                                  )}
                                </div>
                              </div>
                            </div>

                            <div className="px-5 py-4 bg-stone-50 border-t border-stone-100 flex justify-between items-center">
                              <span className={`text-[9px] font-black uppercase ${product.isActive !== false ? 'text-green-600' : 'text-stone-400'}`}>
                                {product.isActive !== false ? 'Active' : 'Inactive'}
                              </span>
                              <div className="flex gap-2">
                                <button 
                                  onClick={() => setEditingProduct(product)}
                                  className="p-1.5 hover:bg-stone-200 rounded-lg text-stone-500 hover:text-stone-900 transition-colors"
                                >
                                  <Edit2 size={14} />
                                </button>
                                <button 
                                  onClick={() => handleDeleteProduct(product.id)}
                                  className="p-1.5 hover:bg-red-50 rounded-lg text-stone-500 hover:text-red-600 transition-colors"
                                >
                                  <Trash2 size={14} />
                                </button>
                              </div>
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>
                );
              })()}
            </>
          )}
        </div>
      )}

      {/* Promotional Ads Tab */}
      {activeTab === 'ads' && (
        <div className="space-y-8">
          <div>
            <h3 className="font-extrabold text-stone-900 text-base">Promotional Ad Banners</h3>
            <p className="text-xs text-stone-500 mt-0.5">Upload custom promotional ad banners for your franchise outlets. Banners are targeted to local customers within each outlet&apos;s configured visibility perimeter.</p>
          </div>

          {/* Monthly Allowance Badge Banner */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 bg-primary/5 border border-primary/20 rounded-2xl">
            <div className="flex items-center gap-3">
              <div className="p-2 bg-primary text-white rounded-xl">
                <Sparkles size={18} />
              </div>
              <div>
                <h4 className="text-xs font-black text-stone-900 uppercase tracking-wider">Franchise Monthly Free Allowance</h4>
                <p className="text-[11px] text-stone-600 font-medium mt-0.5">
                  Franchises receive <strong>16 free ad banner posts</strong> per calendar month.
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2 self-start sm:self-auto">
              <span className="text-xs font-black text-stone-800 font-mono">
                {currentMonthAdPostsCount} / 16 Used
              </span>
              <span className={cn(
                "px-2.5 py-1 rounded-full text-[10px] font-black uppercase tracking-wider",
                freeFranchiseAdsRemaining > 0 ? "bg-emerald-100 text-emerald-800" : "bg-amber-100 text-amber-800"
              )}>
                {freeFranchiseAdsRemaining > 0 ? `${freeFranchiseAdsRemaining} Free Remaining` : 'Limit Reached (Paid)'}
              </span>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
            {/* Upload Section */}
            <div className="lg:col-span-1 bg-white border border-stone-200 rounded-3xl p-6 shadow-sm h-fit space-y-6">
              <h4 className="font-extrabold text-sm text-stone-900 uppercase tracking-wider mb-2">Launch New Promotion</h4>
              
              {adUploadError && (
                <div className="p-3 bg-red-50 text-red-600 rounded-xl text-xs font-bold flex items-center gap-2">
                  <TriangleAlert size={14} />
                  {adUploadError}
                </div>
              )}

              {adUploadSuccess && (
                <div className="p-3 bg-green-50 text-green-700 rounded-xl text-xs font-bold flex items-center gap-2">
                  <CheckCircle size={14} />
                  {adUploadSuccess}
                </div>
              )}

              <div className="space-y-3">
                <label className="block text-[10px] font-black text-stone-400 uppercase tracking-widest">Select Ad Option</label>
                <div className="grid grid-cols-1 gap-2">
                  {adOptions.map(option => (
                    <button
                      key={option.id}
                      type="button"
                      onClick={() => {
                        setActiveAdOption(option);
                        setPendingAdData(null);
                        setAdUploadError(null);
                      }}
                      className={cn(
                        "w-full text-left p-4 rounded-2xl border-2 transition-all flex flex-col gap-1 cursor-pointer",
                        activeAdOption?.id === option.id 
                          ? "border-primary bg-primary/5" 
                          : "border-stone-100 hover:border-stone-200"
                      )}
                    >
                      <span className="font-extrabold text-xs text-stone-900">{option.periodText}</span>
                      <span className="text-[10px] text-stone-500 leading-normal">{option.label}</span>
                      <span className="text-[9px] text-stone-400 mt-1 italic">
                        Expires: {option.expiresAt.toLocaleDateString()} at {option.expiresAt.toLocaleTimeString([], {hour: '2-digit', minute:'2-digit'})}
                      </span>
                    </button>
                  ))}
                </div>
              </div>

              {activeAdOption && (
                <div className="space-y-4 border-t border-stone-100 pt-5 animate-in fade-in duration-300">
                  <label className="block text-[10px] font-black text-stone-400 uppercase tracking-widest">Upload Banner Image</label>
                  
                  {pendingAdData ? (
                    <div className="relative rounded-2xl overflow-hidden aspect-video border border-stone-200 group">
                      <img src={pendingAdData.imageUrl} alt="Ad Preview" className="w-full h-full object-cover" />
                      <div className="absolute inset-0 bg-black/50 opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity">
                        <button
                          onClick={() => setPendingAdData(null)}
                          className="px-3 py-1.5 bg-red-600 text-white rounded-lg text-xs font-extrabold uppercase"
                        >
                          Remove
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div 
                      onClick={() => adFileInputRef.current?.click()}
                      className="aspect-video bg-stone-50 hover:bg-stone-100/50 border-2 border-dashed border-stone-200 hover:border-primary rounded-2xl flex flex-col items-center justify-center gap-2 cursor-pointer transition-all"
                    >
                      {isUploadingAd ? (
                        <Loader2 className="animate-spin text-primary" size={24} />
                      ) : (
                        <ImagePlus className="text-stone-300" size={24} />
                      )}
                      <span className="text-[10px] font-bold text-stone-400 uppercase tracking-widest">
                        {isUploadingAd ? 'Compressing...' : 'Select Banner Image'}
                      </span>
                    </div>
                  )}

                  <input 
                    type="file" 
                    ref={adFileInputRef} 
                    onChange={handleAdImageUpload} 
                    className="hidden" 
                    accept="image/*" 
                    disabled={isUploadingAd}
                  />

                  {pendingAdData && (
                    <button
                      type="button"
                      onClick={handleSubmitAdBanner}
                      disabled={isPaying}
                      className="w-full py-3.5 flex items-center justify-center gap-2 text-xs font-black uppercase tracking-widest rounded-xl transition-all shadow-md cursor-pointer bg-emerald-600 hover:bg-emerald-500 text-white disabled:opacity-50"
                    >
                      {isPaying ? (
                        <>
                          <Loader2 className="animate-spin" size={16} />
                          Submitting to Admin...
                        </>
                      ) : (
                        <>
                          <Sparkles size={16} />
                          Submit for Admin Approval
                        </>
                      )}
                    </button>
                  )}
                </div>
              )}
            </div>

            {/* Active Banners Section */}
            <div className="lg:col-span-2 bg-white border border-stone-200 rounded-3xl p-6 shadow-sm space-y-6">
              <h4 className="font-extrabold text-sm text-stone-900 uppercase tracking-wider">Active & Pending Banners</h4>
              
              {adImages.length === 0 ? (
                <div className="py-12 text-center text-stone-400">
                  <ImagePlus size={36} className="mx-auto mb-3 opacity-30" />
                  <p className="font-bold text-sm">No Ads Uploaded Yet</p>
                  <p className="text-xs mt-1">Submit an ad banner using the launcher panel to display promotions locally.</p>
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {adImages.map(ad => {
                    const isExpired = ad.expiresAt && new Date(ad.expiresAt) < new Date();
                    return (
                      <div key={ad.id} className="border border-stone-100 rounded-2xl overflow-hidden shadow-sm flex flex-col justify-between">
                        <div className="aspect-video bg-stone-50 overflow-hidden relative">
                          <img src={ad.imageUrl} alt="Promo" className="w-full h-full object-cover" />
                          <div className="absolute top-2 right-2">
                            <span className={cn(
                              "px-2 py-0.5 text-[8px] font-black uppercase rounded shadow-sm",
                              ad.status === 'approved' ? "bg-green-600 text-white" : 
                              ad.status === 'rejected' ? "bg-red-600 text-white" : "bg-amber-500 text-white"
                            )}>
                              {ad.status}
                            </span>
                          </div>
                        </div>

                        <div className="p-4 bg-stone-50/50 flex flex-col gap-1 border-t border-stone-100 text-xs">
                          <div className="flex justify-between items-center">
                            <span className="text-stone-400 text-[10px] font-bold">Expires: {new Date(ad.expiresAt).toLocaleDateString()}</span>
                            <button
                              onClick={() => handleDeleteAdImage(ad.id)}
                              className="text-stone-400 hover:text-red-600 p-1 rounded hover:bg-stone-200/50 transition-colors"
                            >
                              <Trash2 size={14} />
                            </button>
                          </div>
                          {isExpired && <span className="text-red-500 text-[9px] font-bold uppercase">Expired</span>}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Promotional QR Code & Direct Links Tab */}
      {activeTab === 'promo' && franchise && (
        <div className="space-y-8">
          <RestaurantQrPromotions restaurant={franchise} />
        </div>
      )}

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
            commissionPercentage={EXTRAS_COMMISSION_PERCENTAGE}
            onSave={handleSaveExtraGroup}
            onCancel={() => {
              setEditingExtraGroup(null);
              setIsAddingExtraGroup(false);
            }}
          />
        )}
      </AnimatePresence>

      {/* Pop-Up Extra Editor Modal */}
      <AnimatePresence>
        {(isAddingPopUpExtra || editingPopUpExtra) && (
          <FranchisePopUpExtraEditor
            initialData={editingPopUpExtra || undefined}
            products={products}
            commissionPercentage={EXTRAS_COMMISSION_PERCENTAGE}
            onSave={handleSavePopUpExtra}
            onCancel={() => {
              setEditingPopUpExtra(null);
              setIsAddingPopUpExtra(false);
            }}
          />
        )}
      </AnimatePresence>

      {/* Menu Page Editor Modal */}
      <AnimatePresence>
        {(isAddingMenu || editingMenu) && (
          <FranchiseMenuEditorModal
            initialData={editingMenu || undefined}
            onSave={handleSaveMenu}
            onCancel={() => {
              setEditingMenu(null);
              setIsAddingMenu(false);
            }}
          />
        )}
      </AnimatePresence>
    </div>
  </div>
  );
}

// Sub-Component: Product Form
function ProductForm({ 
  initialData, 
  menus = [],
  defaultMenuId = '',
  commissionPercentage = 7,
  onSave, 
  onCancel 
}: { 
  initialData?: Partial<FoodProduct>; 
  menus?: RestaurantMenu[];
  defaultMenuId?: string;
  commissionPercentage?: number;
  onSave: (p: Partial<FoodProduct>) => void; 
  onCancel: () => void; 
}) {
  const initialOriginalPrice = typeof initialData?.originalPrice === 'number' && initialData.originalPrice > 0
    ? initialData.originalPrice
    : (initialData?.price || 0);
  const [formData, setFormData] = useState<Partial<FoodProduct>>({
    name: initialData?.name || '',
    originalPrice: initialOriginalPrice,
    price: calculatePriceWithCommission(initialOriginalPrice, commissionPercentage),
    description: initialData?.description || '',
    imageUrl: initialData?.imageUrl || '',
    category: initialData?.category || '',
    menuId: initialData?.menuId || defaultMenuId || '',
    menuName: initialData?.menuName || menus.find(m => m.id === (initialData?.menuId || defaultMenuId))?.name || '',
    isActive: initialData?.isActive ?? true,
    isAdultOnly: initialData?.isAdultOnly ?? false
  });
  const [isCompressing, setIsCompressing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const originalPriceValue = Number(formData.originalPrice || 0);
  const commissionFeeAmount = calculateCommissionFeeAmount(originalPriceValue, commissionPercentage);
  const computedFinalPrice = calculatePriceWithCommission(originalPriceValue, commissionPercentage);

  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (file.size > 20 * 1024 * 1024) {
      setError('File is too large. Max size is 20MB.');
      return;
    }

    setIsCompressing(true);
    setError(null);

    try {
      const base64data = await compressImage(file, { maxWidth: 800, maxHeight: 800, quality: 0.82 });
      setFormData(prev => ({ ...prev, imageUrl: base64data }));
      setIsCompressing(false);
    } catch (err) {
      console.error('Compression error:', err);
      setError('Failed to process image.');
      setIsCompressing(false);
    }
  };

  const handleFormSave = () => {
    if (!formData.name?.trim()) {
      setError('Product Name is required.');
      return;
    }
    if (!originalPriceValue || originalPriceValue <= 0) {
      setError('Please provide a valid original price greater than R0.');
      return;
    }
    onSave({
      ...initialData,
      ...formData,
      originalPrice: originalPriceValue,
      price: computedFinalPrice,
      appliedCommissionPercentage: commissionPercentage,
    });
  };

  return (
    <div className="space-y-6">
      {error && (
        <div className="p-3 bg-red-50 text-red-600 rounded-xl flex items-center gap-2 text-xs font-bold">
          <TriangleAlert size={14} />
          {error}
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-4 gap-6">
        <div className="md:col-span-1">
          <label className="block text-[10px] font-bold text-stone-400 uppercase tracking-widest mb-2">Product Image</label>
          <div 
            onClick={() => fileInputRef.current?.click()}
            className="group relative aspect-square bg-white rounded-2xl overflow-hidden cursor-pointer border-2 border-dashed border-stone-200 hover:border-primary transition-all flex flex-col items-center justify-center gap-2"
          >
            {formData.imageUrl ? (
              <>
                <img src={formData.imageUrl} alt="Preview" className="w-full h-full object-cover" referrerPolicy="no-referrer" />
                <div className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity">
                  <span className="text-white font-bold text-xs">Change Image</span>
                </div>
              </>
            ) : (
              <>
                {isCompressing ? <Loader2 className="animate-spin text-primary" size={20} /> : <ImagePlus className="text-stone-300" size={24} />}
                <span className="text-[10px] font-bold text-stone-400 uppercase tracking-widest">
                  {isCompressing ? 'Processing...' : 'Upload Image'}
                </span>
              </>
            )}
          </div>
          <input type="file" ref={fileInputRef} onChange={handleImageUpload} className="hidden" accept="image/*" />
        </div>

        <div className="md:col-span-3 grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="block text-[10px] font-bold text-stone-400 uppercase tracking-widest mb-1">Product Name</label>
            <input 
              type="text" 
              value={formData.name || ''} 
              onChange={e => setFormData({ ...formData, name: e.target.value })}
              className="w-full px-3.5 py-2.5 rounded-xl border border-stone-200 focus:ring-2 focus:ring-primary/20 outline-none text-sm"
              placeholder="e.g. Double Beef Cheeseburger"
            />
          </div>

          <div>
            <label className="block text-[10px] font-bold text-stone-400 uppercase tracking-widest mb-1">Original Price (ZAR)</label>
            <input 
              type="number" 
              min="0"
              step="0.01"
              value={formData.originalPrice ?? ''} 
              onChange={e => {
                const orig = Number(e.target.value);
                setFormData({
                  ...formData,
                  originalPrice: orig,
                  price: calculatePriceWithCommission(orig, commissionPercentage),
                });
              }}
              className="w-full px-3.5 py-2.5 rounded-xl border border-stone-200 focus:ring-2 focus:ring-primary/20 outline-none text-sm"
              placeholder="95.00"
            />
          </div>

          <div className="md:col-span-2 bg-stone-50 border border-stone-200 rounded-xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs text-stone-600">
              <span className="font-bold uppercase text-[10px] text-stone-400 tracking-wider block">
                Auto Commission Markup ({commissionPercentage}%)
              </span>
              Original {formatCurrency(originalPriceValue)} + Fee {formatCurrency(commissionFeeAmount)}
            </div>
            <div className="text-right">
              <span className="block text-[9px] font-black uppercase tracking-wider text-emerald-700">Final Menu Price</span>
              <span className="text-base font-black text-emerald-700 font-mono">{formatCurrency(computedFinalPrice)}</span>
            </div>
          </div>

          <div className="md:col-span-2">
            <label className="block text-[10px] font-bold text-stone-400 uppercase tracking-widest mb-1">Description</label>
            <input 
              type="text" 
              value={formData.description || ''} 
              onChange={e => setFormData({ ...formData, description: e.target.value })}
              className="w-full px-3.5 py-2.5 rounded-xl border border-stone-200 focus:ring-2 focus:ring-primary/20 outline-none text-sm"
              placeholder="e.g. Flame grilled beef patty with cheese, tomato, and relish"
            />
          </div>

          <div>
            <label className="block text-[10px] font-bold text-stone-400 uppercase tracking-widest mb-1">Menu Category</label>
            <input 
              type="text" 
              value={formData.category || ''} 
              onChange={e => setFormData({ ...formData, category: e.target.value })}
              className="w-full px-3.5 py-2.5 rounded-xl border border-stone-200 focus:ring-2 focus:ring-primary/20 outline-none text-sm"
              placeholder="e.g. Burgers, Drinks, Sides"
            />
          </div>

          {menus.length > 0 && (
            <div>
              <label className="block text-[10px] font-bold text-indigo-600 uppercase tracking-widest mb-1">Menu Page (Customer View)</label>
              <select
                value={formData.menuId || ''}
                onChange={e => {
                  const pickedId = e.target.value;
                  const pickedMenu = menus.find(m => m.id === pickedId);
                  setFormData({
                    ...formData,
                    menuId: pickedId,
                    menuName: pickedMenu?.name || ''
                  });
                }}
                className="w-full px-3.5 py-2.5 rounded-xl border border-indigo-200 bg-white focus:ring-2 focus:ring-indigo-500/20 outline-none text-sm font-semibold text-stone-800"
              >
                <option value="">General / Unassigned</option>
                {menus.map(menu => (
                  <option key={menu.id} value={menu.id}>
                    {menu.emoji || '🍽️'} {menu.name}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-4 h-full pt-4">
            <label className="flex items-center gap-2 cursor-pointer">
              <input 
                type="checkbox" 
                checked={formData.isActive !== false} 
                onChange={e => setFormData({ ...formData, isActive: e.target.checked })}
                className="accent-primary" 
              />
              <span className="text-[10px] font-bold text-stone-400 uppercase tracking-widest">Active (Available on menu)</span>
            </label>

            <label
              onClick={() => setFormData(prev => ({ ...prev, isAdultOnly: !prev.isAdultOnly }))}
              className={cn(
                "flex items-center gap-2.5 px-3.5 py-2 rounded-xl border cursor-pointer transition-all select-none",
                formData.isAdultOnly
                  ? "bg-red-50 border-red-300 text-red-700"
                  : "bg-stone-50 border-stone-200 text-stone-600 hover:border-stone-300"
              )}
            >
              <span className={cn(
                "px-1.5 py-0.5 rounded text-[10px] font-black uppercase",
                formData.isAdultOnly ? "bg-red-600 text-white" : "bg-stone-200 text-stone-600"
              )}>
                +18
              </span>
              <span className="text-[10px] font-black uppercase tracking-wider">
                +18 Restricted Product (Alcohol / Adult-Only)
              </span>
              <div
                className={cn(
                  "relative inline-flex h-5 w-9 shrink-0 rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out ml-1",
                  formData.isAdultOnly ? "bg-red-600" : "bg-stone-300"
                )}
              >
                <span
                  className={cn(
                    "pointer-events-none inline-block h-4 w-4 transform rounded-full bg-white shadow ring-0 transition duration-200 ease-in-out",
                    formData.isAdultOnly ? "translate-x-4" : "translate-x-0"
                  )}
                />
              </div>
            </label>
          </div>
        </div>
      </div>

      <div className="flex justify-end gap-3 pt-4 border-t border-stone-200/50">
        <button onClick={onCancel} className="px-5 py-2 text-sm font-bold text-stone-500 hover:text-stone-800">
          Cancel
        </button>
        <button onClick={handleFormSave} className="btn-primary px-6 flex items-center gap-2">
          <Save size={16} />
          Save Product
        </button>
      </div>
    </div>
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
                {Array.from({ length: 30 }, (_, idx) => idx + 1).map(num => (
                  <option key={num} value={num} className="bg-[#18181b]">
                    {num === 1 ? 'Choose 1 Option' : num <= 3 ? `Choose ${num} Options` : `Choose Up to ${num} Options`}
                  </option>
                ))}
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
  commissionPercentage = EXTRAS_COMMISSION_PERCENTAGE,
  onSave,
  onCancel,
}: {
  initialData?: MenuExtraGroup | null;
  products: FoodProduct[];
  commissionPercentage?: number;
  onSave: (data: Partial<MenuExtraGroup>) => Promise<void>;
  onCancel: () => void;
}) {
  const normalizeEditorItems = (rawItems?: MenuExtraItem[]) => {
    if (!rawItems || rawItems.length === 0) {
      return [{ id: Math.random().toString(), name: '', originalPrice: 0, price: 0, appliedCommissionPercentage: commissionPercentage, isAdultOnly: false }];
    }
    return rawItems.map(it => {
      const baseOrig = typeof it.originalPrice === 'number' && it.originalPrice > 0 ? it.originalPrice : Number(it.price || 0);
      return {
        ...it,
        originalPrice: baseOrig,
        price: calculatePriceWithCommission(baseOrig, commissionPercentage),
        appliedCommissionPercentage: commissionPercentage,
        isAdultOnly: Boolean(it.isAdultOnly),
      };
    });
  };

  const [formData, setFormData] = useState<Partial<MenuExtraGroup>>({
    ...initialData,
    title: initialData?.title || '',
    items: normalizeEditorItems(initialData?.items),
    appliesToProductIds: initialData?.appliesToProductIds || [],
    isAdultOnly: initialData?.isAdultOnly ?? false,
  });
  const [error, setError] = useState<string | null>(null);

  const addExtraItem = () => {
    setFormData(prev => ({
      ...prev,
      items: [...(prev.items || []), { id: Math.random().toString(), name: '', originalPrice: 0, price: 0, appliedCommissionPercentage: commissionPercentage, isAdultOnly: Boolean(prev.isAdultOnly) }]
    }));
  };

  const removeExtraItem = (id: string) => {
    setFormData(prev => ({
      ...prev,
      items: (prev.items || []).filter(item => item.id !== id)
    }));
  };

  const updateExtraItem = (id: string, field: 'name' | 'originalPrice' | 'isAdultOnly', value: any) => {
    setFormData(prev => ({
      ...prev,
      items: (prev.items || []).map(item => {
        if (item.id !== id) return item;
        if (field === 'originalPrice') {
          const orig = Math.max(0, parseFloat(value) || 0);
          return {
            ...item,
            originalPrice: orig,
            price: calculatePriceWithCommission(orig, commissionPercentage),
            appliedCommissionPercentage: commissionPercentage,
          };
        }
        return {
          ...item,
          [field]: field === 'isAdultOnly' ? Boolean(value) : value
        };
      })
    }));
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!formData.title?.trim()) {
      setError('Please enter a title for the Extra group.');
      return;
    }
    const validItems = (formData.items || [])
      .filter(i => i.name.trim().length > 0)
      .map(i => {
        const baseOrig = typeof i.originalPrice === 'number' && i.originalPrice > 0 ? i.originalPrice : Number(i.price || 0);
        return {
          id: i.id || Math.random().toString(),
          name: i.name.trim(),
          originalPrice: baseOrig,
          price: calculatePriceWithCommission(baseOrig, commissionPercentage),
          appliedCommissionPercentage: commissionPercentage,
          isAdultOnly: Boolean(i.isAdultOnly || formData.isAdultOnly),
        };
      });

    if (validItems.length === 0) {
      setError('Please add at least one paid extra item (e.g., 330ml Coca-Cola or Savanna Dry).');
      return;
    }
    if ((formData.appliesToProductIds || []).length === 0) {
      setError('Please select at least one menu item these extras apply to.');
      return;
    }

    onSave({
      ...formData,
      title: formData.title.trim(),
      isAdultOnly: Boolean(formData.isAdultOnly || validItems.some(i => i.isAdultOnly)),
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
              placeholder="e.g. Drinks & Beers, Sides & Desserts, Wine & Ciders"
              value={formData.title}
              onChange={(e) => setFormData(prev => ({ ...prev, title: e.target.value }))}
              className="w-full px-4 py-3 bg-white/5 border border-white/10 rounded-2xl text-xs text-white placeholder-white/30 focus:outline-none focus:border-amber-500"
            />
          </div>

          {/* Group-level Adult Restricted Toggle */}
          <div className="p-3.5 bg-stone-900/90 border border-white/10 rounded-2xl flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div className={cn(
                "w-7 h-7 rounded-lg flex items-center justify-center font-black text-xs border transition-colors shrink-0",
                formData.isAdultOnly 
                  ? "bg-red-600 text-white border-red-400" 
                  : "bg-white/5 text-white/40 border-white/10"
              )}>
                +18
              </div>
              <div>
                <span className="text-xs font-black text-white block">
                  Category Contains +18 Adult Extras (Alcohol)
                </span>
                <span className="text-[10px] text-white/50 block">
                  Enables age tagging so parental controls can lock alcohol/restricted items
                </span>
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                const nextVal = !formData.isAdultOnly;
                setFormData(prev => ({
                  ...prev,
                  isAdultOnly: nextVal,
                  items: nextVal 
                    ? (prev.items || []).map(i => ({ ...i, isAdultOnly: true }))
                    : prev.items
                }));
              }}
              className={cn(
                "w-11 h-6 rounded-full transition-colors relative cursor-pointer shrink-0",
                formData.isAdultOnly ? "bg-red-600" : "bg-white/20"
              )}
            >
              <div className={cn(
                "w-5 h-5 rounded-full bg-white transition-transform absolute top-0.5 left-0.5 shadow-sm",
                formData.isAdultOnly ? "translate-x-5" : "translate-x-0"
              )} />
            </button>
          </div>

          <div>
            <div className="flex justify-between items-center mb-2">
              <div>
                <label className="block text-[10px] font-black uppercase text-white/40 tracking-widest">
                  Paid Extra Items (Enter Original Menu Price)
                </label>
                <span className="text-[10px] text-white/45">
                  Auto Platform Extras Fee (<strong className="text-emerald-400">{commissionPercentage}%</strong>) is added on top so you keep your original price.
                </span>
              </div>
              <button
                type="button"
                onClick={addExtraItem}
                className="text-[10px] font-bold text-amber-400 hover:underline uppercase tracking-wider cursor-pointer shrink-0 ml-2"
              >
                + Add Item
              </button>
            </div>

            <div className="space-y-2 max-h-60 overflow-y-auto p-1">
              {(formData.items || []).map((item) => {
                const origVal = Number(item.originalPrice ?? item.price ?? 0);
                const feeVal = calculateCommissionFeeAmount(origVal, commissionPercentage);
                const finalVal = calculatePriceWithCommission(origVal, commissionPercentage);
                return (
                  <div key={item.id} className="bg-white/5 border border-white/10 p-2.5 rounded-2xl space-y-1.5">
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        placeholder="Item name (e.g. 330ml Coke, Heineken)"
                        value={item.name}
                        onChange={(e) => updateExtraItem(item.id, 'name', e.target.value)}
                        className="flex-1 min-w-[120px] px-3 py-2 bg-white/5 border border-white/10 rounded-xl text-xs text-white placeholder-white/30 focus:outline-none focus:border-amber-500"
                      />
                      <div className="flex items-center gap-1 w-28 bg-white/5 border border-white/10 rounded-xl px-2 py-2 shrink-0">
                        <span className="text-[11px] text-amber-400 font-black">R</span>
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          placeholder="Orig Price"
                          value={item.originalPrice || ''}
                          onChange={(e) => updateExtraItem(item.id, 'originalPrice', e.target.value)}
                          className="w-full bg-transparent text-xs text-white font-mono focus:outline-none"
                        />
                      </div>

                      {/* +18 Toggle Button */}
                      <button
                        type="button"
                        onClick={() => updateExtraItem(item.id, 'isAdultOnly', !item.isAdultOnly)}
                        title={item.isAdultOnly ? "Tagged as +18 Adult/Alcohol (Protected by Parental Control)" : "Click to tag as +18 Alcohol/Adult Extra"}
                        className={cn(
                          "px-2.5 py-2 rounded-xl text-xs font-black transition-all flex items-center gap-1 cursor-pointer border shrink-0 select-none",
                          item.isAdultOnly
                            ? "bg-red-600 text-white border-red-500 shadow-md shadow-red-950/40"
                            : "bg-white/5 hover:bg-white/10 text-white/50 hover:text-white/80 border-white/10"
                        )}
                      >
                        <span>+18</span>
                        {item.isAdultOnly && (
                          <span className="text-[8px] uppercase tracking-wider font-extrabold bg-black/20 px-1 py-0.2 rounded">
                            Alcohol
                          </span>
                        )}
                      </button>

                      <button
                        type="button"
                        onClick={() => removeExtraItem(item.id)}
                        className="p-2 text-red-400 hover:text-white rounded-lg transition-colors cursor-pointer shrink-0"
                        title="Remove item"
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                    <div className="flex items-center justify-between px-1 text-[10px] font-mono">
                      <span className="text-white/50">
                        Original {formatCurrency(origVal)} + Fee ({commissionPercentage}%) {formatCurrency(feeVal)}
                      </span>
                      <span className="text-emerald-400 font-black">
                        Final Menu Price: {formatCurrency(finalVal)}
                      </span>
                    </div>
                  </div>
                );
              })}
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

const FRANCHISE_MENU_EMOJI_PRESETS = ['🥪', '🍔', '🍟', '🥗', '🍗', '🍕', '🌮', '🥤', '🍰', '🍛', '🥩', '🍽️'];

function FranchiseMenuEditorModal({
  initialData,
  onSave,
  onCancel,
}: {
  initialData?: RestaurantMenu;
  onSave: (data: Partial<RestaurantMenu>) => Promise<void>;
  onCancel: () => void;
}) {
  const [name, setName] = useState(initialData?.name || '');
  const [emoji, setEmoji] = useState(initialData?.emoji || '🍔');
  const [description, setDescription] = useState(initialData?.description || '');
  const [imageUrl, setImageUrl] = useState(initialData?.imageUrl || '');
  const [availabilityEnabled, setAvailabilityEnabled] = useState(Boolean(initialData?.availabilityEnabled));
  const [availableFrom, setAvailableFrom] = useState(initialData?.availableFrom || '06:00');
  const [availableUntil, setAvailableUntil] = useState(initialData?.availableUntil || '11:00');
  const [dayScheduleEnabled, setDayScheduleEnabled] = useState(Boolean(initialData?.dayScheduleEnabled));
  const [availableDays, setAvailableDays] = useState<number[]>(() =>
    normalizeAvailableDays(initialData?.availableDays)
  );
  const [isCompressing, setIsCompressing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const toggleDay = (dayValue: number) => {
    setError(null);
    setAvailableDays((prev) =>
      prev.includes(dayValue)
        ? prev.filter((d) => d !== dayValue)
        : normalizeAvailableDays([...prev, dayValue])
    );
  };

  const applyDayPreset = (days: number[]) => {
    setError(null);
    setAvailableDays(normalizeAvailableDays(days));
  };

  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 20 * 1024 * 1024) {
      setError('Image is too large. Max size is 20MB.');
      return;
    }
    setIsCompressing(true);
    setError(null);
    try {
      const base64data = await compressImage(file, { maxWidth: 800, maxHeight: 500, quality: 0.8 });
      setImageUrl(base64data);
    } catch {
      setError('Failed to process cover image.');
    } finally {
      setIsCompressing(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setError('Please enter a menu page name (e.g. Kota, Burgers, Fries, Sides).');
      return;
    }
    if (dayScheduleEnabled && availableDays.length === 0) {
      setError('Please select at least one day of the week when this menu page unlocks.');
      return;
    }
    if (availabilityEnabled && (!availableFrom || !availableUntil)) {
      setError('Please set both a start time and a lock time.');
      return;
    }
    setSaving(true);
    try {
      await onSave({
        ...initialData,
        name: name.trim(),
        emoji: emoji.trim() || '🍽️',
        description: description.trim(),
        imageUrl,
        availabilityEnabled,
        availableFrom: availabilityEnabled ? availableFrom : '',
        availableUntil: availabilityEnabled ? availableUntil : '',
        dayScheduleEnabled,
        availableDays: dayScheduleEnabled ? normalizeAvailableDays(availableDays) : [],
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm"
    >
      <motion.div
        initial={{ scale: 0.94, y: 14 }}
        animate={{ scale: 1, y: 0 }}
        exit={{ scale: 0.94, y: 14 }}
        className="bg-white border border-stone-200 w-full max-w-lg rounded-3xl overflow-hidden shadow-2xl text-stone-900"
      >
        <div className="p-6 border-b border-stone-100 flex justify-between items-center bg-stone-50">
          <div>
            <h3 className="text-lg font-black text-stone-900 uppercase tracking-tight">
              {initialData ? 'Edit Shared Menu Page' : 'Create Shared Menu Page'}
            </h3>
            <p className="text-xs text-stone-500 mt-0.5">
              Customers will pick this menu page across all franchise outlets.
            </p>
          </div>
          <button onClick={onCancel} className="p-2 hover:bg-stone-200 rounded-full text-stone-500 cursor-pointer">
            <X size={18} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-4 max-h-[75vh] overflow-y-auto">
          {error && (
            <div className="p-3 bg-red-50 border border-red-200 text-red-700 rounded-xl text-xs font-bold flex items-center gap-2">
              <TriangleAlert size={14} />
              {error}
            </div>
          )}

          <div>
            <label className="block text-[10px] font-bold text-stone-500 uppercase tracking-widest mb-1.5">
              Menu Page Name
            </label>
            <input
              type="text"
              value={name}
              onChange={e => setName(e.target.value)}
              placeholder="e.g. Kota, Burgers, Fries, Sides"
              className="w-full px-3.5 py-2.5 rounded-xl border border-stone-200 focus:ring-2 focus:ring-indigo-500/20 outline-none text-sm font-semibold"
              required
            />
          </div>

          <div>
            <label className="block text-[10px] font-bold text-stone-500 uppercase tracking-widest mb-1.5">
              Icon / Emoji
            </label>
            <div className="flex flex-wrap gap-1.5 mb-2">
              {FRANCHISE_MENU_EMOJI_PRESETS.map(preset => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setEmoji(preset)}
                  className={cn(
                    "w-9 h-9 rounded-xl text-base flex items-center justify-center border transition-all cursor-pointer",
                    emoji === preset ? "bg-indigo-600 border-indigo-600 text-white" : "bg-stone-50 border-stone-200 hover:bg-stone-100"
                  )}
                >
                  {preset}
                </button>
              ))}
            </div>
            <input
              type="text"
              value={emoji}
              onChange={e => setEmoji(e.target.value)}
              className="w-28 px-3 py-1.5 rounded-xl border border-stone-200 text-center text-sm font-bold"
            />
          </div>

          <div>
            <label className="block text-[10px] font-bold text-stone-500 uppercase tracking-widest mb-1.5">
              Short Description (Optional)
            </label>
            <textarea
              value={description}
              onChange={e => setDescription(e.target.value)}
              rows={2}
              placeholder="Describe the dishes in this menu page..."
              className="w-full px-3.5 py-2.5 rounded-xl border border-stone-200 focus:ring-2 focus:ring-indigo-500/20 outline-none text-xs resize-none"
            />
          </div>

          <div>
            <label className="block text-[10px] font-bold text-stone-500 uppercase tracking-widest mb-1.5">
              Cover Photo (Optional)
            </label>
            <div
              onClick={() => fileInputRef.current?.click()}
              className="group relative h-28 bg-stone-50 rounded-2xl overflow-hidden cursor-pointer border-2 border-dashed border-stone-200 hover:border-indigo-400 flex items-center justify-center"
            >
              {imageUrl ? (
                <>
                  <img src={imageUrl} alt="Cover" className="w-full h-full object-cover" referrerPolicy="no-referrer" />
                  <div className="absolute inset-0 bg-black/50 opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity gap-2">
                    <span className="text-xs font-bold text-white">Change Photo</span>
                    <button
                      type="button"
                      onClick={e => {
                        e.stopPropagation();
                        setImageUrl('');
                      }}
                      className="px-2 py-1 bg-red-600 text-white rounded text-[10px] font-bold"
                    >
                      Remove
                    </button>
                  </div>
                </>
              ) : isCompressing ? (
                <Loader2 className="animate-spin text-indigo-600" size={22} />
              ) : (
                <div className="flex flex-col items-center gap-1 text-stone-400">
                  <ImagePlus size={22} />
                  <span className="text-[10px] font-bold uppercase tracking-wider">Upload Cover Image</span>
                </div>
              )}
              <input type="file" ref={fileInputRef} onChange={handleImageUpload} className="hidden" accept="image/*" />
            </div>
          </div>

          <div className="bg-indigo-50 border border-indigo-200 rounded-2xl p-4 space-y-4">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h4 className="text-xs font-black uppercase tracking-wider text-indigo-900 flex items-center gap-1.5">
                  <Calendar size={14} className="text-indigo-600" />
                  Unlock on Specific Days
                </h4>
                <p className="text-[10px] text-indigo-800/75 mt-0.5">
                  Restrict this shared page to specific days of the week (all day or with a time window).
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={dayScheduleEnabled}
                onClick={() => {
                  setError(null);
                  setDayScheduleEnabled((prev) => !prev);
                }}
                className={cn(
                  "relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out",
                  dayScheduleEnabled ? "bg-indigo-600" : "bg-stone-300"
                )}
              >
                <span
                  className={cn(
                    "pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow transition duration-200 ease-in-out",
                    dayScheduleEnabled ? "translate-x-5" : "translate-x-0"
                  )}
                />
              </button>
            </div>

            {dayScheduleEnabled && (
              <div className="space-y-3 pt-3 border-t border-indigo-200">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <span className="text-[10px] font-bold uppercase text-indigo-800 tracking-wider">
                    Unlock Days
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => applyDayPreset([1, 2, 3, 4, 5])}
                      className="px-2 py-1 rounded-lg bg-white hover:bg-indigo-100 border border-indigo-200 text-[10px] font-bold text-indigo-800 transition-colors cursor-pointer"
                    >
                      Weekdays
                    </button>
                    <button
                      type="button"
                      onClick={() => applyDayPreset([6, 0])}
                      className="px-2 py-1 rounded-lg bg-white hover:bg-indigo-100 border border-indigo-200 text-[10px] font-bold text-indigo-800 transition-colors cursor-pointer"
                    >
                      Weekends
                    </button>
                    <button
                      type="button"
                      onClick={() => applyDayPreset([1, 2, 3, 4, 5, 6, 0])}
                      className="px-2 py-1 rounded-lg bg-white hover:bg-indigo-100 border border-indigo-200 text-[10px] font-bold text-indigo-800 transition-colors cursor-pointer"
                    >
                      All Days
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-7 gap-1.5">
                  {MENU_WEEKDAYS.map((day) => {
                    const isSelected = availableDays.includes(day.value);
                    return (
                      <button
                        key={day.value}
                        type="button"
                        aria-pressed={isSelected}
                        onClick={() => toggleDay(day.value)}
                        className={cn(
                          "py-2 rounded-xl border text-[11px] font-black uppercase tracking-wider transition-all cursor-pointer",
                          isSelected
                            ? "bg-indigo-600 border-indigo-600 text-white shadow-sm"
                            : "bg-white border-indigo-200 text-stone-600 hover:bg-indigo-100/60 hover:text-indigo-900"
                        )}
                      >
                        {day.short}
                      </button>
                    );
                  })}
                </div>

                {availableDays.length === 0 ? (
                  <p className="text-[10px] font-bold text-amber-700">
                    Select at least one day of the week to unlock this menu page.
                  </p>
                ) : (
                  <p className="text-[10px] font-semibold text-indigo-700">
                    {availabilityEnabled
                      ? `Unlocks on ${formatMenuDaysSummary(availableDays)} from ${availableFrom} until ${availableUntil}.`
                      : `Unlocks all day on ${formatMenuDaysSummary(availableDays)} and stays locked on other days.`}
                  </p>
                )}
              </div>
            )}

            <div className="pt-3 border-t border-indigo-200 space-y-3">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <h4 className="text-xs font-black uppercase tracking-wider text-indigo-900 flex items-center gap-1.5">
                    <Clock size={14} className="text-indigo-600" />
                    Daily Time Window (Start &amp; Lock Time)
                  </h4>
                  <p className="text-[10px] text-indigo-800/75 mt-0.5">
                    Optional: set exact open &amp; lock hours (e.g., Breakfast 06:00 – 11:00).
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={availabilityEnabled}
                  onClick={() => {
                    setError(null);
                    setAvailabilityEnabled(prev => !prev);
                  }}
                  className={cn(
                    "relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out",
                    availabilityEnabled ? "bg-indigo-600" : "bg-stone-300"
                  )}
                >
                  <span
                    className={cn(
                      "pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow transition duration-200 ease-in-out",
                      availabilityEnabled ? "translate-x-5" : "translate-x-0"
                    )}
                  />
                </button>
              </div>

              {availabilityEnabled && (
                <div className="grid grid-cols-2 gap-3 pt-2 border-t border-indigo-200">
                  <div>
                    <label className="block text-[10px] font-bold uppercase text-indigo-800 tracking-wider mb-1">
                      Start Time (Opens)
                    </label>
                    <input
                      type="time"
                      value={availableFrom}
                      onChange={e => setAvailableFrom(e.target.value)}
                      className="w-full px-3 py-2 bg-white border border-indigo-200 rounded-xl text-xs font-bold text-stone-900 outline-none focus:border-indigo-500"
                      required
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold uppercase text-indigo-800 tracking-wider mb-1">
                      Lock Time (Closes)
                    </label>
                    <input
                      type="time"
                      value={availableUntil}
                      onChange={e => setAvailableUntil(e.target.value)}
                      className="w-full px-3 py-2 bg-white border border-indigo-200 rounded-xl text-xs font-bold text-stone-900 outline-none focus:border-indigo-500"
                      required
                    />
                  </div>
                  {!dayScheduleEnabled && (
                    <p className="col-span-2 text-[10px] font-semibold text-indigo-700">
                      Page activates daily at {availableFrom} and locks automatically at {availableUntil}.
                    </p>
                  )}
                </div>
              )}
            </div>
          </div>

          <div className="pt-4 border-t border-stone-100 flex justify-end gap-3">
            <button
              type="button"
              onClick={onCancel}
              className="px-4 py-2 rounded-xl text-xs font-bold text-stone-600 hover:bg-stone-100 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving || isCompressing || !name.trim()}
              className="px-5 py-2.5 bg-indigo-600 hover:bg-indigo-500 text-white rounded-xl text-xs font-black uppercase tracking-wider disabled:opacity-50 cursor-pointer shadow-sm"
            >
              {saving ? 'Saving...' : (initialData ? 'Update Menu Page' : 'Create Menu Page')}
            </button>
          </div>
        </form>
      </motion.div>
    </motion.div>
  );
}

function FranchisePopUpExtraEditor({
  initialData,
  products,
  commissionPercentage = EXTRAS_COMMISSION_PERCENTAGE,
  onSave,
  onCancel,
}: {
  initialData?: MenuPopUpExtra | null;
  products: FoodProduct[];
  commissionPercentage?: number;
  onSave: (data: Partial<MenuPopUpExtra>) => Promise<void>;
  onCancel: () => void;
}) {
  const initialOriginalAmount = typeof initialData?.originalPrice === 'number' && initialData.originalPrice > 0
    ? initialData.originalPrice
    : initialData?.price;
  const [productName, setProductName] = useState(initialData?.productName || '');
  const [originalPrice, setOriginalPrice] = useState<string>(initialOriginalAmount !== undefined ? String(initialOriginalAmount) : '');
  const [imageUrl, setImageUrl] = useState(initialData?.imageUrl || '');
  const [isAdultOnly, setIsAdultOnly] = useState(Boolean(initialData?.isAdultOnly));
  const [applyScope, setApplyScope] = useState<'all' | 'selected'>(
    initialData && (initialData.appliesToProductIds?.length || 0) > 0 ? 'selected' : 'all'
  );
  const [appliesToProductIds, setAppliesToProductIds] = useState<string[]>(initialData?.appliesToProductIds || []);
  const [isCompressing, setIsCompressing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const numericOriginal = parseFloat(originalPrice);
  const originalPriceValue = !isNaN(numericOriginal) && numericOriginal > 0 ? numericOriginal : 0;
  const commissionFeeAmount = calculateCommissionFeeAmount(originalPriceValue, commissionPercentage);
  const computedFinalPrice = calculatePriceWithCommission(originalPriceValue, commissionPercentage);

  const handleQuickPickProduct = (selectedId: string) => {
    const matched = products.find(p => p.id === selectedId);
    if (!matched) return;
    setProductName(matched.name);
    const baseOrig = typeof matched.originalPrice === 'number' && matched.originalPrice > 0
      ? matched.originalPrice
      : matched.price;
    setOriginalPrice(String(baseOrig));
    if (matched.imageUrl) {
      setImageUrl(matched.imageUrl);
    }
    setIsAdultOnly(Boolean(matched.isAdultOnly));
  };

  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 20 * 1024 * 1024) {
      setError('Image is too large. Max size is 20MB.');
      return;
    }
    setIsCompressing(true);
    setError(null);
    try {
      const base64data = await compressImage(file, { maxWidth: 800, maxHeight: 800, quality: 0.82 });
      setImageUrl(base64data);
    } catch {
      setError('Failed to process product photo.');
    } finally {
      setIsCompressing(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!productName.trim()) {
      setError('Please enter the product name for this pop-up extra.');
      return;
    }
    if (isNaN(numericOriginal) || numericOriginal <= 0) {
      setError('Please enter a valid original price greater than R0.');
      return;
    }
    if (applyScope === 'selected' && appliesToProductIds.length === 0) {
      setError('Please select at least one menu item or switch to "All Menu Items".');
      return;
    }

    setSaving(true);
    try {
      const roundedOrig = Math.round(numericOriginal * 100) / 100;
      await onSave({
        ...(initialData?.id ? { id: initialData.id } : {}),
        productName: productName.trim(),
        originalPrice: roundedOrig,
        price: calculatePriceWithCommission(roundedOrig, commissionPercentage),
        appliedCommissionPercentage: commissionPercentage,
        imageUrl: imageUrl || '',
        isAdultOnly,
        isActive: true,
        appliesToProductIds: applyScope === 'all' ? [] : appliesToProductIds,
      });
    } finally {
      setSaving(false);
    }
  };

  const previewPrice = computedFinalPrice > 0 ? formatCurrency(computedFinalPrice) : 'R0.00';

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
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-xl bg-purple-500/20 border border-purple-500/30 text-purple-300">
              <Zap size={18} />
            </div>
            <div>
              <h2 className="text-lg font-black text-white uppercase italic tracking-tight">
                {initialData ? 'Edit Pop-Up Extra' : 'Add Pop-Up Extra'}
              </h2>
              <p className="text-[11px] text-white/50">
                Pops up as a question right after a customer clicks "+ Add to Selection".
              </p>
            </div>
          </div>
          <button onClick={onCancel} className="p-2 hover:bg-white/10 rounded-full transition-colors text-white/60 hover:text-white cursor-pointer">
            <X size={18} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-5 overflow-y-auto flex-1">
          {error && (
            <div className="p-3 bg-red-500/15 border border-red-500/20 text-red-400 rounded-xl text-xs font-bold flex items-center gap-2">
              <TriangleAlert size={14} />
              <span>{error}</span>
            </div>
          )}

          {products.length > 0 && (
            <div>
              <label className="block text-[10px] font-black uppercase text-white/40 tracking-widest mb-1.5">
                Quick-Fill from Existing Dish (Optional)
              </label>
              <select
                defaultValue=""
                onChange={(e) => {
                  if (e.target.value) handleQuickPickProduct(e.target.value);
                }}
                className="w-full px-3.5 py-2.5 bg-white/5 border border-white/10 rounded-2xl text-xs text-white focus:outline-none focus:border-purple-500"
              >
                <option value="" className="bg-[#18181b]">-- Pick an existing dish to copy name, price &amp; photo --</option>
                {products.map(p => (
                  <option key={p.id} value={p.id} className="bg-[#18181b]">
                    {p.name} ({formatCurrency(p.originalPrice && p.originalPrice > 0 ? p.originalPrice : p.price)} orig / {formatCurrency(p.price)} menu)
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="sm:col-span-2">
              <label className="block text-[10px] font-black uppercase text-white/40 tracking-widest mb-1.5">
                Product Name
              </label>
              <input
                type="text"
                placeholder="e.g. 330ml Coke Can, Crispy Chips"
                value={productName}
                onChange={(e) => setProductName(e.target.value)}
                className="w-full px-4 py-3 bg-white/5 border border-white/10 rounded-2xl text-xs text-white placeholder-white/30 focus:outline-none focus:border-purple-500 font-bold"
                required
              />
            </div>

            <div>
              <label className="block text-[10px] font-black uppercase text-white/40 tracking-widest mb-1.5">
                Original Amount (R)
              </label>
              <input
                type="number"
                step="0.01"
                min="0"
                placeholder="e.g. 25.00"
                value={originalPrice}
                onChange={(e) => setOriginalPrice(e.target.value)}
                className="w-full px-4 py-3 bg-white/5 border border-white/10 rounded-2xl text-xs text-purple-300 font-mono font-bold placeholder-white/30 focus:outline-none focus:border-purple-500"
                required
              />
            </div>
          </div>

          <div className="bg-white/5 border border-white/10 rounded-2xl p-3.5 flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-0.5">
              <div className="text-[10px] font-black uppercase tracking-widest text-white/45">
                Auto Platform Extras Fee ({commissionPercentage}%)
              </div>
              <div className="text-xs text-white/75 font-mono">
                Original {formatCurrency(originalPriceValue)} + Fee {formatCurrency(commissionFeeAmount)}
              </div>
            </div>
            <div className="text-right">
              <div className="text-[9px] font-black uppercase tracking-widest text-emerald-400">
                Final Pop-Up Price
              </div>
              <div className="text-base font-black text-emerald-300 font-mono">
                {formatCurrency(computedFinalPrice)}
              </div>
            </div>
          </div>

          <div>
            <label className="block text-[10px] font-black uppercase text-white/40 tracking-widest mb-1.5">
              Pop-Up Product Image
            </label>
            <div
              onClick={() => fileInputRef.current?.click()}
              className="group relative h-36 bg-white/5 rounded-2xl overflow-hidden cursor-pointer border-2 border-dashed border-white/10 hover:border-purple-400 transition-all flex items-center justify-center"
            >
              {imageUrl ? (
                <>
                  <img src={imageUrl} alt="Pop-up extra preview" className="w-full h-full object-cover" referrerPolicy="no-referrer" />
                  <div className="absolute inset-0 bg-black/60 opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity gap-3">
                    <span className="text-xs font-bold text-white flex items-center gap-1.5">
                      <Upload size={14} /> Change Photo
                    </span>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setImageUrl('');
                      }}
                      className="px-2.5 py-1 bg-red-600 text-white rounded-lg text-[10px] font-black uppercase cursor-pointer"
                    >
                      Remove
                    </button>
                  </div>
                </>
              ) : isCompressing ? (
                <Loader2 className="animate-spin text-purple-400" size={24} />
              ) : (
                <div className="flex flex-col items-center gap-1.5 text-white/40">
                  <ImagePlus size={26} />
                  <span className="text-[10px] font-black uppercase tracking-widest">Upload Pop-Up Product Photo</span>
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

          <label className="flex items-center gap-2.5 p-3.5 bg-red-500/10 border border-red-500/20 rounded-2xl cursor-pointer hover:bg-red-500/15 transition-colors">
            <input
              type="checkbox"
              checked={isAdultOnly}
              onChange={(e) => setIsAdultOnly(e.target.checked)}
              className="rounded accent-red-500 w-4 h-4 cursor-pointer"
            />
            <div>
              <span className="text-xs font-black text-red-400 uppercase tracking-tight">+18 Adult / Alcohol Item</span>
              <p className="text-[10px] text-white/50">Hide this pop-up extra when parental controls are locked.</p>
            </div>
          </label>

          <div className="space-y-3">
            <label className="block text-[10px] font-black uppercase text-white/40 tracking-widest">
              Trigger Scope
            </label>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setApplyScope('all')}
                className={cn(
                  "px-3 py-2.5 rounded-xl text-xs font-bold border transition-all cursor-pointer",
                  applyScope === 'all'
                    ? "bg-purple-600/25 border-purple-400 text-purple-200"
                    : "bg-white/5 border-white/10 text-white/60 hover:text-white"
                )}
              >
                All Menu Items
              </button>
              <button
                type="button"
                onClick={() => setApplyScope('selected')}
                className={cn(
                  "px-3 py-2.5 rounded-xl text-xs font-bold border transition-all cursor-pointer",
                  applyScope === 'selected'
                    ? "bg-purple-600/25 border-purple-400 text-purple-200"
                    : "bg-white/5 border-white/10 text-white/60 hover:text-white"
                )}
              >
                Specific Menu Items
              </button>
            </div>

            {applyScope === 'selected' && (
              <MenuItemSelector
                products={products}
                selectedProductIds={appliesToProductIds}
                onChange={setAppliesToProductIds}
              />
            )}
          </div>

          <div className="p-4 rounded-2xl bg-purple-500/10 border border-purple-500/25 space-y-1">
            <span className="text-[10px] font-black uppercase tracking-wider text-purple-300 block">
              Customer Pop-Up Preview
            </span>
            <p className="text-sm font-bold text-white">
              &ldquo;Would you like to add {productName.trim() || '(product)'} for {previewPrice}?&rdquo;
            </p>
          </div>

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
              disabled={saving || isCompressing}
              className="px-6 py-2.5 bg-purple-600 hover:bg-purple-500 disabled:opacity-50 text-white rounded-2xl text-xs font-black uppercase tracking-wider shadow-lg cursor-pointer"
            >
              {saving ? 'Saving...' : (initialData ? 'Update Pop-Up Extra' : 'Save Pop-Up Extra')}
            </button>
          </div>
        </form>
      </motion.div>
    </motion.div>
  );
}

