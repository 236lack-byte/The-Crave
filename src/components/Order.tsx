import React, { useState, useEffect, useMemo, memo, useRef } from 'react';
import { useAuth, handleFirestoreError, OperationType, isSystemOwnerEmail } from '../firebase';
import { db } from '../firebase';
import { collection, addDoc, setDoc, serverTimestamp, query, orderBy, onSnapshot, doc, updateDoc, runTransaction, where, getDoc, getDocs, arrayUnion } from 'firebase/firestore';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { FOOD_PRODUCTS } from '../constants';
import { formatCurrency, isRestaurantOpen, getRestaurantOperatingStatus, cn, getDistance, getSaleInfo, formatRestaurantRating, getMenuPageAvailability, isProductOutOfStock, getExtraPricingWithTenPercentFee, getEffectiveCommissionPercentage, getNormalizedProductPricing } from '../lib/utils';
import { ShoppingCart, Check, CreditCard, Banknote, Loader2, AlertCircle, Landmark, LogIn, UserPlus, UserCheck, ChevronDown, ChevronUp, Package, Lock, ArrowRight, ShieldCheck, Utensils, ArrowLeft, Plus, Minus, Trash2, Store, ShoppingBag, StoreIcon, Search, Coins, Sparkles, Wallet, X, Info, Star, MapPin, Sliders, ArrowDown, ArrowUp, Navigation, Compass, RefreshCw, CheckCircle2, Tag, Flame, Calendar, Clock, Zap, Heart, Bell, Globe, CloudRain, Car, TriangleAlert, Ban, HelpCircle } from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { FoodProduct, BusinessSettings, Restaurant, RestaurantMenu, CartItem, CuisineOption, type Order as IOrder, MenuAddOnGroup, MenuExtraGroup, MenuPopUpExtra } from '../types';
import { sendOrderReceipt } from '../services/emailService';
import { usePaystackPayment } from 'react-paystack';
import { useCart } from '../context/CartContext';
import { useParentalControl, isProductAdultOnly } from '../context/ParentalControlContext';
import CustomerOnboardingTutorial from './CustomerOnboardingTutorial';
import { authFetch } from '../utils/apiClient';
import { appToast } from '../context/DialogContext';
import { 
  getMapTileConfig, 
  DEFAULT_OPERATIONAL_LOCATION, 
  getCurrentDeviceLocation,
  getCachedReverseGeocode,
  getAreaNameFromCoords,
  reverseGeocodeFast,
  searchSouthAfricanPlaces,
  isNativeWebView,
  isValidCoordinates,
  type StructuredAddressDetails,
  type PlaceSearchResult
} from '../utils/mapConfig';
import { determineWelcomeCredits } from '../utils/fingerprint';
import { warmMenuImages } from '../utils/imageCache';
import { getEffectiveVisibilityCommission, getServiceFeeForRestaurant, isIndependentWithInHouseDrivers, hasOnlyInHouseBicycleDrivers } from '../utils/restaurantUtils';
import { getEmergencyCopy } from '../utils/emergency';
import {
  calculateRestaurantPaystackFeeShare,
  calculateDriverTipShare,
  calculatePlatformTipFee,
  calculateOrderDeliveryEarningsFromPricing,
  calculateProgressiveDistanceExtraFee,
  calculateInHousePlatformDeliveryFee,
  calculateNetInHouseDeliveryPayout
} from '../lib/payouts';
import { MapContainer, TileLayer, Marker, useMap, useMapEvents } from 'react-leaflet';
import { SignedStoreMarkers } from './StoreMapMarkers';
import { VisaLogo, MastercardLogo, PaystackLogo, PciDssBadge } from './PaymentLogos';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';

// Fix for default marker icons in Leaflet when used with build tools
delete (L.Icon.Default.prototype as any)._getIconUrl;
L.Icon.Default.mergeOptions({
  iconRetinaUrl: 'https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon-2x.png',
  iconUrl: 'https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon.png',
  shadowUrl: 'https://unpkg.com/leaflet@1.9.4/dist/images/marker-shadow.png',
});

const MINIMUM_ORDER_SUBTOTAL = 16;

function RecenterOrderMap({ lat, lng }: { lat: number; lng: number }) {
  const map = useMap();
  useEffect(() => {
    if (typeof lat === 'number' && typeof lng === 'number' && !isNaN(lat) && !isNaN(lng) && lat !== 0 && lng !== 0) {
      map.setView([lat, lng], Math.max(map.getZoom(), 16), { animate: true });
      setTimeout(() => map.invalidateSize(), 100);
    }
  }, [lat, lng, map]);
  return null;
}

function OrderMapClickHandler({ onSelectLocation }: { onSelectLocation: (lat: number, lng: number) => void }) {
  const map = useMapEvents({
    click(e) {
      onSelectLocation(e.latlng.lat, e.latlng.lng);
    },
  });

  useEffect(() => {
    setTimeout(() => map.invalidateSize(), 150);
  }, [map]);

  return null;
}

const DEFAULT_CUISINES: CuisineOption[] = [
  { id: 'burgers', name: 'Burgers & Grills', emoji: '🍔', keywords: ['burger', 'grill', 'ribs', 'steak', 'meat', 'bbq', 'chicken', 'flame', 't-bone', 'beef', 'patty'] },
  { id: 'pizza', name: 'Pizza & Pasta', emoji: '🍕', keywords: ['pizza', 'pasta', 'italian', 'flatbread', 'cheese', 'mozzarella', 'macaroni'] },
  { id: 'traditional', name: 'Local & Grill', emoji: '🍛', keywords: ['traditional', 'local', 'african', 'shisanyama', 'mogodu', 'stew', 'pap', 'curry', 'chakalaka', 'worst', 'wors'] },
  { id: 'snacks', name: 'Desserts & Sides', emoji: '🍰', keywords: ['snack', 'wings', 'dessert', 'sweet', 'fry', 'chips', 'waffle', 'ice cream', 'cake', 'side', 'extra', 'sauce', 'onion', 'appetizer', 'starter'] },
  { id: 'drinks', name: 'Chilled Drinks', emoji: '🥤', keywords: ['drink', 'beverage', 'soda', 'milkshake', 'juice', 'beer', 'coke', 'fanta', 'water', 'appletiser', 'sprite', 'creme soda'] }
];

async function notifyRestaurantOfNewOrder(orderId: string, firebaseUser: any) {
  const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const idToken = firebaseUser
        ? await firebaseUser.getIdToken(attempt > 0).catch(() => '')
        : '';
      if (!idToken) {
        console.warn('[Order Push] Missing Firebase ID token on attempt', attempt + 1);
        if (attempt < 2) {
          await sleep(400);
          continue;
        }
        return false;
      }

      const response = await fetch('/api/notify-restaurant-new-order', {
        method: 'POST',
        keepalive: true,
        headers: {
          'Content-Type': 'application/json',
          'X-Firebase-Auth': idToken,
        },
        body: JSON.stringify({ orderId, firebaseIdToken: idToken }),
      });

      if (response.status === 401 && attempt < 2) {
        console.warn('[Order Push] Auth token expired/rejected (401), refreshing token and retrying...');
        await sleep(300);
        continue;
      }

      const rawText = await response.text().catch(() => '');
      let result: any = {};
      try {
        result = rawText ? JSON.parse(rawText) : {};
      } catch {
        result = { rawBody: rawText.slice(0, 200) };
      }

      if (result?.noTokensRegistered) {
        console.warn('[Order Push] Restaurant has no registered Expo push token yet:', JSON.stringify(result));
        return false;
      }
      if (result?.fcmCredentialsMissing) {
        console.warn('[Order Push] Expo FCM V1 server key not configured in expo.dev for Android push; real-time portal & email alerts remain active.');
        return false;
      }
      if (response.status >= 500 && attempt < 2) {
        console.warn(`[Order Push] Server returned ${response.status}; retrying attempt ${attempt + 2}/3...`);
        await sleep(attempt === 0 ? 500 : 1200);
        continue;
      }
      if (!response.ok || !result.success) {
        console.warn('[Order Push] Restaurant push notification notice:', response.status, JSON.stringify(result));
        return false;
      }
      console.log('[Order Push] Restaurant notification accepted by Expo:', result.acceptedCount);
      return true;
    } catch (error) {
      if (attempt < 2) {
        await sleep(attempt === 0 ? 500 : 1200);
        continue;
      }
      console.warn('[Order Push] Could not request restaurant notification:', error);
      return false;
    }
  }
  return false;
}

function ProductPriceBadge({ product, size = 'sm' }: { product: FoodProduct; size?: 'sm' | 'lg' }) {
  const saleInfo = getSaleInfo(product);
  if (!saleInfo.isOnSale) {
    return (
      <span className={cn(
        "text-primary font-black font-mono tabular-nums shrink-0",
        size === 'lg' ? "text-lg" : "text-sm"
      )}>
        {formatCurrency(product.price)}
      </span>
    );
  }

  return (
    <div className="text-right shrink-0">
      <div className="flex items-center gap-1.5 justify-end">
        <span className={cn(
          "line-through text-white/40 font-mono tabular-nums",
          size === 'lg' ? "text-sm" : "text-[11px]"
        )}>
          {formatCurrency(saleInfo.originalPrice)}
        </span>
        <span className={cn(
          "text-amber-400 font-black font-mono tabular-nums",
          size === 'lg' ? "text-xl" : "text-sm"
        )}>
          {formatCurrency(saleInfo.effectivePrice)}
        </span>
      </div>
      <div className="text-[9px] font-extrabold text-emerald-400 uppercase tracking-tight tabular-nums">
        Save {formatCurrency(saleInfo.savings)}
      </div>
    </div>
  );
}

function ProductSaleBanner({ product }: { product: FoodProduct }) {
  const saleInfo = getSaleInfo(product);
  if (!saleInfo.isOnSale) return null;

  return (
    <div className="mt-2 mb-1 flex flex-wrap items-center gap-2">
      <span className="text-[9px] font-black uppercase text-amber-300 bg-amber-500/20 border border-amber-500/30 px-2 py-0.5 rounded-md flex items-center gap-1 shadow-sm">
        <Flame size={10} className="text-amber-400 animate-pulse" />
        SALE • Save {formatCurrency(saleInfo.savings)}
      </span>
      <span className="text-[9px] font-bold text-amber-200/90 bg-stone-900/80 px-2 py-0.5 rounded-md border border-white/10 font-mono">
        ⏰ {saleInfo.timeRemainingText}
      </span>
    </div>
  );
}

const CACHED_RESTAURANTS_KEY = 'crave_cached_restaurants_v1';
const CACHED_PRODUCTS_KEY = 'crave_cached_products_v1';
const CACHED_SETTINGS_KEY = 'crave_cached_business_settings_v1';
const RESTAURANTS_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const PRODUCTS_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const PENDING_PAYSTACK_DRAFT_STORAGE_KEY = 'crave_pending_paystack_checkout_v1';
const PENDING_PAYSTACK_DRAFT_TTL_MS = 2 * 60 * 60 * 1000;
const DISMISSED_LATE_WAIT_REFS_KEY = 'crave_dismissed_late_wait_refs_v1';

interface PendingPaystackDraft {
  reference: string;
  attemptedReferences: string[];
  checkedUnpaidRefs?: string[];
  customerId: string;
  customerEmail: string;
  restaurantId: string;
  restaurantName: string;
  cartSnapshot: CartItem[];
  totalAmountValue: number;
  deliveryFeeValue: number;
  serviceFeeValue: number;
  smallOrderFeeValue: number;
  tipAmountValue: number;
  osmDistanceValue: number | null;
  isPickupValue: boolean;
  isGlobalCollectionValue: boolean;
  specialInstructionsValue: string;
  deliveryLocationValue: { lat: number; lng: number; address: string; postalCode?: string } | null;
  isBatchActiveValue: boolean;
  isBatchDiscountEligibleValue: boolean;
  candidateOrderValue: { id?: string; batchId?: string | null; customerId?: string; customerName?: string } | null;
  plannedRefundDebtRepaid: number;
  plannedCodDebtRepaid: number;
  createdAtMs: number;
  watchExpiresAtMs?: number;
  isTestAccountOrRestaurant?: boolean;
  preparedOrderData?: any;
  confirmedVerifyData?: any;
}

function loadDismissedLateWaitRefs(): string[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = localStorage.getItem(DISMISSED_LATE_WAIT_REFS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

function persistDismissedLateWaitRef(ref: string) {
  if (typeof window === 'undefined' || !ref) return;
  try {
    const existing = loadDismissedLateWaitRefs();
    const updated = Array.from(new Set([ref, ...existing])).slice(0, 30);
    localStorage.setItem(DISMISSED_LATE_WAIT_REFS_KEY, JSON.stringify(updated));
  } catch {
    // Ignore storage quota errors
  }
}

function stripUndefinedDeep<T>(value: T): T {
  if (value === null || value === undefined) return value;
  if (Array.isArray(value)) {
    return value
      .filter((item) => item !== undefined)
      .map((item) => stripUndefinedDeep(item)) as unknown as T;
  }
  if (typeof value === 'object') {
    if (value instanceof Date) return value;
    const out: Record<string, any> = {};
    for (const [k, v] of Object.entries(value as Record<string, any>)) {
      if (v !== undefined) {
        out[k] = stripUndefinedDeep(v);
      }
    }
    return out as T;
  }
  return value;
}

function loadPendingPaystackDraft(): PendingPaystackDraft | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem(PENDING_PAYSTACK_DRAFT_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PendingPaystackDraft;
    if (!parsed || !parsed.reference) return null;
    if (typeof parsed.createdAtMs === 'number' && Date.now() - parsed.createdAtMs > PENDING_PAYSTACK_DRAFT_TTL_MS) {
      localStorage.removeItem(PENDING_PAYSTACK_DRAFT_STORAGE_KEY);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function savePendingPaystackDraft(draft: PendingPaystackDraft) {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(PENDING_PAYSTACK_DRAFT_STORAGE_KEY, JSON.stringify(stripUndefinedDeep(draft)));
  } catch {
    // Ignore storage quota errors
  }
}

function clearPendingPaystackDraft() {
  if (typeof window === 'undefined') return;
  try {
    localStorage.removeItem(PENDING_PAYSTACK_DRAFT_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
}

function loadCachedRestaurants(): Restaurant[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = localStorage.getItem(CACHED_RESTAURANTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!parsed || !Array.isArray(parsed.items)) return [];
    if (typeof parsed.cachedAt === 'number' && Date.now() - parsed.cachedAt > RESTAURANTS_CACHE_TTL_MS) {
      return [];
    }
    return parsed.items as Restaurant[];
  } catch {
    return [];
  }
}

function saveCachedRestaurants(items: Restaurant[]) {
  if (typeof window === 'undefined' || !Array.isArray(items)) return;
  try {
    const fullPayload = JSON.stringify({ cachedAt: Date.now(), items });
    if (fullPayload.length <= 2_500_000) {
      localStorage.setItem(CACHED_RESTAURANTS_KEY, fullPayload);
      return;
    }
  } catch {
    // Fall through to compact payload below
  }
  try {
    const compactItems = items.map((r) => {
      const copy: any = { ...r };
      if (typeof copy.imageUrl === 'string' && copy.imageUrl.startsWith('data:') && copy.imageUrl.length > 40_000) {
        delete copy.imageUrl;
      }
      return copy;
    });
    localStorage.setItem(CACHED_RESTAURANTS_KEY, JSON.stringify({ cachedAt: Date.now(), items: compactItems }));
  } catch {
    // Ignore storage quota errors cleanly
  }
}

function loadCachedProducts(): FoodProduct[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = localStorage.getItem(CACHED_PRODUCTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!parsed || !Array.isArray(parsed.items)) return [];
    if (typeof parsed.cachedAt === 'number' && Date.now() - parsed.cachedAt > PRODUCTS_CACHE_TTL_MS) {
      return [];
    }
    return parsed.items as FoodProduct[];
  } catch {
    return [];
  }
}

function saveCachedProducts(items: FoodProduct[]) {
  if (typeof window === 'undefined' || !Array.isArray(items)) return;
  try {
    const fullPayload = JSON.stringify({ cachedAt: Date.now(), items });
    if (fullPayload.length <= 2_500_000) {
      localStorage.setItem(CACHED_PRODUCTS_KEY, fullPayload);
      return;
    }
  } catch {
    // Fall through to compact payload below
  }
  try {
    const compactItems = items.map((p) => {
      const copy: any = { ...p };
      if (typeof copy.imageUrl === 'string' && copy.imageUrl.startsWith('data:') && copy.imageUrl.length > 150_000) {
        delete copy.imageUrl;
      }
      return copy;
    });
    localStorage.setItem(CACHED_PRODUCTS_KEY, JSON.stringify({ cachedAt: Date.now(), items: compactItems }));
  } catch {
    // Ignore storage quota errors cleanly
  }
}

function sortProductsByOrder(items: FoodProduct[]): FoodProduct[] {
  return [...items].sort((a, b) => ((a.order ?? 0) - (b.order ?? 0)));
}

function loadCachedBusinessSettings(): BusinessSettings | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem(CACHED_SETTINGS_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return (parsed && typeof parsed === 'object') ? (parsed as BusinessSettings) : null;
  } catch {
    return null;
  }
}

function saveCachedBusinessSettings(settingsData: BusinessSettings) {
  if (typeof window === 'undefined' || !settingsData) return;
  try {
    localStorage.setItem(CACHED_SETTINGS_KEY, JSON.stringify(settingsData));
  } catch {
    // Ignore storage quota errors
  }
}

export default function Order() {
  const { user, profile, loading: authLoading } = useAuth();
  const { cart, addToCart, removeFromCart, updateQuantity, replaceCart, clearCart, cartTotal } = useCart();
  const { isAdultLocked } = useParentalControl();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const productIdParam = searchParams.get('productId');
  const restaurantIdParam = searchParams.get('restaurantId');
  const menuIdParam = searchParams.get('menuId');
  
  const [view, setView] = useState<'restaurants' | 'menu' | 'cart'>(
    searchParams.get('restaurantId') ? 'menu' : 'restaurants'
  );

  const [initialCachedRestaurants] = useState<Restaurant[]>(() => loadCachedRestaurants());
  const [initialCachedProducts] = useState<FoodProduct[]>(() => loadCachedProducts());
  const [products, setProducts] = useState<FoodProduct[]>(initialCachedProducts);
  const [restaurants, setRestaurants] = useState<Restaurant[]>(initialCachedRestaurants);
  const [adImages, setAdImages] = useState<any[]>([]);
  const [selectedRestaurant, setSelectedRestaurant] = useState<Restaurant | null>(null);
  const [selectedMenuId, setSelectedMenuId] = useState<string | null>(menuIdParam || null);
  const [menuSortOption, setMenuSortOption] = useState<'price_asc' | 'price_desc' | 'featured' | 'deals_first'>('price_asc');
  const [menuVisitNonce, setMenuVisitNonce] = useState(1);
  const [tutorialReplayNonce, setTutorialReplayNonce] = useState(0);
  const [dismissedEntryDelayKeys, setDismissedEntryDelayKeys] = useState<Record<string, boolean>>({});
  const [, setScheduleTick] = useState(0);

  useEffect(() => {
    const timer = setInterval(() => {
      setScheduleTick(t => t + 1);
    }, 30000);
    return () => clearInterval(timer);
  }, []);

  const openRestaurantMenu = (rest: Restaurant, targetMenuId: string | null = null) => {
    setSelectedRestaurant(rest);
    setSelectedMenuId(targetMenuId ?? null);
    setMenuSortOption('price_asc');
    setMenuVisitNonce((n) => n + 1);
    setView('menu');
  };
  const [settings, setSettings] = useState<BusinessSettings | null>(() => loadCachedBusinessSettings());
  const [paymentMethod, setPaymentMethod] = useState<'online' | 'cod'>('online');
  const [paymentErrorNotice, setPaymentErrorNotice] = useState<string | null>(null);
  const [paymentStatusMessage, setPaymentStatusMessage] = useState<string | null>(null);
  const [pendingRecoveryRef, setPendingRecoveryRef] = useState<string | null>(() => loadPendingPaystackDraft()?.reference || null);
  const [activeLateWatchRef, setActiveLateWatchRef] = useState<string | null>(null);
  const [latePaymentWaitModal, setLatePaymentWaitModal] = useState<{
    reference: string;
    restaurantName: string;
    totalAmount: number;
    expiresAtMs: number;
  } | null>(null);
  const [lateWatchSecondsLeft, setLateWatchSecondsLeft] = useState<number>(60);
  const dismissedLateWaitRefsRef = useRef<Set<string>>(new Set(loadDismissedLateWaitRefs()));
  const paystackOpenedAtRef = useRef<{ reference: string; openedAtMs: number } | null>(null);
  const recoveryCheckedOnMountRef = useRef<string | null>(null);
  const fulfillingRefSet = useRef<Set<string>>(new Set());
  const [loading, setLoading] = useState(false);
  const [initialLoading, setInitialLoading] = useState<boolean>(true);
  const [hasLoadedRestaurants, setHasLoadedRestaurants] = useState<boolean>(() => initialCachedRestaurants.length > 0);
  const [hasLiveProductsLoaded, setHasLiveProductsLoaded] = useState<boolean>(false);
  const [loadedSelectedRestaurantKeys, setLoadedSelectedRestaurantKeys] = useState<Record<string, boolean>>({});
  const [isSlowRestaurantLoad, setIsSlowRestaurantLoad] = useState(false);
  const [restaurantRetryNonce, setRestaurantRetryNonce] = useState(0);
  const [activeTab, setActiveTab] = useState<'dishes' | 'restaurants'>('restaurants');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCuisine, setSelectedCuisine] = useState('all');
  const [currentAdIndex, setCurrentAdIndex] = useState(0);
  const [osmDistance, setOsmDistance] = useState<number | null>(null);
  const [isCalculatingFee, setIsCalculatingFee] = useState(false);
  const [isMobileCartExpanded, setIsMobileCartExpanded] = useState(false);
  const [specialInstructions, setSpecialInstructions] = useState('');
  const [fulfillmentChoice, setFulfillmentChoice] = useState<'delivery' | 'pickup' | null>(null);
  const [pickupDeliveryValidationError, setPickupDeliveryValidationError] = useState<string | null>(null);
  const [tipAmount, setTipAmount] = useState<number>(0);
  const [customTipInput, setCustomTipInput] = useState<string>('');
  const [isCustomTip, setIsCustomTip] = useState<boolean>(false);
  const [postOrderModal, setPostOrderModal] = useState<{ id: string; restaurantName: string; text: string } | null>(null);
  const [isSavingPostOrderNotes, setIsSavingPostOrderNotes] = useState(false);

  // Lock Screen Push Notification Popup state for promotional ad banners
  const [activeAdNotificationIndex, setActiveAdNotificationIndex] = useState<number>(0);
  const [isAdNotificationOpen, setIsAdNotificationOpen] = useState<boolean>(true);
  const [hasDismissedAdNotification, setHasDismissedAdNotification] = useState<boolean>(false);

  // Permanently dismissed ad notification IDs state (persisted locally & synced to profile)
  // Note: Only the push notification popup closes permanently; the ad banner itself does NOT disappear and appears until expiration
  const [dismissedNotificationAdIds, setDismissedNotificationAdIds] = useState<string[]>(() => {
    if (typeof window !== 'undefined') {
      try {
        const savedNew = localStorage.getItem('dismissed_ad_notification_ids');
        if (savedNew) return JSON.parse(savedNew);
        const savedOld = localStorage.getItem('dismissed_ad_banner_ids');
        return savedOld ? JSON.parse(savedOld) : [];
      } catch {
        return [];
      }
    }
    return [];
  });

  useEffect(() => {
    const profileDismissed = (profile as any)?.dismissedAdNotificationIds || (profile as any)?.dismissedAdBannerIds;
    if (profileDismissed && Array.isArray(profileDismissed)) {
      setDismissedNotificationAdIds(prev => {
        const merged = Array.from(new Set([...prev, ...profileDismissed]));
        return merged.length === prev.length ? prev : merged;
      });
    }
  }, [(profile as any)?.dismissedAdNotificationIds, (profile as any)?.dismissedAdBannerIds]);

  const handleDismissNotification = (adId?: string) => {
    setIsAdNotificationOpen(false);

    if (!adId) {
      setHasDismissedAdNotification(true);
      return;
    }

    setDismissedNotificationAdIds(prev => {
      const updated = Array.from(new Set([...prev, adId]));
      if (typeof window !== 'undefined') {
        try {
          localStorage.setItem('dismissed_ad_notification_ids', JSON.stringify(updated));
        } catch (e) {
          console.warn('Error saving dismissed_ad_notification_ids:', e);
        }
      }
      return updated;
    });

    if (user?.uid) {
      try {
        const userRef = doc(db, 'users', user.uid);
        updateDoc(userRef, {
          dismissedAdNotificationIds: arrayUnion(adId)
        }).catch(err => console.warn('Error syncing dismissedAdNotificationIds to user document:', err));
      } catch (err) {}
    }
  };

  // Active Delivery Location State (supports temporary current GPS location or profile location)
  const [effectiveDeliveryLocation, setEffectiveDeliveryLocation] = useState<{
    address: string;
    lat: number;
    lng: number;
    isTemporary?: boolean;
    isAutoFallback?: boolean;
    structured?: StructuredAddressDetails;
    origin?: 'gps' | 'map';
  } | null>(() => {
    if (typeof window !== 'undefined') {
      const choice = sessionStorage.getItem('crave_location_choice');
      const savedTemp = sessionStorage.getItem('crave_active_temp_location');
      if (savedTemp) {
        try {
          const parsed = JSON.parse(savedTemp);
          if (parsed && isValidCoordinates(parsed.lat, parsed.lng)) {
            return parsed;
          }
        } catch (e) {}
      }
      if (choice !== 'profile') {
        const cachedGpsRaw = sessionStorage.getItem('crave_last_gps_location');
        if (cachedGpsRaw) {
          try {
            const parsedGps = JSON.parse(cachedGpsRaw);
            if (
              parsedGps &&
              isValidCoordinates(parsedGps.lat, parsedGps.lng) &&
              typeof parsedGps.timestamp === 'number' &&
              Date.now() - parsedGps.timestamp < 15 * 60 * 1000
            ) {
              return {
                address: parsedGps.address || getAreaNameFromCoords(parsedGps.lat, parsedGps.lng),
                lat: parsedGps.lat,
                lng: parsedGps.lng,
                structured: parsedGps.structured,
                origin: 'gps' as const,
                isTemporary: true,
              };
            }
          } catch (e) {}
        }
      }
    }
    return null;
  });

  const [showLocationModal, setShowLocationModal] = useState(false);
  const [showFullScreenMapModal, setShowFullScreenMapModal] = useState(false);
  const [activeLocationMode, setActiveLocationMode] = useState<'current' | 'profile' | 'map'>(() => {
    if (typeof window !== 'undefined') {
      const choice = sessionStorage.getItem('crave_location_choice');
      if (choice === 'profile') return 'profile';
      const savedTemp = sessionStorage.getItem('crave_active_temp_location');
      if (savedTemp) {
        try {
          const parsed = JSON.parse(savedTemp);
          if (parsed?.origin === 'map') return 'map';
        } catch {}
      }
    }
    return 'current';
  });

  // Pin state for the closable full-screen Google Maps confirmation
  const [fullScreenPin, setFullScreenPin] = useState<{ lat: number; lng: number; address: string }>(() => {
    return {
      lat: DEFAULT_OPERATIONAL_LOCATION.lat,
      lng: DEFAULT_OPERATIONAL_LOCATION.lng,
      address: DEFAULT_OPERATIONAL_LOCATION.address || 'Selected Map Location',
    };
  });
  const [isGeocodingFullScreenPin, setIsGeocodingFullScreenPin] = useState(false);
  const [fullScreenMapSearch, setFullScreenMapSearch] = useState('');
  const [fullScreenSearchResults, setFullScreenSearchResults] = useState<PlaceSearchResult[]>([]);
  const [isSearchingFullScreenMap, setIsSearchingFullScreenMap] = useState(false);

  const openFullScreenMap = () => {
    const activeLat = effectiveDeliveryLocation?.lat ?? detectedGpsLocation?.lat ?? profile?.location?.lat ?? DEFAULT_OPERATIONAL_LOCATION.lat;
    const activeLng = effectiveDeliveryLocation?.lng ?? detectedGpsLocation?.lng ?? profile?.location?.lng ?? DEFAULT_OPERATIONAL_LOCATION.lng;
    const activeAddress = effectiveDeliveryLocation?.address ?? detectedGpsLocation?.address ?? profile?.location?.address ?? 'Selected Pin Location';
    setFullScreenPin({ lat: activeLat, lng: activeLng, address: activeAddress });
    setFullScreenMapSearch('');
    setFullScreenSearchResults([]);
    setShowFullScreenMapModal(true);
    setShowLocationModal(false);
  };

  const handleFullScreenPinChange = async (lat: number, lng: number, preferredAddress?: string) => {
    setGpsDetectionError('');
    const cleanPreferred = preferredAddress?.trim();
    if (cleanPreferred) {
      setFullScreenPin({ lat, lng, address: cleanPreferred });
      setIsGeocodingFullScreenPin(false);
      return;
    }
    setFullScreenPin(prev => ({ ...prev, lat, lng }));
    setIsGeocodingFullScreenPin(true);
    try {
      const geo = await reverseGeocodeFast(lat, lng, 4500);
      setFullScreenPin(prev => ({
        lat,
        lng,
        address: geo.address || prev.address || `Lat ${lat.toFixed(5)}, Lng ${lng.toFixed(5)}`,
      }));
    } catch (err) {
      console.error('Geocoding failed on map pin:', err);
      setFullScreenPin(prev => ({
        ...prev,
        address: prev.address || `Lat ${lat.toFixed(5)}, Lng ${lng.toFixed(5)}`,
      }));
    } finally {
      setIsGeocodingFullScreenPin(false);
    }
  };

  const [detectedGpsLocation, setDetectedGpsLocation] = useState<{ address: string; lat: number; lng: number; structured?: StructuredAddressDetails; origin?: 'gps' | 'map' } | null>(() => {
    if (typeof window !== 'undefined') {
      const cachedGpsRaw = sessionStorage.getItem('crave_last_gps_location');
      if (cachedGpsRaw) {
        try {
          const parsed = JSON.parse(cachedGpsRaw);
          if (
            parsed &&
            isValidCoordinates(parsed.lat, parsed.lng) &&
            typeof parsed.timestamp === 'number' &&
            Date.now() - parsed.timestamp < 15 * 60 * 1000
          ) {
            return {
              address: parsed.address || getAreaNameFromCoords(parsed.lat, parsed.lng),
              lat: parsed.lat,
              lng: parsed.lng,
              structured: parsed.structured,
              origin: 'gps' as const,
            };
          }
        } catch {}
      }
      const savedTempRaw = sessionStorage.getItem('crave_active_temp_location');
      if (savedTempRaw) {
        try {
          const parsed = JSON.parse(savedTempRaw);
          if (parsed && isValidCoordinates(parsed.lat, parsed.lng) && parsed.origin === 'gps') {
            return {
              address: parsed.address || getAreaNameFromCoords(parsed.lat, parsed.lng),
              lat: parsed.lat,
              lng: parsed.lng,
              structured: parsed.structured,
              origin: 'gps' as const,
            };
          }
        } catch {}
      }
    }
    return null;
  });
  const [gpsDetectionError, setGpsDetectionError] = useState('');
  const gpsRequestIdRef = useRef(0);
  const externalLocationUpdateIdRef = useRef(0);
  const pinLocationRequestIdRef = useRef(0);
  const hasAutoTriggeredLocationRef = useRef(false);
  const [isAnalyzingLocation, setIsAnalyzingLocation] = useState(false);
  const [, setLocationDistanceKm] = useState<number | null>(null);
  const [isUsingFallbackLocation, setIsUsingFallbackLocation] = useState<boolean>(false);
  const [manualAddressSearch, setManualAddressSearch] = useState('');
  const [isSearchingAddress, setIsSearchingAddress] = useState(false);
  const [addressSearchResults, setAddressSearchResults] = useState<PlaceSearchResult[]>([]);

  // Delivery Eligibility & Auth Verification Modals for promotional links & QR code visitors
  const [authRequiredModal, setAuthRequiredModal] = useState<{ show: boolean; restaurantName?: string; restaurantId?: string } | null>(null);
  const [outOfRangeModal, setOutOfRangeModal] = useState<{ show: boolean; restaurantName?: string; distanceKm?: number; maxRadiusKm?: number } | null>(null);

  // Place the customer's saved profile location and show restaurants nearby
  const handleUseProfileLocation = () => {
    if (!user) {
      navigate(`/login?redirect=${encodeURIComponent('/order')}`);
      return;
    }

    if (profile?.location?.address && profile?.location?.lat && profile?.location?.lng) {
      const profLoc = {
        address: profile.location.address,
        lat: profile.location.lat,
        lng: profile.location.lng,
        isTemporary: false
      };
      setEffectiveDeliveryLocation(profLoc);
      setIsUsingFallbackLocation(false);
      setGpsDetectionError('');

      sessionStorage.removeItem('crave_active_temp_location');
      sessionStorage.setItem('crave_location_choice', 'profile');
      sessionStorage.setItem('crave_location_choice_made', 'true');
      setActiveLocationMode('profile');
      setShowLocationModal(false);
      setShowFullScreenMapModal(false);
    } else {
      navigate('/profile');
    }
  };

  // Customer Profile Creation Modal before payment
  const [showProfileRequiredModal, setShowProfileRequiredModal] = useState<boolean>(false);
  const [profileForm, setProfileForm] = useState<{
    firstName: string;
    lastName: string;
    phone: string;
    address: string;
    lat: number;
    lng: number;
  }>({
    firstName: '',
    lastName: '',
    phone: '',
    address: '',
    lat: 0,
    lng: 0
  });
  const [isSavingProfileBeforePayment, setIsSavingProfileBeforePayment] = useState<boolean>(false);

  // Sync profile form values whenever profile or user updates
  useEffect(() => {
    if (profile || user) {
      setProfileForm(prev => ({
        ...prev,
        firstName: profile?.firstName || user?.displayName?.split(' ')[0] || prev.firstName,
        lastName: profile?.lastName || user?.displayName?.split(' ').slice(1).join(' ') || prev.lastName,
        phone: profile?.phone || prev.phone,
        address: profile?.location?.address || effectiveDeliveryLocation?.address || prev.address,
        lat: profile?.location?.lat || effectiveDeliveryLocation?.lat || prev.lat,
        lng: profile?.location?.lng || effectiveDeliveryLocation?.lng || prev.lng
      }));
    }
  }, [profile, user, effectiveDeliveryLocation?.address]);

  // Reset Location function: clears cached temporary location and re-scans GPS
  const handleResetLocation = () => {
    sessionStorage.removeItem('crave_active_temp_location');
    sessionStorage.removeItem('crave_location_choice');
    sessionStorage.removeItem('crave_location_choice_made');
    sessionStorage.removeItem('crave_locked_street_anchor');
    setEffectiveDeliveryLocation(null);
    setDetectedGpsLocation(null);
    setIsUsingFallbackLocation(false);
    setActiveLocationMode('current');
    redetectGpsLocation(false);
  };

  // Profile completeness check is computed below once pickup vs delivery mode is resolved.

  // Save profile before payment handler
  const handleSaveProfileAndProceed = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!profileForm.firstName.trim() || !profileForm.lastName.trim() || !profileForm.phone.trim()) {
      appToast("Please enter your First Name, Last Name, and Phone Number.");
      return;
    }

    if (!user) {
      navigate(`/login?redirect=${encodeURIComponent('/order')}`);
      return;
    }

    setIsSavingProfileBeforePayment(true);
    try {
      const activeAddr = profileForm.address.trim() || effectiveDeliveryLocation?.address || detectedGpsLocation?.address || '';
      const activeLat = profileForm.lat || effectiveDeliveryLocation?.lat || detectedGpsLocation?.lat || 0;
      const activeLng = profileForm.lng || effectiveDeliveryLocation?.lng || detectedGpsLocation?.lng || 0;

      const userRef = doc(db, 'users', user.uid);
      const updatedProfile = {
        firstName: profileForm.firstName.trim(),
        lastName: profileForm.lastName.trim(),
        phone: profileForm.phone.trim(),
        email: user.email || profile?.email || '',
        location: {
          address: activeAddr,
          lat: activeLat,
          lng: activeLng,
          postalCode: profile?.location?.postalCode || ''
        },
        updatedAt: new Date().toISOString()
      };

      await setDoc(userRef, updatedProfile, { merge: true });

      const newLoc = {
        address: activeAddr,
        lat: activeLat,
        lng: activeLng,
        isTemporary: false
      };
      setEffectiveDeliveryLocation(newLoc);
      sessionStorage.setItem('crave_active_temp_location', JSON.stringify(newLoc));

      setShowProfileRequiredModal(false);
    } catch (err) {
      console.error("Error saving customer profile before payment:", err);
      appToast("Failed to save profile. Please try again.");
    } finally {
      setIsSavingProfileBeforePayment(false);
    }
  };

  // Helper to verify if user is signed in & location is liable/eligible for delivery from target restaurant
  const verifyDeliveryEligibility = (targetRestaurant: Restaurant): { 
    canOrder: boolean; 
    reason?: 'unauthenticated' | 'no_location' | 'out_of_range'; 
    distanceKm?: number; 
    maxRadiusKm?: number;
    isGlobalCollection?: boolean;
  } => {
    // 1. Auth check
    if (!user) {
      return { canOrder: false, reason: 'unauthenticated' };
    }

    const maxRadius = targetRestaurant.visibilityPerimeter ?? 6;
    const isGlobal = maxRadius >= 99999;

    // 2. Active delivery location check
    const activeLoc = effectiveDeliveryLocation || profile?.location;
    if (!activeLoc || !activeLoc.lat || !activeLoc.lng) {
      if (isGlobal) {
        // Global restaurant allows viewing and ordering for in-store collection from anywhere in the world
        return { canOrder: true, isGlobalCollection: true, maxRadiusKm: maxRadius };
      }
      return { canOrder: false, reason: 'no_location' };
    }

    // 3. Distance check vs maximum visibilityPerimeter / delivery radius
    if (targetRestaurant.lat && targetRestaurant.lng) {
      const dist = getDistance(activeLoc.lat, activeLoc.lng, targetRestaurant.lat, targetRestaurant.lng);
      if (isGlobal) {
        // Global: open and order from anywhere in the world. If dist > 6, it is collection only
        return { 
          canOrder: true, 
          distanceKm: dist, 
          maxRadiusKm: maxRadius,
          isGlobalCollection: dist > 6 
        };
      }

      if (dist > maxRadius) {
        return { 
          canOrder: false, 
          reason: 'out_of_range', 
          distanceKm: dist, 
          maxRadiusKm: maxRadius 
        };
      }
      return { canOrder: true, distanceKm: dist, maxRadiusKm: maxRadius };
    }

    return { canOrder: true, isGlobalCollection: isGlobal };
  };

  // Acquire the fresh device location identically to Profile.tsx (useLiveLocation),
  // using result.address directly with no street-anchor lock or address overrides.
  const redetectGpsLocation = async (
    _forceModalOpen = false,
    options?: { preserveExistingChoice?: boolean }
  ) => {
    const preserveExistingChoice = Boolean(options?.preserveExistingChoice);
    const requestId = ++gpsRequestIdRef.current;
    setGpsDetectionError('');
    setIsAnalyzingLocation(true);

    const hasLockedChoice = () => {
      if (!preserveExistingChoice || typeof window === 'undefined') return false;
      const savedChoice = sessionStorage.getItem('crave_location_choice');
      if (savedChoice === 'profile') return true;
      const savedTempRaw = sessionStorage.getItem('crave_active_temp_location');
      if (savedTempRaw) {
        try {
          const parsedTemp = JSON.parse(savedTempRaw);
          if (parsedTemp?.lat && parsedTemp?.lng && parsedTemp?.origin === 'map') {
            return true;
          }
        } catch {}
      }
      return false;
    };

    try {
      const result = await getCurrentDeviceLocation({
        enableHighAccuracy: true,
        timeoutMs: 8000
      });

      if (requestId !== gpsRequestIdRef.current) return null;

      if (result.source !== 'default' && result.lat !== 0 && result.lng !== 0) {
        const directAddress = result.address || `Lat ${result.lat.toFixed(5)}, Lng ${result.lng.toFixed(5)}`;
        const gpsLoc = {
          address: directAddress,
          lat: result.lat,
          lng: result.lng,
          structured: result.structured,
          origin: 'gps' as const,
          isTemporary: true
        };
        setDetectedGpsLocation(gpsLoc);
        setIsUsingFallbackLocation(false);

        const profileLoc = profile?.location;
        if (profileLoc && profileLoc.lat && profileLoc.lng && profileLoc.address) {
          const distKm = getDistance(gpsLoc.lat, gpsLoc.lng, profileLoc.lat, profileLoc.lng);
          setLocationDistanceKm(distKm);
        }

        if (hasLockedChoice()) {
          return gpsLoc;
        }

        setEffectiveDeliveryLocation(gpsLoc);
        sessionStorage.setItem('crave_active_temp_location', JSON.stringify(gpsLoc));
        if (!preserveExistingChoice) {
          sessionStorage.setItem('crave_location_choice', 'temporary');
          sessionStorage.setItem('crave_location_choice_made', 'true');
        }
        setActiveLocationMode('current');
        return gpsLoc;
      } else {
        setGpsDetectionError(
          result.errorMessage ||
            'Could not acquire live GPS signal. You can search your street address below or drag the pin on the map.'
        );
        if (profile?.location?.lat && profile?.location?.lng && profile?.location?.address) {
          const profLoc = {
            address: profile.location.address,
            lat: profile.location.lat,
            lng: profile.location.lng,
            isTemporary: false,
            isAutoFallback: true
          };
          setEffectiveDeliveryLocation(prev => prev || profLoc);
        }
        return null;
      }
    } catch (err) {
      if (requestId !== gpsRequestIdRef.current) return null;
      console.warn('Geolocation detection error in Order:', err);
      setGpsDetectionError(err instanceof Error ? err.message : 'Unable to access device GPS. Please search your address or drag the map pin.');
      return null;
    } finally {
      if (requestId === gpsRequestIdRef.current) {
        setIsAnalyzingLocation(false);
      }
    }
  };

  const handlePinTemporaryLocation = async (lat: number, lng: number, preferredAddress?: string) => {
    const requestId = ++pinLocationRequestIdRef.current;
    const cleanPreferred = preferredAddress?.trim();
    let formattedAddress = cleanPreferred || `Lat ${lat.toFixed(5)}, Lng ${lng.toFixed(5)}`;
    let structuredAddress: StructuredAddressDetails | undefined;

    setGpsDetectionError('');
    setIsUsingFallbackLocation(false);

    if (!cleanPreferred) {
      try {
        const geo = await reverseGeocodeFast(lat, lng, 4500);
        if (geo && geo.address) {
          formattedAddress = geo.address;
          structuredAddress = geo.structured;
        }
      } catch (err) {
        console.warn('Error reverse geocoding pinned location:', err);
      }
    }

    if (requestId !== pinLocationRequestIdRef.current) return;

    const pinnedLoc = {
      address: formattedAddress,
      lat,
      lng,
      structured: structuredAddress,
      origin: 'map' as const,
      isTemporary: true
    };
    setEffectiveDeliveryLocation(pinnedLoc);
    sessionStorage.setItem('crave_active_temp_location', JSON.stringify(pinnedLoc));
    sessionStorage.setItem('crave_location_choice', 'temporary');
    sessionStorage.setItem('crave_location_choice_made', 'true');
  };

  const handleConfirmFullScreenPin = async () => {
    const customLabel = fullScreenPin.address?.trim() || undefined;
    await handlePinTemporaryLocation(fullScreenPin.lat, fullScreenPin.lng, customLabel);
    setActiveLocationMode('map');
    setShowFullScreenMapModal(false);
    setShowLocationModal(false);
  };

  useEffect(() => {
    const refreshStoresNearMe = async (latitude: number, longitude: number) => {
      const lat = Number(latitude);
      const lng = Number(longitude);
      if (!isValidCoordinates(lat, lng)) return;

      // Cancel any slower browser GPS scan since native/bridge already provided coordinates
      gpsRequestIdRef.current += 1;
      const updateId = ++externalLocationUpdateIdRef.current;

      const cachedGeo = getCachedReverseGeocode(lat, lng);
      const provisionalAddress = cachedGeo?.address || getAreaNameFromCoords(lat, lng);
      const provisionalLoc = {
        address: provisionalAddress,
        lat,
        lng,
        structured: cachedGeo?.structured,
        origin: 'gps' as const,
        isTemporary: true
      };

      // Update immediately so user sees location without waiting for reverse geocode
      setDetectedGpsLocation(provisionalLoc);
      setGpsDetectionError('');
      setIsUsingFallbackLocation(false);
      setIsAnalyzingLocation(false);

      let resolvedAddress = provisionalAddress;
      let structured = cachedGeo?.structured;

      if (!cachedGeo) {
        try {
          const geo = await reverseGeocodeFast(lat, lng, 2800);
          if (updateId !== externalLocationUpdateIdRef.current) return;
          if (geo?.address) resolvedAddress = geo.address;
          structured = geo?.structured;
        } catch {
          // Keep provisional address if offline
        }
      }

      const freshLoc = {
        address: resolvedAddress,
        lat,
        lng,
        structured,
        origin: 'gps' as const,
        isTemporary: true
      };

      setDetectedGpsLocation(freshLoc);
      try {
        sessionStorage.setItem(
          'crave_last_gps_location',
          JSON.stringify({
            lat,
            lng,
            address: resolvedAddress,
            structured,
            timestamp: Date.now(),
          })
        );
      } catch {}

      const savedChoice = sessionStorage.getItem('crave_location_choice');
      let isMapPinLocked = false;
      try {
        const savedTempRaw = sessionStorage.getItem('crave_active_temp_location');
        if (savedTempRaw) {
          const parsedTemp = JSON.parse(savedTempRaw);
          if (parsedTemp?.origin === 'map') isMapPinLocked = true;
        }
      } catch {}

      if (savedChoice === 'profile' || isMapPinLocked) {
        return;
      }

      setEffectiveDeliveryLocation(prev => {
        if (prev && ((prev.isTemporary === false && !prev.isAutoFallback) || prev.origin === 'map')) return prev;
        sessionStorage.setItem('crave_active_temp_location', JSON.stringify(freshLoc));
        return freshLoc;
      });
    };

    (window as any).refreshStoresNearMe = refreshStoresNearMe;

    const handleGpsDetected = (e: Event) => {
      const customEvent = e as CustomEvent;
      if (customEvent.detail) {
        const lat = Number(customEvent.detail.lat ?? customEvent.detail.latitude);
        const lng = Number(customEvent.detail.lng ?? customEvent.detail.longitude);
        if (isValidCoordinates(lat, lng)) {
          refreshStoresNearMe(lat, lng);
        }
      }
    };

    window.addEventListener('crave_gps_location_detected', handleGpsDetected);
    window.addEventListener('nativeLocationGranted', handleGpsDetected);

    return () => {
      externalLocationUpdateIdRef.current += 1;
      delete (window as any).refreshStoresNearMe;
      window.removeEventListener('crave_gps_location_detected', handleGpsDetected);
      window.removeEventListener('nativeLocationGranted', handleGpsDetected);
    };
  }, []);
  const manualSearchSeqRef = useRef(0);
  const fullScreenSearchSeqRef = useRef(0);

  const handleSearchManualAddress = async (e?: React.FormEvent, queryOverride?: string) => {
    if (e) e.preventDefault();
    const q = (queryOverride !== undefined ? queryOverride : manualAddressSearch).trim();
    if (!q || q.length < 2) {
      setAddressSearchResults([]);
      setIsSearchingAddress(false);
      return;
    }
    const seq = ++manualSearchSeqRef.current;
    setIsSearchingAddress(true);
    try {
      const refLat = effectiveDeliveryLocation?.lat ?? detectedGpsLocation?.lat ?? profile?.location?.lat;
      const refLng = effectiveDeliveryLocation?.lng ?? detectedGpsLocation?.lng ?? profile?.location?.lng;
      const places = await searchSouthAfricanPlaces(q, { userLat: refLat, userLng: refLng });
      if (seq === manualSearchSeqRef.current) {
        setAddressSearchResults(places || []);
      }
    } catch (err) {
      console.warn('Address search failed:', err);
    } finally {
      if (seq === manualSearchSeqRef.current) {
        setIsSearchingAddress(false);
      }
    }
  };

  // Debounced auto-search for inline Order Now address search
  useEffect(() => {
    const q = manualAddressSearch.trim();
    if (q.length < 2) {
      setAddressSearchResults([]);
      setIsSearchingAddress(false);
      return;
    }
    const timer = setTimeout(() => {
      void handleSearchManualAddress(undefined, q);
    }, 350);
    return () => clearTimeout(timer);
  }, [manualAddressSearch]);

  // Debounced auto-search for Confirm on Map modal search
  useEffect(() => {
    if (!showFullScreenMapModal && !showLocationModal) return;
    const q = fullScreenMapSearch.trim();
    if (q.length < 2) {
      setFullScreenSearchResults([]);
      setIsSearchingFullScreenMap(false);
      return;
    }
    const seq = ++fullScreenSearchSeqRef.current;
    const timer = setTimeout(async () => {
      setIsSearchingFullScreenMap(true);
      try {
        const refLat = effectiveDeliveryLocation?.lat ?? detectedGpsLocation?.lat ?? profile?.location?.lat;
        const refLng = effectiveDeliveryLocation?.lng ?? detectedGpsLocation?.lng ?? profile?.location?.lng;
        const results = await searchSouthAfricanPlaces(q, { userLat: refLat, userLng: refLng });
        if (seq === fullScreenSearchSeqRef.current) {
          setFullScreenSearchResults(results || []);
        }
      } catch (err) {
        console.warn('Map search error:', err);
      } finally {
        if (seq === fullScreenSearchSeqRef.current) {
          setIsSearchingFullScreenMap(false);
        }
      }
    }, 350);
    return () => clearTimeout(timer);
  }, [fullScreenMapSearch, showFullScreenMapModal, showLocationModal]);

  const handleSelectSearchResult = (result: PlaceSearchResult) => {
    const lat = parseFloat(result.lat);
    const lng = parseFloat(result.lon);
    if (isNaN(lat) || isNaN(lng)) return;
    const selectedLoc = {
      address: result.display_name,
      lat,
      lng,
      structured: result.structured,
      origin: 'gps' as const,
      isTemporary: true
    };
    setDetectedGpsLocation(selectedLoc);
    setEffectiveDeliveryLocation(selectedLoc);
    setGpsDetectionError('');
    setIsUsingFallbackLocation(false);

    sessionStorage.setItem('crave_active_temp_location', JSON.stringify(selectedLoc));
    sessionStorage.setItem('crave_location_choice', 'temporary');
    sessionStorage.setItem('crave_location_choice_made', 'true');
    setManualAddressSearch('');
    setAddressSearchResults([]);
  };

  // Auto-detect GPS immediately on mount (device GPS does not depend on auth state).
  useEffect(() => {
    if (hasAutoTriggeredLocationRef.current) return;
    hasAutoTriggeredLocationRef.current = true;
    void redetectGpsLocation(false, { preserveExistingChoice: true });
  }, []);

  useEffect(() => {
    if (profile?.location?.address && profile?.location?.lat && profile?.location?.lng) {
      const profileLoc = profile.location;

      // Track distance to profile address silently without hiding current GPS display
      if (detectedGpsLocation && detectedGpsLocation.lat && detectedGpsLocation.lng) {
        const distKm = getDistance(detectedGpsLocation.lat, detectedGpsLocation.lng, profileLoc.lat, profileLoc.lng);
        setLocationDistanceKm(distKm);
      }

      const savedChoice = sessionStorage.getItem('crave_location_choice');
      const isTempChoice = savedChoice === 'temporary';
      const savedTemp = sessionStorage.getItem('crave_active_temp_location');
      if (isTempChoice && savedTemp) {
        try {
          const parsed = JSON.parse(savedTemp);
          setEffectiveDeliveryLocation(prev => {
            if (prev?.lat === parsed.lat && prev?.lng === parsed.lng && prev?.address === parsed.address) {
              return prev;
            }
            return parsed;
          });
          if (parsed?.origin === 'map') {
            setActiveLocationMode('map');
          }
          return;
        } catch (e) {}
      } else if (savedChoice === 'profile') {
        const profLoc = {
          address: profileLoc.address,
          lat: profileLoc.lat,
          lng: profileLoc.lng,
          isTemporary: false,
          isAutoFallback: false
        };
        setEffectiveDeliveryLocation(profLoc);
        setActiveLocationMode('profile');
      } else if (!effectiveDeliveryLocation) {
        // Silent restaurant-filtering fallback while GPS is acquiring; never hide 'current' GPS UI
        const profLoc = {
          address: profileLoc.address,
          lat: profileLoc.lat,
          lng: profileLoc.lng,
          isTemporary: false,
          isAutoFallback: true
        };
        setEffectiveDeliveryLocation(profLoc);
      }
    }
  }, [profile?.location?.address, profile?.location?.lat, profile?.location?.lng, detectedGpsLocation?.lat, detectedGpsLocation?.lng]);

  const handleSelectTemporaryLocation = () => {
    if (!detectedGpsLocation || detectedGpsLocation.origin === 'map') {
      redetectGpsLocation(false);
      return;
    }
    const tempLoc = {
      address: detectedGpsLocation.address,
      lat: detectedGpsLocation.lat,
      lng: detectedGpsLocation.lng,
      structured: detectedGpsLocation.structured,
      origin: 'gps' as const,
      isTemporary: true
    };
    setEffectiveDeliveryLocation(tempLoc);
    setGpsDetectionError('');
    sessionStorage.setItem('crave_active_temp_location', JSON.stringify(tempLoc));
    sessionStorage.setItem('crave_location_choice', 'temporary');
    sessionStorage.setItem('crave_location_choice_made', 'true');
    setActiveLocationMode('current');
    setShowLocationModal(false);
    setShowFullScreenMapModal(false);
  };

  const handleSelectProfileLocation = () => {
    if (!profile?.location) return;
    const profLoc = {
      address: profile.location.address,
      lat: profile.location.lat,
      lng: profile.location.lng,
      isTemporary: false
    };
    setEffectiveDeliveryLocation(profLoc);
    setIsUsingFallbackLocation(false);
    setGpsDetectionError('');

    sessionStorage.removeItem('crave_active_temp_location');
    sessionStorage.setItem('crave_location_choice', 'profile');
    sessionStorage.setItem('crave_location_choice_made', 'true');
    setActiveLocationMode('profile');
    setShowLocationModal(false);
    setShowFullScreenMapModal(false);
  };

  // Menu Add-Ons, Extras & Pop-Up Extras State
  const [addOnGroups, setAddOnGroups] = useState<MenuAddOnGroup[]>([]);
  const [extraGroups, setExtraGroups] = useState<MenuExtraGroup[]>([]);
  const [popUpExtras, setPopUpExtras] = useState<MenuPopUpExtra[]>([]);

  // Product Customization Modal State
  const modalScrollRef = useRef<HTMLDivElement | null>(null);
  const [customizingProduct, setCustomizingProduct] = useState<{ product: FoodProduct; restaurant: Restaurant } | null>(null);
  const [customizingQuantity, setCustomizingQuantity] = useState<number>(1);
  const [activeItemIndex, setActiveItemIndex] = useState<number>(0);
  const [itemAddOnsMap, setItemAddOnsMap] = useState<{ [itemIndex: number]: { [groupId: string]: string[] } }>({ 0: {} });
  const [selectedExtrasMap, setSelectedExtrasMap] = useState<{ [extraItemId: string]: { name: string; price: number; originalPrice?: number; quantity: number; imageUrl?: string; isPopUpExtra?: boolean; isAdultOnly?: boolean } }>({});
  const [addOnPromptState, setAddOnPromptState] = useState<{ isOpen: boolean; itemIndex: number } | null>(null);
  const [popUpExtraPromptQueue, setPopUpExtraPromptQueue] = useState<{
    product: FoodProduct;
    restaurant: Restaurant;
    queue: MenuPopUpExtra[];
    index: number;
    acceptedExtras: { [extraItemId: string]: { name: string; price: number; originalPrice?: number; quantity: number; imageUrl?: string; isPopUpExtra?: boolean; isAdultOnly?: boolean } };
  } | null>(null);

  // Update extra item quantity
  const updateExtraQuantity = (itemId: string, name: string, price: number, quantity: number, originalPrice?: number) => {
    setSelectedExtrasMap(prev => {
      const next = { ...prev };
      if (quantity <= 0) {
        delete next[itemId];
      } else {
        const existing = prev[itemId];
        next[itemId] = {
          ...(existing || {}),
          name,
          price,
          ...(originalPrice !== undefined ? { originalPrice } : {}),
          quantity
        };
      }
      return next;
    });
  };


  const [candidateOrder, setCandidateOrder] = useState<any | null>(null);
  const [countdownText, setCountdownText] = useState<string>('');
  const [timeRemainingSeconds, setTimeRemainingSeconds] = useState<number>(0);
  const [isSimulated, setIsSimulated] = useState(false);
  const [isBatchOptedOut, setIsBatchOptedOut] = useState<boolean>(false);
  const commissionRate = getEffectiveVisibilityCommission(selectedRestaurant);

  useEffect(() => {
    setIsBatchOptedOut(false);
  }, [selectedRestaurant?.id]);

  useEffect(() => {
    if ((view !== 'cart' && view !== 'menu') || !selectedRestaurant || selectedRestaurant.isBatchingDisabled) {
      setCandidateOrder(null);
      setIsSimulated(false);
      return;
    }

    let cancelled = false;
    const pollBatchCandidate = async () => {
      try {
        const userLat = effectiveDeliveryLocation?.lat || profile?.location?.lat || 0;
        const userLng = effectiveDeliveryLocation?.lng || profile?.location?.lng || 0;
        const restLat = selectedRestaurant?.lat || 0;
        const restLng = selectedRestaurant?.lng || 0;
        const params = new URLSearchParams({
          restaurantId: selectedRestaurant.id,
          lat: String(userLat),
          lng: String(userLng),
          restLat: String(restLat),
          restLng: String(restLng),
        });
        const res = await authFetch(`/api/orders/batch-candidate?${params.toString()}`);
        if (!res.ok || cancelled) return;
        const data = await res.json().catch(() => ({ candidate: null }));
        if (cancelled) return;
        const foundCandidate = data?.candidate || null;
        if (foundCandidate) {
          setCandidateOrder((prev: any) => {
            if (prev?.id === foundCandidate.id && prev?.orderTimestamp === foundCandidate.orderTimestamp) {
              return prev;
            }
            return foundCandidate;
          });
          setIsSimulated(false);
        } else {
          setCandidateOrder((prev: any) => (prev === null ? null : null));
          setIsSimulated(false);
        }
      } catch {
        // Ignore transient batch poll failures
      }
    };

    pollBatchCandidate();
    const interval = setInterval(pollBatchCandidate, 20000);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [view, selectedRestaurant, effectiveDeliveryLocation?.lat, effectiveDeliveryLocation?.lng, profile?.location?.lat, profile?.location?.lng, user?.uid]);

  // Simulated fallback candidate trigger so developers/reviewers can test easily
  const handleSimulateCandidate = () => {
    const twoMinutesAgo = Date.now() - 2 * 60 * 1000;
    setCandidateOrder({
      id: 'sim-order-123',
      batchId: 'sim-batch-abc',
      restaurantId: selectedRestaurant?.id || 'demo-rest',
      restaurantName: selectedRestaurant?.name || 'Demo Restaurant',
      customerName: 'Sibusiso M.',
      orderTimestamp: twoMinutesAgo,
      location: {
        address: 'Nearby Block, Main Road',
        lat: (profile?.location?.lat || 0) + 0.002,
        lng: (profile?.location?.lng || 0) + 0.002
      },
      items: [{ name: "Small Snack", price: 25, quantity: 1 }],
      simulatedSubtotal: 25
    });
    setIsSimulated(true);
  };

  // Timer loop for countdown relative to the EXACT order timestamp
  useEffect(() => {
    if (!candidateOrder) {
      setTimeRemainingSeconds(0);
      setCountdownText('');
      return;
    }

    const updateTimer = () => {
      const now = Date.now();
      const diffMs = now - candidateOrder.orderTimestamp;
      const fiveMinsMs = 5 * 60 * 1000;
      const remainingMs = fiveMinsMs - diffMs;

      if (remainingMs <= 0) {
        setTimeRemainingSeconds(0);
        setCountdownText('00:00');
        setCandidateOrder(null);
      } else {
        const remainingSecs = Math.floor(remainingMs / 1000);
        setTimeRemainingSeconds(remainingSecs);
        const mins = Math.floor(remainingSecs / 60);
        const secs = remainingSecs % 60;
        setCountdownText(`${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`);
      }
    };

    updateTimer();
    const interval = setInterval(updateTimer, 1000);
    return () => clearInterval(interval);
  }, [candidateOrder]);

  const hasInitializedCreditsRef = useRef(false);
  useEffect(() => {
    if (user && profile && profile.craveCredits === undefined && !hasInitializedCreditsRef.current) {
      hasInitializedCreditsRef.current = true;
      determineWelcomeCredits(user.uid, profile.email).then(({ creditsToAssign, deviceAlreadyClaimed, visitorId }) => {
        const userRef = doc(db, 'users', user.uid);
        updateDoc(userRef, {
          craveCredits: creditsToAssign,
          hasClaimedWelcomeCredits: deviceAlreadyClaimed || creditsToAssign > 0,
          deviceFingerprint: visitorId
        }).catch(err => console.warn('Error initializing craveCredits:', err));
      }).catch(err => console.warn('Error determining welcome credits:', err));
    }
  }, [user?.uid, profile?.craveCredits, profile?.email]);

  // Always scroll to top when opening a menu or switching views
  useEffect(() => {
    window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
  }, [view, selectedRestaurant]);

  const activeCuisines = useMemo(() => {
    return settings?.cuisines || DEFAULT_CUISINES;
  }, [settings]);

  const cuisinesList = useMemo(() => {
    return [
      { id: 'all', name: 'All Cuisines', emoji: '🍽️' },
      ...activeCuisines
    ];
  }, [activeCuisines]);

  useEffect(() => {
    let isDisposed = false;
    let restaurantsLoaded = initialCachedRestaurants.length > 0;
    let productsLoaded = initialCachedProducts.length > 0;
    let latestProducts: FoodProduct[] = [...initialCachedProducts];
    let latestRestaurants: Restaurant[] = [...initialCachedRestaurants];
    let imagePreparationStarted = false;
    let secondaryStarted = false;
    let snapshotReceived = false;
    let productsSnapshotReceived = false;

    const secondaryUnsubs: Array<() => void> = [];
    let safetyTimer: ReturnType<typeof setTimeout>;

    const finishInitialLoading = () => {
      if (isDisposed || !restaurantsLoaded || !productsLoaded || imagePreparationStarted) return;
      imagePreparationStarted = true;

      const isAvailableRestaurant = (restaurant: Restaurant) =>
        !(restaurant as any).isDeleted && (restaurant as any).status !== 'deleted' && (restaurant as any).isActive !== false;
      const isFranchiseHeadquarters = (restaurant: Restaurant) =>
        (restaurant.isFranchise && !restaurant.franchiseId) || latestRestaurants.some((item) => item.franchiseId === restaurant.id);

      let imageRestaurant: Restaurant | undefined;
      if (productIdParam) {
        const linkedProduct = latestProducts.find((product) => product.id === productIdParam);
        imageRestaurant = latestRestaurants.find((restaurant) => restaurant.id === linkedProduct?.restaurantId);
      }
      if (!imageRestaurant && restaurantIdParam) {
        imageRestaurant = latestRestaurants.find((restaurant) => restaurant.id === restaurantIdParam);
      }
      if (imageRestaurant && isFranchiseHeadquarters(imageRestaurant)) {
        imageRestaurant = latestRestaurants.find((restaurant) => restaurant.franchiseId === imageRestaurant?.id && isAvailableRestaurant(restaurant));
      }

      let initialImageUrls: string[];
      if (imageRestaurant) {
        const restaurantIds = new Set([imageRestaurant.id, imageRestaurant.franchiseId].filter((id): id is string => Boolean(id)));
        const itemImages = latestProducts
          .filter((product) => restaurantIds.has(product.restaurantId) && product.isActive !== false)
          .map((product) => product.imageUrl || '');
        initialImageUrls = [imageRestaurant.imageUrl || '', ...itemImages];
      } else {
        const restaurantImages = latestRestaurants
          .filter(isAvailableRestaurant)
          .filter((restaurant) => !isFranchiseHeadquarters(restaurant))
          .slice(0, 4)
          .map((restaurant) => restaurant.imageUrl || '');
        const firstItemImages = latestProducts
          .filter((product) => product.isActive !== false)
          .slice(0, 2)
          .map((product) => product.imageUrl || '');
        initialImageUrls = [...restaurantImages, ...firstItemImages];
      }

      const releaseLoadingScreen = () => {
        if (!isDisposed) {
          clearTimeout(safetyTimer);
          setInitialLoading(false);
        }
      };
      warmMenuImages(initialImageUrls).then(releaseLoadingScreen, releaseLoadingScreen);
    };

    // Keep the loading screen bounded if Firestore cannot return initial menu data.
    safetyTimer = setTimeout(() => {
      if (!isDisposed) {
        productsLoaded = true;
        restaurantsLoaded = true;
        finishInitialLoading();
      }
    }, 12_000);

    // Use locally cached menu URLs immediately on returning launches.
    finishInitialLoading();

    const applyFetchedProducts = (rawProducts: FoodProduct[], fromSnapshot: boolean) => {
      if (isDisposed) return;
      if (fromSnapshot) {
        productsSnapshotReceived = true;
      } else if (productsSnapshotReceived) {
        return;
      }
      const sorted = sortProductsByOrder(rawProducts);
      latestProducts = sorted;
      productsLoaded = true;
      setProducts(sorted);
      saveCachedProducts(sorted);
      setHasLiveProductsLoaded(true);
      finishInitialLoading();
    };

    // Fetch products immediately in parallel with restaurants using getDocs + onSnapshot race (no orderBy index overhead)
    const productsColRef = collection(db, 'products');
    getDocs(productsColRef)
      .then((snapshot) => {
        const fetchedProducts = snapshot.docs.map(docSnap => ({ id: docSnap.id, ...docSnap.data() } as FoodProduct));
        applyFetchedProducts(fetchedProducts, false);
      })
      .catch((err) => {
        console.warn('Direct products fetch failed:', err);
        productsLoaded = true;
        finishInitialLoading();
      });

    const unsubProducts = onSnapshot(productsColRef,
      (snapshot) => {
        const fetchedProducts = snapshot.docs.map(docSnap => ({ id: docSnap.id, ...docSnap.data() } as FoodProduct));
        applyFetchedProducts(fetchedProducts, true);
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, 'products');
        if (!isDisposed) {
          productsLoaded = true;
          setHasLiveProductsLoaded(true);
          finishInitialLoading();
        }
      }
    );

    const startSecondaryListeners = () => {
      if (isDisposed || secondaryStarted) return;
      secondaryStarted = true;

      const qAds = query(collection(db, 'ad_images'), where('status', '==', 'approved'), orderBy('createdAt', 'desc'));
      const unsubAds = onSnapshot(qAds,
        (snapshot) => {
          if (isDisposed) return;
          const ads = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
          const now = new Date();
          const activeAds = ads.filter((ad: any) => {
            if (ad.expiresAt && new Date(ad.expiresAt) < now) return false;
            if (ad.activeFrom && new Date(ad.activeFrom) > now) return false;
            return true;
          });
          setAdImages(activeAds);
        },
        (error) => {
          console.warn('Error listening to ad_images:', error);
        }
      );
      secondaryUnsubs.push(unsubAds);

      const qAddOns = query(collection(db, 'menu_add_ons'));
      const unsubAddOns = onSnapshot(qAddOns,
        (snap) => {
          if (!isDisposed) setAddOnGroups(snap.docs.map(d => ({ id: d.id, ...d.data() } as MenuAddOnGroup)));
        },
        (err) => console.warn('Error listening to menu_add_ons:', err)
      );
      secondaryUnsubs.push(unsubAddOns);

      const qExtras = query(collection(db, 'menu_extras'));
      const unsubExtras = onSnapshot(qExtras,
        (snap) => {
          if (isDisposed) return;
          setExtraGroups(snap.docs.map(d => {
            const data = d.data() as MenuExtraGroup;
            const normalizedItems = (data.items || []).map(item => {
              const pricing = getExtraPricingWithTenPercentFee(item);
              return pricing.originalPrice > 0
                ? {
                    ...item,
                    originalPrice: pricing.originalPrice,
                    price: pricing.customerPrice,
                    appliedCommissionPercentage: pricing.commissionPercentage,
                  }
                : item;
            });
            return { id: d.id, ...data, items: normalizedItems } as MenuExtraGroup;
          }));
        },
        (err) => console.warn('Error listening to menu_extras:', err)
      );
      secondaryUnsubs.push(unsubExtras);

      const qPopUpExtras = query(collection(db, 'menu_pop_up_extras'));
      const unsubPopUpExtras = onSnapshot(qPopUpExtras,
        (snap) => {
          if (isDisposed) return;
          setPopUpExtras(snap.docs.map(d => {
            const data = d.data() as MenuPopUpExtra;
            const pricing = getExtraPricingWithTenPercentFee(data);
            return pricing.originalPrice > 0
              ? {
                  id: d.id,
                  ...data,
                  originalPrice: pricing.originalPrice,
                  price: pricing.customerPrice,
                  appliedCommissionPercentage: pricing.commissionPercentage,
                }
              : ({ id: d.id, ...data } as MenuPopUpExtra);
          }));
        },
        (err) => console.warn('Error listening to menu_pop_up_extras:', err)
      );
      secondaryUnsubs.push(unsubPopUpExtras);
    };

    const applyFetchedRestaurants = (fetchedRestaurants: Restaurant[], fromSnapshot: boolean) => {
      if (isDisposed) return;
      if (fromSnapshot) {
        snapshotReceived = true;
      } else if (snapshotReceived) {
        return;
      }
      latestRestaurants = fetchedRestaurants;
      setRestaurants(fetchedRestaurants);
      saveCachedRestaurants(fetchedRestaurants);
      restaurantsLoaded = true;
      setHasLoadedRestaurants(true);
      setIsSlowRestaurantLoad(false);
      finishInitialLoading();
      startSecondaryListeners();
    };

    // Prioritize restaurants & business settings on initial WebChannel setup without orderBy index overhead
    const restaurantsColRef = collection(db, 'restaurants');

    const fetchRestaurantsDirect = () => {
      getDocs(restaurantsColRef)
        .then((snapshot) => {
          const fetchedRestaurants = snapshot.docs.map(d => ({ id: d.id, ...d.data() } as Restaurant));
          applyFetchedRestaurants(fetchedRestaurants, false);
        })
        .catch((err) => {
          console.warn('Direct restaurants fetch failed:', err);
        });
    };

    // Race one-shot unary getDocs against real-time onSnapshot so cold loads render whichever finishes first
    fetchRestaurantsDirect();

    const unsubRest = onSnapshot(restaurantsColRef,
      (snapshot) => {
        const fetchedRestaurants = snapshot.docs.map(d => ({ id: d.id, ...d.data() } as Restaurant));
        applyFetchedRestaurants(fetchedRestaurants, true);
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, 'restaurants');
        if (!isDisposed) {
          restaurantsLoaded = true;
          setHasLoadedRestaurants(true);
          setIsSlowRestaurantLoad(false);
          finishInitialLoading();
          startSecondaryListeners();
        }
      }
    );

    const settingsPath = 'settings/business';
    const unsubSettings = onSnapshot(doc(db, settingsPath), (snap) => {
      if (!isDisposed && snap.exists()) {
        const nextSettings = snap.data() as BusinessSettings;
        setSettings(nextSettings);
        saveCachedBusinessSettings(nextSettings);
      }
    }, (error) => {
      handleFirestoreError(error, OperationType.GET, settingsPath);
    });

    // Start add-ons/extras/ads quickly (500ms fallback even if restaurants take longer)
    const secondaryFallbackTimer = setTimeout(() => {
      startSecondaryListeners();
    }, productIdParam || restaurantIdParam ? 0 : 500);

    // If cold fetch takes longer than 3.5s, auto-retry getDocs once and surface a manual retry option
    const slowLoadTimer = setTimeout(() => {
      if (!isDisposed && !restaurantsLoaded) {
        setIsSlowRestaurantLoad(true);
        fetchRestaurantsDirect();
      }
    }, 3500);

    return () => {
      isDisposed = true;
      clearTimeout(safetyTimer);
      clearTimeout(secondaryFallbackTimer);
      clearTimeout(slowLoadTimer);
      unsubProducts();
      unsubRest();
      unsubSettings();
      secondaryUnsubs.forEach(fn => {
        try { fn(); } catch {}
      });
    };
  }, [restaurantRetryNonce]);

  // Targeted fast-path fetch for the currently opened restaurant when full product catalog is still loading
  useEffect(() => {
    const restId = selectedRestaurant?.id || restaurantIdParam;
    if (!restId || hasLiveProductsLoaded) return;

    const restObj = selectedRestaurant?.id === restId
      ? (restaurants.find(r => r.id === restId) || selectedRestaurant)
      : restaurants.find(r => r.id === restId);
    if (!restObj) return;

    const targetKey = `${restId}:${restObj.franchiseId || ''}`;
    if (loadedSelectedRestaurantKeys[targetKey]) return;

    const targetIds = restObj.franchiseId && restObj.franchiseId !== restId
      ? [restId, restObj.franchiseId]
      : [restId];

    let cancelled = false;
    const targetedQuery = targetIds.length === 1
      ? query(collection(db, 'products'), where('restaurantId', '==', targetIds[0]))
      : query(collection(db, 'products'), where('restaurantId', 'in', targetIds));

    getDocs(targetedQuery)
      .then((snap) => {
        if (cancelled) return;
        const restaurantProducts = snap.docs.map(d => ({ id: d.id, ...d.data() } as FoodProduct));
        if (restaurantProducts.length > 0) {
          setProducts((prev) => {
            const byId = new Map<string, FoodProduct>();
            prev.forEach(p => byId.set(p.id, p));
            restaurantProducts.forEach(p => byId.set(p.id, p));
            return sortProductsByOrder(Array.from(byId.values()));
          });
        }
        setLoadedSelectedRestaurantKeys(prev => ({ ...prev, [targetKey]: true }));
      })
      .catch((err) => {
        console.warn('Targeted restaurant products fetch notice:', err);
      });

    return () => {
      cancelled = true;
    };
  }, [selectedRestaurant, restaurantIdParam, restaurants, hasLiveProductsLoaded, loadedSelectedRestaurantKeys]);

  // Handle direct links (from Menu component or External)
  useEffect(() => {
    if (!initialLoading && restaurants.length > 0) {
      if (productIdParam && products.length > 0) {
        const product = products.find(p => p.id === productIdParam);
        if (product) {
          const restaurant = resolveRestaurantForProduct(product);
          if (restaurant) {
            const parentHq = restaurant.franchiseId ? restaurants.find(r => r.id === restaurant.franchiseId) : null;
            const menusForRest = (restaurant.menus && restaurant.menus.length > 0) ? restaurant.menus : (parentHq?.menus || []);
            const targetMenuId = menusForRest.length > 0
              ? (
                  product.menuId ||
                  (product.menuName
                    ? menusForRest.find(m => m.name.trim().toLowerCase() === product.menuName!.trim().toLowerCase())?.id
                    : undefined) ||
                  'unassigned'
                )
              : null;
            openRestaurantMenu(restaurant, targetMenuId);
          }
        }
      } else if (restaurantIdParam) {
        let restaurant = restaurants.find(r => r.id === restaurantIdParam);
        if (restaurant) {
          const isTheCrave = (
            restaurant.name?.trim().toUpperCase() === 'THE CRAVE' ||
            restaurant.id === 'the_crave' ||
            restaurant.id === 'the-crave' ||
            restaurant.name?.trim().toLowerCase() === 'the crave'
          );
          const userEmail = (user?.email || profile?.email || '').trim().toLowerCase();
          const isAuthorizedTest =
            userEmail === 'appreview@thecrave.co.za' ||
            userEmail === '236lack@gmail.com' ||
            userEmail === 'joycemabuya9@gmail.com';
          if (isTheCrave && !isAuthorizedTest) {
            restaurant = undefined;
          }
        }
        if (restaurant) {
          const isFranchiseHQ = (restaurant.isFranchise && !restaurant.franchiseId) || restaurants.some(r => r.franchiseId === restaurant.id);
          if (isFranchiseHQ) {
            const children = restaurants.filter(r => r.franchiseId === restaurant.id);
            if (children.length > 0) {
              restaurant = children[0];
            } else {
              restaurant = undefined;
            }
          }
        }
        if (restaurant) {
          openRestaurantMenu(restaurant, menuIdParam || null);
        }
      }
    }
  }, [productIdParam, restaurantIdParam, menuIdParam, products, restaurants, initialLoading, user?.email, profile?.email]);

  // Open customization modal
  const handleOpenCustomizeModal = (product: FoodProduct, restaurant?: Restaurant | null) => {
    if (isAdultLocked && isProductAdultOnly(product)) {
      return;
    }

    const resolvedRest = restaurant || resolveRestaurantForProduct(product) || selectedRestaurant;
    if (!resolvedRest) return;
    const targetRestaurant = restaurants.find(r => r.id === resolvedRest.id) || resolvedRest;
    if (!isRestaurantOpen(targetRestaurant) || targetRestaurant.weatherEmergencyLockOrders) {
      return;
    }
    const menuAvailability = getProductMenuAvailability(product, targetRestaurant);
    if (!menuAvailability.isAvailable) {
      return;
    }
    if (isProductOutOfStock(product, targetRestaurant)) {
      return;
    }

    // Verify authentication and delivery location eligibility before allowing item customization & cart addition
    const check = verifyDeliveryEligibility(targetRestaurant);

    if (!check.canOrder) {
      if (check.reason === 'unauthenticated') {
        setAuthRequiredModal({
          show: true,
          restaurantName: targetRestaurant.name,
          restaurantId: targetRestaurant.id
        });
        return;
      }

      if (check.reason === 'no_location') {
        openFullScreenMap();
        return;
      }

      if (check.reason === 'out_of_range') {
        setOutOfRangeModal({
          show: true,
          restaurantName: targetRestaurant.name,
          distanceKm: check.distanceKm,
          maxRadiusKm: check.maxRadiusKm
        });
        return;
      }
    }

    const pricing = getNormalizedProductPricing(product, targetRestaurant);
    const normalizedProduct: FoodProduct = {
      ...product,
      originalPrice: pricing.originalPrice,
      price: pricing.customerPrice,
      appliedCommissionPercentage: pricing.commissionPercentage,
    };

    const applicablePopUpExtras = popUpExtras.filter((p) => {
      if (p.isActive === false) return false;
      if (isAdultLocked && p.isAdultOnly) return false;
      const matchesRestaurant =
        p.restaurantId === targetRestaurant.id ||
        (targetRestaurant.franchiseId && p.restaurantId === targetRestaurant.franchiseId) ||
        (normalizedProduct.restaurantId && p.restaurantId === normalizedProduct.restaurantId);
      if (!matchesRestaurant) return false;
      const targetIds = p.appliesToProductIds || [];
      if (targetIds.length === 0) return true;
      return targetIds.includes(normalizedProduct.id);
    });

    if (applicablePopUpExtras.length > 0) {
      setPopUpExtraPromptQueue({
        product: normalizedProduct,
        restaurant: targetRestaurant,
        queue: applicablePopUpExtras,
        index: 0,
        acceptedExtras: {}
      });
      return;
    }

    setCustomizingProduct({ product: normalizedProduct, restaurant: targetRestaurant });
    setCustomizingQuantity(1);
    setActiveItemIndex(0);
    setItemAddOnsMap({ 0: {} });
    setSelectedExtrasMap({});
    setAddOnPromptState(null);
  };

  // Smooth slow scroll helper for custom duration (default 950ms)
  const smoothScrollToElement = (container: HTMLElement | null, target: HTMLElement | null, duration: number = 950) => {
    if (!container || !target) return;
    const targetTop = target.offsetTop - container.offsetTop;
    const startTop = container.scrollTop;
    const distance = targetTop - startTop;
    let startTime: number | null = null;

    const animation = (currentTime: number) => {
      if (startTime === null) startTime = currentTime;
      const timeElapsed = currentTime - startTime;
      const progress = Math.min(timeElapsed / duration, 1);
      // Smooth cubic easing so the user's eyes can track the scroll movement
      const ease = progress < 0.5 
        ? 4 * progress * progress * progress 
        : 1 - Math.pow(-2 * progress + 2, 3) / 2;

      container.scrollTop = startTop + distance * ease;

      if (timeElapsed < duration) {
        requestAnimationFrame(animation);
      }
    };

    requestAnimationFrame(animation);
  };

  const triggerAddOnSelectedFlow = (itemIdx: number) => {
    setTimeout(() => {
      const extrasEl = document.getElementById('extras-section-root');
      if (extrasEl && modalScrollRef.current) {
        smoothScrollToElement(modalScrollRef.current, extrasEl, 950);
      }
      setAddOnPromptState({ isOpen: true, itemIndex: itemIdx });
    }, 200);
  };

  // Change main item quantity and sync per-item add-ons state
  const changeCustomizingQuantity = (delta: number) => {
    setCustomizingQuantity(prevQty => {
      const nextQty = Math.max(1, prevQty + delta);
      if (nextQty > prevQty) {
        setItemAddOnsMap(prevMap => {
          const item1Map = prevMap[0] || {};
          const newMap = { ...prevMap };
          for (let i = prevQty; i < nextQty; i++) {
            if (!newMap[i]) {
              newMap[i] = JSON.parse(JSON.stringify(item1Map));
            }
          }
          return newMap;
        });
      } else if (nextQty < prevQty) {
        if (activeItemIndex >= nextQty) {
          setActiveItemIndex(nextQty - 1);
        }
      }
      return nextQty;
    });
  };

  // Toggle add-on option for a specific item index
  const toggleItemAddOnOption = (itemIdx: number, groupId: string, optionName: string, maxChoices: number = 1) => {
    let newlySelected = false;
    setItemAddOnsMap(prev => {
      const currentItemMap = prev[itemIdx] || {};
      const currentGroup = currentItemMap[groupId] || [];
      let updatedGroup: string[] = [];

      if (optionName === "None of the above") {
        if (currentGroup.includes("None of the above")) {
          updatedGroup = [];
        } else {
          updatedGroup = ["None of the above"];
          newlySelected = true;
        }
      } else {
        const cleanedGroup = currentGroup.filter(o => o !== "None of the above");
        if (maxChoices === 1) {
          if (cleanedGroup.includes(optionName)) {
            updatedGroup = [];
          } else {
            updatedGroup = [optionName];
            newlySelected = true;
          }
        } else {
          if (cleanedGroup.includes(optionName)) {
            updatedGroup = cleanedGroup.filter(o => o !== optionName);
          } else {
            if (cleanedGroup.length >= maxChoices) return prev;
            updatedGroup = [...cleanedGroup, optionName];
            newlySelected = true;
          }
        }
      }

      return {
        ...prev,
        [itemIdx]: {
          ...currentItemMap,
          [groupId]: updatedGroup
        }
      };
    });

    if (newlySelected) {
      triggerAddOnSelectedFlow(itemIdx);
    }
  };

  // Toggle extra item
  const toggleExtraItem = (itemId: string, name: string, price: number) => {
    setSelectedExtrasMap(prev => {
      const next = { ...prev };
      if (next[itemId] && next[itemId].quantity > 0) {
        delete next[itemId];
      } else {
        next[itemId] = { name, price, quantity: 1 };
      }
      return next;
    });
  };

  // Remove any +18 adult products from cart immediately if Parental Control / Age Lock becomes active
  useEffect(() => {
    if (!isAdultLocked || products.length === 0 || cart.length === 0) return;
    cart.forEach(item => {
      const matchedProd = products.find(p => p.id === item.productId);
      if (matchedProd && isProductAdultOnly(matchedProd)) {
        removeFromCart(item.cartItemId || item.productId);
      }
    });
  }, [isAdultLocked, products, cart, removeFromCart]);

  const liveSelectedRestaurant = useMemo(() => {
    if (!selectedRestaurant) return null;
    return restaurants.find(r => r.id === selectedRestaurant.id) || selectedRestaurant;
  }, [restaurants, selectedRestaurant]);

  const getMenusForRestaurant = (rest?: Restaurant | null): RestaurantMenu[] => {
    if (!rest) return [];
    const parentHq = rest.franchiseId
      ? restaurants.find(r => r.id === rest.franchiseId)
      : null;
    return (rest.menus && rest.menus.length > 0)
      ? rest.menus
      : (parentHq?.menus || []);
  };

  const getProductMenuAvailability = (product: FoodProduct, rest?: Restaurant | null) => {
    const resolvedRest = rest || resolveRestaurantForProduct(product);
    if (!resolvedRest) return getMenuPageAvailability(null);
    const menusList = getMenusForRestaurant(resolvedRest);
    if (menusList.length === 0) return getMenuPageAvailability(null);
    const matchedMenu =
      (product.menuId ? menusList.find(m => m.id === product.menuId) : undefined) ||
      (product.menuName
        ? menusList.find(m => m.name.trim().toLowerCase() === product.menuName!.trim().toLowerCase())
        : undefined);
    return getMenuPageAvailability(matchedMenu || null);
  };

  const restaurantMenus = useMemo<RestaurantMenu[]>(() => {
    if (!liveSelectedRestaurant) return [];
    const rawMenus = getMenusForRestaurant(liveSelectedRestaurant);
    return [...rawMenus].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  }, [liveSelectedRestaurant, restaurants]);

  const restaurantActiveProducts = useMemo(() => {
    if (!liveSelectedRestaurant) return [];
    return products
      .filter(p =>
        (p.restaurantId === liveSelectedRestaurant.id || (liveSelectedRestaurant.franchiseId && p.restaurantId === liveSelectedRestaurant.franchiseId)) &&
        p.isActive !== false &&
        (!isAdultLocked || !isProductAdultOnly(p))
      )
      .map(p => {
        const pricing = getNormalizedProductPricing(p, liveSelectedRestaurant);
        return {
          ...p,
          originalPrice: pricing.originalPrice,
          price: pricing.customerPrice,
          appliedCommissionPercentage: pricing.commissionPercentage,
        };
      });
  }, [products, liveSelectedRestaurant, isAdultLocked]);

  const activeSelectedMenu = useMemo(() => {
    if (!selectedMenuId || selectedMenuId === 'unassigned') return null;
    return restaurantMenus.find(m => m.id === selectedMenuId) || null;
  }, [restaurantMenus, selectedMenuId]);

  const unassignedMenuProducts = useMemo(() => {
    if (restaurantMenus.length === 0) return [];
    const validIds = new Set(restaurantMenus.map(m => m.id));
    const validNames = new Set(restaurantMenus.map(m => m.name.trim().toLowerCase()));
    return restaurantActiveProducts.filter(p => {
      if (p.menuId && validIds.has(p.menuId)) return false;
      if (!p.menuId && p.menuName && validNames.has(p.menuName.trim().toLowerCase())) return false;
      return true;
    });
  }, [restaurantActiveProducts, restaurantMenus]);

  const menuProductCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const menu of restaurantMenus) {
      const nameLower = menu.name.trim().toLowerCase();
      counts[menu.id] = restaurantActiveProducts.filter(
        p => p.menuId === menu.id || (!p.menuId && p.menuName?.trim().toLowerCase() === nameLower)
      ).length;
    }
    return counts;
  }, [restaurantActiveProducts, restaurantMenus]);

  const filteredProducts = useMemo(() => {
    if (!liveSelectedRestaurant) return [];
    if (restaurantMenus.length === 0) {
      return restaurantActiveProducts;
    }
    if (!selectedMenuId) {
      return [];
    }
    if (selectedMenuId === 'unassigned') {
      return unassignedMenuProducts;
    }
    const targetMenu = restaurantMenus.find(m => m.id === selectedMenuId);
    const targetMenuNameLower = targetMenu?.name?.trim().toLowerCase();
    return restaurantActiveProducts.filter(p =>
      p.menuId === selectedMenuId ||
      (!p.menuId && targetMenuNameLower && p.menuName?.trim().toLowerCase() === targetMenuNameLower)
    );
  }, [liveSelectedRestaurant, restaurantMenus, selectedMenuId, restaurantActiveProducts, unassignedMenuProducts]);

  const getEffectiveMenuSortPrice = (product: FoodProduct): number => {
    const saleInfo = getSaleInfo(product);
    if (saleInfo.isOnSale && typeof saleInfo.effectivePrice === 'number' && Number.isFinite(saleInfo.effectivePrice)) {
      return saleInfo.effectivePrice;
    }
    return typeof product.price === 'number' && Number.isFinite(product.price) ? product.price : 0;
  };

  const activeMenuDealsCount = useMemo(() => {
    return filteredProducts.reduce((acc, p) => acc + (getSaleInfo(p).isOnSale ? 1 : 0), 0);
  }, [filteredProducts]);

  const sortMenuProductList = (items: FoodProduct[], sortMode: typeof menuSortOption): FoodProduct[] => {
    if (items.length <= 1) return items;
    const list = [...items];

    const compareFeatured = (a: FoodProduct, b: FoodProduct) => {
      const orderDiff = (a.order ?? 0) - (b.order ?? 0);
      if (orderDiff !== 0) return orderDiff;
      return (a.name || '').localeCompare(b.name || '');
    };

    if (sortMode === 'featured') {
      return list.sort(compareFeatured);
    }

    if (sortMode === 'price_desc') {
      return list.sort((a, b) => {
        const diff = getEffectiveMenuSortPrice(b) - getEffectiveMenuSortPrice(a);
        if (Math.abs(diff) > 0.001) return diff;
        return compareFeatured(a, b);
      });
    }

    if (sortMode === 'deals_first') {
      return list.sort((a, b) => {
        const aOnSale = getSaleInfo(a).isOnSale ? 1 : 0;
        const bOnSale = getSaleInfo(b).isOnSale ? 1 : 0;
        if (bOnSale !== aOnSale) return bOnSale - aOnSale;
        const diff = getEffectiveMenuSortPrice(a) - getEffectiveMenuSortPrice(b);
        if (Math.abs(diff) > 0.001) return diff;
        return compareFeatured(a, b);
      });
    }

    return list.sort((a, b) => {
      const diff = getEffectiveMenuSortPrice(a) - getEffectiveMenuSortPrice(b);
      if (Math.abs(diff) > 0.001) return diff;
      return compareFeatured(a, b);
    });
  };

  const sortedMenuProducts = useMemo(() => {
    return sortMenuProductList(filteredProducts, menuSortOption);
  }, [filteredProducts, menuSortOption]);

  const isSelectedRestaurantProductsLoaded = useMemo(() => {
    if (hasLiveProductsLoaded) return true;
    if (!liveSelectedRestaurant) return false;
    const key = `${liveSelectedRestaurant.id}:${liveSelectedRestaurant.franchiseId || ''}`;
    return Boolean(loadedSelectedRestaurantKeys[key]);
  }, [hasLiveProductsLoaded, liveSelectedRestaurant, loadedSelectedRestaurantKeys]);

  const matchesCuisine = (product: FoodProduct, restaurant: Restaurant | undefined, cuisineId: string) => {
    if (cuisineId === 'all') return true;
    
    const textToSearch = [
      product.name,
      product.description || '',
      product.category || '',
      product.menuName || '',
      restaurant?.name || '',
      restaurant?.category || ''
    ].map(t => t.toLowerCase());

    const selectedCuisineObj = activeCuisines.find(c => c.id === cuisineId);
    if (!selectedCuisineObj) return false;

    const keywords = selectedCuisineObj.keywords && selectedCuisineObj.keywords.length > 0
      ? selectedCuisineObj.keywords
      : [selectedCuisineObj.name.toLowerCase()];

    return keywords.some(keyword => textToSearch.some(t => t.includes(keyword.toLowerCase())));
  };

  const resolveRestaurantForProduct = (product: FoodProduct) => {
    if (!product?.restaurantId) return null;
    const restaurant = restaurants.find(r => r.id === product.restaurantId);
    if (!restaurant) return null;
    if ((restaurant as any).isDeleted || (restaurant as any).status === 'deleted' || (restaurant as any).isActive === false) return null;

    if (restaurant.franchiseId) {
      const parentHq = restaurants.find(r => r.id === restaurant.franchiseId);
      if (!parentHq || (parentHq as any).isDeleted || (parentHq as any).status === 'deleted' || (parentHq as any).isActive === false) {
        return null;
      }
    }

    const isFranchiseHQ = (restaurant.isFranchise && !restaurant.franchiseId) || restaurants.some(r => r.franchiseId === restaurant.id);
    if (isFranchiseHQ) {
      // Find child restaurants of this franchise
      const children = restaurants.filter(r => r.franchiseId === restaurant.id && !(r as any).isDeleted && (r as any).status !== 'deleted' && (r as any).isActive !== false);
      if (children.length > 0) {
        if (effectiveDeliveryLocation?.lat && effectiveDeliveryLocation?.lng) {
          const sortedChildren = [...children].sort((a, b) => {
            const distA = (a.lat && a.lng) ? getDistance(effectiveDeliveryLocation.lat, effectiveDeliveryLocation.lng, a.lat, a.lng) : 9999;
            const distB = (b.lat && b.lng) ? getDistance(effectiveDeliveryLocation.lat, effectiveDeliveryLocation.lng, b.lat, b.lng) : 9999;
            return distA - distB;
          });
          return sortedChildren[0];
        }
        return children[0];
      }
      return null;
    }
    return restaurant;
  };

  const filteredAllProducts = useMemo(() => {
    return products.reduce<FoodProduct[]>((acc, product) => {
      const restaurant = resolveRestaurantForProduct(product);
      
      // Exclude product if restaurant was deleted or not found
      if (!restaurant) return acc;
      if ((restaurant as any).isDeleted || (restaurant as any).status === 'deleted' || (restaurant as any).isActive === false) return acc;
      
      if (product.isActive === false) return acc;
      if (isAdultLocked && isProductAdultOnly(product)) return acc;

      if (!matchesCuisine(product, restaurant, selectedCuisine)) return acc;

      if (searchQuery.trim() !== '') {
        const queryNormalized = searchQuery.trim().toLowerCase();
        const parentHqName = restaurant.franchiseId
          ? (restaurants.find(r => r.id === restaurant.franchiseId)?.name || '')
          : '';
        const matchesSearch = 
          product.name.toLowerCase().includes(queryNormalized) ||
          (product.description || '').toLowerCase().includes(queryNormalized) ||
          (product.category || '').toLowerCase().includes(queryNormalized) ||
          (restaurant?.name || '').toLowerCase().includes(queryNormalized) ||
          parentHqName.toLowerCase().includes(queryNormalized);
        if (!matchesSearch) return acc;
      }

      const pricing = getNormalizedProductPricing(product, restaurant);
      acc.push({
        ...product,
        originalPrice: pricing.originalPrice,
        price: pricing.customerPrice,
        appliedCommissionPercentage: pricing.commissionPercentage,
      });
      return acc;
    }, []);
  }, [products, restaurants, selectedCuisine, searchQuery, activeCuisines, isAdultLocked]);

  const searchDealsCount = useMemo(() => {
    return filteredAllProducts.reduce((acc, p) => acc + (getSaleInfo(p).isOnSale ? 1 : 0), 0);
  }, [filteredAllProducts]);

  const groupedProducts = useMemo(() => {
    const groups: { mains: FoodProduct[]; sides: FoodProduct[]; drinks: FoodProduct[]; desserts: FoodProduct[] } = {
      mains: [],
      sides: [],
      drinks: [],
      desserts: []
    };
    
    filteredAllProducts.forEach(p => {
      const cat = (p.category || '').toLowerCase();
      if (cat.includes('drink') || cat.includes('beverage') || cat.includes('soda') || cat.includes('juice') || cat.includes('milkshake')) {
        groups.drinks.push(p);
      } else if (cat.includes('side') || cat.includes('chip') || cat.includes('appetizer') || cat.includes('starter') || cat.includes('sauce') || cat.includes('extra')) {
        groups.sides.push(p);
      } else if (cat.includes('dessert') || cat.includes('sweet') || cat.includes('cake') || cat.includes('waffle') || cat.includes('ice cream')) {
        groups.desserts.push(p);
      } else {
        groups.mains.push(p);
      }
    });

    return {
      mains: sortMenuProductList(groups.mains, menuSortOption),
      sides: sortMenuProductList(groups.sides, menuSortOption),
      drinks: sortMenuProductList(groups.drinks, menuSortOption),
      desserts: sortMenuProductList(groups.desserts, menuSortOption),
    };
  }, [filteredAllProducts, menuSortOption]);

  const filteredRestaurants = useMemo(() => {
    const userEmail = (user?.email || profile?.email || '').trim().toLowerCase();
    const isAuthorizedTest =
      userEmail === 'appreview@thecrave.co.za' ||
      userEmail === '236lack@gmail.com' ||
      userEmail === 'joycemabuya9@gmail.com';

    // 1. Filter the restaurants
    const baseList = restaurants.filter(restaurant => {
      if ((restaurant as any).isDeleted || (restaurant as any).status === 'deleted' || (restaurant as any).isActive === false) {
        return false;
      }

      // "THE CRAVE" is the demo test restaurant, only visible to authorized test accounts
      const isTheCrave = (
        restaurant.name?.trim().toUpperCase() === 'THE CRAVE' ||
        restaurant.id === 'the_crave' ||
        restaurant.id === 'the-crave' ||
        restaurant.name?.trim().toLowerCase() === 'the crave'
      );
      if (isTheCrave && !isAuthorizedTest) {
        return false;
      }

      // If this is a franchise outlet (has franchiseId), ensure parent HQ exists and is active
      if (restaurant.franchiseId) {
        const parentHq = restaurants.find(r => r.id === restaurant.franchiseId);
        if (!parentHq || (parentHq as any).isDeleted || (parentHq as any).status === 'deleted' || (parentHq as any).isActive === false) {
          return false;
        }
      }

      // Exclude franchise HQs (only show standard restaurants and franchise outlets)
      const isFranchiseHQ = (restaurant.isFranchise && !restaurant.franchiseId) || restaurants.some(r => r.franchiseId === restaurant.id);
      if (isFranchiseHQ) return false;

      // Operational Radius Constraint (default 6km, custom visibilityPerimeter, or Global >= 99999)
      const maxVisibility = restaurant.visibilityPerimeter ?? 6;
      const isGlobal = maxVisibility >= 99999;
      if (!isGlobal && effectiveDeliveryLocation?.lat && effectiveDeliveryLocation?.lng && restaurant.lat && restaurant.lng) {
        const dist = getDistance(effectiveDeliveryLocation.lat, effectiveDeliveryLocation.lng, restaurant.lat, restaurant.lng);
        if (dist > maxVisibility) {
          return false;
        }
      }

      if (searchQuery.trim() !== '') {
        const queryNormalized = searchQuery.trim().toLowerCase();
        const parentHqName = restaurant.franchiseId
          ? (restaurants.find(r => r.id === restaurant.franchiseId)?.name || '')
          : '';
        // Check if any product of the restaurant matches the search query keywords
        const matchesProduct = products.some(p => 
          p.restaurantId === restaurant.id && 
          p.isActive !== false && 
          (!isAdultLocked || !isProductAdultOnly(p)) &&
          (p.name.toLowerCase().includes(queryNormalized) || 
           (p.description || '').toLowerCase().includes(queryNormalized) ||
           (p.category || '').toLowerCase().includes(queryNormalized))
        );
        const matchesSearch = 
          restaurant.name.toLowerCase().includes(queryNormalized) ||
          parentHqName.toLowerCase().includes(queryNormalized) ||
          (restaurant.description || '').toLowerCase().includes(queryNormalized) ||
          (restaurant.category || '').toLowerCase().includes(queryNormalized) ||
          (restaurant.address || '').toLowerCase().includes(queryNormalized) ||
          matchesProduct;
        if (!matchesSearch) return false;
      }

      if (selectedCuisine !== 'all') {
        const restCategoryLower = (restaurant.category || '').toLowerCase();
        const selectedCuisineObj = activeCuisines.find(c => c.id === selectedCuisine);
        const keywords = selectedCuisineObj?.keywords && selectedCuisineObj.keywords.length > 0
          ? selectedCuisineObj.keywords
          : (selectedCuisineObj ? [selectedCuisineObj.name.toLowerCase()] : []);
        
        const categoryMatches = keywords.some(keyword => restCategoryLower.includes(keyword.toLowerCase()));
        
        const hasMatchingProduct = products.some(p => p.restaurantId === restaurant.id && matchesCuisine(p, restaurant, selectedCuisine));
        
        if (!categoryMatches && !hasMatchingProduct) return false;
      }

      return true;
    });

    // 2. Priority visibility structure (repeated cycle pattern):
    // 1) 2 Franchise Outlets (highest commission rate, closest km proximity)
    // 2) 1 Independent Restaurant (highest commission rate, closest km proximity)
    // 3) 1 Closest Restaurant overall (closest km proximity regardless of commission)
    // Repeat until all eligible restaurants in baseList are ordered.

    const getRestDist = (r: Restaurant) => {
      if (effectiveDeliveryLocation?.lat && effectiveDeliveryLocation?.lng && r.lat && r.lng) {
        return getDistance(effectiveDeliveryLocation.lat, effectiveDeliveryLocation.lng, r.lat, r.lng);
      }
      return Infinity;
    };

    // Combined pool including all franchise outlets, independent restaurants, and Kota spots
    const combinedBaseList = baseList;

    // Separate franchise outlets vs independent & informal spots
    const franchiseOutlets = combinedBaseList.filter(r => Boolean(r.franchiseId));
    const independentRestaurants = combinedBaseList.filter(r => !r.franchiseId);

    // Pool 1: Franchise outlets sorted by highest effective visibility commission rate first, then closest proximity
    const franchiseByComm = [...franchiseOutlets].sort((a, b) => {
      const commA = getEffectiveVisibilityCommission(a);
      const commB = getEffectiveVisibilityCommission(b);
      if (commB !== commA) return commB - commA;
      return getRestDist(a) - getRestDist(b);
    });

    // Pool 2: Independent & Kota spot kitchens sorted by highest effective visibility commission rate first, then closest proximity
    const independentByComm = [...independentRestaurants].sort((a, b) => {
      const commA = getEffectiveVisibilityCommission(a);
      const commB = getEffectiveVisibilityCommission(b);
      if (commB !== commA) return commB - commA;
      return getRestDist(a) - getRestDist(b);
    });

    // Pool 3: All restaurants sorted by closest proximity first, then highest effective visibility commission rate
    const allByProximity = [...combinedBaseList].sort((a, b) => {
      const distA = getRestDist(a);
      const distB = getRestDist(b);
      if (distA !== distB) return distA - distB;
      const commA = getEffectiveVisibilityCommission(a);
      const commB = getEffectiveVisibilityCommission(b);
      return commB - commA;
    });

    const priorityOrdered: typeof combinedBaseList = [];
    const addedIds = new Set<string>();

    let fIdx = 0;
    let iIdx = 0;
    let pIdx = 0;

    while (addedIds.size < combinedBaseList.length) {
      let addedInCycle = 0;

      // Step A: Up to 2 Franchise Outlets with highest commission rates and closest proximity
      for (let k = 0; k < 2; k++) {
        while (fIdx < franchiseByComm.length && addedIds.has(franchiseByComm[fIdx].id)) {
          fIdx++;
        }
        if (fIdx < franchiseByComm.length) {
          priorityOrdered.push(franchiseByComm[fIdx]);
          addedIds.add(franchiseByComm[fIdx].id);
          fIdx++;
          addedInCycle++;
        }
      }

      // Step B: 1 Independent Restaurant / Kota Spot with highest commission rate and closest proximity
      while (iIdx < independentByComm.length && addedIds.has(independentByComm[iIdx].id)) {
        iIdx++;
      }
      if (iIdx < independentByComm.length) {
        priorityOrdered.push(independentByComm[iIdx]);
        addedIds.add(independentByComm[iIdx].id);
        iIdx++;
        addedInCycle++;
      }

      // Step C: 1 Restaurant with closest proximity regardless of commission or type
      while (pIdx < allByProximity.length && addedIds.has(allByProximity[pIdx].id)) {
        pIdx++;
      }
      if (pIdx < allByProximity.length) {
        priorityOrdered.push(allByProximity[pIdx]);
        addedIds.add(allByProximity[pIdx].id);
        pIdx++;
        addedInCycle++;
      }

      // Fallback: If no restaurant was added in this cycle iteration, take next available from proximity pool
      if (addedInCycle === 0) {
        while (pIdx < allByProximity.length && addedIds.has(allByProximity[pIdx].id)) {
          pIdx++;
        }
        if (pIdx < allByProximity.length) {
          priorityOrdered.push(allByProximity[pIdx]);
          addedIds.add(allByProximity[pIdx].id);
          pIdx++;
        } else {
          break;
        }
      }
    }

    return priorityOrdered;
  }, [restaurants, searchQuery, selectedCuisine, products, activeCuisines, effectiveDeliveryLocation?.lat, effectiveDeliveryLocation?.lng, user?.email, profile?.email]);

  const showBoth = useMemo(() => {
    return searchQuery.trim() !== '' && filteredAllProducts.length > 0 && filteredRestaurants.length > 0;
  }, [searchQuery, filteredAllProducts, filteredRestaurants]);

  const filteredAdImages = useMemo(() => {
    const now = new Date();
    return adImages.filter(ad => {
      if (!ad || ad.status !== 'approved' || !ad.restaurantId) return false;
      // The ad banner itself appears continuously until its expiration date and time
      if (ad.expiresAt && new Date(ad.expiresAt) <= now) return false;
      if (ad.activeFrom && new Date(ad.activeFrom) > now) return false;

      const associatedRestaurant = restaurants.find(r => r.id === ad.restaurantId);
      if (!associatedRestaurant) return false;
      const maxVisibility = associatedRestaurant.visibilityPerimeter ?? 6;
      const isGlobal = maxVisibility >= 99999;
      if (!isGlobal && effectiveDeliveryLocation?.lat && effectiveDeliveryLocation?.lng && associatedRestaurant.lat && associatedRestaurant.lng) {
        const dist = getDistance(effectiveDeliveryLocation.lat, effectiveDeliveryLocation.lng, associatedRestaurant.lat, associatedRestaurant.lng);
        if (dist > maxVisibility) {
          return false;
        }
      }
      return true;
    });
  }, [adImages, restaurants, effectiveDeliveryLocation?.lat, effectiveDeliveryLocation?.lng]);

  // Push notifications for ad banners that the customer has not permanently closed
  const notificationAdImages = useMemo(() => {
    return filteredAdImages.filter(ad => !dismissedNotificationAdIds.includes(ad.id));
  }, [filteredAdImages, dismissedNotificationAdIds]);

  useEffect(() => {
    if (activeAdNotificationIndex >= notificationAdImages.length && notificationAdImages.length > 0) {
      setActiveAdNotificationIndex(0);
    }
  }, [notificationAdImages.length, activeAdNotificationIndex]);

  useEffect(() => {
    if (filteredAdImages.length <= 1) {
      setCurrentAdIndex(0);
      return;
    }
    const interval = setInterval(() => {
      setCurrentAdIndex(prev => (prev + 1) % filteredAdImages.length);
    }, 5000);
    return () => clearInterval(interval);
  }, [filteredAdImages.length]);

  // Automatically switch tab or show both based on search matches
  useEffect(() => {
    if (searchQuery.trim() !== '') {
      const hasDishes = filteredAllProducts.length > 0;
      const hasRests = filteredRestaurants.length > 0;
      
      if (hasDishes && !hasRests) {
        setActiveTab('dishes');
      } else if (hasRests && !hasDishes) {
        setActiveTab('restaurants');
      }
    }
  }, [searchQuery, filteredAllProducts.length, filteredRestaurants.length]);

  const eligibleRestaurantsInArea = useMemo(() => {
    const userEmail = (user?.email || profile?.email || '').trim().toLowerCase();
    const isAuthorizedTest =
      userEmail === 'appreview@thecrave.co.za' ||
      userEmail === '236lack@gmail.com' ||
      userEmail === 'joycemabuya9@gmail.com';

    return restaurants.filter(restaurant => {
      if ((restaurant as any).isDeleted || (restaurant as any).status === 'deleted' || (restaurant as any).isActive === false) {
        return false;
      }

      const isTheCrave = (
        restaurant.name?.trim().toUpperCase() === 'THE CRAVE' ||
        restaurant.id === 'the_crave' ||
        restaurant.id === 'the-crave' ||
        restaurant.name?.trim().toLowerCase() === 'the crave'
      );
      if (isTheCrave && !isAuthorizedTest) {
        return false;
      }

      if (restaurant.franchiseId) {
        const parentHq = restaurants.find(r => r.id === restaurant.franchiseId);
        if (!parentHq || (parentHq as any).isDeleted || (parentHq as any).status === 'deleted' || (parentHq as any).isActive === false) {
          return false;
        }
      }

      const isFranchiseHQ = (restaurant.isFranchise && !restaurant.franchiseId) || restaurants.some(r => r.franchiseId === restaurant.id);
      if (isFranchiseHQ) return false;

      const maxVisibility = restaurant.visibilityPerimeter ?? 6;
      const isGlobal = maxVisibility >= 99999;
      if (!isGlobal && effectiveDeliveryLocation?.lat && effectiveDeliveryLocation?.lng && restaurant.lat && restaurant.lng) {
        const dist = getDistance(effectiveDeliveryLocation.lat, effectiveDeliveryLocation.lng, restaurant.lat, restaurant.lng);
        if (dist > maxVisibility) {
          return false;
        }
      }

      return true;
    });
  }, [restaurants, effectiveDeliveryLocation?.lat, effectiveDeliveryLocation?.lng, user?.email, profile?.email]);

  // Direct restaurant & Kota spot search matches across all eligible kitchens in the customer's delivery area
  const matchingSearchRestaurants = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return [];

    const activeLoc = effectiveDeliveryLocation || profile?.location;

    return eligibleRestaurantsInArea
      .filter(restaurant => {
        const parentHqName = restaurant.franchiseId
          ? (restaurants.find(r => r.id === restaurant.franchiseId)?.name || '')
          : '';
        return (
          restaurant.name.toLowerCase().includes(q) ||
          parentHqName.toLowerCase().includes(q) ||
          (restaurant.category || '').toLowerCase().includes(q) ||
          (restaurant.description || '').toLowerCase().includes(q) ||
          (restaurant.address || '').toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        const aName = a.name.toLowerCase();
        const bName = b.name.toLowerCase();
        const aStarts = aName.startsWith(q) ? 1 : 0;
        const bStarts = bName.startsWith(q) ? 1 : 0;
        if (aStarts !== bStarts) return bStarts - aStarts;

        const aNameMatch = aName.includes(q) ? 1 : 0;
        const bNameMatch = bName.includes(q) ? 1 : 0;
        if (aNameMatch !== bNameMatch) return bNameMatch - aNameMatch;

        const aOpen = isRestaurantOpen(a) ? 1 : 0;
        const bOpen = isRestaurantOpen(b) ? 1 : 0;
        if (aOpen !== bOpen) return bOpen - aOpen;

        const distA = (activeLoc?.lat && activeLoc?.lng && a.lat && a.lng)
          ? getDistance(activeLoc.lat, activeLoc.lng, a.lat, a.lng)
          : Infinity;
        const distB = (activeLoc?.lat && activeLoc?.lng && b.lat && b.lng)
          ? getDistance(activeLoc.lat, activeLoc.lng, b.lat, b.lng)
          : Infinity;
        return distA - distB;
      });
  }, [searchQuery, eligibleRestaurantsInArea, restaurants, effectiveDeliveryLocation?.lat, effectiveDeliveryLocation?.lng, profile?.location?.lat, profile?.location?.lng]);

  // User authorization for "THE CRAVE" test sandbox restaurant & test payment gate
  const userEmailLower = (user?.email || profile?.email || '').trim().toLowerCase();
  const isAuthorizedTestUser =
    userEmailLower === 'appreview@thecrave.co.za' ||
    userEmailLower === '236lack@gmail.com' ||
    userEmailLower === 'joycemabuya9@gmail.com';

  const activeCartRestaurant = selectedRestaurant || (cart[0]?.restaurantId ? restaurants.find(r => r.id === cart[0].restaurantId) : null);

  const outOfStockCartItems = useMemo(() => {
    if (cart.length === 0) return [];
    return cart.filter((item) => {
      const liveProduct = products.find((p) => p.id === item.productId);
      const liveRest =
        restaurants.find((r) => r.id === item.restaurantId) ||
        (liveSelectedRestaurant?.id === item.restaurantId ? liveSelectedRestaurant : null) ||
        activeCartRestaurant;
      return isProductOutOfStock(liveProduct || { id: item.productId }, liveRest);
    });
  }, [cart, products, restaurants, liveSelectedRestaurant, activeCartRestaurant]);
  const isTargetTheCrave = Boolean(
    activeCartRestaurant && (
      activeCartRestaurant.name?.trim().toUpperCase() === 'THE CRAVE' ||
      activeCartRestaurant.id === 'the_crave' ||
      activeCartRestaurant.id === 'the-crave' ||
      activeCartRestaurant.name?.trim().toLowerCase() === 'the crave'
    )
  );

  // Live key for all real restaurants
  const livePaystackKey = (
    settings?.bankDetails?.paystackLivePublicKey?.trim() ||
    (settings?.bankDetails?.paystackPublicKey?.trim().startsWith('pk_live_') ? settings.bankDetails.paystackPublicKey.trim() : '') ||
    import.meta.env.VITE_PAYSTACK_LIVE_PUBLIC_KEY ||
    (import.meta.env.VITE_PAYSTACK_PUBLIC_KEY?.startsWith('pk_live_') ? import.meta.env.VITE_PAYSTACK_PUBLIC_KEY : '')
  );

  // Test sandbox key for "THE CRAVE" test restaurant
  const testPaystackKey = (
    settings?.bankDetails?.paystackTestPublicKey?.trim() ||
    (settings?.bankDetails?.paystackPublicKey?.trim().startsWith('pk_test_') ? settings.bankDetails.paystackPublicKey.trim() : '') ||
    import.meta.env.VITE_PAYSTACK_TEST_PUBLIC_KEY ||
    (import.meta.env.VITE_PAYSTACK_PUBLIC_KEY?.startsWith('pk_test_') ? import.meta.env.VITE_PAYSTACK_PUBLIC_KEY : '') ||
    'pk_test_crave_sandbox'
  );

  // If ordering from "THE CRAVE", only authorized test accounts (appreview@thecrave.co.za and 236lack@gmail.com) can see and use the test paystack gate.
  // For all real restaurants, use the live paystack gateway.
  const paystackPublicKey = isTargetTheCrave
    ? (isAuthorizedTestUser ? testPaystackKey : '')
    : (livePaystackKey || '');

  // Automatically fall back to COD if online payment is chosen but no online gateway is active for this restaurant/account
  useEffect(() => {
    if (paymentMethod === 'online' && !paystackPublicKey) {
      const targetRestForCod = selectedRestaurant || restaurants.find(r => r.id === cart[0]?.restaurantId);
      if (targetRestForCod?.codEnabled) {
        setPaymentMethod('cod');
      }
    }
  }, [paymentMethod, paystackPublicKey, selectedRestaurant, cart, restaurants]);

  useEffect(() => {
    if (paystackPublicKey && !document.getElementById('paystack-sdk-script')) {
      const script = document.createElement('script');
      script.id = 'paystack-sdk-script';
      script.src = 'https://js.paystack.co/v1/inline.js';
      script.async = true;
      document.body.appendChild(script);
    }
  }, [paystackPublicKey]);

  const targetRestaurantForRouting = selectedRestaurant || (cart[0]?.restaurantId ? restaurants.find(r => r.id === cart[0].restaurantId) : null);
  const targetRestRoutingLat = targetRestaurantForRouting?.lat;
  const targetRestRoutingLng = targetRestaurantForRouting?.lng;

  // In-memory route distance cache to prevent flapping and avoid unnecessary network requests
  const routeDistanceCacheRef = useRef<Map<string, number>>(new Map());
  const lastRoutedCoordsRef = useRef<{ userLat: number; userLng: number; destLat: number; destLng: number; dist: number } | null>(null);

  // Dynamic OSRM-based Routing Distance and Delivery Fee calculation logic with debounce & anti-jitter
  useEffect(() => {
    let active = true;
    let timer: NodeJS.Timeout | null = null;
    const controller = new AbortController();

    const calculateDistanceAndFee = async () => {
      const uLat = effectiveDeliveryLocation?.lat;
      const uLng = effectiveDeliveryLocation?.lng;
      const rLat = targetRestRoutingLat;
      const rLng = targetRestRoutingLng;

      if (!uLat || !uLng || !rLat || !rLng) {
        if (active) setOsmDistance(null);
        return;
      }

      // Check straight-line Haversine distance first
      const straightLineDist = getDistance(uLat, uLng, rLat, rLng);

      // If customer and store are within ~100m of each other (e.g. store vicinity or default coords)
      if (straightLineDist < 0.1) {
        if (active) {
          const resolvedDist = Math.max(0.05, Math.round(straightLineDist * 100) / 100);
          setOsmDistance(resolvedDist);
          setIsCalculatingFee(false);
          lastRoutedCoordsRef.current = { userLat: uLat, userLng: uLng, destLat: rLat, destLng: rLng, dist: resolvedDist };
        }
        return;
      }

      // Anti-jitter: If customer and store haven't moved by more than 60m since last calculation, maintain stable distance
      const last = lastRoutedCoordsRef.current;
      if (last) {
        const uMove = getDistance(uLat, uLng, last.userLat, last.userLng);
        const rMove = getDistance(rLat, rLng, last.destLat, last.destLng);
        if (uMove < 0.06 && rMove < 0.06) {
          return;
        }
      }

      // Rounded cache key to ~50m precision to prevent micro-fluctuations
      const cacheKey = `${uLat.toFixed(3)},${uLng.toFixed(3)}_${rLat.toFixed(3)},${rLng.toFixed(3)}`;
      const cached = routeDistanceCacheRef.current.get(cacheKey);
      if (cached !== undefined) {
        if (active) {
          setOsmDistance(cached);
          setIsCalculatingFee(false);
          lastRoutedCoordsRef.current = { userLat: uLat, userLng: uLng, destLat: rLat, destLng: rLng, dist: cached };
        }
        return;
      }

      if (active) setIsCalculatingFee(true);

      try {
        const timeoutId = setTimeout(() => controller.abort(), 3500);
        const response = await fetch(
          `https://router.project-osrm.org/route/v1/driving/${uLng},${uLat};${rLng},${rLat}?overview=false`,
          { signal: controller.signal }
        );
        clearTimeout(timeoutId);

        if (!response.ok) {
          throw new Error(`OSRM route api status ${response.status}`);
        }
        const data = await response.json();
        if (active) {
          if (data.code === 'Ok' && data.routes && data.routes.length > 0) {
            const distanceMeters = data.routes[0].distance;
            const distanceKm = Math.round((distanceMeters / 1000) * 100) / 100;
            routeDistanceCacheRef.current.set(cacheKey, distanceKm);
            lastRoutedCoordsRef.current = { userLat: uLat, userLng: uLng, destLat: rLat, destLng: rLng, dist: distanceKm };
            setOsmDistance(distanceKm);
          } else {
            throw new Error('No route solution returned from OSRM');
          }
        }
      } catch (err) {
        // Fallback: apply standard South African urban road winding ratio (1.25x straight-line)
        // so switching between OSRM and fallback doesn't cause a drastic distance drop or fee bounce
        if (active) {
          const estimatedRoadDist = Math.max(0.1, Math.round(straightLineDist * 1.25 * 100) / 100);
          routeDistanceCacheRef.current.set(cacheKey, estimatedRoadDist);
          lastRoutedCoordsRef.current = { userLat: uLat, userLng: uLng, destLat: rLat, destLng: rLng, dist: estimatedRoadDist };
          setOsmDistance(estimatedRoadDist);
        }
      } finally {
        if (active) setIsCalculatingFee(false);
      }
    };

    // 400ms debounce to avoid bouncing while user is interacting or GPS updates in bursts
    timer = setTimeout(() => {
      calculateDistanceAndFee();
    }, 400);

    return () => {
      active = false;
      if (timer) clearTimeout(timer);
      controller.abort();
    };
  }, [
    Math.round((effectiveDeliveryLocation?.lat || 0) * 1000) / 1000,
    Math.round((effectiveDeliveryLocation?.lng || 0) * 1000) / 1000,
    targetRestRoutingLat,
    targetRestRoutingLng
  ]);

  const targetRestaurantForOrder = selectedRestaurant || (cart[0]?.restaurantId ? restaurants.find(r => r.id === cart[0].restaurantId) : null);
  const activeCustomerLocation = effectiveDeliveryLocation || profile?.location;
  const straightDistanceToRestaurant = (activeCustomerLocation?.lat && activeCustomerLocation?.lng && targetRestaurantForOrder?.lat && targetRestaurantForOrder?.lng)
    ? getDistance(activeCustomerLocation.lat, activeCustomerLocation.lng, targetRestaurantForOrder.lat, targetRestaurantForOrder.lng)
    : (osmDistance !== null ? osmDistance : null);

  const isGlobalTargetRestaurant = (targetRestaurantForOrder?.visibilityPerimeter ?? 6) >= 99999;
  const isGlobalCollectionOrder = Boolean(isGlobalTargetRestaurant && (straightDistanceToRestaurant === null || straightDistanceToRestaurant > 6));
  const isPickupOrder = Boolean(isGlobalCollectionOrder || fulfillmentChoice === 'pickup');

  useEffect(() => {
    if (cart.length === 0) {
      setFulfillmentChoice(null);
      setPickupDeliveryValidationError(null);
    }
  }, [cart.length]);

  useEffect(() => {
    if (isPickupOrder) {
      setTipAmount(0);
      setCustomTipInput('');
      setIsCustomTip(false);
    }
  }, [isPickupOrder]);

  const isCustomerProfileComplete = useMemo(() => {
    const hasIdentity = Boolean(
      user &&
      profile?.firstName?.trim() &&
      profile?.lastName?.trim() &&
      profile?.phone?.trim()
    );
    if (isPickupOrder) {
      return hasIdentity;
    }
    return Boolean(
      hasIdentity &&
      (effectiveDeliveryLocation?.address || profile?.location?.address)
    );
  }, [user, profile, effectiveDeliveryLocation, isPickupOrder]);

  const isBatchActive = useMemo(() => {
    if (isPickupOrder || isBatchOptedOut || !candidateOrder || timeRemainingSeconds <= 0) return false;
    return true;
  }, [isPickupOrder, isBatchOptedOut, candidateOrder, timeRemainingSeconds]);

  const estimatedDeliveryFee = useMemo(() => {
    const activeRest = targetRestaurantForOrder;
    const isKotaOrInformal = Boolean(activeRest?.isInformalSpot || activeRest?.spotType === 'kota_spot');
    const effectivePricingDist = osmDistance ?? straightDistanceToRestaurant;
    const onlyInHouseBicycles = hasOnlyInHouseBicycleDrivers(activeRest);
    const usesPlatformPricingForOver3Km = Boolean(onlyInHouseBicycles && effectivePricingDist !== null && effectivePricingDist > 3);
    const usesInHousePricing = Boolean((activeRest?.hasInHouseDrivers || isKotaOrInformal) && !usesPlatformPricingForOver3Km);
    const isWeatherCarsOnly = Boolean(activeRest?.weatherEmergencyCarsOnly);

    let fee = 0;
    if (usesInHousePricing) {
      if (activeRest?.inHouseDeliveryFeeMode === 'bicycle_vehicle') {
        const bicycleFee = activeRest.inHouseBicycleDeliveryFee ?? 10;
        const baseFee = activeRest.inHouseDeliveryBaseFee ?? 15;
        const perKmRate = activeRest.inHouseDeliveryPerKmRate ?? 6;
        const fallbackFee = activeRest.inHouseDeliveryFallbackFee ?? activeRest.customDeliveryFee ?? 20;

        if (osmDistance === null) {
          fee = fallbackFee;
        } else if (osmDistance <= 3) {
          // Emergency Weather Only Cars mode charges Cars & Scooters vehicle rate regardless of <= 3km rule
          fee = isWeatherCarsOnly ? baseFee : bicycleFee;
        } else {
          fee = baseFee + ((osmDistance - 3) * perKmRate);
        }
      } else if (activeRest?.inHouseDeliveryFeeMode === 'formula') {
        const baseFee = activeRest.inHouseDeliveryBaseFee ?? 15;
        const perKmRate = activeRest.inHouseDeliveryPerKmRate ?? 6;
        const fallbackFee = activeRest.inHouseDeliveryFallbackFee ?? activeRest.customDeliveryFee ?? 20;

        if (osmDistance === null) {
          fee = fallbackFee;
        } else if (osmDistance <= 3) {
          fee = baseFee;
        } else {
          fee = baseFee + ((osmDistance - 3) * perKmRate);
        }
      } else if (isWeatherCarsOnly && (activeRest?.inHouseDeliveryBaseFee !== undefined || activeRest?.inHouseDeliveryPerKmRate !== undefined)) {
        const baseFee = activeRest.inHouseDeliveryBaseFee ?? 15;
        const perKmRate = activeRest.inHouseDeliveryPerKmRate ?? 6;
        const fallbackFee = activeRest.inHouseDeliveryFallbackFee ?? activeRest.customDeliveryFee ?? 20;

        if (osmDistance === null) {
          fee = fallbackFee;
        } else if (osmDistance <= 3) {
          fee = baseFee;
        } else {
          fee = baseFee + ((osmDistance - 3) * perKmRate);
        }
      } else {
        fee = activeRest?.customDeliveryFee ?? activeRest?.deliveryFee ?? 20;
      }
    } else if (osmDistance === null) {
      fee = settings?.deliveryFee || 0;
    } else {
      const baseFee = settings?.deliveryBaseFee !== undefined ? settings.deliveryBaseFee : (settings?.deliveryFee || 0);
      const perKmRate = settings?.deliveryPerKmRate !== undefined ? settings.deliveryPerKmRate : 0;

      if (osmDistance <= 3) {
        fee = baseFee;
      } else {
        fee = baseFee + calculateProgressiveDistanceExtraFee(osmDistance, perKmRate);
      }
    }

    return Math.round(fee * 100) / 100;
  }, [targetRestaurantForOrder, osmDistance, straightDistanceToRestaurant, settings]);

  const deliveryFee = useMemo(() => {
    // Only add a delivery fee if customer explicitly chose delivery
    if (isGlobalCollectionOrder || fulfillmentChoice !== 'delivery') {
      return 0;
    }
    return estimatedDeliveryFee;
  }, [isGlobalCollectionOrder, fulfillmentChoice, estimatedDeliveryFee]);

  const isKotaSpot = Boolean(targetRestaurantForOrder?.isInformalSpot || targetRestaurantForOrder?.spotType === 'kota_spot');
  const effectiveOrderDistanceKm = osmDistance ?? straightDistanceToRestaurant;
  const serviceFee = useMemo(() => {
    return getServiceFeeForRestaurant(targetRestaurantForOrder, isGlobalCollectionOrder, effectiveOrderDistanceKm, cartTotal);
  }, [targetRestaurantForOrder, isGlobalCollectionOrder, effectiveOrderDistanceKm, cartTotal]);
  const baseSmallOrderFee = 0;
  const smallOrderFee = 0;
  const effectiveTipAmount = isPickupOrder ? 0 : tipAmount;
  const totalPrice = Math.round((cartTotal + deliveryFee + serviceFee + smallOrderFee + effectiveTipAmount) * 100) / 100;

  const estimatedCartCommissionFee = useMemo(() => {
    const activeRest = activeCartRestaurant || selectedRestaurant || restaurants.find(r => r.id === cart[0]?.restaurantId);
    const commPct = getEffectiveCommissionPercentage(activeRest);
    return Math.round(cart.reduce((sum, item) => {
      if (typeof item.originalPrice === 'number' && item.originalPrice > 0 && item.price > item.originalPrice) {
        return sum + Math.max(0, (item.price - item.originalPrice) * item.quantity);
      }
      const extrasSellingTotal = (item.selectedExtras || []).reduce(
        (eSum, ex) => eSum + (ex.price * (ex.quantity ?? 1)),
        0
      );
      const extrasPlatformFee = (item.selectedExtras || []).reduce((eSum, ex) => {
        const qty = ex.quantity ?? 1;
        const origEx = typeof ex.originalPrice === 'number' && ex.originalPrice > 0 ? ex.originalPrice : ex.price;
        return eSum + Math.max(0, (ex.price - origEx) * qty);
      }, 0);
      const baseSellingTotal = Math.max(0, (item.price * item.quantity) - extrasSellingTotal);
      const inferredBaseOriginal = Math.round((baseSellingTotal / (1 + (commPct / 100))) * 100) / 100;
      const baseCommFee = Math.max(0, Math.round((baseSellingTotal - inferredBaseOriginal) * 100) / 100);
      return sum + baseCommFee + extrasPlatformFee;
    }, 0) * 100) / 100;
  }, [cart, activeCartRestaurant, selectedRestaurant, restaurants]);

  const handleOrder = async () => {
    if (cart.length === 0) return;

    if (cartTotal < MINIMUM_ORDER_SUBTOTAL) {
      setPickupDeliveryValidationError(`Minimum order is R${MINIMUM_ORDER_SUBTOTAL.toFixed(2)}. Please add R${(MINIMUM_ORDER_SUBTOTAL - cartTotal).toFixed(2)} to the cart to checkout.`);
      return;
    }
    
    if (!user) {
      navigate('/login');
      return;
    }

    if (!isGlobalCollectionOrder && !fulfillmentChoice) {
      setPickupDeliveryValidationError('Please choose Pick Up or Delivery before placing your order.');
      return;
    }

    const activeDeliveryLoc = effectiveDeliveryLocation || profile?.location;
    if (!profile?.phone || (!isPickupOrder && (!activeDeliveryLoc?.address || !activeDeliveryLoc?.lat))) {
      setShowProfileRequiredModal(true);
      return;
    }

    if (paymentMethod === 'online') return;

    const activeRest = activeCartRestaurant || selectedRestaurant || restaurants.find(r => r.id === cart[0]?.restaurantId);
    if (activeRest && !isRestaurantOpen(activeRest)) {
      const restStatus = getRestaurantOperatingStatus(activeRest);
      setPickupDeliveryValidationError(`${activeRest.name} is currently closed (${restStatus.nextChangeText}).`);
      return;
    }
    if (activeRest?.weatherEmergencyLockOrders) {
      setPickupDeliveryValidationError(`${activeRest.name} has temporarily paused new orders due to emergency weather.`);
      return;
    }
    if (outOfStockCartItems.length > 0) {
      const names = Array.from(new Set(outOfStockCartItems.map((i) => i.name))).join(', ');
      setPickupDeliveryValidationError(`Cannot place order: ${names} ${outOfStockCartItems.length === 1 ? 'is' : 'are'} currently out of stock. Please remove unavailable items from your cart.`);
      return;
    }

    setLoading(true);
    try {
      const now = new Date().toISOString();
      const pin = Math.floor(1000 + Math.random() * 9000).toString();
      const codHandoverPin = Math.floor(1000 + Math.random() * 9000).toString();
      const isInformal = Boolean(activeRest?.isInformalSpot || activeRest?.spotType === 'kota_spot');
      const commPct = getEffectiveCommissionPercentage(activeRest);
      const commFee = Math.round(cart.reduce((sum, item) => {
        if (typeof item.originalPrice === 'number' && item.originalPrice > 0 && item.price > item.originalPrice) {
          return sum + Math.max(0, (item.price - item.originalPrice) * item.quantity);
        }
        const extrasSellingTotal = (item.selectedExtras || []).reduce(
          (eSum, ex) => eSum + (ex.price * (ex.quantity ?? 1)),
          0
        );
        const extrasPlatformFee = (item.selectedExtras || []).reduce((eSum, ex) => {
          const qty = ex.quantity ?? 1;
          const origEx = typeof ex.originalPrice === 'number' && ex.originalPrice > 0 ? ex.originalPrice : ex.price;
          return eSum + Math.max(0, (ex.price - origEx) * qty);
        }, 0);
        const baseSellingTotal = Math.max(0, (item.price * item.quantity) - extrasSellingTotal);
        const inferredBaseOriginal = Math.round((baseSellingTotal / (1 + (commPct / 100))) * 100) / 100;
        const baseCommFee = Math.max(0, Math.round((baseSellingTotal - inferredBaseOriginal) * 100) / 100);
        return sum + baseCommFee + extrasPlatformFee;
      }, 0) * 100) / 100;
      const vatOnComm = isInformal ? Math.round(commFee * 0.15 * 100) / 100 : 0;
      const finalDeliveryFee = isPickupOrder ? 0 : deliveryFee;
      const finalTipAmount = isPickupOrder ? 0 : effectiveTipAmount;
      const driverTipShare = calculateDriverTipShare(finalTipAmount);
      const platformTipFee = calculatePlatformTipFee(finalTipAmount);

      const effectiveOrderDistKm = typeof osmDistance === 'number' && osmDistance > 0
        ? osmDistance
        : (activeRest?.lat && activeRest?.lng && activeDeliveryLoc?.lat && activeDeliveryLoc?.lng
            ? getDistance(activeRest.lat, activeRest.lng, activeDeliveryLoc.lat, activeDeliveryLoc.lng)
            : 0);
      const isPlatformFleet = !activeRest?.hasInHouseDrivers || (hasOnlyInHouseBicycleDrivers(activeRest) && effectiveOrderDistKm > 3);
      const resolvedBatchId = !isPickupOrder && isBatchActive ? (candidateOrder?.batchId || candidateOrder?.id || null) : null;
      const isOrderBatchedNow = Boolean(!isPickupOrder && isBatchActive && resolvedBatchId);
      const platformDelCalc = !isPickupOrder && isPlatformFleet
        ? calculateOrderDeliveryEarningsFromPricing(
            {
              osmDistance: effectiveOrderDistKm,
              deliveryFee: finalDeliveryFee,
              pickupLocation: { lat: activeRest?.lat || 0, lng: activeRest?.lng || 0, address: activeRest?.address || '', postalCode: '' },
              location: { lat: activeDeliveryLoc?.lat || activeRest?.lat || 0, lng: activeDeliveryLoc?.lng || activeRest?.lng || 0, address: activeDeliveryLoc?.address || '', postalCode: activeDeliveryLoc?.postalCode || '' },
              is_batched: isOrderBatchedNow,
              batchId: resolvedBatchId,
            },
            settings || undefined,
            { isBatched: isOrderBatchedNow }
          )
        : null;
      const platformDeliveryFeeShare = !isPickupOrder
        ? (isPlatformFleet ? (platformDelCalc?.totalPlatformDeliveryShare || 0) : calculateInHousePlatformDeliveryFee(finalDeliveryFee))
        : 0;
      const driverDeliveryNetShare = !isPickupOrder
        ? (isPlatformFleet ? (platformDelCalc?.netDelivery || 0) : calculateNetInHouseDeliveryPayout(finalDeliveryFee))
        : 0;
      // Restaurant owes platform commission + service fee + small order fee + 15% tip fee + 5% in-house delivery fee (if > R10) upon COD delivery completion.
      const inHouseCodDeliveryPlatformDebt = (!isPickupOrder && !isPlatformFleet) ? platformDeliveryFeeShare : 0;
      const platformDebtAmount = Math.round((commFee + serviceFee + (smallOrderFee || 0) + platformTipFee + inHouseCodDeliveryPlatformDebt) * 100) / 100;
      const driverPayShare = isPickupOrder ? 0 : Math.round((finalDeliveryFee + driverTipShare) * 100) / 100;
      const restaurantCashCollectShare = isPickupOrder ? totalPrice : Math.round((totalPrice - driverPayShare) * 100) / 100;
      const customerPushToken = typeof window !== 'undefined'
        ? ((window as any).NATIVE_PUSH_TOKEN || (window as any).expoPushToken || localStorage.getItem('crave_native_push_token') || undefined)
        : undefined;

      const isCod = paymentMethod === 'cod';
      const collectionNote = isGlobalCollectionOrder
        ? `[IN-STORE COLLECTION: Collect at ${activeRest?.address || activeRest?.name || 'Restaurant'}]`
        : `[CUSTOMER PICK UP: Collect at ${activeRest?.address || activeRest?.name || 'Restaurant'}]`;

      const orderData: any = {
        customerId: user?.uid,
        customerName: `${profile?.firstName || ''} ${profile?.lastName || ''}`.trim() || user?.displayName || 'Customer',
        customerEmail: profile?.email || user?.email || '',
        customerPhone: profile?.phone || '',
        restaurantId: cart[0]?.restaurantId || '',
        restaurantName: cart[0]?.restaurantName || '',
        isInformalSpot: isInformal,
        vatAmount: vatOnComm,
        items: cart.map(item => ({
          productId: item.productId,
          name: item.name,
          quantity: item.quantity,
          price: item.price,
          ...(typeof item.originalPrice === 'number' && item.originalPrice > 0 ? { originalPrice: item.originalPrice } : {}),
          ...(item.optionsText ? { optionsText: item.optionsText } : {}),
          ...(Array.isArray(item.selectedAddOns) && item.selectedAddOns.length > 0 ? { selectedAddOns: item.selectedAddOns } : {}),
          ...(Array.isArray(item.selectedExtras) && item.selectedExtras.length > 0 ? { selectedExtras: item.selectedExtras } : {}),
        })),
        totalAmount: totalPrice,
        deliveryFee: finalDeliveryFee,
        serviceFee: serviceFee,
        smallOrderFee: smallOrderFee,
        tipAmount: finalTipAmount,
        osmDistance: osmDistance || 0,
        craveCreditsUsed: 0,
        paymentMethod: isCod ? 'cod' : paymentMethod,
        paymentStatus: isCod ? 'pending_cash_collection' : 'pending',
        status: 'pending',
        isCollection: isPickupOrder,
        orderType: isPickupOrder ? 'collection' : 'delivery',
        location: isPickupOrder
          ? {
              lat: activeRest?.lat || 0,
              lng: activeRest?.lng || 0,
              address: `Customer Pick Up: ${activeRest?.address || activeRest?.name || 'Restaurant'}`,
              postalCode: ''
            }
          : (activeDeliveryLoc || {
              lat: activeRest?.lat || 0,
              lng: activeRest?.lng || 0,
              address: activeRest?.address || activeRest?.name || 'Restaurant',
              postalCode: ''
            }),
        pickupLocation: {
          lat: activeRest?.lat || 0,
          lng: activeRest?.lng || 0,
          address: activeRest?.address || '',
          postalCode: ''
        },
        createdAt: now,
        specialInstructions: isPickupOrder
          ? (specialInstructions.trim() ? `${collectionNote} ${specialInstructions.trim()}` : collectionNote)
          : specialInstructions.trim(),
        allergiesAndSpecialRequests: specialInstructions.trim(),
        deliveryPin: pin,
        is_batched: isOrderBatchedNow,
        batchId: resolvedBatchId,
        ...(isOrderBatchedNow ? {
          isFirstInBatch: false,
          batchAddedOrder: true,
          batchStatus: candidateOrder?.batchStatus || 'pending',
          batchCreatedAt: candidateOrder?.batchCreatedAt || candidateOrder?.createdAt || now,
        } : {}),
        isTestOrder: Boolean(isTargetTheCrave || profile?.isTestAccount || userEmailLower === 'appreview@thecrave.co.za'),
        isTestPayment: Boolean(isTargetTheCrave || profile?.isTestAccount || userEmailLower === 'appreview@thecrave.co.za'),
        paymentMode: (isTargetTheCrave || profile?.isTestAccount || userEmailLower === 'appreview@thecrave.co.za') ? 'test' : 'live',
        ...(customerPushToken ? { customerPushToken } : {}),

        // COD specific fields (restaurant pendingCodDebt is accrued only once order status becomes 'delivered')
        isCod,
        codPlatformDebt: isCod ? platformDebtAmount : 0,
        codDebtAppliedToRestaurant: false,
        codHandoverPin: isCod ? codHandoverPin : undefined,
        cashHandedOver: false,
        driverType: isPlatformFleet ? 'platform_fleet' : 'in_house',
        driverPayShare,
        platformDeliveryFeeShare,
        netDriverDeliveryShare: driverDeliveryNetShare,
        restaurantCashCollectShare,
        platformCommissionFee: commFee,
        appliedCommissionPercentage: commPct
      };

      const docRef = await addDoc(collection(db, 'orders'), orderData);
      if (isOrderBatchedNow && candidateOrder?.id && !String(candidateOrder.id).startsWith('sim-') && (!candidateOrder.batchId || candidateOrder.is_batched !== true)) {
        authFetch('/api/orders/link-batch', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            anchorOrderId: candidateOrder.id,
            resolvedBatchId,
          }),
        }).catch(() => {});
      }
      // Await push dispatch (with keepalive + retries) so the WebView/navigation doesn't abort it
      await notifyRestaurantOfNewOrder(docRef.id, user).catch((error) =>
        console.error('[Order Push] Could not complete restaurant notification:', error)
      );

      const userRef = doc(db, 'users', user.uid);
      const userUpdatePayload: any = {
        lastOrderDate: now,
        isUnpaid: false
      };
      await updateDoc(userRef, userUpdatePayload);
      
      const createdOrderId = docRef.id;
      const rName = cart[0]?.restaurantName || 'the restaurant';
      clearCart();
      setFulfillmentChoice(null);
      setPickupDeliveryValidationError(null);
      setPostOrderModal({
        id: createdOrderId,
        restaurantName: rName,
        text: specialInstructions.trim()
      });
    } catch (error) {
      if (error instanceof Error && error.message.includes('{')) {
        throw error;
      }
      console.error('Order failed:', error);
      appToast('Failed to place order.');
    } finally {
      setLoading(false);
    }
  };

  const buildPreparedOnlineOrderPayload = ({
    reference,
    verifyData,
    cartSnapshot,
    activeRest,
    totalAmountValue,
    deliveryFeeValue,
    serviceFeeValue,
    smallOrderFeeValue,
    tipAmountValue,
    osmDistanceValue,
    isPickupValue,
    isGlobalCollectionValue,
    specialInstructionsValue,
    deliveryLocationValue,
    isBatchActiveValue,
    candidateOrderValue,
    debtRepaidInOrder = 0,
    refundDebtRepaidInOrder = 0
  }: {
    reference: string;
    verifyData?: any;
    cartSnapshot: CartItem[];
    activeRest: Restaurant | undefined | null;
    totalAmountValue: number;
    deliveryFeeValue: number;
    serviceFeeValue: number;
    smallOrderFeeValue: number;
    tipAmountValue: number;
    osmDistanceValue: number | null;
    isPickupValue: boolean;
    isGlobalCollectionValue: boolean;
    specialInstructionsValue: string;
    deliveryLocationValue: { lat: number; lng: number; address: string; postalCode?: string } | null | undefined;
    isBatchActiveValue: boolean;
    candidateOrderValue: any;
    debtRepaidInOrder?: number;
    refundDebtRepaidInOrder?: number;
  }) => {
    const now = new Date().toISOString();
    const pin = Math.floor(1000 + Math.random() * 9000).toString();
    const isInformal = Boolean(activeRest?.isInformalSpot || activeRest?.spotType === 'kota_spot');
    const commPct = getEffectiveCommissionPercentage(activeRest);
    const commFee = Math.round(cartSnapshot.reduce((sum, item) => {
      if (typeof item.originalPrice === 'number' && item.originalPrice > 0 && item.price > item.originalPrice) {
        return sum + Math.max(0, (item.price - item.originalPrice) * item.quantity);
      }
      const extrasSellingTotal = (item.selectedExtras || []).reduce(
        (eSum, ex) => eSum + (ex.price * (ex.quantity ?? 1)),
        0
      );
      const extrasPlatformFee = (item.selectedExtras || []).reduce((eSum, ex) => {
        const qty = ex.quantity ?? 1;
        const origEx = typeof ex.originalPrice === 'number' && ex.originalPrice > 0 ? ex.originalPrice : ex.price;
        return eSum + Math.max(0, (ex.price - origEx) * qty);
      }, 0);
      const baseSellingTotal = Math.max(0, (item.price * item.quantity) - extrasSellingTotal);
      const inferredBaseOriginal = Math.round((baseSellingTotal / (1 + (commPct / 100))) * 100) / 100;
      const baseCommFee = Math.max(0, Math.round((baseSellingTotal - inferredBaseOriginal) * 100) / 100);
      return sum + baseCommFee + extrasPlatformFee;
    }, 0) * 100) / 100;
    const vatOnComm = isInformal ? Math.round(commFee * 0.15 * 100) / 100 : 0;
    const finalDeliveryFee = isPickupValue ? 0 : deliveryFeeValue;
    const finalTipAmount = isPickupValue ? 0 : tipAmountValue;
    const customerPushToken = typeof window !== 'undefined'
      ? ((window as any).NATIVE_PUSH_TOKEN || (window as any).expoPushToken || localStorage.getItem('crave_native_push_token') || undefined)
      : undefined;
    const collectionNote = isGlobalCollectionValue
      ? `[IN-STORE COLLECTION: Collect at ${activeRest?.address || activeRest?.name || 'Restaurant'}]`
      : `[CUSTOMER PICK UP: Collect at ${activeRest?.address || activeRest?.name || 'Restaurant'}]`;

    const effectiveOnlineDistKm = typeof osmDistanceValue === 'number' && osmDistanceValue > 0
      ? osmDistanceValue
      : (activeRest?.lat && activeRest?.lng && deliveryLocationValue?.lat && deliveryLocationValue?.lng
          ? getDistance(activeRest.lat, activeRest.lng, deliveryLocationValue.lat, deliveryLocationValue.lng)
          : 0);
    const isOver3KmBicycleFallbackOnline = Boolean(hasOnlyInHouseBicycleDrivers(activeRest) && effectiveOnlineDistKm > 3);
    const isPlatformFleetOnline = !activeRest?.hasInHouseDrivers || isOver3KmBicycleFallbackOnline;
    const resolvedOnlineBatchId = !isPickupValue && isBatchActiveValue ? (candidateOrderValue?.batchId || candidateOrderValue?.id || null) : null;
    const isOnlineOrderBatched = Boolean(!isPickupValue && isBatchActiveValue && resolvedOnlineBatchId);
    const onlinePlatformDelCalc = !isPickupValue && isPlatformFleetOnline
      ? calculateOrderDeliveryEarningsFromPricing(
          {
            osmDistance: effectiveOnlineDistKm,
            deliveryFee: finalDeliveryFee,
            pickupLocation: { lat: activeRest?.lat || 0, lng: activeRest?.lng || 0, address: activeRest?.address || '', postalCode: '' },
            location: { lat: deliveryLocationValue?.lat || activeRest?.lat || 0, lng: deliveryLocationValue?.lng || activeRest?.lng || 0, address: deliveryLocationValue?.address || '', postalCode: deliveryLocationValue?.postalCode || '' },
            is_batched: isOnlineOrderBatched,
            batchId: resolvedOnlineBatchId,
          },
          settings || undefined,
          { isBatched: isOnlineOrderBatched }
        )
      : null;
    const onlinePlatformDeliveryFeeShare = !isPickupValue
      ? (isPlatformFleetOnline ? (onlinePlatformDelCalc?.totalPlatformDeliveryShare || 0) : calculateInHousePlatformDeliveryFee(finalDeliveryFee))
      : 0;
    const onlineDriverDeliveryNetShare = !isPickupValue
      ? (isPlatformFleetOnline ? (onlinePlatformDelCalc?.netDelivery || 0) : calculateNetInHouseDeliveryPayout(finalDeliveryFee))
      : 0;

    const onlineDriverTipShare = calculateDriverTipShare(finalTipAmount);
    const onlineDriverPayShare = isPickupValue ? 0 : Math.round((onlineDriverDeliveryNetShare + onlineDriverTipShare) * 100) / 100;
    const onlineRestaurantCashCollectShare = isPickupValue ? totalAmountValue : Math.round((totalAmountValue - onlineDriverPayShare) * 100) / 100;

    const restIsCrave = Boolean(
      activeRest && (
        activeRest.name?.trim().toUpperCase() === 'THE CRAVE' ||
        activeRest.id === 'the_crave' ||
        activeRest.id === 'the-crave' ||
        activeRest.name?.trim().toLowerCase() === 'the crave'
      )
    );
    const isTestAccountOrRestaurant = Boolean(
      restIsCrave ||
      profile?.isTestAccount ||
      userEmailLower === 'appreview@thecrave.co.za' ||
      !paystackPublicKey?.trim().startsWith('pk_live_')
    );

    const verifiedLiveGateway =
      verifyData?.isLiveGateway === true &&
      verifyData?.gatewayMode === 'live' &&
      verifyData?.data?.domain !== 'test' &&
      !isTestAccountOrRestaurant;

    const resolvedGatewayMode: 'live' | 'test' = verifiedLiveGateway ? 'live' : 'test';
    const resolvedDomain: 'live' | 'test' = verifyData?.data?.domain === 'live' ? 'live' : 'test';
    const trimmedInstructions = (specialInstructionsValue || '').trim();

    const rawOrderData: any = {
      customerId: user?.uid || '',
      customerName: `${profile?.firstName || ''} ${profile?.lastName || ''}`.trim() || user?.displayName || 'Customer',
      customerEmail: profile?.email || user?.email || '',
      customerPhone: profile?.phone || '',
      restaurantId: cartSnapshot[0]?.restaurantId || activeRest?.id || '',
      restaurantName: cartSnapshot[0]?.restaurantName || activeRest?.name || '',
      isInformalSpot: isInformal,
      vatAmount: vatOnComm,
      platformCommissionFee: commFee,
      appliedCommissionPercentage: commPct,
      items: cartSnapshot.map(item => ({
        productId: item.productId,
        name: item.name,
        quantity: item.quantity,
        price: item.price,
        ...(typeof item.originalPrice === 'number' && item.originalPrice > 0 ? { originalPrice: item.originalPrice } : {}),
        ...(item.optionsText ? { optionsText: item.optionsText } : {}),
        ...(Array.isArray(item.selectedAddOns) && item.selectedAddOns.length > 0 ? { selectedAddOns: item.selectedAddOns } : {}),
        ...(Array.isArray(item.selectedExtras) && item.selectedExtras.length > 0 ? { selectedExtras: item.selectedExtras } : {}),
      })),
      totalAmount: totalAmountValue,
      deliveryFee: finalDeliveryFee,
      serviceFee: serviceFeeValue,
      smallOrderFee: smallOrderFeeValue,
      tipAmount: finalTipAmount,
      osmDistance: osmDistanceValue || 0,
      craveCreditsUsed: 0,
      paystackSubaccountCode: activeRest?.paystackSubaccountCode || '',
      paymentMethod: 'online',
      paymentStatus: 'completed',
      status: 'paid',
      isCollection: isPickupValue,
      orderType: isPickupValue ? 'collection' : 'delivery',
      driverType: isPlatformFleetOnline ? 'platform_fleet' : 'in_house',
      ...(isOver3KmBicycleFallbackOnline ? { dispatchedToPlatformDriver: true } : {}),
      driverPayShare: onlineDriverPayShare,
      platformDeliveryFeeShare: onlinePlatformDeliveryFeeShare,
      netDriverDeliveryShare: onlineDriverDeliveryNetShare,
      restaurantCashCollectShare: onlineRestaurantCashCollectShare,
      debtRepaidInOrder,
      ...(refundDebtRepaidInOrder > 0 ? { refundDebtRepaidInOrder } : {}),
      location: isPickupValue
        ? {
            lat: activeRest?.lat || 0,
            lng: activeRest?.lng || 0,
            address: `Customer Pick Up: ${activeRest?.address || activeRest?.name || 'Restaurant'}`,
            postalCode: ''
          }
        : (deliveryLocationValue || {
            lat: activeRest?.lat || 0,
            lng: activeRest?.lng || 0,
            address: activeRest?.address || activeRest?.name || 'Restaurant',
            postalCode: ''
          }),
      pickupLocation: {
        lat: activeRest?.lat || 0,
        lng: activeRest?.lng || 0,
        address: activeRest?.address || '',
        postalCode: ''
      },
      createdAt: now,
      specialInstructions: isPickupValue
        ? (trimmedInstructions ? `${collectionNote} ${trimmedInstructions}` : collectionNote)
        : trimmedInstructions,
      allergiesAndSpecialRequests: trimmedInstructions,
      paystackReference: reference,
      deliveryPin: pin,
      is_batched: isOnlineOrderBatched,
      batchId: resolvedOnlineBatchId,
      ...(isOnlineOrderBatched ? {
        isFirstInBatch: false,
        batchAddedOrder: true,
        batchStatus: candidateOrderValue?.batchStatus || 'pending',
        batchCreatedAt: candidateOrderValue?.batchCreatedAt || candidateOrderValue?.createdAt || now,
      } : {}),
      isTestOrder: !verifiedLiveGateway,
      isTestPayment: !verifiedLiveGateway,
      paymentMode: resolvedGatewayMode,
      paystackGatewayMode: resolvedGatewayMode,
      paystackDomain: resolvedDomain,
      paystackPublicKey: paystackPublicKey?.trim() ? `${paystackPublicKey.trim().slice(0, 12)}...` : '',
      paystackFeePlatformAbsorbed: true,
      paystackFeePlatformShareRatio: 1,
      paystackFeeRestaurantShareRatio: 0,
      ...(customerPushToken ? { customerPushToken } : {}),
    };

    return {
      sanitizedOrderData: stripUndefinedDeep(rawOrderData),
      isTestAccountOrRestaurant,
      customerPushToken,
      trimmedInstructions,
      now
    };
  };

  const persistVerifiedOnlineOrder = async ({
    reference,
    verifyData,
    cartSnapshot,
    activeRest,
    totalAmountValue,
    deliveryFeeValue,
    serviceFeeValue,
    smallOrderFeeValue,
    tipAmountValue,
    osmDistanceValue,
    isPickupValue,
    isGlobalCollectionValue,
    specialInstructionsValue,
    deliveryLocationValue,
    isBatchActiveValue,
    isBatchDiscountEligibleValue,
    candidateOrderValue,
    plannedRefundDebtRepaid = 0,
    plannedCodDebtRepaid = 0
  }: {
    reference: string;
    verifyData: any;
    cartSnapshot: CartItem[];
    activeRest: Restaurant | undefined | null;
    totalAmountValue: number;
    deliveryFeeValue: number;
    serviceFeeValue: number;
    smallOrderFeeValue: number;
    tipAmountValue: number;
    osmDistanceValue: number | null;
    isPickupValue: boolean;
    isGlobalCollectionValue: boolean;
    specialInstructionsValue: string;
    deliveryLocationValue: { lat: number; lng: number; address: string; postalCode?: string } | null | undefined;
    isBatchActiveValue: boolean;
    isBatchDiscountEligibleValue: boolean;
    candidateOrderValue: any;
    plannedRefundDebtRepaid?: number;
    plannedCodDebtRepaid?: number;
  }) => {
    let debtRepaidInOrder = 0;
    let refundDebtRepaidInOrder = 0;

    if (activeRest?.id && (plannedCodDebtRepaid > 0 || plannedRefundDebtRepaid > 0)) {
      try {
        const restRef = doc(db, 'restaurants', activeRest.id);
        await runTransaction(db, async (tx) => {
          const restSnap = await tx.get(restRef);
          if (!restSnap.exists()) return;
          const latestData = restSnap.data() as any;
          const restaurantDebtUpdate: Record<string, number> = {};

          const latestCodDebt = Math.max(0, Number(latestData?.pendingCodDebt || 0));
          if (latestCodDebt > 0 && plannedCodDebtRepaid > 0) {
            debtRepaidInOrder = Math.min(latestCodDebt, Math.round(plannedCodDebtRepaid * 100) / 100);
            restaurantDebtUpdate.pendingCodDebt = Math.max(
              0,
              Math.round((latestCodDebt - debtRepaidInOrder) * 100) / 100
            );
          }

          const latestRefundDebt = Math.max(0, Number(latestData?.pendingRefundDebt || 0));
          if (latestRefundDebt > 0 && plannedRefundDebtRepaid > 0) {
            refundDebtRepaidInOrder = Math.min(
              latestRefundDebt,
              Math.round(plannedRefundDebtRepaid * 100) / 100
            );
            restaurantDebtUpdate.pendingRefundDebt = Math.max(
              0,
              Math.round((latestRefundDebt - refundDebtRepaidInOrder) * 100) / 100
            );
          }

          if (Object.keys(restaurantDebtUpdate).length > 0) {
            tx.update(restRef, restaurantDebtUpdate);
          }
        });
      } catch (repayErr) {
        console.warn('Error updating restaurant debt repayment:', repayErr);
      }
    }

    const { sanitizedOrderData, trimmedInstructions, now } = buildPreparedOnlineOrderPayload({
      reference,
      verifyData,
      cartSnapshot,
      activeRest,
      totalAmountValue,
      deliveryFeeValue,
      serviceFeeValue,
      smallOrderFeeValue,
      tipAmountValue,
      osmDistanceValue,
      isPickupValue,
      isGlobalCollectionValue,
      specialInstructionsValue,
      deliveryLocationValue,
      isBatchActiveValue,
      candidateOrderValue,
      debtRepaidInOrder,
      refundDebtRepaidInOrder
    });

    let createdOrderId = '';
    let alreadyExisted = false;

    try {
      const lockSnap = await getDoc(doc(db, 'paystack_fulfilled_refs', reference));
      if (lockSnap.exists() && lockSnap.data()?.orderId) {
        createdOrderId = String(lockSnap.data()?.orderId || '');
        alreadyExisted = true;
      }
    } catch {
      // Proceed to customer-scoped check / atomic transaction below
    }

    if (!createdOrderId && (user?.uid || sanitizedOrderData.customerId)) {
      try {
        const customerUidForCheck = user?.uid || sanitizedOrderData.customerId;
        const existingOrderSnap = await getDocs(
          query(
            collection(db, 'orders'),
            where('customerId', '==', customerUidForCheck),
            where('paystackReference', '==', reference)
          )
        );
        if (!existingOrderSnap.empty) {
          createdOrderId = existingOrderSnap.docs[0].id;
          alreadyExisted = true;
        }
      } catch {
        // Fallback to atomic runTransaction below
      }
    }

    if (!createdOrderId) {
      const txResult = await runTransaction(db, async (tx) => {
        const lockRef = doc(db, 'paystack_fulfilled_refs', reference);
        const lockSnap = await tx.get(lockRef);
        if (lockSnap.exists()) {
          return {
            orderId: String(lockSnap.data()?.orderId || ''),
            existed: true
          };
        }
        const newOrderRef = doc(collection(db, 'orders'));
        tx.set(newOrderRef, sanitizedOrderData);
        tx.set(lockRef, {
          orderId: newOrderRef.id,
          reference,
          customerId: user?.uid || sanitizedOrderData.customerId || '',
          createdAt: now
        });
        return { orderId: newOrderRef.id, existed: false };
      });
      createdOrderId = txResult.orderId;
      alreadyExisted = txResult.existed;
    }

    if (!alreadyExisted && createdOrderId) {
      if (!isPickupValue && isBatchActiveValue && candidateOrderValue?.id && !String(candidateOrderValue.id).startsWith('sim-')) {
        const resolvedAnchorBatchId = candidateOrderValue.batchId || candidateOrderValue.id;
        if (!candidateOrderValue.batchId || candidateOrderValue.is_batched !== true) {
          authFetch('/api/orders/link-batch', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              anchorOrderId: candidateOrderValue.id,
              resolvedBatchId: resolvedAnchorBatchId,
            }),
          }).catch(() => {});
        }
      }
      const completeOrder = { id: createdOrderId, ...sanitizedOrderData } as IOrder;

      await notifyRestaurantOfNewOrder(createdOrderId, user).catch((error) =>
        console.error('[Order Push] Could not complete restaurant notification:', error)
      );

      await sendOrderReceipt(completeOrder);

      if (user?.uid) {
        const userRef = doc(db, 'users', user.uid);
        await updateDoc(userRef, {
          lastOrderDate: now,
          isUnpaid: false
        }).catch(() => {});
      }
    }

    setDoc(
      doc(db, 'pending_paystack_checkouts', reference),
      {
        reference,
        customerId: user?.uid || sanitizedOrderData.customerId || '',
        status: 'completed',
        orderId: createdOrderId,
        completedAt: now,
        lateWatchActive: false
      },
      { merge: true }
    ).catch(() => {});

    clearPendingPaystackDraft();
    setPendingRecoveryRef(null);
    setActiveLateWatchRef(null);
    setLatePaymentWaitModal(null);

    const rName = cartSnapshot[0]?.restaurantName || activeRest?.name || 'the restaurant';
    clearCart();
    setFulfillmentChoice(null);
    setPickupDeliveryValidationError(null);
    setPostOrderModal({
      id: createdOrderId,
      restaurantName: rName,
      text: trimmedInstructions
    });
  };

  const verifyPaystackWithRetry = async (
    reference: string,
    { maxAttempts = 4, initialDelayMs = 1500 }: { maxAttempts?: number; initialDelayMs?: number } = {}
  ): Promise<{ ok: boolean; pending?: boolean; paystackStatus?: string; message?: string; verifyData?: any }> => {
    const cleanRef = reference.trim();
    if (!cleanRef) {
      return { ok: false, pending: false, message: 'Missing payment reference.' };
    }

    let lastPending = false;
    let lastStatus = '';
    let lastMessage = 'Verification failed';

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      if (attempt > 1) {
        setPaymentStatusMessage(`Confirming payment with Paystack (attempt ${attempt}/${maxAttempts})...`);
        const waitMs = initialDelayMs + (attempt - 2) * 1000;
        await new Promise((r) => setTimeout(r, waitMs));
      }

      try {
        const verifyHeaders: Record<string, string> = {};
        if (user) {
          const tok = await user.getIdToken().catch(() => '');
          if (tok) verifyHeaders.Authorization = `Bearer ${tok}`;
        }
        const resp = await fetch(`/api/paystack/verify/${encodeURIComponent(cleanRef)}`, {
          headers: verifyHeaders
        });
        const data = await resp.json().catch(() => ({}));

        if (resp.ok && data?.status === 'success') {
          return { ok: true, verifyData: data };
        }

        if (resp.status === 202 || data?.status === 'pending') {
          lastPending = true;
          lastStatus = data?.paystackStatus || 'pending';
          lastMessage = data?.message || 'Payment is still confirming with Paystack.';
          continue;
        }

        lastPending = false;
        lastStatus = data?.paystackStatus || '';
        lastMessage = data?.message || `Verification failed with status ${resp.status}`;

        if (resp.status >= 500) {
          continue;
        }
        break;
      } catch (netErr: any) {
        lastMessage = netErr?.message || 'Network error while verifying with Paystack';
      }
    }

    return {
      ok: false,
      pending: lastPending,
      paystackStatus: lastStatus,
      message: lastMessage
    };
  };

  const recoverFromPaystackServer = async (
    candidateRefs: string[],
    expectedAmountZar?: number,
    draftCreatedAtMs?: number
  ): Promise<any[]> => {
    if (!user) return [];
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 8000);
    try {
      const idToken = await user.getIdToken();
      const resp = await fetch('/api/paystack/recover-recent', {
        method: 'POST',
        signal: controller.signal,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`
        },
        body: JSON.stringify({
          candidateReferences: candidateRefs.filter(Boolean),
          expectedAmount: expectedAmountZar && expectedAmountZar > 0 ? expectedAmountZar : 0,
          draftCreatedAtMs: typeof draftCreatedAtMs === 'number' && draftCreatedAtMs > 0 ? draftCreatedAtMs : 0,
          includeTest: Boolean(isTargetTheCrave && isAuthorizedTestUser)
        })
      });
      if (!resp.ok) return [];
      const data = await resp.json().catch(() => ({}));
      return Array.isArray(data?.matches) ? data.matches : [];
    } catch (err) {
      console.warn('[Paystack Recovery] Server recovery check failed:', err);
      return [];
    } finally {
      clearTimeout(timeoutId);
    }
  };

  const fulfillConfirmedPaystackPayment = async (
    reference: string,
    verifyData: any,
    draftSnapshot?: PendingPaystackDraft | null,
    plannedRefundDebtRepaid: number = 0,
    plannedCodDebtRepaid: number = 0
  ): Promise<boolean> => {
    if (fulfillingRefSet.current.has(reference)) return true;
    fulfillingRefSet.current.add(reference);
    try {
      const existingDraft = draftSnapshot || loadPendingPaystackDraft();
      if (existingDraft) {
        savePendingPaystackDraft({
          ...existingDraft,
          reference,
          confirmedVerifyData: verifyData
        });
      }

      const useDraft = Boolean(draftSnapshot && draftSnapshot.cartSnapshot?.length > 0);
      const restObj = useDraft
        ? restaurants.find(r => r.id === draftSnapshot!.restaurantId) || selectedRestaurant
        : (selectedRestaurant || restaurants.find(r => r.id === cart[0]?.restaurantId));

      await persistVerifiedOnlineOrder({
        reference,
        verifyData,
        cartSnapshot: useDraft ? draftSnapshot!.cartSnapshot : cart,
        activeRest: restObj,
        totalAmountValue: useDraft ? draftSnapshot!.totalAmountValue : totalPrice,
        deliveryFeeValue: useDraft ? draftSnapshot!.deliveryFeeValue : deliveryFee,
        serviceFeeValue: useDraft ? draftSnapshot!.serviceFeeValue : serviceFee,
        smallOrderFeeValue: useDraft ? draftSnapshot!.smallOrderFeeValue : smallOrderFee,
        tipAmountValue: useDraft ? draftSnapshot!.tipAmountValue : effectiveTipAmount,
        osmDistanceValue: useDraft ? draftSnapshot!.osmDistanceValue : osmDistance,
        isPickupValue: useDraft ? draftSnapshot!.isPickupValue : isPickupOrder,
        isGlobalCollectionValue: useDraft ? draftSnapshot!.isGlobalCollectionValue : isGlobalCollectionOrder,
        specialInstructionsValue: useDraft ? draftSnapshot!.specialInstructionsValue : specialInstructions,
        deliveryLocationValue: useDraft
          ? (draftSnapshot!.deliveryLocationValue || effectiveDeliveryLocation || profile?.location)
          : (effectiveDeliveryLocation || profile?.location),
        isBatchActiveValue: useDraft ? draftSnapshot!.isBatchActiveValue : isBatchActive,
        isBatchDiscountEligibleValue: false,
        candidateOrderValue: useDraft ? draftSnapshot!.candidateOrderValue : candidateOrder,
        plannedRefundDebtRepaid: useDraft ? draftSnapshot!.plannedRefundDebtRepaid : plannedRefundDebtRepaid,
        plannedCodDebtRepaid: useDraft ? draftSnapshot!.plannedCodDebtRepaid : plannedCodDebtRepaid
      });

      setPaymentErrorNotice(null);
      setPaymentStatusMessage(null);
      return true;
    } catch (saveErr: any) {
      console.error('Payment was confirmed by Paystack, but saving order encountered an error:', saveErr);
      setPaymentStatusMessage(null);
      setPaymentErrorNotice(
        `We confirmed payment (Ref: ${reference}), but saving the order hit a snag (${saveErr?.message || 'permission or network issue'}). Please try again.`
      );
      setPendingRecoveryRef(reference);
      setActiveLateWatchRef(reference);
      return false;
    } finally {
      fulfillingRefSet.current.delete(reference);
    }
  };

  const dismissLateWaitModalPermanently = (reference?: string) => {
    if (reference) {
      dismissedLateWaitRefsRef.current.add(reference);
      persistDismissedLateWaitRef(reference);
    }
    setLatePaymentWaitModal(null);
  };

  const startLatePaymentWatchAndPopup = async (
    reference: string,
    draftSnapshot: PendingPaystackDraft | null,
    triggerReason: string
  ) => {
    const fallbackExpMs = Date.now() + 60_000;
    const effectiveExpiresAtMs = draftSnapshot?.watchExpiresAtMs && draftSnapshot.watchExpiresAtMs > Date.now()
      ? draftSnapshot.watchExpiresAtMs
      : fallbackExpMs;

    const restName =
      draftSnapshot?.restaurantName ||
      selectedRestaurant?.name ||
      restaurants.find(r => r.id === cart[0]?.restaurantId)?.name ||
      'the restaurant';
    const orderTotal = draftSnapshot?.totalAmountValue ?? totalPrice;

    if (draftSnapshot) {
      savePendingPaystackDraft({
        ...draftSnapshot,
        reference,
        watchExpiresAtMs: effectiveExpiresAtMs
      });
    }

    setPendingRecoveryRef(reference);
    setActiveLateWatchRef(reference);
    setLateWatchSecondsLeft(Math.max(1, Math.ceil((effectiveExpiresAtMs - Date.now()) / 1000)));

    if (!dismissedLateWaitRefsRef.current.has(reference)) {
      setLatePaymentWaitModal({
        reference,
        restaurantName: restName,
        totalAmount: orderTotal,
        expiresAtMs: effectiveExpiresAtMs
      });
    }

    if (!user) return;
    try {
      const idToken = await user.getIdToken();
      const customerPushToken = typeof window !== 'undefined'
        ? ((window as any).NATIVE_PUSH_TOKEN || (window as any).expoPushToken || localStorage.getItem('crave_native_push_token') || undefined)
        : undefined;

      const resp = await fetch('/api/paystack/watch-attempt', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`
        },
        body: JSON.stringify({
          reference,
          restaurantId: draftSnapshot?.restaurantId || cart[0]?.restaurantId || selectedRestaurant?.id || '',
          restaurantName: restName,
          totalAmount: orderTotal,
          customerPushToken,
          isTestAccountOrRestaurant: draftSnapshot?.isTestAccountOrRestaurant,
          plannedRefundDebtRepaid: draftSnapshot?.plannedRefundDebtRepaid || 0,
          plannedCodDebtRepaid: draftSnapshot?.plannedCodDebtRepaid || 0,
          preparedOrderData: draftSnapshot?.preparedOrderData,
          triggerReason
        })
      });

      const data = await resp.json().catch(() => ({}));
      if (resp.ok && data?.status === 'completed' && data?.orderId) {
        setLatePaymentWaitModal(null);
        setActiveLateWatchRef(null);
        clearPendingPaystackDraft();
        clearCart();
        setFulfillmentChoice(null);
        setPickupDeliveryValidationError(null);
        setPostOrderModal({
          id: data.orderId,
          restaurantName: restName,
          text: draftSnapshot?.specialInstructionsValue || ''
        });
        return;
      }

      if (resp.ok && data?.status === 'confirmed_failed') {
        setLatePaymentWaitModal(null);
        setActiveLateWatchRef(null);
        setPaymentErrorNotice(
          `We checked with Paystack to see if your payment for ${restName} came through late, but unfortunately it failed. No order was placed.`
        );
        return;
      }

      if (resp.ok && typeof data?.expiresAtMs === 'number' && data.expiresAtMs > Date.now()) {
        if (draftSnapshot) {
          savePendingPaystackDraft({
            ...draftSnapshot,
            reference,
            watchExpiresAtMs: data.expiresAtMs
          });
        }
        if (!dismissedLateWaitRefsRef.current.has(reference)) {
          setLatePaymentWaitModal((prev) =>
            prev && prev.reference === reference ? { ...prev, expiresAtMs: data.expiresAtMs } : prev
          );
        }
      }
    } catch (watchErr) {
      console.warn('[Paystack Late Watch] Could not register server watch:', watchErr);
    }
  };

  const createPendingCheckoutSnapshot = async (
    freshRef: string,
    plannedRefundDebtRepaid: number,
    plannedCodDebtRepaid: number
  ): Promise<PendingPaystackDraft> => {
    const activeRest = selectedRestaurant || restaurants.find(r => r.id === cart[0]?.restaurantId);
    const prevDraft = loadPendingPaystackDraft();
    const sameContext =
      prevDraft &&
      prevDraft.customerId === (user?.uid || '') &&
      prevDraft.restaurantId === (cart[0]?.restaurantId || activeRest?.id || '');
    const checkedUnpaidRefs = sameContext && Array.isArray(prevDraft.checkedUnpaidRefs) ? prevDraft.checkedUnpaidRefs : [];
    const prevRefs = sameContext && Array.isArray(prevDraft.attemptedReferences) ? prevDraft.attemptedReferences : [];
    const attemptedReferences = Array.from(new Set([freshRef, ...prevRefs])).slice(0, 8);

    const { sanitizedOrderData, isTestAccountOrRestaurant, customerPushToken } = buildPreparedOnlineOrderPayload({
      reference: freshRef,
      verifyData: null,
      cartSnapshot: cart,
      activeRest,
      totalAmountValue: totalPrice,
      deliveryFeeValue: deliveryFee,
      serviceFeeValue: serviceFee,
      smallOrderFeeValue: smallOrderFee,
      tipAmountValue: effectiveTipAmount,
      osmDistanceValue: osmDistance,
      isPickupValue: isPickupOrder,
      isGlobalCollectionValue: isGlobalCollectionOrder,
      specialInstructionsValue: specialInstructions,
      deliveryLocationValue: effectiveDeliveryLocation || profile?.location || null,
      isBatchActiveValue: isBatchActive,
      candidateOrderValue: candidateOrder
        ? {
            id: candidateOrder.id,
            batchId: candidateOrder.batchId || null,
            customerId: candidateOrder.customerId,
            customerName: candidateOrder.customerName
          }
        : null,
      debtRepaidInOrder: 0,
      refundDebtRepaidInOrder: 0
    });

    const draft: PendingPaystackDraft = stripUndefinedDeep({
      reference: freshRef,
      attemptedReferences,
      checkedUnpaidRefs,
      customerId: user?.uid || '',
      customerEmail: (profile?.email || user?.email || '').trim().toLowerCase(),
      restaurantId: cart[0]?.restaurantId || activeRest?.id || '',
      restaurantName: cart[0]?.restaurantName || activeRest?.name || '',
      cartSnapshot: cart,
      totalAmountValue: totalPrice,
      deliveryFeeValue: deliveryFee,
      serviceFeeValue: serviceFee,
      smallOrderFeeValue: smallOrderFee,
      tipAmountValue: effectiveTipAmount,
      osmDistanceValue: osmDistance,
      isPickupValue: isPickupOrder,
      isGlobalCollectionValue: isGlobalCollectionOrder,
      specialInstructionsValue: specialInstructions,
      deliveryLocationValue: effectiveDeliveryLocation || profile?.location || null,
      isBatchActiveValue: isBatchActive,
      isBatchDiscountEligibleValue: false,
      candidateOrderValue: candidateOrder
        ? {
            id: candidateOrder.id,
            batchId: candidateOrder.batchId || null,
            customerId: candidateOrder.customerId,
            customerName: candidateOrder.customerName
          }
        : null,
      plannedRefundDebtRepaid,
      plannedCodDebtRepaid,
      createdAtMs: Date.now(),
      isTestAccountOrRestaurant,
      preparedOrderData: sanitizedOrderData
    });

    savePendingPaystackDraft(draft);
    setPendingRecoveryRef(freshRef);

    // Non-blocking Firestore snapshot so server watch & webhook always have the complete sanitized order payload
    try {
      await Promise.race([
        setDoc(doc(db, 'pending_paystack_checkouts', freshRef), stripUndefinedDeep({
          reference: freshRef,
          customerId: draft.customerId,
          customerEmail: draft.customerEmail,
          restaurantId: draft.restaurantId,
          restaurantName: draft.restaurantName,
          totalAmount: draft.totalAmountValue,
          ...(customerPushToken ? { customerPushToken } : {}),
          isTestAccountOrRestaurant,
          plannedRefundDebtRepaid,
          plannedCodDebtRepaid,
          preparedOrderData: sanitizedOrderData,
          status: 'pending',
          createdAt: new Date().toISOString()
        }), { merge: true }),
        new Promise((r) => setTimeout(r, 900))
      ]);
    } catch {
      // Non-blocking
    }

    return draft;
  };

  const handleBeforeOpenPaystack = async (
    plannedRefundDebtRepaid: number = 0,
    plannedCodDebtRepaid: number = 0
  ): Promise<string | null> => {
    setPaymentErrorNotice(null);

    if (outOfStockCartItems.length > 0) {
      const names = Array.from(new Set(outOfStockCartItems.map((i) => i.name))).join(', ');
      setPaymentErrorNotice(`Cannot proceed to payment: ${names} ${outOfStockCartItems.length === 1 ? 'is' : 'are'} currently out of stock. Please remove unavailable items first.`);
      return null;
    }

    try {
      // Automatic duplicate-charge protection before opening a new checkout window
      const existingDraft = loadPendingPaystackDraft();
      const sameCustomerDraft =
        existingDraft &&
        existingDraft.customerId === (user?.uid || '') &&
        existingDraft.restaurantId === (cart[0]?.restaurantId || selectedRestaurant?.id || '');

      if (sameCustomerDraft && existingDraft.confirmedVerifyData && existingDraft.reference) {
        setPaymentStatusMessage(`Confirmed your previous Paystack payment (Ref: ${existingDraft.reference}). Completing your order now...`);
        await fulfillConfirmedPaystackPayment(
          existingDraft.reference,
          existingDraft.confirmedVerifyData,
          existingDraft,
          plannedRefundDebtRepaid,
          plannedCodDebtRepaid
        );
        return null;
      }

      const alreadyCheckedSet = new Set(
        sameCustomerDraft && Array.isArray(existingDraft?.checkedUnpaidRefs) ? existingDraft.checkedUnpaidRefs : []
      );
      const candidateRefs: string[] = [];
      if (pendingRecoveryRef) candidateRefs.push(pendingRecoveryRef);
      if (existingDraft?.reference) candidateRefs.push(existingDraft.reference);
      if (Array.isArray(existingDraft?.attemptedReferences)) {
        candidateRefs.push(...existingDraft.attemptedReferences);
      }
      const uncheckedRefs = Array.from(new Set(candidateRefs.filter(Boolean)))
        .filter((ref) => !alreadyCheckedSet.has(ref))
        .slice(0, 6);

      if (uncheckedRefs.length > 0 && sameCustomerDraft) {
        setPaymentStatusMessage('Checking previous payment attempt with Paystack before charging...');
        const matches = await recoverFromPaystackServer(uncheckedRefs, totalPrice, existingDraft?.createdAtMs);
        if (matches.length > 0) {
          const bestMatch = matches[0];
          setPaymentStatusMessage(`Confirmed your previous Paystack payment (Ref: ${bestMatch.reference}). Completing your order now...`);
          await fulfillConfirmedPaystackPayment(
            bestMatch.reference,
            bestMatch,
            existingDraft,
            plannedRefundDebtRepaid,
            plannedCodDebtRepaid
          );
          return null;
        }
        // Mark these references as already checked & unpaid so subsequent taps open Paystack immediately
        savePendingPaystackDraft({
          ...existingDraft,
          checkedUnpaidRefs: Array.from(new Set([...(existingDraft.checkedUnpaidRefs || []), ...uncheckedRefs])).slice(0, 20),
          attemptedReferences: (existingDraft.attemptedReferences || []).filter((r) => !uncheckedRefs.includes(r))
        });
        setPendingRecoveryRef(null);
        setPaymentStatusMessage(null);
      }

      const freshRef = `CRV-${Date.now()}-${Math.random().toString(36).slice(2, 7).toUpperCase()}`;
      await createPendingCheckoutSnapshot(freshRef, plannedRefundDebtRepaid, plannedCodDebtRepaid);
      paystackOpenedAtRef.current = { reference: freshRef, openedAtMs: Date.now() };
      return freshRef;
    } finally {
      setPaymentStatusMessage(null);
    }
  };

  const handlePaymentSuccess = async (
    reference: string,
    plannedRefundDebtRepaid: number = 0,
    plannedCodDebtRepaid: number = 0
  ) => {
    setLoading(true);
    setPaymentErrorNotice(null);
    setPaymentStatusMessage('Confirming payment with Paystack...');
    try {
      const verifyResult = await verifyPaystackWithRetry(reference, { maxAttempts: 4, initialDelayMs: 1500 });

      if (verifyResult.ok && verifyResult.verifyData) {
        const currentDraft = loadPendingPaystackDraft();
        await fulfillConfirmedPaystackPayment(
          reference,
          verifyResult.verifyData,
          currentDraft && currentDraft.reference === reference ? currentDraft : null,
          plannedRefundDebtRepaid,
          plannedCodDebtRepaid
        );
        return;
      }

      const currentDraft = loadPendingPaystackDraft();
      const refs = Array.from(new Set([reference, ...(currentDraft?.attemptedReferences || [])]));
      const recovered = await recoverFromPaystackServer(refs, totalPrice);
      if (recovered.length > 0) {
        const best = recovered[0];
        await fulfillConfirmedPaystackPayment(
          best.reference,
          best,
          currentDraft,
          plannedRefundDebtRepaid,
          plannedCodDebtRepaid
        );
        return;
      }

      setPaymentStatusMessage(null);
      await startLatePaymentWatchAndPopup(
        reference,
        currentDraft,
        verifyResult.paystackStatus || 'onSuccess_unconfirmed'
      );
    } catch (err) {
      console.error('Failed to verify payment or save order:', err);
      setPaymentStatusMessage(null);
      const currentDraft = loadPendingPaystackDraft();
      await startLatePaymentWatchAndPopup(reference, currentDraft, 'onSuccess_error');
    } finally {
      setLoading(false);
    }
  };

  const handlePaystackModalClose = async (
    attemptedReference: string,
    plannedRefundDebtRepaid: number = 0,
    plannedCodDebtRepaid: number = 0
  ) => {
    if (!attemptedReference || fulfillingRefSet.current.has(attemptedReference)) {
      setLoading(false);
      return;
    }

    const openedInfo = paystackOpenedAtRef.current;
    const elapsedMs = openedInfo && openedInfo.reference === attemptedReference
      ? (Date.now() - openedInfo.openedAtMs)
      : 5000;

    setLoading(true);
    setPaymentStatusMessage('Checking with Paystack if your payment completed...');
    try {
      await new Promise((r) => setTimeout(r, 900));
      const checkRes = await verifyPaystackWithRetry(attemptedReference, { maxAttempts: 2, initialDelayMs: 1000 });
      const currentDraft = loadPendingPaystackDraft();

      if (checkRes.ok && checkRes.verifyData) {
        await fulfillConfirmedPaystackPayment(
          attemptedReference,
          checkRes.verifyData,
          currentDraft && currentDraft.reference === attemptedReference ? currentDraft : null,
          plannedRefundDebtRepaid,
          plannedCodDebtRepaid
        );
        return;
      }

      const refs = Array.from(new Set([attemptedReference, ...(currentDraft?.attemptedReferences || [])]));
      const recovered = await recoverFromPaystackServer(refs, totalPrice, currentDraft?.createdAtMs);
      if (recovered.length > 0) {
        const best = recovered[0];
        await fulfillConfirmedPaystackPayment(
          best.reference,
          best,
          currentDraft,
          plannedRefundDebtRepaid,
          plannedCodDebtRepaid
        );
        return;
      }

      setPaymentStatusMessage(null);
      const gwStatus = String(checkRes.paystackStatus || '').toLowerCase();
      const shouldStartLateCheck =
        ['failed', 'pending', 'ongoing', 'queued', 'processing', 'reversed'].includes(gwStatus) ||
        (gwStatus === 'abandoned' && elapsedMs >= 3000) ||
        (elapsedMs >= 4500 && gwStatus !== 'invalid_reference');

      if (shouldStartLateCheck) {
        await startLatePaymentWatchAndPopup(
          attemptedReference,
          currentDraft,
          gwStatus || 'popup_closed_after_attempt'
        );
      } else {
        // Popup closed/cancelled without payment: mark refs checked & unpaid so retrying Secure Checkout opens Paystack immediately
        if (currentDraft) {
          savePendingPaystackDraft({
            ...currentDraft,
            checkedUnpaidRefs: Array.from(new Set([...(currentDraft.checkedUnpaidRefs || []), ...refs])).slice(0, 20),
            attemptedReferences: (currentDraft.attemptedReferences || []).filter((r) => !refs.includes(r))
          });
        }
        setPendingRecoveryRef(null);
      }
    } catch (err) {
      console.warn('[Paystack onClose] Verification check note:', err);
      setPaymentStatusMessage(null);
    } finally {
      setLoading(false);
    }
  };

  // Real-time countdown inside the "Checking Your Payment..." wait popup
  useEffect(() => {
    if (!latePaymentWaitModal) return;
    const updateTick = () => {
      const secs = Math.max(1, Math.ceil((latePaymentWaitModal.expiresAtMs - Date.now()) / 1000));
      setLateWatchSecondsLeft(secs);
    };
    updateTick();
    const timer = setInterval(updateTick, 1000);
    return () => clearInterval(timer);
  }, [latePaymentWaitModal]);

  // Real-time Firestore listener for server/webhook late payment resolution
  useEffect(() => {
    if (!activeLateWatchRef || !db) return;
    const watchDocRef = doc(db, 'pending_paystack_checkouts', activeLateWatchRef);
    const unsubscribe = onSnapshot(watchDocRef, (snap) => {
      if (!snap.exists()) return;
      const data = snap.data() as any;

      if (data.status === 'completed' && data.orderId) {
        setLatePaymentWaitModal(null);
        setActiveLateWatchRef(null);
        setPendingRecoveryRef(null);
        setPaymentErrorNotice(null);
        setPaymentStatusMessage(null);
        clearPendingPaystackDraft();
        clearCart();
        setFulfillmentChoice(null);
        setPickupDeliveryValidationError(null);
        setPostOrderModal({
          id: String(data.orderId),
          restaurantName: String(data.restaurantName || selectedRestaurant?.name || 'the restaurant'),
          text: String(data.preparedOrderData?.allergiesAndSpecialRequests || '')
        });
      } else if (data.status === 'confirmed_failed') {
        setLatePaymentWaitModal(null);
        setActiveLateWatchRef(null);
        setPaymentStatusMessage(null);
        clearPendingPaystackDraft();
        const restLabel = String(data.restaurantName || selectedRestaurant?.name || 'the restaurant');
        setPaymentErrorNotice(
          `We checked if your payment for ${restLabel} came through late, but unfortunately it failed. No order was placed.`
        );
      }
    });

    return () => unsubscribe();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeLateWatchRef]);

  // Auto-recover pending checkout after mobile bank / 3DS page reload or interrupted session
  useEffect(() => {
    if (!user?.uid || restaurants.length === 0) return;
    const savedDraft = loadPendingPaystackDraft();
    if (!savedDraft || savedDraft.customerId !== user.uid) return;
    if (recoveryCheckedOnMountRef.current === savedDraft.reference) return;
    recoveryCheckedOnMountRef.current = savedDraft.reference;

    let cancelled = false;
    (async () => {
      if (savedDraft.confirmedVerifyData) {
        if (!cancelled) {
          await fulfillConfirmedPaystackPayment(
            savedDraft.reference,
            savedDraft.confirmedVerifyData,
            savedDraft,
            savedDraft.plannedRefundDebtRepaid || 0,
            savedDraft.plannedCodDebtRepaid || 0
          );
        }
        return;
      }

      const alreadyCheckedOnMount = new Set(savedDraft.checkedUnpaidRefs || []);
      const refs = Array.from(new Set([savedDraft.reference, ...(savedDraft.attemptedReferences || [])]))
        .filter((r) => !alreadyCheckedOnMount.has(r));
      if (refs.length === 0) return;
      const matches = await recoverFromPaystackServer(refs, savedDraft.totalAmountValue, savedDraft.createdAtMs);
      if (!cancelled && matches.length > 0) {
        const best = matches[0];
        await fulfillConfirmedPaystackPayment(
          best.reference,
          best,
          savedDraft,
          savedDraft.plannedRefundDebtRepaid || 0,
          savedDraft.plannedCodDebtRepaid || 0
        );
        return;
      }

      if (!cancelled && savedDraft.watchExpiresAtMs && Date.now() < savedDraft.watchExpiresAtMs + 15_000) {
        setActiveLateWatchRef(savedDraft.reference);
        if (!dismissedLateWaitRefsRef.current.has(savedDraft.reference) && Date.now() < savedDraft.watchExpiresAtMs) {
          setLatePaymentWaitModal({
            reference: savedDraft.reference,
            restaurantName: savedDraft.restaurantName || 'the restaurant',
            totalAmount: savedDraft.totalAmountValue,
            expiresAtMs: savedDraft.watchExpiresAtMs
          });
        }
      }
    })();

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.uid, restaurants.length]);

  // 5-minute batching runs silently in the background and is intentionally never shown to customers.

  if (authLoading) {
    return (
      <div className="flex flex-col justify-center items-center h-screen bg-bg-light gap-4">
        <Loader2 className="animate-spin text-primary" size={48} />
        <p className="text-text-dim font-bold animate-pulse text-sm text-center px-6">Accessing The Crave Network...</p>
      </div>
    );
  }

  return (
    <div className="relative min-h-screen">
      {/* Closable Full-Screen Google Maps Modal */}
      <AnimatePresence>
        {(showFullScreenMapModal || showLocationModal) && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[100] w-screen h-screen bg-stone-950 flex flex-col overflow-hidden"
          >
            {/* Top Navigation & Header */}
            <div className="relative z-20 flex items-center justify-between px-4 sm:px-6 py-3 bg-stone-950/95 backdrop-blur-md border-b border-white/10 shrink-0">
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => {
                    setShowFullScreenMapModal(false);
                    setShowLocationModal(false);
                  }}
                  className="flex items-center gap-2 px-3.5 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-white font-bold text-xs cursor-pointer transition-colors"
                >
                  <ArrowLeft size={16} />
                  <span>Close Map</span>
                </button>
                <div>
                  <h2 className="text-sm sm:text-base font-black uppercase tracking-wider text-white flex items-center gap-2">
                    <MapPin size={16} className="text-amber-400" />
                    <span>Confirm Delivery Pin On Map</span>
                  </h2>
                  <p className="text-[10px] text-white/50 hidden sm:block">
                    Drag the pin or tap the map to set your exact delivery drop-off point
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setShowFullScreenMapModal(false);
                    setShowLocationModal(false);
                  }}
                  className="p-2 rounded-full bg-white/10 hover:bg-white/20 text-white/70 hover:text-white cursor-pointer transition-colors"
                  title="Close Map"
                >
                  <X size={18} />
                </button>
              </div>
            </div>

            {/* Map Area */}
            <div className="relative flex-1 w-full h-full overflow-hidden">
              {/* Floating Search Bar */}
              <div className="absolute top-3 left-4 right-4 sm:left-6 sm:w-96 z-[1000] pointer-events-auto">
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    const q = fullScreenMapSearch.trim();
                    if (!q || q.length < 2) return;
                    const seq = ++fullScreenSearchSeqRef.current;
                    setIsSearchingFullScreenMap(true);
                    try {
                      const refLat = effectiveDeliveryLocation?.lat ?? detectedGpsLocation?.lat ?? profile?.location?.lat;
                      const refLng = effectiveDeliveryLocation?.lng ?? detectedGpsLocation?.lng ?? profile?.location?.lng;
                      const results = await searchSouthAfricanPlaces(q, { userLat: refLat, userLng: refLng });
                      if (seq === fullScreenSearchSeqRef.current) {
                        setFullScreenSearchResults(results || []);
                      }
                    } catch (err) {
                      console.warn('Map search error:', err);
                    } finally {
                      if (seq === fullScreenSearchSeqRef.current) {
                        setIsSearchingFullScreenMap(false);
                      }
                    }
                  }}
                  className="relative"
                >
                  <div className="flex items-center bg-stone-900/90 backdrop-blur-md border border-white/20 rounded-2xl px-3 py-2 shadow-2xl">
                    <Search size={15} className="text-amber-400 shrink-0 mr-2" />
                    <input
                      type="text"
                      value={fullScreenMapSearch}
                      onChange={(e) => {
                        setFullScreenMapSearch(e.target.value);
                      }}
                      placeholder="Search street, area, ward, or landmark..."
                      className="flex-1 bg-transparent text-xs text-white placeholder-white/40 focus:outline-none font-medium"
                    />
                    {isSearchingFullScreenMap && (
                      <Loader2 size={14} className="animate-spin text-amber-400 shrink-0 ml-2" />
                    )}
                    {fullScreenMapSearch && !isSearchingFullScreenMap && (
                      <button
                        type="button"
                        onClick={() => {
                          setFullScreenMapSearch('');
                          setFullScreenSearchResults([]);
                        }}
                        className="text-white/40 hover:text-white p-1"
                      >
                        <X size={12} />
                      </button>
                    )}
                  </div>
                </form>

                {fullScreenSearchResults.length > 0 && (
                  <div className="mt-1.5 bg-stone-900/95 backdrop-blur-xl border border-white/15 rounded-2xl overflow-hidden divide-y divide-white/10 max-h-52 overflow-y-auto shadow-2xl">
                    {fullScreenSearchResults.map((res, i) => (
                      <button
                        key={i}
                        type="button"
                        onClick={() => {
                          const lat = parseFloat(res.lat);
                          const lng = parseFloat(res.lon);
                          handleFullScreenPinChange(lat, lng, res.display_name);
                          setFullScreenSearchResults([]);
                          setFullScreenMapSearch(res.display_name);
                        }}
                        className="w-full text-left p-2.5 hover:bg-emerald-500/20 text-xs text-white transition-colors flex items-start gap-2 cursor-pointer"
                      >
                        <MapPin size={14} className="text-amber-400 shrink-0 mt-0.5" />
                        <div className="min-w-0 flex-1">
                          <div className="font-bold text-white text-xs truncate">
                            {res.display_name}
                          </div>
                          {res.subTitle && (
                            <div className="text-[10px] text-amber-300/80 font-medium truncate mt-0.5">
                              {res.category ? `${res.category} • ` : ''}{res.subTitle}
                            </div>
                          )}
                        </div>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* Full Bleed Map Container */}
              <MapContainer
                center={[fullScreenPin.lat, fullScreenPin.lng]}
                zoom={16}
                style={{ height: '100%', width: '100%' }}
                zoomControl={false}
              >
                <TileLayer
                  url={getMapTileConfig().url}
                  attribution={getMapTileConfig().attribution}
                  maxZoom={19}
                />
                <Marker
                  position={[fullScreenPin.lat, fullScreenPin.lng]}
                  draggable={true}
                  eventHandlers={{
                    dragend: (e) => {
                      const marker = e.target;
                      const pos = marker.getLatLng();
                      handleFullScreenPinChange(pos.lat, pos.lng);
                    }
                  }}
                />
                <RecenterOrderMap lat={fullScreenPin.lat} lng={fullScreenPin.lng} />
                <SignedStoreMarkers
                  restaurants={restaurants}
                  onSelectRestaurant={(rest) => {
                    setSelectedRestaurant(rest);
                    setSelectedMenuId(null);
                  }}
                />
                <OrderMapClickHandler onSelectLocation={(lat, lng) => handleFullScreenPinChange(lat, lng)} />
              </MapContainer>

              {/* Snap to Device GPS Button */}
              <button
                type="button"
                onClick={async () => {
                  const gps = await redetectGpsLocation(false, { preserveExistingChoice: true });
                  if (gps?.lat && gps?.lng) {
                    handleFullScreenPinChange(gps.lat, gps.lng, gps.address);
                  } else if (detectedGpsLocation?.lat && detectedGpsLocation?.lng) {
                    handleFullScreenPinChange(detectedGpsLocation.lat, detectedGpsLocation.lng, detectedGpsLocation.address);
                  }
                }}
                className="absolute bottom-32 sm:bottom-28 right-4 sm:right-6 z-[1000] p-3 rounded-2xl bg-stone-900/90 backdrop-blur-md border border-white/20 text-emerald-400 hover:text-emerald-300 hover:bg-stone-800 shadow-2xl cursor-pointer flex items-center gap-2 text-xs font-bold transition-transform active:scale-95"
                title="Snap Pin to My Live GPS Location"
              >
                <Navigation size={18} className={cn(isAnalyzingLocation && "animate-spin")} />
                <span className="hidden sm:inline">My GPS Location</span>
              </button>

              {/* Floating Bottom Confirmation Card */}
              <div className="absolute bottom-4 left-4 right-4 sm:left-1/2 sm:-translate-x-1/2 sm:w-[500px] z-[1000] bg-stone-950/95 backdrop-blur-xl border border-white/20 rounded-3xl p-4 sm:p-5 shadow-2xl pointer-events-auto">
                <div className="flex items-center justify-between mb-1.5">
                  <div className="flex items-center gap-1.5">
                    <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                    <span className="text-[10px] font-black uppercase tracking-wider text-emerald-400">
                      Pinned Delivery Spot
                    </span>
                  </div>
                  {isGeocodingFullScreenPin && (
                    <span className="text-[10px] text-amber-300 font-bold animate-pulse flex items-center gap-1">
                      <Loader2 size={10} className="animate-spin" /> Resolving address…
                    </span>
                  )}
                </div>

                <p className="text-xs sm:text-sm font-bold text-white break-words line-clamp-2 mb-2">
                  {fullScreenPin.address || `${fullScreenPin.lat.toFixed(5)}, ${fullScreenPin.lng.toFixed(5)}`}
                </p>

                <p className="text-[10px] text-white/50 mb-3 flex items-center gap-1">
                  💡 Move the pin to your exact gate or door to ensure prompt delivery.
                </p>

                <button
                  type="button"
                  onClick={handleConfirmFullScreenPin}
                  className="w-full py-3.5 bg-emerald-400 hover:bg-emerald-300 text-stone-950 font-black text-xs sm:text-sm uppercase tracking-wider rounded-2xl shadow-xl flex items-center justify-center gap-2 cursor-pointer transition-all active:scale-[0.99]"
                >
                  <Check size={18} strokeWidth={3} />
                  <span>Confirm Delivery Location</span>
                </button>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Profile Creation Modal Before Payment */}
      <AnimatePresence>
        {showProfileRequiredModal && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 bg-black/85 backdrop-blur-md flex items-center justify-center p-4 overflow-y-auto py-8"
            onClick={() => setShowProfileRequiredModal(false)}
          >
            <motion.div
              initial={{ scale: 0.9, y: 20 }}
              animate={{ scale: 1, y: 0 }}
              exit={{ scale: 0.9, y: 20 }}
              className="bg-stone-900 border border-primary/30 rounded-[2.5rem] max-w-lg w-full p-6 sm:p-8 shadow-2xl relative overflow-hidden text-left"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between mb-6">
                <div className="flex items-center gap-3">
                  <div className="w-12 h-12 rounded-2xl bg-primary/20 border border-primary/30 text-primary flex items-center justify-center shrink-0">
                    <UserPlus size={24} />
                  </div>
                  <div>
                    <h3 className="text-xl font-black text-white italic uppercase tracking-tight">Create Profile Before Payment</h3>
                    <p className="text-[10px] text-primary font-bold uppercase tracking-widest">Customer Details Required for Order &amp; Receipt</p>
                  </div>
                </div>
                <button
                  onClick={() => setShowProfileRequiredModal(false)}
                  className="p-2 hover:bg-white/10 rounded-full text-white/40 hover:text-white transition-colors cursor-pointer"
                >
                  <X size={20} />
                </button>
              </div>

              {!user ? (
                <div className="space-y-4 mb-6">
                  <div className="p-4 rounded-2xl bg-amber-500/10 border border-amber-500/30 text-amber-200 text-xs font-semibold leading-relaxed">
                    🔑 You are currently browsing as a guest. Please sign in or create an account to save your customer profile and proceed to secure payment.
                  </div>
                  <button
                    onClick={() => navigate(`/login?redirect=${encodeURIComponent('/order')}`)}
                    className="w-full py-4 bg-primary hover:bg-primary-dark text-white font-bold text-sm uppercase tracking-wider rounded-xl transition-all shadow-lg flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <LogIn size={18} />
                    <span>Sign In or Register Account</span>
                  </button>
                </div>
              ) : (
                <form onSubmit={handleSaveProfileAndProceed} className="space-y-4">
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[10px] font-black uppercase text-stone-400 tracking-wider mb-1">First Name *</label>
                      <input
                        type="text"
                        required
                        value={profileForm.firstName}
                        onChange={(e) => setProfileForm(p => ({ ...p, firstName: e.target.value }))}
                        placeholder="e.g. John"
                        className="w-full bg-black/50 border border-white/15 rounded-xl px-3.5 py-3 text-sm text-white focus:outline-none focus:border-primary"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-black uppercase text-stone-400 tracking-wider mb-1">Last Name *</label>
                      <input
                        type="text"
                        required
                        value={profileForm.lastName}
                        onChange={(e) => setProfileForm(p => ({ ...p, lastName: e.target.value }))}
                        placeholder="e.g. Dlamini"
                        className="w-full bg-black/50 border border-white/15 rounded-xl px-3.5 py-3 text-sm text-white focus:outline-none focus:border-primary"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-[10px] font-black uppercase text-stone-400 tracking-wider mb-1">Phone Number (WhatsApp / Mobile) *</label>
                    <input
                      type="tel"
                      required
                      value={profileForm.phone}
                      onChange={(e) => setProfileForm(p => ({ ...p, phone: e.target.value }))}
                      placeholder="e.g. 071 234 5678"
                      className="w-full bg-black/50 border border-white/15 rounded-xl px-3.5 py-3 text-sm text-white focus:outline-none focus:border-primary"
                    />
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="block text-[10px] font-black uppercase text-stone-400 tracking-wider">Delivery Address *</label>
                      <button
                        type="button"
                        onClick={() => {
                          setShowProfileRequiredModal(false);
                          openFullScreenMap();
                        }}
                        className="text-[10px] text-primary font-bold hover:underline flex items-center gap-1 cursor-pointer"
                      >
                        <Compass size={12} /> Detect / Pin on Map
                      </button>
                    </div>
                    <input
                      type="text"
                      required
                      value={profileForm.address}
                      onChange={(e) => setProfileForm(p => ({ ...p, address: e.target.value }))}
                      placeholder="Street address, area, or suburb..."
                      className="w-full bg-black/50 border border-white/15 rounded-xl px-3.5 py-3 text-sm text-white focus:outline-none focus:border-primary"
                    />
                  </div>

                  <div className="pt-2">
                    <button
                      type="submit"
                      disabled={isSavingProfileBeforePayment}
                      className="w-full py-4 bg-primary hover:bg-primary-dark text-white font-black text-sm uppercase tracking-wider rounded-xl transition-all shadow-xl flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                    >
                      {isSavingProfileBeforePayment ? <Loader2 className="animate-spin" /> : <CheckCircle2 size={18} />}
                      <span>{isSavingProfileBeforePayment ? 'Saving Profile...' : 'Save Profile & Proceed to Payment'}</span>
                    </button>
                  </div>
                </form>
              )}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Auth Required Modal for Promotional Links & QR Visitors */}
      <AnimatePresence>
        {authRequiredModal?.show && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 bg-black/80 backdrop-blur-md flex items-center justify-center p-4"
            onClick={() => setAuthRequiredModal(null)}
          >
            <motion.div
              initial={{ scale: 0.9, y: 20 }}
              animate={{ scale: 1, y: 0 }}
              exit={{ scale: 0.9, y: 20 }}
              className="bg-stone-900 border border-white/10 rounded-3xl max-w-md w-full p-6 text-center shadow-2xl relative overflow-hidden"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="w-16 h-16 rounded-2xl bg-amber-500/10 border border-amber-500/20 text-amber-400 flex items-center justify-center mx-auto mb-4">
                <LogIn size={32} />
              </div>
              <h3 className="text-xl font-black text-white italic uppercase tracking-tight mb-2">
                Sign In Required
              </h3>
              <p className="text-xs text-stone-300 leading-relaxed mb-6 font-medium">
                Please sign in or create a Crave account to check if your location is within <span className="text-amber-400 font-bold">{authRequiredModal.restaurantName}</span>'s delivery range and start adding food to your cart.
              </p>
              <div className="flex flex-col gap-2.5">
                <button
                  onClick={() => {
                    const rId = authRequiredModal.restaurantId || selectedRestaurant?.id;
                    const redirectParam = rId ? `/order?restaurantId=${rId}` : '/order';
                    navigate(`/login?redirect=${encodeURIComponent(redirectParam)}`);
                    setAuthRequiredModal(null);
                  }}
                  className="w-full bg-primary hover:bg-primary/90 text-white font-bold py-3 px-4 rounded-xl text-xs flex items-center justify-center gap-2 shadow-lg cursor-pointer transition-all"
                >
                  <LogIn size={16} />
                  Sign In or Create Account
                </button>
                <button
                  onClick={() => setAuthRequiredModal(null)}
                  className="w-full bg-white/5 hover:bg-white/10 text-stone-400 font-bold py-2.5 px-4 rounded-xl text-xs cursor-pointer transition-all"
                >
                  Continue Browsing Menu
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Out of Delivery Range Modal */}
      <AnimatePresence>
        {outOfRangeModal?.show && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 bg-black/80 backdrop-blur-md flex items-center justify-center p-4"
            onClick={() => setOutOfRangeModal(null)}
          >
            <motion.div
              initial={{ scale: 0.9, y: 20 }}
              animate={{ scale: 1, y: 0 }}
              exit={{ scale: 0.9, y: 20 }}
              className="bg-stone-900 border border-white/10 rounded-3xl max-w-md w-full p-6 text-center shadow-2xl relative overflow-hidden"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="w-16 h-16 rounded-2xl bg-red-500/10 border border-red-500/20 text-red-400 flex items-center justify-center mx-auto mb-4">
                <AlertCircle size={32} />
              </div>
              <h3 className="text-xl font-black text-white italic uppercase tracking-tight mb-2">
                Outside Delivery Area
              </h3>
              <p className="text-xs text-stone-300 leading-relaxed mb-6 font-medium">
                Your current delivery location is <span className="text-red-400 font-bold">{outOfRangeModal.distanceKm?.toFixed(1)} km</span> away from <span className="text-white font-bold">{outOfRangeModal.restaurantName}</span>, which exceeds their maximum delivery perimeter of <span className="text-amber-400 font-bold">{outOfRangeModal.maxRadiusKm || 6} km</span>.
              </p>
              <div className="flex flex-col gap-2.5">
                <button
                  onClick={() => {
                    setOutOfRangeModal(null);
                    openFullScreenMap();
                  }}
                  className="w-full bg-red-500 hover:bg-red-600 text-white font-bold py-3 px-4 rounded-xl text-xs flex items-center justify-center gap-2 shadow-lg cursor-pointer transition-all"
                >
                  <MapPin size={16} />
                  Change Delivery Location
                </button>
                <button
                  onClick={() => {
                    setOutOfRangeModal(null);
                    setView('restaurants');
                  }}
                  className="w-full bg-white/5 hover:bg-white/10 text-stone-300 font-bold py-2.5 px-4 rounded-xl text-xs cursor-pointer transition-all border border-white/10"
                >
                  Browse Nearby Outlets
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Background Layer */}
      <div className="fixed inset-0 z-0 bg-[#0a0a0a] pointer-events-none">
        <div 
          className="absolute inset-0 bg-cover bg-center bg-no-repeat opacity-25"
          style={{ backgroundImage: `url('https://images.unsplash.com/photo-1555396273-367ea4eb4db5?auto=format&fit=crop&q=80&w=2074')` }}
        />
        <div className="absolute inset-0 bg-gradient-to-b from-black/75 via-stone-950/85 to-black/95" />
      </div>

      <div className="relative z-10 max-w-6xl mx-auto px-4 pt-6 md:pt-10 pb-8 flex flex-col">
        {/* Navigation Breadcrumbs / Header */}
        <div className="mb-12 flex flex-col md:flex-row md:items-center justify-between gap-6 border-b border-white/5 pb-6">
          <div>
            <div className="flex items-center gap-4 mb-2">
              <AnimatePresence mode="wait">
                {view !== 'restaurants' && (
                  <motion.button
                    initial={{ opacity: 0, x: -10 }}
                    animate={{ opacity: 1, x: 0 }}
                    exit={{ opacity: 0, x: -10 }}
                    onClick={() => {
                      if (view === 'cart') {
                        setView('menu');
                      } else if (view === 'menu' && restaurantMenus.length > 0 && selectedMenuId) {
                        setSelectedMenuId(null);
                      } else {
                        setSelectedMenuId(null);
                        setView('restaurants');
                      }
                    }}
                    className="p-2 bg-white/5 hover:bg-white/10 rounded-full text-white/60 hover:text-white transition-all cursor-pointer"
                  >
                    <ArrowLeft size={20} />
                  </motion.button>
                )}
              </AnimatePresence>
              <h1 className="text-4xl md:text-5xl font-black text-white tracking-tighter uppercase italic leading-none">
                {view === 'restaurants' ? 'Choose Restaurant' : view === 'menu' ? selectedRestaurant?.name : 'Your Selection'}
              </h1>
            </div>
            {view === 'menu' && selectedRestaurant ? (
              <div className="text-white/60 font-bold uppercase tracking-wider text-[11px] ml-1 flex items-center gap-3 flex-wrap mt-2">
                <span className="text-primary font-black">{selectedRestaurant.category || 'CATERING'}</span>
                {activeSelectedMenu && (
                  <>
                    <span className="text-white/20">•</span>
                    <span className="px-2.5 py-0.5 rounded-full bg-indigo-500/20 border border-indigo-400/30 text-indigo-200 font-black flex items-center gap-1">
                      <span>{activeSelectedMenu.emoji || '🍽️'}</span>
                      <span>{activeSelectedMenu.name} Menu</span>
                    </span>
                  </>
                )}
                <span className="text-white/20">•</span>
                <span className="flex items-center gap-1 text-amber-400 font-extrabold">
                  <Star size={12} className="fill-amber-400 text-amber-400 shrink-0" />
                  {formatRestaurantRating(selectedRestaurant)}
                  {selectedRestaurant.ratingCount && selectedRestaurant.ratingCount > 0 ? (
                    <span className="text-amber-400/70 font-semibold text-[10px]">({selectedRestaurant.ratingCount})</span>
                  ) : null}
                </span>
                <span className="text-white/20">•</span>
                <span className="flex items-center gap-1 text-white/80 font-extrabold">
                  <MapPin size={12} className="text-primary shrink-0" />
                  {(() => {
                    const activeLoc = effectiveDeliveryLocation || profile?.location;
                    return (activeLoc?.lat && activeLoc?.lng && selectedRestaurant.lat && selectedRestaurant.lng)
                      ? `${getDistance(activeLoc.lat, activeLoc.lng, selectedRestaurant.lat, selectedRestaurant.lng).toFixed(1)} km away`
                      : 'Distance N/A';
                  })()}
                </span>
              </div>
            ) : (
              <p className="text-white/40 font-bold uppercase tracking-[0.2em] text-[10px] ml-1">
                {view === 'restaurants' ? 'Select a partner restaurant' : 'Review your order items'}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={() => setTutorialReplayNonce((n) => n + 1)}
            className="self-start md:self-center min-h-[44px] px-4 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/15 text-xs font-bold text-white/85 hover:text-white transition-colors whitespace-nowrap shrink-0 flex items-center gap-2 cursor-pointer"
            title="Show interactive ordering guide"
          >
            <HelpCircle size={15} className="text-[#f58220] shrink-0" />
            <span>How to Order</span>
          </button>
        </div>

        {view === 'restaurants' && (
          <section data-tutorial="delivery-location" className="mb-7 rounded-2xl border border-emerald-400/25 bg-stone-950/80 p-4 md:p-5 text-white shadow-xl" aria-label="Delivery location">
            <div className="flex flex-col gap-4">
              {/* Header and 3 Choice Buttons */}
              <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3 border-b border-white/10 pb-3">
                <div className="flex items-center gap-2">
                  <MapPin size={18} className="text-emerald-400 shrink-0" />
                  <h2 className="text-sm font-black uppercase tracking-wider text-white">Confirm your delivery location</h2>
                  {isAnalyzingLocation && activeLocationMode === 'current' && (
                    <span className="text-[10px] font-bold uppercase text-amber-300 animate-pulse flex items-center gap-1">
                      <Loader2 size={11} className="animate-spin" /> Locating…
                    </span>
                  )}
                </div>

                {/* The 3 Mutually Segregated Buttons */}
                <div className="flex flex-wrap items-center gap-2">
                  {/* Button 1: Use Current Location */}
                  <button
                    type="button"
                    onClick={() => {
                      setActiveLocationMode('current');
                      if (detectedGpsLocation && detectedGpsLocation.origin !== 'map') {
                        handleSelectTemporaryLocation();
                      } else {
                        redetectGpsLocation(false);
                      }
                    }}
                    className={cn(
                      "rounded-xl px-3 py-2 text-[11px] font-black uppercase tracking-wide flex items-center gap-1.5 transition-all cursor-pointer shadow-sm",
                      activeLocationMode === 'current'
                        ? "bg-emerald-400 text-stone-950 shadow-emerald-400/25 ring-2 ring-emerald-400/50"
                        : "border border-white/10 bg-white/5 text-white/70 hover:bg-white/10 hover:text-white"
                    )}
                  >
                    <Navigation size={12} className={cn("shrink-0", isAnalyzingLocation && activeLocationMode === 'current' && "animate-spin")} />
                    <span>Use current location</span>
                  </button>

                  {/* Button 2: Use Profile Location */}
                  <button
                    type="button"
                    onClick={() => {
                      setActiveLocationMode('profile');
                      if (profile?.location?.lat && profile?.location?.lng && profile?.location?.address) {
                        handleSelectProfileLocation();
                      }
                    }}
                    className={cn(
                      "rounded-xl px-3 py-2 text-[11px] font-black uppercase tracking-wide flex items-center gap-1.5 transition-all cursor-pointer shadow-sm",
                      activeLocationMode === 'profile'
                        ? "bg-primary text-white shadow-primary/25 ring-2 ring-primary/50"
                        : "border border-white/10 bg-white/5 text-white/70 hover:bg-white/10 hover:text-white"
                    )}
                  >
                    <UserCheck size={12} className="shrink-0 text-primary" />
                    <span>Use profile location</span>
                  </button>

                  {/* Button 3: Confirm on Map */}
                  <button
                    type="button"
                    onClick={() => {
                      setActiveLocationMode('map');
                      openFullScreenMap();
                    }}
                    className={cn(
                      "rounded-xl px-3 py-2 text-[11px] font-black uppercase tracking-wide flex items-center gap-1.5 transition-all cursor-pointer shadow-sm",
                      activeLocationMode === 'map'
                        ? "bg-amber-400 text-stone-950 shadow-amber-400/25 ring-2 ring-amber-400/50"
                        : "border border-amber-300/30 bg-amber-300/10 text-amber-200 hover:bg-amber-300/20"
                    )}
                  >
                    <MapPin size={12} className={cn("shrink-0", activeLocationMode === 'map' ? "text-stone-950" : "text-amber-300")} />
                    <span>Confirm on map</span>
                  </button>
                </div>
              </div>

              {/* Dynamic Content: Strictly based on activeLocationMode! */}
              <div className="min-w-0">
                {/* 1. When 'Use current location' is selected: GPS status + inline address search */}
                {activeLocationMode === 'current' && (
                  <div className="animate-fadeIn space-y-3">
                    <div>
                      <p className="mb-1 text-[9px] font-black uppercase tracking-widest text-emerald-300/70">
                        Live Device GPS Location
                      </p>
                      {isAnalyzingLocation && !detectedGpsLocation ? (
                        <div className="flex items-center gap-2.5 py-2 text-xs text-white/70">
                          <Loader2 size={15} className="animate-spin text-emerald-400" />
                          <span>Acquiring precise GPS location from your device...</span>
                        </div>
                      ) : detectedGpsLocation ? (
                        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3">
                          <div className="min-w-0 flex-1">
                            <p className="break-words text-sm font-bold text-white">
                              {detectedGpsLocation.address?.trim() || 'Current device GPS position'}
                            </p>
                          </div>

                          <div className="flex items-center gap-2 shrink-0">
                            <button
                              type="button"
                              onClick={() => redetectGpsLocation(false)}
                              disabled={isAnalyzingLocation}
                              className="rounded-xl border border-white/15 bg-white/5 px-3 py-2 text-xs font-bold text-white/70 hover:bg-white/10 hover:text-white cursor-pointer flex items-center gap-1.5"
                              title="Refresh GPS location"
                            >
                              <RefreshCw size={13} className={cn(isAnalyzingLocation && "animate-spin")} />
                              <span>Re-scan</span>
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                          <p className="text-xs text-white/65 leading-relaxed">
                            {gpsDetectionError || 'Your current GPS location has not been detected yet. Ensure device location is turned on and tap Detect GPS, search your address below, or switch to Confirm on map.'}
                          </p>
                          <button
                            type="button"
                            onClick={() => redetectGpsLocation(false)}
                            disabled={isAnalyzingLocation}
                            className="rounded-xl border border-emerald-400/35 bg-emerald-400/10 px-3.5 py-2 text-xs font-bold text-emerald-100 hover:bg-emerald-400/20 cursor-pointer flex items-center gap-1.5 shrink-0"
                          >
                            <Navigation size={13} className={cn(isAnalyzingLocation && "animate-spin")} />
                            <span>Detect GPS</span>
                          </button>
                        </div>
                      )}
                    </div>

                    {/* Inline Manual Address Search */}
                    <div className="pt-1">
                      <form onSubmit={handleSearchManualAddress} className="flex gap-2">
                        <div className="relative flex-1">
                          <Search size={13} className="absolute left-3 top-1/2 -translate-y-1/2 text-emerald-400/80 pointer-events-none" />
                          <input
                            type="text"
                            value={manualAddressSearch}
                            onChange={(e) => setManualAddressSearch(e.target.value)}
                            placeholder="Or search street, area, ward, or landmark (e.g. Thorntree, Block TT, Soshanguve)..."
                            className="w-full bg-black/50 border border-white/15 rounded-xl pl-8 pr-8 py-2 text-xs text-white placeholder-white/40 focus:outline-none focus:border-emerald-400 font-medium"
                          />
                          {manualAddressSearch && (
                            <button
                              type="button"
                              onClick={() => {
                                setManualAddressSearch('');
                                setAddressSearchResults([]);
                              }}
                              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-white/40 hover:text-white cursor-pointer"
                            >
                              <X size={12} />
                            </button>
                          )}
                        </div>
                        <button
                          type="submit"
                          disabled={isSearchingAddress || manualAddressSearch.trim().length < 2}
                          className="px-3.5 py-2 bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/30 disabled:opacity-40 text-emerald-300 rounded-xl text-xs font-bold shrink-0 transition-colors cursor-pointer flex items-center gap-1.5"
                        >
                          {isSearchingAddress ? <Loader2 size={13} className="animate-spin text-emerald-400" /> : <Search size={13} />}
                          <span>Search</span>
                        </button>
                      </form>

                      {addressSearchResults.length > 0 && (
                        <div className="mt-2 bg-stone-900/95 border border-emerald-500/30 rounded-xl overflow-hidden divide-y divide-white/10 max-h-52 overflow-y-auto shadow-2xl">
                          {addressSearchResults.map((res, i) => (
                            <button
                              key={i}
                              type="button"
                              onClick={() => handleSelectSearchResult(res)}
                              className="w-full text-left p-2.5 hover:bg-emerald-500/20 text-xs text-white transition-colors flex items-start gap-2 cursor-pointer"
                            >
                              <MapPin size={14} className="text-emerald-400 shrink-0 mt-0.5" />
                              <div className="min-w-0 flex-1">
                                <div className="font-bold text-white text-xs truncate">
                                  {res.display_name}
                                </div>
                                {res.subTitle && (
                                  <div className="text-[10px] text-emerald-300/80 font-medium truncate mt-0.5">
                                    {res.category ? `${res.category} • ` : ''}{res.subTitle}
                                  </div>
                                )}
                              </div>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {/* 2. When 'Use profile location' is selected: ONLY saved profile address is shown */}
                {activeLocationMode === 'profile' && (
                  <div className="animate-fadeIn">
                    <p className="mb-1 text-[9px] font-black uppercase tracking-widest text-primary/80">
                      Saved Profile Location
                    </p>
                    {profile?.location?.address ? (
                      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3">
                        <div className="min-w-0 flex-1">
                          <p className="break-words text-sm font-bold text-white">
                            {profile.location.address}
                          </p>
                          <p className="mt-1 text-[11px] text-white/50">
                            🏠 Delivers to your registered address in profile. Only restaurants near your profile location will be shown.
                          </p>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() => navigate('/profile')}
                            className="rounded-xl border border-white/15 bg-white/5 px-3 py-2 text-xs font-bold text-white/70 hover:bg-white/10 hover:text-white cursor-pointer"
                          >
                            Edit Profile
                          </button>
                          <button
                            type="button"
                            onClick={handleUseProfileLocation}
                            className="rounded-xl bg-primary hover:opacity-90 text-white px-4 py-2 text-xs font-black uppercase tracking-wider cursor-pointer flex items-center gap-1.5 shadow-md shadow-primary/20"
                          >
                            <Check size={14} />
                            <span>Confirm Profile Location</span>
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                        <p className="text-xs text-white/65">
                          {user
                            ? 'No saved delivery address found in your account profile. Set your delivery address to quickly re-use it for all orders.'
                            : 'Sign in to access and deliver to your saved profile address.'}
                        </p>
                        <button
                          type="button"
                          onClick={() => user ? navigate('/profile') : navigate(`/login?redirect=${encodeURIComponent('/order')}`)}
                          className="rounded-xl bg-primary hover:opacity-90 text-white px-4 py-2 text-xs font-black uppercase tracking-wider cursor-pointer shrink-0"
                        >
                          {user ? 'Set Profile Address' : 'Sign In'}
                        </button>
                      </div>
                    )}
                  </div>
                )}

                {/* 3. When 'Confirm on map' is selected: ONLY confirmed pin location + re-open map button is shown */}
                {activeLocationMode === 'map' && (
                  <div className="animate-fadeIn">
                    <p className="mb-1 text-[9px] font-black uppercase tracking-widest text-amber-300/80">
                      Confirmed Map Pin Location
                    </p>
                    <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <p className="break-words text-sm font-bold text-white">
                          {effectiveDeliveryLocation?.origin === 'map'
                            ? effectiveDeliveryLocation.address
                            : (fullScreenPin.address || detectedGpsLocation?.address || 'Custom pinpointed drop-off spot')}
                        </p>
                        <p className="mt-1 text-[11px] text-white/50">
                          📍 Pinpointed delivery location on the map. Drag pin or change on full screen map anytime.
                        </p>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={openFullScreenMap}
                          className="rounded-xl bg-amber-400 hover:bg-amber-300 text-stone-950 px-4 py-2 text-xs font-black uppercase tracking-wider cursor-pointer flex items-center gap-1.5 shadow-md shadow-amber-400/20"
                        >
                          <MapPin size={14} />
                          <span>Open Full Screen Map</span>
                        </button>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </div>

            {effectiveDeliveryLocation && (
              <p className="mt-3 border-t border-white/10 pt-3 text-[10px] font-semibold text-white/55">
                Active for this order: <span className="text-white font-bold">{effectiveDeliveryLocation.address}</span>
              </p>
            )}
          </section>
        )}

        {initialLoading ? (
          <div className="flex-1 flex flex-col items-center justify-center gap-6">
            <Loader2 className="animate-spin text-primary" size={64} />
            <p className="text-white/30 font-black uppercase tracking-[0.3em] text-sm animate-pulse">
              {user ? 'Welcome back — loading your menu and images...' : 'Loading menu and images...'}
            </p>
          </div>
        ) : (
          <div className="flex-1">
            {view === 'restaurants' && (
              <div className="space-y-8 animate-fadeIn">
                {/* Promotional Ads Slideshow Banner */}
                {filteredAdImages.length > 0 && (() => {
                  const activeAd = filteredAdImages[currentAdIndex] || filteredAdImages[0];
                  if (!activeAd) return null;
                  return (
                  <div className="relative overflow-hidden w-full h-[300px] sm:h-[400px] md:h-[480px] lg:h-[500px] rounded-[2.5rem] border border-white/10 bg-white/5 shadow-2xl select-none">
                    <AnimatePresence initial={false} mode="wait">
                      <motion.div
                        key={currentAdIndex}
                        initial={{ opacity: 0, x: 100 }}
                        animate={{ opacity: 1, x: 0 }}
                        exit={{ opacity: 0, x: -100 }}
                        transition={{ duration: 0.6, ease: "easeInOut" }}
                        className="absolute inset-0 w-full h-full cursor-pointer overflow-hidden"
                        onClick={() => {
                          const associatedRestaurant = activeAd.restaurantId ? restaurants.find(r => r.id === activeAd.restaurantId) : null;
                          if (associatedRestaurant) {
                            openRestaurantMenu(associatedRestaurant, null);
                          }
                        }}
                      >
                        {/* Background glassmorphic layer to fill in any empty space around images */}
                        <div className="absolute inset-0 w-full h-full overflow-hidden select-none pointer-events-none z-0">
                          <img
                            src={activeAd.imageUrl}
                            alt=""
                            className="w-full h-full object-cover scale-110 blur-3xl opacity-50"
                            referrerPolicy="no-referrer"
                            style={{ 
                              imageRendering: 'high-quality',
                              WebkitImageRendering: '-webkit-optimize-contrast'
                            } as unknown as React.CSSProperties}
                          />
                          <div className="absolute inset-0 bg-black/35 backdrop-blur-xl" />
                        </div>

                        {/* Centered Main Image: fully visible, uncropped, high-contrast canvas style */}
                        <div className="absolute inset-0 w-full h-full flex items-center justify-center p-4 sm:p-6 md:p-8 pb-20 sm:pb-24 md:pb-8 z-10">
                          <img
                            src={activeAd.imageUrl}
                            alt={activeAd.restaurantName}
                            className="max-w-full max-h-full object-contain rounded-2xl md:rounded-[1.5rem] shadow-[0_20px_50px_rgba(0,0,0,0.6)] border border-white/10 transition-transform duration-700 hover:scale-[1.01] filter contrast-[1.02] saturate-[1.03] brightness-[1.01]"
                            referrerPolicy="no-referrer"
                            style={{ 
                              imageRendering: 'high-quality',
                              WebkitImageRendering: '-webkit-optimize-contrast',
                              backfaceVisibility: 'hidden',
                              WebkitFontSmoothing: 'subpixel-antialiased'
                            } as unknown as React.CSSProperties}
                          />
                        </div>

                        {/* Floating Glassmorphic Info Card */}
                        <div className="absolute bottom-3 left-3 right-3 md:bottom-6 md:left-6 md:right-auto z-20 p-3 sm:p-4 md:p-5 rounded-2xl md:rounded-[1.25rem] bg-black/60 backdrop-blur-xl border border-white/15 flex flex-row items-center justify-between gap-4 md:gap-8 shadow-2xl max-w-full md:max-w-[450px]">
                          <div className="flex flex-col gap-1 min-w-0">
                            {/* Badges */}
                            <div className="flex flex-row items-center gap-1.5 flex-wrap">
                              <span className="px-2 py-0.5 bg-primary text-white font-black text-[8px] sm:text-[9px] uppercase rounded-full tracking-wider shadow-sm shrink-0">
                                Offer
                              </span>
                              
                              {(() => {
                                const associatedRestaurant = activeAd.restaurantId ? restaurants.find(r => r.id === activeAd.restaurantId) : null;
                                if (!associatedRestaurant) return null;
                                const commPercentage = getEffectiveVisibilityCommission(associatedRestaurant);
                                const isBronze = commPercentage >= 13 && commPercentage < 16;
                                const isSilver = commPercentage >= 16 && commPercentage < 18;
                                const isGold = commPercentage >= 18;
                                if (isBronze) {
                                  return (
                                    <span className="px-2 py-0.5 bg-amber-800 text-amber-100 border border-amber-600 font-black text-[8px] sm:text-[9px] uppercase rounded-full tracking-wider shadow-sm flex items-center gap-0.5 shrink-0">
                                      <Sparkles size={8} className="text-amber-300 shrink-0" />
                                      Bronze
                                    </span>
                                  );
                                }
                                if (isSilver) {
                                  return (
                                    <span className="px-2 py-0.5 bg-slate-200 text-slate-900 border border-slate-300 font-black text-[8px] sm:text-[9px] uppercase rounded-full tracking-wider shadow-sm flex items-center gap-0.5 shrink-0">
                                      <Sparkles size={8} className="text-slate-700 shrink-0" />
                                      Silver
                                    </span>
                                  );
                                }
                                if (isGold) {
                                  return (
                                    <span className="px-2 py-0.5 bg-amber-400 text-amber-950 border border-amber-300 font-black text-[8px] sm:text-[9px] uppercase rounded-full tracking-wider shadow-sm flex items-center gap-0.5 shrink-0 animate-pulse">
                                      <Sparkles size={8} className="text-amber-950 shrink-0" />
                                      Gold
                                    </span>
                                  );
                                }
                                return null;
                              })()}
                            </div>

                            {/* Restaurant Name */}
                            <h3 className="text-sm sm:text-base md:text-lg font-black text-white italic uppercase tracking-tight truncate leading-tight">
                              {activeAd.restaurantName}
                            </h3>

                            {/* Notification message typed by restaurant */}
                            {activeAd.message && (
                              <p className="text-[11px] sm:text-xs text-amber-200/95 font-medium line-clamp-2 leading-snug mt-0.5 flex items-center gap-1.5">
                                <Bell size={12} className="text-amber-400 shrink-0" />
                                <span>"{activeAd.message}"</span>
                              </p>
                            )}
                          </div>

                          {/* View Menu Button */}
                          <button className="px-4 py-2 bg-white text-black hover:bg-primary hover:text-white font-black text-[9px] sm:text-[10px] uppercase tracking-widest rounded-xl transition-all shadow-md shrink-0 cursor-pointer">
                            View Menu
                          </button>
                        </div>
                      </motion.div>
                    </AnimatePresence>

                    {/* Dots indicator */}
                    {filteredAdImages.length > 1 && (
                      <div className="absolute bottom-6 right-8 z-20 flex gap-2">
                        {filteredAdImages.map((_, idx) => (
                          <button
                            key={idx}
                            onClick={(e) => {
                              e.stopPropagation();
                              setCurrentAdIndex(idx);
                            }}
                            className={`h-2 rounded-full transition-all duration-300 cursor-pointer ${
                              idx === currentAdIndex ? 'w-6 bg-primary' : 'w-2 bg-white/40'
                            }`}
                          />
                        ))}
                      </div>
                    )}
                  </div>
                  );
                })()}

                {/* 1. Cuisine Quick Filters Track */}
                <div data-tutorial="cuisine-strip" className="overflow-x-auto pb-2 -mx-4 px-4 scrollbar-none touch-pan-x select-none [-webkit-overflow-scrolling:touch]">
                  <div className="flex flex-row flex-nowrap gap-2 min-w-max pb-1">
                    {cuisinesList.map((cuisine) => {
                      const isActive = selectedCuisine === cuisine.id;
                      return (
                        <button
                          key={cuisine.id}
                          onClick={() => setSelectedCuisine(cuisine.id)}
                          className={cn(
                            "flex items-center gap-2.5 px-4.5 py-2.5 rounded-full font-black text-[10px] uppercase tracking-wider transition-all duration-300 border cursor-pointer",
                            isActive
                              ? "bg-primary border-primary text-white shadow-lg shadow-primary/20 scale-[1.03]"
                              : "bg-white/5 border-white/10 hover:border-white/20 text-white/60 hover:text-white"
                          )}
                        >
                          <span className="text-sm">{cuisine.emoji}</span>
                          <span>{cuisine.name}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* 2. Interactive Search Area */}
                <div className="flex flex-col md:flex-row gap-4 justify-between items-stretch md:items-center">
                  {/* Search input with custom status */}
                  <div className="relative flex-1">
                    <div className="absolute inset-y-0 left-4 flex items-center pointer-events-none text-white/30">
                      <Search size={16} />
                    </div>
                    <input
                      type="text"
                      placeholder="Search restaurants, Kota spots, or dishes (e.g. 'ribs', 'pizza', 'wings')..."
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      className="w-full pl-11 pr-11 py-3.5 bg-white/5 border border-white/10 rounded-2xl text-xs text-white placeholder-white/25 focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary/20 transition-all font-medium"
                    />
                    {searchQuery.trim() !== '' && (
                      <button
                        type="button"
                        onClick={() => setSearchQuery('')}
                        aria-label="Clear search"
                        className="absolute inset-y-0 right-3 flex items-center px-1.5 text-white/40 hover:text-white transition-colors cursor-pointer"
                      >
                        <X size={15} />
                      </button>
                    )}
                    {(showBoth || (searchQuery.trim() !== '' && matchingSearchRestaurants.length > 0)) && (
                      <div className="text-[10px] text-primary font-black uppercase tracking-widest flex items-center gap-1.5 mt-2 ml-1 animate-fadeIn">
                        <span className="relative flex h-2 w-2">
                          <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-primary opacity-75"></span>
                          <span className="relative inline-flex rounded-full h-2 w-2 bg-primary"></span>
                        </span>
                        <span>Showing matching kitchens &amp; dishes for &quot;{searchQuery.trim()}&quot;</span>
                      </div>
                    )}
                  </div>
                </div>

                {/* 3. Core Grid Content (Optional Sidebar when Cart has items) */}
                <div className={cn(
                  "grid grid-cols-1 gap-12 pb-8",
                  cart.length > 0 ? "lg:grid-cols-4" : "w-full"
                )}>
                  {/* Left Column (Content) */}
                  <div className={cn(
                    "space-y-8",
                    cart.length > 0 ? "lg:col-span-3" : "w-full"
                  )}>
                    {/* 0. MATCHING RESTAURANTS & KOTA SPOTS WHEN SEARCHING BY NAME */}
                    {searchQuery.trim() !== '' && matchingSearchRestaurants.length > 0 && (
                      <div className="space-y-4 border-b border-white/10 pb-8 animate-fadeIn">
                        <div className="flex items-center justify-between gap-2">
                          <h4 className="text-xs font-black text-primary uppercase tracking-widest flex items-center gap-2">
                            <StoreIcon size={14} /> Matching Restaurants &amp; Kitchens
                          </h4>
                          <span className="text-[10px] font-mono font-bold text-white/40 uppercase">
                            {matchingSearchRestaurants.length} {matchingSearchRestaurants.length === 1 ? 'FOUND' : 'FOUND'}
                          </span>
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                          {matchingSearchRestaurants.map((restaurant) => {
                            const isOpen = isRestaurantOpen(restaurant);
                            const isKotaSpot = Boolean(restaurant.isInformalSpot || restaurant.spotType === 'kota_spot');
                            const activeLoc = effectiveDeliveryLocation || profile?.location;
                            const dist = (activeLoc?.lat && activeLoc?.lng && restaurant.lat && restaurant.lng)
                              ? getDistance(activeLoc.lat, activeLoc.lng, restaurant.lat, restaurant.lng)
                              : null;

                            return (
                              <button
                                key={`search-rest-${restaurant.id}`}
                                type="button"
                                onClick={() => openRestaurantMenu(restaurant, null)}
                                className={cn(
                                  "group text-left bg-white/5 border border-white/10 rounded-3xl p-4 transition-all flex items-center gap-4 hover:bg-white/[0.09] hover:border-primary/50 cursor-pointer",
                                  !isOpen && "opacity-80"
                                )}
                              >
                                <div className={cn(
                                  "w-16 h-16 rounded-2xl overflow-hidden shrink-0 bg-white/5 border border-white/10 relative",
                                  !isOpen && "grayscale brightness-50"
                                )}>
                                  {restaurant.imageUrl ? (
                                    <img
                                      src={restaurant.imageUrl}
                                      alt={restaurant.name}
                                      loading="lazy"
                                      decoding="async"
                                      className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                                      referrerPolicy="no-referrer"
                                    />
                                  ) : (
                                    <div className="w-full h-full flex items-center justify-center text-white/30">
                                      <StoreIcon size={22} />
                                    </div>
                                  )}
                                </div>
                                <div className="flex-1 min-w-0">
                                  <div className="flex items-center gap-2 flex-wrap">
                                    <h4 className="text-sm font-black text-white uppercase italic tracking-tight truncate group-hover:text-primary transition-colors">
                                      {restaurant.name}
                                    </h4>
                                    {isKotaSpot && (
                                      <span className="px-2 py-0.5 rounded-full bg-amber-500/20 border border-amber-400/30 text-amber-300 text-[9px] font-black uppercase tracking-wider shrink-0">
                                        🥪 Kota Spot
                                      </span>
                                    )}
                                  </div>
                                  <div className="flex items-center gap-2 text-[10px] text-white/55 font-bold mt-1 flex-wrap">
                                    <span className={cn(
                                      "px-1.5 py-0.5 rounded text-[9px] font-black uppercase",
                                      isOpen ? "bg-emerald-500/15 text-emerald-400" : "bg-red-500/15 text-red-400"
                                    )}>
                                      {isOpen ? 'Open' : 'Closed'}
                                    </span>
                                    {restaurant.weatherEmergencyLockOrders && (
                                      <span className="px-1.5 py-0.5 rounded text-[9px] font-black uppercase bg-red-500/20 text-red-300 border border-red-400/30">
                                        {getEmergencyCopy(restaurant).cardLockBadge}
                                      </span>
                                    )}
                                    {restaurant.weatherEmergencyDelayWarning && (
                                      <span className="px-1.5 py-0.5 rounded text-[9px] font-black uppercase bg-amber-500/20 text-amber-300 border border-amber-400/30">
                                        {getEmergencyCopy(restaurant).cardDelayBadge}
                                      </span>
                                    )}
                                    <span className="flex items-center gap-0.5 text-amber-400">
                                      ★ {formatRestaurantRating(restaurant)}
                                    </span>
                                    {dist !== null && (
                                      <span className="text-white/40">{dist.toFixed(1)} km away</span>
                                    )}
                                  </div>
                                  <p className="text-[10px] text-white/40 uppercase tracking-wider font-bold truncate mt-1">
                                    {restaurant.category || 'Restaurant'}
                                  </p>
                                </div>
                                <div className={cn(
                                  "p-2 rounded-xl transition-all shrink-0",
                                  isOpen
                                    ? "bg-white/5 text-white/50 group-hover:bg-primary group-hover:text-white"
                                    : "bg-white/5 text-white/20"
                                )}>
                                  <ArrowRight size={16} />
                                </div>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {/* A. EXPLORE DISHES (Only shown when searching or filtering by cuisine) */}
                    {(searchQuery.trim() !== '' || selectedCuisine !== 'all') && (
                      <div className="space-y-12 mb-10 border-b border-white/10 pb-8">
                          {showBoth && (
                            <div className="border-b border-white/10 pb-4 mb-6">
                              <h4 className="text-xs font-black text-primary uppercase tracking-widest flex items-center gap-2">
                                <Utensils size={14} className="animate-pulse" /> Matching Dishes for "{searchQuery || selectedCuisine}"
                              </h4>
                            </div>
                          )}
                          {filteredAllProducts.length > 0 && (
                            <div
                              className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white/5 border border-white/10 rounded-2xl p-3 sm:px-4 sm:py-2.5"
                              aria-label="Global dish search price sort options"
                            >
                              <div className="flex items-center gap-2 text-xs text-white/60 font-medium whitespace-nowrap">
                                <Sliders size={14} className="text-primary shrink-0" />
                                <span className="font-mono tabular-nums text-white/85 font-semibold">
                                  {filteredAllProducts.length} {filteredAllProducts.length === 1 ? 'Dish' : 'Dishes'}
                                </span>
                                <span aria-hidden="true" className="text-white/25">·</span>
                                <span className="truncate">
                                  {menuSortOption === 'price_asc'
                                    ? 'Cheapest to most expensive'
                                    : menuSortOption === 'price_desc'
                                    ? 'Most expensive to cheapest'
                                    : menuSortOption === 'deals_first'
                                    ? searchDealsCount > 0
                                      ? `${searchDealsCount} on sale first`
                                      : '0 on sale · sorted low to high'
                                    : 'Featured kitchen order'}
                                </span>
                              </div>
                              <div
                                role="group"
                                aria-label="Sort search dishes"
                                className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5 sm:pb-0"
                              >
                                <button
                                  type="button"
                                  onClick={() => setMenuSortOption('price_asc')}
                                  className={cn(
                                    "min-h-[40px] px-3.5 py-2 rounded-xl text-xs font-bold transition-colors whitespace-nowrap shrink-0 flex items-center gap-1.5 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary",
                                    menuSortOption === 'price_asc'
                                      ? "bg-primary text-white shadow-sm"
                                      : "text-white/70 hover:text-white hover:bg-white/10"
                                  )}
                                >
                                  <ArrowUp size={13} className="shrink-0" />
                                  <span>Price: Low to High</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setMenuSortOption('price_desc')}
                                  className={cn(
                                    "min-h-[40px] px-3.5 py-2 rounded-xl text-xs font-bold transition-colors whitespace-nowrap shrink-0 flex items-center gap-1.5 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary",
                                    menuSortOption === 'price_desc'
                                      ? "bg-primary text-white shadow-sm"
                                      : "text-white/70 hover:text-white hover:bg-white/10"
                                  )}
                                >
                                  <ArrowDown size={13} className="shrink-0" />
                                  <span>Price: High to Low</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setMenuSortOption('featured')}
                                  className={cn(
                                    "min-h-[40px] px-3.5 py-2 rounded-xl text-xs font-bold transition-colors whitespace-nowrap shrink-0 flex items-center gap-1.5 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary",
                                    menuSortOption === 'featured'
                                      ? "bg-primary text-white shadow-sm"
                                      : "text-white/70 hover:text-white hover:bg-white/10"
                                  )}
                                >
                                  <Star size={13} className="shrink-0" />
                                  <span>Featured</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setMenuSortOption('deals_first')}
                                  className={cn(
                                    "min-h-[40px] px-3.5 py-2 rounded-xl text-xs font-bold transition-colors whitespace-nowrap shrink-0 flex items-center gap-1.5 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary",
                                    menuSortOption === 'deals_first'
                                      ? "bg-primary text-white shadow-sm"
                                      : "text-white/70 hover:text-white hover:bg-white/10"
                                  )}
                                >
                                  <Tag size={13} className="shrink-0" />
                                  <span>
                                    On Sale First
                                    {searchDealsCount > 0 ? (
                                      <span className="ml-1 font-mono tabular-nums opacity-85">({searchDealsCount})</span>
                                    ) : null}
                                  </span>
                                </button>
                              </div>
                            </div>
                          )}
                          {/* Mains category */}
                          {groupedProducts.mains.length > 0 && (
                            <div className="animate-fadeIn">
                              <div className="flex items-center gap-2 mb-6 border-b border-white/10 pb-2">
                                <span className="text-xl">🍔</span>
                                <h3 className="text-lg font-black text-white uppercase italic tracking-tight">Mains & Grills</h3>
                                <span className="text-[10px] text-white/30 font-bold ml-auto font-mono">{groupedProducts.mains.length} AVAILABLE</span>
                              </div>
                              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                                {groupedProducts.mains.map((product) => {
                                  const rOwner = resolveRestaurantForProduct(product);
                                  const isRestOpen = rOwner ? isRestaurantOpen(rOwner) : false;
                                  const isWeatherLocked = Boolean(rOwner?.weatherEmergencyLockOrders);
                                  const menuAvail = getProductMenuAvailability(product, rOwner);
                                  const isOutOfStock = isProductOutOfStock(product, rOwner);
                                  const isRestAvailable = isRestOpen && !isWeatherLocked && menuAvail.isAvailable;
                                  const isOpen = isRestAvailable && !isOutOfStock;
                                  return (
                                    <motion.div 
                                      key={product.id}
                                      initial={{ opacity: 0, scale: 0.98 }}
                                      animate={{ opacity: 1, scale: 1 }}
                                      className="bg-white/5 border border-white/10 rounded-3xl p-5 hover:bg-white/[0.08] transition-all flex flex-col justify-between"
                                    >
                                      <div className="flex gap-4">
                                        {product.imageUrl && (
                                          <div className="w-16 h-16 rounded-2xl overflow-hidden shrink-0 bg-white/5 relative">
                                            <img 
                                              src={product.imageUrl} 
                                              alt={product.name} 
                                              loading="lazy"
                                              decoding="async"
                                              className="w-full h-full object-cover" 
                                              referrerPolicy="no-referrer" 
                                            />
                                            {getSaleInfo(product).isOnSale && (
                                              <div className="absolute top-0 right-0 bg-amber-500 text-amber-950 font-black text-[8px] uppercase tracking-tighter px-1.5 py-0.5 rounded-bl-lg shadow-md">
                                                SALE
                                              </div>
                                            )}
                                          </div>
                                        )}
                                        <div className="flex-1 min-w-0">
                                          <div className="flex items-start justify-between gap-2 mb-0.5">
                                            <div className="flex items-center gap-1.5 min-w-0">
                                              <h4 className="text-sm font-bold text-white truncate">{product.name}</h4>
                                              {isProductAdultOnly(product) && (
                                                <span className="px-1.5 py-0.5 bg-red-600 text-white font-black text-[9px] rounded uppercase shrink-0">
                                                  +18
                                                </span>
                                              )}
                                            </div>
                                            <ProductPriceBadge product={product} />
                                          </div>
                                          <p className="text-[10px] text-white/40 line-clamp-2 leading-relaxed mb-1">
                                            {product.description || 'Gourmet recipe prepared with elite kitchen expertise.'}
                                          </p>
                                          <ProductSaleBanner product={product} />
                                          
                                          {rOwner && (
                                            <button
                                              onClick={() => {
                                                openRestaurantMenu(rOwner, null);
                                              }}
                                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white/5 border border-white/10 hover:bg-white/10 text-[9px] text-white/60 hover:text-white transition-all font-bold uppercase tracking-wider cursor-pointer"
                                            >
                                              <Store size={8} className="text-primary" />
                                              <span>{rOwner.name}</span>
                                              <span className={cn(
                                                "inline-block w-1.5 h-1.5 rounded-full ml-1",
                                                isRestAvailable ? "bg-emerald-500 animate-pulse" : "bg-red-500"
                                              )} />
                                            </button>
                                          )}
                                        </div>
                                      </div>
                                      <button
                                        disabled={!isOpen}
                                        onClick={() => {
                                          if (!rOwner) return;
                                          handleOpenCustomizeModal(product, rOwner);
                                        }}
                                        className="mt-4 w-full py-2 bg-white/10 hover:bg-primary disabled:hover:bg-white/5 disabled:opacity-30 disabled:cursor-not-allowed text-white font-black text-[9px] uppercase tracking-[0.2em] rounded-xl transition-all flex items-center justify-center gap-1.5 cursor-pointer"
                                      >
                                        {!isRestOpen ? <><Lock size={10} /> Closed</> : isWeatherLocked ? <><TriangleAlert size={10} /> {getEmergencyCopy(rOwner).shortLockButton}</> : !menuAvail.isAvailable ? <><Lock size={10} /> {menuAvail.buttonLabel}</> : isOutOfStock ? <><Ban size={10} /> Out of Stock</> : <><Plus size={10} /> Add to Order</>}
                                      </button>
                                    </motion.div>
                                  );
                                })}
                              </div>
                            </div>
                          )}

                          {/* Sides category */}
                          {groupedProducts.sides.length > 0 && (
                            <div className="animate-fadeIn">
                              <div className="flex items-center gap-2 mb-6 border-b border-white/10 pb-2">
                                <span className="text-xl">🍟</span>
                                <h3 className="text-lg font-black text-white uppercase italic tracking-tight">Appetizers & Sides</h3>
                                <span className="text-[10px] text-white/30 font-bold ml-auto font-mono">{groupedProducts.sides.length} AVAILABLE</span>
                              </div>
                              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                                {groupedProducts.sides.map((product) => {
                                  const rOwner = resolveRestaurantForProduct(product);
                                  const isRestOpen = rOwner ? isRestaurantOpen(rOwner) : false;
                                  const isWeatherLocked = Boolean(rOwner?.weatherEmergencyLockOrders);
                                  const menuAvail = getProductMenuAvailability(product, rOwner);
                                  const isOutOfStock = isProductOutOfStock(product, rOwner);
                                  const isRestAvailable = isRestOpen && !isWeatherLocked && menuAvail.isAvailable;
                                  const isOpen = isRestAvailable && !isOutOfStock;
                                  return (
                                    <motion.div 
                                      key={product.id}
                                      initial={{ opacity: 0, scale: 0.98 }}
                                      animate={{ opacity: 1, scale: 1 }}
                                      className="bg-white/5 border border-white/10 rounded-3xl p-5 hover:bg-white/[0.08] transition-all flex flex-col justify-between"
                                    >
                                      <div className="flex gap-4">
                                        {product.imageUrl && (
                                          <div className="w-16 h-16 rounded-2xl overflow-hidden shrink-0 bg-white/5 relative">
                                            <img 
                                              src={product.imageUrl} 
                                              alt={product.name} 
                                              loading="lazy"
                                              decoding="async"
                                              className="w-full h-full object-cover" 
                                              referrerPolicy="no-referrer" 
                                            />
                                            {getSaleInfo(product).isOnSale && (
                                              <div className="absolute top-0 right-0 bg-amber-500 text-amber-950 font-black text-[8px] uppercase tracking-tighter px-1.5 py-0.5 rounded-bl-lg shadow-md">
                                                SALE
                                              </div>
                                            )}
                                          </div>
                                        )}
                                        <div className="flex-1 min-w-0">
                                          <div className="flex items-start justify-between gap-2 mb-0.5">
                                            <div className="flex items-center gap-1.5 min-w-0">
                                              <h4 className="text-sm font-bold text-white truncate">{product.name}</h4>
                                              {isProductAdultOnly(product) && (
                                                <span className="px-1.5 py-0.5 bg-red-600 text-white font-black text-[9px] rounded uppercase shrink-0">
                                                  +18
                                                </span>
                                              )}
                                            </div>
                                            <ProductPriceBadge product={product} />
                                          </div>
                                          <p className="text-[10px] text-white/40 line-clamp-2 leading-relaxed mb-1">
                                            {product.description || 'Delicious options styled perfectly for epic combos.'}
                                          </p>
                                          <ProductSaleBanner product={product} />
                                          
                                          {rOwner && (
                                            <button
                                              onClick={() => {
                                                openRestaurantMenu(rOwner, null);
                                              }}
                                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white/5 border border-white/10 hover:bg-white/10 text-[9px] text-white/60 hover:text-white transition-all font-bold uppercase tracking-wider cursor-pointer"
                                            >
                                              <Store size={8} className="text-primary" />
                                              <span>{rOwner.name}</span>
                                              <span className={cn(
                                                "inline-block w-1.5 h-1.5 rounded-full ml-1",
                                                isRestAvailable ? "bg-emerald-500 animate-pulse" : "bg-red-500"
                                              )} />
                                            </button>
                                          )}
                                        </div>
                                      </div>
                                      <button
                                        disabled={!isOpen}
                                        onClick={() => {
                                          if (!rOwner) return;
                                          handleOpenCustomizeModal(product, rOwner);
                                        }}
                                        className="mt-4 w-full py-2 bg-white/10 hover:bg-primary disabled:hover:bg-white/5 disabled:opacity-30 disabled:cursor-not-allowed text-white font-black text-[9px] uppercase tracking-[0.2em] rounded-xl transition-all flex items-center justify-center gap-1.5 cursor-pointer"
                                      >
                                        {!isRestOpen ? <><Lock size={10} /> Closed</> : isWeatherLocked ? <><TriangleAlert size={10} /> {getEmergencyCopy(rOwner).shortLockButton}</> : !menuAvail.isAvailable ? <><Lock size={10} /> {menuAvail.buttonLabel}</> : isOutOfStock ? <><Ban size={10} /> Out of Stock</> : <><Plus size={10} /> Add to Order</>}
                                      </button>
                                    </motion.div>
                                  );
                                })}
                              </div>
                            </div>
                          )}

                          {/* Drinks category */}
                          {groupedProducts.drinks.length > 0 && (
                            <div className="animate-fadeIn">
                              <div className="flex items-center gap-2 mb-6 border-b border-white/10 pb-2">
                                <span className="text-xl">🥤</span>
                                <h3 className="text-lg font-black text-white uppercase italic tracking-tight">Cold Beverages</h3>
                                <span className="text-[10px] text-white/30 font-bold ml-auto font-mono">{groupedProducts.drinks.length} AVAILABLE</span>
                              </div>
                              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                                {groupedProducts.drinks.map((product) => {
                                  const rOwner = resolveRestaurantForProduct(product);
                                  const isRestOpen = rOwner ? isRestaurantOpen(rOwner) : false;
                                  const isWeatherLocked = Boolean(rOwner?.weatherEmergencyLockOrders);
                                  const menuAvail = getProductMenuAvailability(product, rOwner);
                                  const isOutOfStock = isProductOutOfStock(product, rOwner);
                                  const isRestAvailable = isRestOpen && !isWeatherLocked && menuAvail.isAvailable;
                                  const isOpen = isRestAvailable && !isOutOfStock;
                                  return (
                                    <motion.div 
                                      key={product.id}
                                      initial={{ opacity: 0, scale: 0.98 }}
                                      animate={{ opacity: 1, scale: 1 }}
                                      className="bg-white/5 border border-white/10 rounded-3xl p-5 hover:bg-white/[0.08] transition-all flex flex-col justify-between"
                                    >
                                      <div className="flex gap-4">
                                        {product.imageUrl && (
                                          <div className="w-16 h-16 rounded-2xl overflow-hidden shrink-0 bg-white/5 relative">
                                            <img 
                                              src={product.imageUrl} 
                                              alt={product.name} 
                                              loading="lazy"
                                              decoding="async"
                                              className="w-full h-full object-cover" 
                                              referrerPolicy="no-referrer" 
                                            />
                                            {getSaleInfo(product).isOnSale && (
                                              <div className="absolute top-0 right-0 bg-amber-500 text-amber-950 font-black text-[8px] uppercase tracking-tighter px-1.5 py-0.5 rounded-bl-lg shadow-md">
                                                SALE
                                              </div>
                                            )}
                                          </div>
                                        )}
                                        <div className="flex-1 min-w-0">
                                          <div className="flex items-start justify-between gap-2 mb-0.5">
                                            <div className="flex items-center gap-1.5 min-w-0">
                                              <h4 className="text-sm font-bold text-white truncate">{product.name}</h4>
                                              {isProductAdultOnly(product) && (
                                                <span className="px-1.5 py-0.5 bg-red-600 text-white font-black text-[9px] rounded uppercase shrink-0">
                                                  +18
                                                </span>
                                              )}
                                            </div>
                                            <ProductPriceBadge product={product} />
                                          </div>
                                          <p className="text-[10px] text-white/40 line-clamp-2 leading-relaxed mb-1">
                                            {product.description || 'Chilled beverages to refresh your palette.'}
                                          </p>
                                          <ProductSaleBanner product={product} />
                                          
                                          {rOwner && (
                                            <button
                                              onClick={() => {
                                                openRestaurantMenu(rOwner, null);
                                              }}
                                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white/5 border border-white/10 hover:bg-white/10 text-[9px] text-white/60 hover:text-white transition-all font-bold uppercase tracking-wider cursor-pointer"
                                            >
                                              <Store size={8} className="text-primary" />
                                              <span>{rOwner.name}</span>
                                              <span className={cn(
                                                "inline-block w-1.5 h-1.5 rounded-full ml-1",
                                                isRestAvailable ? "bg-emerald-500 animate-pulse" : "bg-red-500"
                                              )} />
                                            </button>
                                          )}
                                        </div>
                                      </div>
                                      <button
                                        disabled={!isOpen}
                                        onClick={() => {
                                          if (!rOwner) return;
                                          handleOpenCustomizeModal(product, rOwner);
                                        }}
                                        className="mt-4 w-full py-2 bg-white/10 hover:bg-primary disabled:hover:bg-white/5 disabled:opacity-30 disabled:cursor-not-allowed text-white font-black text-[9px] uppercase tracking-[0.2em] rounded-xl transition-all flex items-center justify-center gap-1.5 cursor-pointer"
                                      >
                                        {!isRestOpen ? <><Lock size={10} /> Closed</> : isWeatherLocked ? <><TriangleAlert size={10} /> {getEmergencyCopy(rOwner).shortLockButton}</> : !menuAvail.isAvailable ? <><Lock size={10} /> {menuAvail.buttonLabel}</> : isOutOfStock ? <><Ban size={10} /> Out of Stock</> : <><Plus size={10} /> Add to Order</>}
                                      </button>
                                    </motion.div>
                                  );
                                })}
                              </div>
                            </div>
                          )}

                          {/* Desserts category */}
                          {groupedProducts.desserts.length > 0 && (
                            <div className="animate-fadeIn">
                              <div className="flex items-center gap-2 mb-6 border-b border-white/10 pb-2">
                                <span className="text-xl">🍰</span>
                                <h3 className="text-lg font-black text-white uppercase italic tracking-tight">Waffles & Desserts</h3>
                                <span className="text-[10px] text-white/30 font-bold ml-auto font-mono">{groupedProducts.desserts.length} AVAILABLE</span>
                              </div>
                              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                                {groupedProducts.desserts.map((product) => {
                                  const rOwner = resolveRestaurantForProduct(product);
                                  const isRestOpen = rOwner ? isRestaurantOpen(rOwner) : false;
                                  const isWeatherLocked = Boolean(rOwner?.weatherEmergencyLockOrders);
                                  const menuAvail = getProductMenuAvailability(product, rOwner);
                                  const isOutOfStock = isProductOutOfStock(product, rOwner);
                                  const isRestAvailable = isRestOpen && !isWeatherLocked && menuAvail.isAvailable;
                                  const isOpen = isRestAvailable && !isOutOfStock;
                                  return (
                                    <motion.div 
                                      key={product.id}
                                      initial={{ opacity: 0, scale: 0.98 }}
                                      animate={{ opacity: 1, scale: 1 }}
                                      className="bg-white/5 border border-white/10 rounded-3xl p-5 hover:bg-white/[0.08] transition-all flex flex-col justify-between"
                                    >
                                      <div className="flex gap-4">
                                        {product.imageUrl && (
                                          <div className="w-16 h-16 rounded-2xl overflow-hidden shrink-0 bg-white/5 relative">
                                            <img 
                                              src={product.imageUrl} 
                                              alt={product.name} 
                                              loading="lazy"
                                              decoding="async"
                                              className="w-full h-full object-cover" 
                                              referrerPolicy="no-referrer" 
                                            />
                                            {getSaleInfo(product).isOnSale && (
                                              <div className="absolute top-0 right-0 bg-amber-500 text-amber-950 font-black text-[8px] uppercase tracking-tighter px-1.5 py-0.5 rounded-bl-lg shadow-md">
                                                SALE
                                              </div>
                                            )}
                                          </div>
                                        )}
                                        <div className="flex-1 min-w-0">
                                          <div className="flex items-start justify-between gap-2 mb-0.5">
                                            <div className="flex items-center gap-1.5 min-w-0">
                                              <h4 className="text-sm font-bold text-white truncate">{product.name}</h4>
                                              {isProductAdultOnly(product) && (
                                                <span className="px-1.5 py-0.5 bg-red-600 text-white font-black text-[9px] rounded uppercase shrink-0">
                                                  +18
                                                </span>
                                              )}
                                            </div>
                                            <ProductPriceBadge product={product} />
                                          </div>
                                          <p className="text-[10px] text-white/40 line-clamp-2 leading-relaxed mb-1">
                                            {product.description || 'Premium sweets for the ultimate finish.'}
                                          </p>
                                          <ProductSaleBanner product={product} />
                                          
                                          {rOwner && (
                                            <button
                                              onClick={() => {
                                                openRestaurantMenu(rOwner, null);
                                              }}
                                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white/5 border border-white/10 hover:bg-white/10 text-[9px] text-white/60 hover:text-white transition-all font-bold uppercase tracking-wider cursor-pointer"
                                            >
                                              <Store size={8} className="text-primary" />
                                              <span>{rOwner.name}</span>
                                              <span className={cn(
                                                "inline-block w-1.5 h-1.5 rounded-full ml-1",
                                                isRestAvailable ? "bg-emerald-500 animate-pulse" : "bg-red-500"
                                              )} />
                                            </button>
                                          )}
                                        </div>
                                      </div>
                                      <button
                                        disabled={!isOpen}
                                        onClick={() => {
                                          if (!rOwner) return;
                                          handleOpenCustomizeModal(product, rOwner);
                                        }}
                                        className="mt-4 w-full py-2 bg-white/10 hover:bg-primary disabled:hover:bg-white/5 disabled:opacity-30 disabled:cursor-not-allowed text-white font-black text-[9px] uppercase tracking-[0.2em] rounded-xl transition-all flex items-center justify-center gap-1.5 cursor-pointer"
                                      >
                                        {!isRestOpen ? <><Lock size={10} /> Closed</> : isWeatherLocked ? <><TriangleAlert size={10} /> {getEmergencyCopy(rOwner).shortLockButton}</> : !menuAvail.isAvailable ? <><Lock size={10} /> {menuAvail.buttonLabel}</> : isOutOfStock ? <><Ban size={10} /> Out of Stock</> : <><Plus size={10} /> Add to Order</>}
                                      </button>
                                    </motion.div>
                                  );
                                })}
                              </div>
                            </div>
                          )}

                          {/* Overall Empty / Loading State (suppressed if restaurant name matches were already found) */}
                          {groupedProducts.mains.length === 0 && groupedProducts.sides.length === 0 && groupedProducts.drinks.length === 0 && groupedProducts.desserts.length === 0 && matchingSearchRestaurants.length === 0 && (
                            !hasLiveProductsLoaded ? (
                              <div className="text-center py-16 bg-white/5 border border-white/10 rounded-[2.5rem] p-8 space-y-3">
                                <Loader2 className="animate-spin text-primary mx-auto" size={32} />
                                <h3 className="text-lg font-black text-white uppercase tracking-tight">Loading menu...</h3>
                                <p className="text-white/45 text-xs max-w-sm mx-auto leading-relaxed">
                                  Fetching live dishes matching your filter.
                                </p>
                              </div>
                            ) : (
                              <div className="text-center py-16 bg-white/5 border border-white/10 rounded-[2.5rem] p-8">
                                <span className="text-4xl block mb-4">🍽️</span>
                                <h3 className="text-lg font-black text-white uppercase tracking-tight mb-2">No matches found</h3>
                                <p className="text-white/45 text-xs max-w-sm mx-auto leading-relaxed">
                                  We couldn't locate any restaurants or dishes matching &quot;{searchQuery}&quot; under the selected cuisine. Please try clearing your filter.
                                </p>
                                <button
                                  onClick={() => { setSearchQuery(''); setSelectedCuisine('all'); }}
                                  className="mt-6 px-6 py-2.5 bg-primary rounded-xl text-white font-black text-[10px] uppercase tracking-widest hover:opacity-90 transition-all shadow-md shadow-primary/20 cursor-pointer"
                                >
                                  Reset filters
                                </button>
                              </div>
                            )
                          )}
                      </div>
                    )}

                    {/* B. EXPLORE KITCHENS */}
                    <div className="animate-fadeIn space-y-8">
                        {showBoth && (
                          <div className="border-b border-white/10 pb-4 mb-6">
                            <h4 className="text-xs font-black text-primary uppercase tracking-widest flex items-center gap-2">
                              <StoreIcon size={14} className="animate-pulse" /> Matching Kitchens
                            </h4>
                          </div>
                        )}
                        {filteredRestaurants.length > 0 ? (() => {
                          const firstOpenIdx = filteredRestaurants.findIndex((r) => isRestaurantOpen(r));
                          const tutorialCardIdx = firstOpenIdx >= 0 ? firstOpenIdx : 0;
                          return (
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
                            {filteredRestaurants.map((restaurant, rIdx) => {
                              const isOpen = isRestaurantOpen(restaurant);
                              const isKotaSpot = restaurant.isInformalSpot || restaurant.spotType === 'kota_spot';
                              const activeLoc = effectiveDeliveryLocation || profile?.location;
                              const dist = (activeLoc?.lat && activeLoc?.lng && restaurant.lat && restaurant.lng)
                                ? getDistance(activeLoc.lat, activeLoc.lng, restaurant.lat, restaurant.lng)
                                : null;

                              return (
                                <motion.div
                                  key={restaurant.id}
                                  data-tutorial={rIdx === tutorialCardIdx ? 'restaurant-card-first' : undefined}
                                  initial={{ opacity: 0, scale: 0.98 }}
                                  animate={{ opacity: 1, scale: 1 }}
                                  transition={{ duration: 0.15 }}
                                  whileHover={{ scale: 1.01 }}
                                  className={cn(
                                    "group bg-white/5 border border-white/10 rounded-[2rem] overflow-hidden transition-all flex flex-col min-h-[420px] hover:bg-white/[0.08] cursor-pointer",
                                    !isOpen && "opacity-85"
                                  )}
                                  onClick={() => openRestaurantMenu(restaurant, null)}
                                >
                                  <div className={cn(
                                    "relative h-48",
                                    !isOpen && "grayscale brightness-50"
                                  )}>
                                    {isOpen && isKotaSpot && (
                                      <div className="absolute top-4 left-4 z-10 px-3 py-1 bg-amber-500 text-stone-950 font-black text-[9px] uppercase rounded-full tracking-wider shadow-lg flex items-center gap-1">
                                        <span>🥪</span>
                                        Kota Spot • In-House Delivery
                                      </div>
                                    )}
                                    {restaurant.imageUrl ? (
                                      <img 
                                        src={restaurant.imageUrl} 
                                        alt={restaurant.name} 
                                        loading="lazy"
                                        decoding="async"
                                        className={cn(
                                          "w-full h-full object-cover transition-transform duration-700",
                                          isOpen && "group-hover:scale-110"
                                        )} 
                                        referrerPolicy="no-referrer" 
                                      />
                                    ) : (
                                      <div className="w-full h-full bg-white/5 flex items-center justify-center text-white/10">
                                        <Utensils size={48} />
                                      </div>
                                    )}
                                    {!isOpen && (() => {
                                      const closedInfo = getRestaurantOperatingStatus(restaurant);
                                      return (
                                        <div className="absolute inset-0 flex flex-col items-center justify-center bg-black/45 backdrop-blur-[1px] px-3 text-center">
                                          <div className="p-2.5 bg-red-500 rounded-full text-white mb-2 shadow-lg">
                                            <Lock size={16} />
                                          </div>
                                          <span className="text-red-400 font-black uppercase tracking-widest text-[9px] drop-shadow-md">
                                            Closed
                                          </span>
                                          {closedInfo.usesSchedule && (
                                            <span className="text-white/85 font-bold text-[10px] mt-1 drop-shadow-md">
                                              {closedInfo.nextChangeText}
                                            </span>
                                          )}
                                        </div>
                                      );
                                    })()}
                                    {isOpen && (restaurant.weatherEmergencyLockOrders || restaurant.weatherEmergencyDelayWarning) && (() => {
                                      const emergencyCopy = getEmergencyCopy(restaurant);
                                      return (
                                        <div className={cn(
                                          "absolute top-4 right-4 z-10 px-2.5 py-1 rounded-full font-black text-[9px] uppercase tracking-wider shadow-lg flex items-center gap-1 border",
                                          restaurant.weatherEmergencyLockOrders
                                            ? "bg-red-600/90 text-white border-red-400/60"
                                            : "bg-amber-500/95 text-stone-950 border-amber-300"
                                        )}>
                                          {emergencyCopy.reason === 'weather' ? (
                                            <CloudRain size={10} className="shrink-0" />
                                          ) : (
                                            <TriangleAlert size={10} className="shrink-0" />
                                          )}
                                          {restaurant.weatherEmergencyLockOrders ? emergencyCopy.cardLockBadge : emergencyCopy.cardDelayBadge}
                                        </div>
                                      );
                                    })()}
                                    <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-transparent to-transparent opacity-60 group-hover:opacity-40 transition-opacity" />
                                  </div>
                                  <div className="p-6 flex-1 flex flex-col justify-between">
                                    <div>
                                      <div className="flex justify-between items-start mb-3">
                                        <h3 className={cn(
                                          "text-xl font-black text-white italic uppercase tracking-tight leading-tight",
                                          !isOpen && "text-white/40"
                                        )}>{restaurant.name}</h3>
                                        <span className={cn(
                                          "px-2.5 py-0.5 text-[8px] font-black uppercase tracking-widest rounded-full",
                                          isOpen ? "bg-primary text-white" : "bg-white/10 text-white/30"
                                        )}>
                                          {restaurant.deliveryTime || '30 MIN'}
                                        </span>
                                      </div>
                                      {/* Distance and Rating badges */}
                                      <div className="flex items-center gap-2 my-2.5 flex-wrap">
                                        <div className="inline-flex items-center gap-1 px-2.5 py-1 bg-amber-400/10 border border-amber-400/20 rounded-xl text-amber-400 text-[10px] font-extrabold">
                                          <Star size={11} className="fill-amber-400 text-amber-400 shrink-0" />
                                          <span>{formatRestaurantRating(restaurant)}</span>
                                          {restaurant.ratingCount && restaurant.ratingCount > 0 ? (
                                            <span className="text-amber-400/60 font-semibold text-[9px]">({restaurant.ratingCount})</span>
                                          ) : null}
                                        </div>

                                        <div className="inline-flex items-center gap-1 px-2.5 py-1 bg-white/5 border border-white/10 rounded-xl text-white/80 text-[10px] font-extrabold">
                                          <MapPin size={11} className="text-primary shrink-0" />
                                          <span>{dist !== null ? `${dist.toFixed(1)} km away` : 'Distance N/A'}</span>
                                        </div>

                                        {(restaurant.visibilityPerimeter ?? 6) >= 99999 && (
                                          <div className="inline-flex items-center gap-1 px-2.5 py-1 bg-blue-500/15 border border-blue-500/25 rounded-xl text-blue-300 text-[10px] font-extrabold">
                                            <Globe size={11} className="text-blue-400 shrink-0" />
                                            <span>Global {dist !== null && dist > 6 ? '• In-Store Collection' : '• Worldwide'}</span>
                                          </div>
                                        )}
                                      </div>

                                      <p className="text-white/40 text-[10px] font-medium leading-relaxed line-clamp-2">
                                        {restaurant.description || 'Exclusive gourmet experience delivered with absolute precision.'}
                                      </p>
                                    </div>
                                    <div className="flex items-center justify-between pt-3">
                                      <span className={cn(
                                        "text-[9px] font-black uppercase tracking-widest",
                                        isOpen ? "text-primary" : "text-white/20"
                                      )}>{restaurant.category || "CATERING"}</span>
                                      <div className={cn(
                                        "p-2 rounded-xl transition-all bg-white/5 group-hover:bg-primary group-hover:text-white",
                                        isOpen ? "text-white/40" : "text-white/30"
                                      )}>
                                        <ArrowRight size={16} />
                                      </div>
                                    </div>
                                  </div>
                                </motion.div>
                              );
                            })}
                          </div>
                          );
                        })() : !hasLoadedRestaurants ? (
                          <div className="text-center py-16 bg-white/5 border border-white/10 rounded-[2.5rem] p-8 flex flex-col items-center justify-center gap-3">
                            <Loader2 className="animate-spin text-primary" size={32} />
                            <p className="text-white/50 text-xs font-bold uppercase tracking-widest">
                              Loading kitchens near you...
                            </p>
                            {isSlowRestaurantLoad && (
                              <button
                                type="button"
                                onClick={() => {
                                  setIsSlowRestaurantLoad(false);
                                  setRestaurantRetryNonce(n => n + 1);
                                }}
                                className="mt-2 px-5 py-2 bg-primary/20 hover:bg-primary text-primary hover:text-white border border-primary/40 rounded-xl font-black text-[10px] uppercase tracking-widest transition-all cursor-pointer flex items-center gap-1.5"
                              >
                                <RefreshCw size={12} />
                                <span>Retry Loading Kitchens</span>
                              </button>
                            )}
                          </div>
                        ) : (
                          <div className="text-center py-16 bg-white/5 border border-white/10 rounded-[2.5rem] p-8">
                            <span className="text-4xl block mb-4">🏪</span>
                            <h3 className="text-lg font-black text-white uppercase tracking-tight mb-2">No kitchens found</h3>
                            <p className="text-white/45 text-xs max-w-sm mx-auto leading-relaxed">
                              We couldn't locate any restaurants matching your filters. Please try resetting variables.
                            </p>
                            <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
                              <button
                                onClick={() => { setSearchQuery(''); setSelectedCuisine('all'); }}
                                className="px-6 py-2.5 bg-primary rounded-xl text-white font-black text-[10px] uppercase tracking-widest hover:opacity-90 transition-all cursor-pointer"
                              >
                                Reset filters
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                  </div>

                  {/* Right Column sticky Sidebar (Rendered if Cart has items) */}
                  {cart.length > 0 && (
                    <div className="lg:col-span-1">
                      <div className="sticky bottom-8 bg-white/5 border border-white/10 rounded-[2.5rem] p-6 animate-fadeIn">
                        <div className="flex items-center gap-2 mb-6">
                          <div className="w-8 h-8 bg-primary/10 rounded-xl flex items-center justify-center text-primary">
                            <ShoppingBag size={16} />
                          </div>
                          <h3 className="text-lg font-black text-white italic uppercase tracking-tight leading-tight">Your Cart</h3>
                        </div>

                        <div className="space-y-4">
                          <div className="max-h-[250px] overflow-y-auto space-y-3 pr-1 custom-scrollbar">
                            {cart.map((item) => {
                              const itemKey = item.cartItemId || item.productId;
                              return (
                              <div key={itemKey} className="flex justify-between items-center bg-white/5 p-3 rounded-2xl">
                                <div className="flex-1 min-w-0 pr-2">
                                  <span className="block text-white font-bold text-[11px] truncate">{item.name}</span>
                                  {item.selectedAddOns && item.selectedAddOns.length > 0 && (
                                    <div className="text-[9px] text-primary/80 font-medium">
                                      Add-ons: {item.selectedAddOns.join(', ')}
                                    </div>
                                  )}
                                  {item.selectedExtras && item.selectedExtras.length > 0 && (
                                    <div className="text-[9px] text-emerald-400/80 font-medium">
                                      Extras: {item.selectedExtras.map(e => e.name).join(', ')}
                                    </div>
                                  )}
                                  <div className="flex items-center gap-2.5 mt-1">
                                    <button onClick={() => updateQuantity(itemKey, item.quantity - 1)} className="text-white/40 hover:text-white cursor-pointer"><Minus size={10} /></button>
                                    <span className="text-white/80 font-mono text-[10px] font-bold">{item.quantity}</span>
                                    <button onClick={() => updateQuantity(itemKey, item.quantity + 1)} className="text-white/40 hover:text-white cursor-pointer"><Plus size={10} /></button>
                                  </div>
                                </div>
                                <div className="text-right shrink-0">
                                  <div className="text-white font-bold text-[11px]">{formatCurrency(item.price * item.quantity)}</div>
                                  <button onClick={() => removeFromCart(itemKey)} className="text-red-400 hover:text-red-300 text-[9px] font-bold uppercase tracking-wider mt-1 block ml-auto cursor-pointer">Remove</button>
                                </div>
                              </div>
                            );
                            })}
                          </div>

                          <div className="pt-4 border-t border-white/10">
                            <div className="flex justify-between items-center mb-4">
                              <span className="text-white/40 font-bold uppercase tracking-widest text-[9px]">Total Amount</span>
                              <span className="text-white font-black text-base">{formatCurrency(cartTotal)}</span>
                            </div>
                            <button
                              onClick={() => {
                                if (cartTotal >= MINIMUM_ORDER_SUBTOTAL) setView('cart');
                              }}
                              disabled={cartTotal < MINIMUM_ORDER_SUBTOTAL}
                              className={cn(
                                "w-full py-3 text-white rounded-[1.2rem] font-bold text-[10px] uppercase tracking-[0.2em] transition-all flex items-center justify-center gap-1.5 shadow-lg",
                                cartTotal < MINIMUM_ORDER_SUBTOTAL ? "bg-stone-700 opacity-70 cursor-not-allowed shadow-none" : "bg-primary hover:opacity-90 shadow-primary/25 cursor-pointer"
                              )}
                            >
                              {cartTotal < MINIMUM_ORDER_SUBTOTAL ? `add R${(MINIMUM_ORDER_SUBTOTAL - cartTotal).toFixed(2)} to the cart` : <>Review & Pay <ArrowRight size={14} /></>}
                            </button>
                          </div>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            )}

            {view === 'menu' && selectedRestaurant && (
              <div className="grid grid-cols-1 lg:grid-cols-4 gap-12 pb-8">
                <div className="lg:col-span-3 space-y-8">
                  {(() => {
                    const activeMenuRest = liveSelectedRestaurant || selectedRestaurant;
                    const menuRestStatus = getRestaurantOperatingStatus(activeMenuRest);
                    const hasWeatherLock = Boolean(activeMenuRest.weatherEmergencyLockOrders);
                    const hasWeatherCars = Boolean(activeMenuRest.weatherEmergencyCarsOnly);
                    const emergencyCopy = getEmergencyCopy(activeMenuRest);

                    return (
                      <>
                        {!menuRestStatus.isOpen && (
                          <div className="bg-red-500/15 border border-red-500/35 rounded-3xl p-5 flex items-center gap-4 shadow-xl">
                            <div className="p-3 rounded-2xl bg-red-500/20 text-red-400 shrink-0 border border-red-500/30">
                              <Clock size={22} />
                            </div>
                            <div>
                              <h4 className="text-sm font-black text-red-300 uppercase tracking-tight">
                                {activeMenuRest.name} is Currently Closed
                              </h4>
                              <p className="text-xs text-red-200/85 font-medium mt-0.5">
                                Today&apos;s Hours: {menuRestStatus.todayHoursText} • {menuRestStatus.nextChangeText}
                              </p>
                            </div>
                          </div>
                        )}

                        {hasWeatherLock && (
                          <div className="bg-red-500/15 border border-red-400/40 rounded-3xl p-5 flex items-center gap-4 shadow-xl">
                            <div className="p-3 rounded-2xl bg-red-500/20 text-red-300 shrink-0 border border-red-400/30">
                              {emergencyCopy.reason === 'weather' ? <CloudRain size={22} /> : <TriangleAlert size={22} />}
                            </div>
                            <div>
                              <h4 className="text-sm font-black text-red-300 uppercase tracking-tight">
                                {emergencyCopy.menuLockTitle}
                              </h4>
                              <p className="text-xs text-red-100/85 font-medium mt-0.5">
                                {emergencyCopy.menuLockDescription}
                              </p>
                            </div>
                          </div>
                        )}

                        {hasWeatherCars && (
                          <div className="bg-sky-500/15 border border-sky-400/40 rounded-3xl p-4 sm:p-5 flex items-center gap-4 shadow-xl">
                            <div className="p-3 rounded-2xl bg-sky-500/20 text-sky-300 shrink-0 border border-sky-400/30">
                              <Car size={22} />
                            </div>
                            <div>
                              <h4 className="text-sm font-black text-sky-300 uppercase tracking-tight">
                                {emergencyCopy.carsModeTitle}
                              </h4>
                              <p className="text-xs text-sky-100/85 font-medium mt-0.5">
                                {emergencyCopy.carsModeDescription}
                              </p>
                            </div>
                          </div>
                        )}
                      </>
                    );
                  })()}
                  {/* Delivery Verification Banner for direct menu link / QR code visitors */}
                  {(() => {
                    if (!user) {
                      return (
                        <div className="bg-gradient-to-r from-amber-500/20 via-amber-600/10 to-amber-500/20 border border-amber-500/30 rounded-3xl p-5 flex flex-col sm:flex-row items-center justify-between gap-4 shadow-xl">
                          <div className="flex items-center gap-3.5">
                            <div className="p-3 rounded-2xl bg-amber-500/20 text-amber-400 shrink-0 border border-amber-500/30">
                              <Lock size={22} />
                            </div>
                            <div>
                              <h4 className="text-sm font-black text-amber-200 uppercase tracking-tight">Sign In Required to Verify Delivery & Order</h4>
                              <p className="text-xs text-amber-200/80 font-medium">Please sign in or create an account to check if your location is within {selectedRestaurant.name}'s delivery area and add items to your cart.</p>
                            </div>
                          </div>
                          <button
                            onClick={() => navigate(`/login?redirect=${encodeURIComponent(`/order?restaurantId=${selectedRestaurant.id}`)}`)}
                            className="px-5 py-3 rounded-xl bg-primary hover:bg-primary/90 text-white font-bold text-xs shadow-lg transition-all shrink-0 cursor-pointer flex items-center gap-2"
                          >
                            <LogIn size={16} />
                            Sign In or Register
                          </button>
                        </div>
                      );
                    }

                    const activeLoc = effectiveDeliveryLocation || profile?.location;
                    const dist = (activeLoc?.lat && activeLoc?.lng && selectedRestaurant.lat && selectedRestaurant.lng)
                      ? getDistance(activeLoc.lat, activeLoc.lng, selectedRestaurant.lat, selectedRestaurant.lng)
                      : null;
                    const maxRadius = selectedRestaurant.visibilityPerimeter ?? 6;
                    const isGlobal = maxRadius >= 99999;

                    // Global Visibility: Accessible worldwide with In-Store Collection if over 6km
                    if (isGlobal && (dist === null || dist > 6)) {
                      return (
                        <div className="bg-amber-500/10 border border-amber-500/30 rounded-3xl p-5 flex flex-col sm:flex-row items-center justify-between gap-4 shadow-xl">
                          <div className="flex items-center gap-3.5">
                            <div className="p-3 rounded-2xl bg-amber-500/20 text-amber-400 shrink-0 border border-amber-500/30">
                              <Store size={22} />
                            </div>
                            <div>
                              <div className="flex items-center gap-2">
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-blue-500/20 text-blue-300 font-extrabold text-[9px] uppercase tracking-wider border border-blue-500/30">
                                  <Globe size={10} />
                                  Global Ordering Enabled
                                </span>
                                <h4 className="text-sm font-black text-amber-300 uppercase tracking-tight">
                                  In-Store Collection {dist !== null ? `(${dist.toFixed(1)} km away)` : ''}
                                </h4>
                              </div>
                              <p className="text-xs text-amber-200/90 font-medium mt-1">
                                not eligible for delivery because your location is over 6km of the restaurant
                              </p>
                              <p className="text-xs font-bold text-white mt-1 flex items-center gap-1.5">
                                <MapPin size={13} className="text-amber-400 shrink-0" />
                                <span>collect your food at this location: <strong className="text-amber-300 underline">{selectedRestaurant.address || selectedRestaurant.name || 'Restaurant Premises'}</strong></span>
                              </p>
                              <p className="text-[10px] font-bold text-amber-300/80 mt-1">
                                Payment does not include a delivery fee. Only includes a {formatCurrency(serviceFee)} service fee.
                              </p>
                            </div>
                          </div>
                          <div className="flex flex-col sm:flex-row items-end sm:items-center gap-2 shrink-0">
                            <button
                              onClick={() => openFullScreenMap()}
                              className="px-3.5 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-stone-300 font-bold text-xs transition-all shrink-0 cursor-pointer flex items-center gap-1.5"
                            >
                              <MapPin size={13} />
                              {activeLoc?.address ? 'Update Location' : 'Set Location'}
                            </button>
                          </div>
                        </div>
                      );
                    }

                    if (!isGlobal && dist !== null && dist > maxRadius) {
                      return (
                        <div className="bg-red-500/10 border border-red-500/30 rounded-3xl p-5 flex flex-col sm:flex-row items-center justify-between gap-4 shadow-xl">
                          <div className="flex items-center gap-3.5">
                            <div className="p-3 rounded-2xl bg-red-500/20 text-red-400 shrink-0 border border-red-500/30">
                              <AlertCircle size={22} />
                            </div>
                            <div>
                              <h4 className="text-sm font-black text-red-300 uppercase tracking-tight">Outside Delivery Area ({dist.toFixed(1)} km away)</h4>
                              <p className="text-xs text-red-200/80 font-medium">{selectedRestaurant.name} delivers within {maxRadius} km of their outlet. Food items cannot be added for delivery to this location.</p>
                            </div>
                          </div>
                          <button
                            onClick={() => openFullScreenMap()}
                            className="px-4 py-2.5 rounded-xl bg-red-500/20 hover:bg-red-500/30 border border-red-500/40 text-red-200 font-bold text-xs transition-all shrink-0 cursor-pointer flex items-center gap-2"
                          >
                            <MapPin size={14} />
                            Change Delivery Address
                          </button>
                        </div>
                      );
                    }

                    if (dist !== null && (dist <= maxRadius || (isGlobal && dist <= 6))) {
                      return (
                        <div className="bg-emerald-500/10 border border-emerald-500/20 rounded-2xl p-4 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs">
                          <div className="flex items-center gap-3 text-emerald-300 font-extrabold">
                            <ShieldCheck size={20} className="text-emerald-400 shrink-0" />
                            <span>Eligible for Delivery! Your active location is {dist.toFixed(1)} km from {selectedRestaurant.name}{isGlobal ? ' (Within 6 km local delivery zone)' : ` (Max radius ${maxRadius} km)`}.</span>
                          </div>
                          <button
                            onClick={() => openFullScreenMap()}
                            className="text-xs text-emerald-400 hover:underline font-bold flex items-center gap-1.5 shrink-0 bg-emerald-500/20 px-3 py-1.5 rounded-xl border border-emerald-500/30 cursor-pointer"
                          >
                            <MapPin size={14} />
                            {activeLoc?.address ? 'Change Address' : 'Location Set'}
                          </button>
                        </div>
                      );
                    }

                    return null;
                  })()}

                    <div className="space-y-6">
                      {restaurantMenus.length > 0 && !selectedMenuId ? (
                        /* Dedicated Menu Category Selection Page */
                        <div data-tutorial="menu-categories" className="grid grid-cols-2 md:grid-cols-3 gap-4 sm:gap-6">
                          {restaurantMenus.map((menu) => {
                            const itemCount = menuProductCounts[menu.id] ?? 0;
                            const menuAvail = getMenuPageAvailability(menu);
                            return (
                              <button
                                key={menu.id}
                                type="button"
                                onClick={() => setSelectedMenuId(menu.id)}
                                className={cn(
                                  "group relative aspect-square text-left rounded-[2rem] p-5 sm:p-6 transition-all flex flex-col justify-between overflow-hidden shadow-lg border cursor-pointer",
                                  menuAvail.isAvailable
                                    ? "bg-white/5 hover:bg-white/[0.09] border-white/10 hover:border-primary/50 hover:shadow-primary/10"
                                    : "bg-white/[0.04] hover:bg-white/[0.08] border-amber-500/30 hover:border-amber-400/60 opacity-85"
                                )}
                              >
                                <div className="flex items-start justify-between gap-2 w-full">
                                  {menu.imageUrl ? (
                                    <div className="w-16 h-16 sm:w-20 sm:h-20 rounded-2xl overflow-hidden shrink-0 bg-white/5 border border-white/10 shadow-md">
                                      <img
                                        src={menu.imageUrl}
                                        alt={menu.name}
                                        className={cn(
                                          "w-full h-full object-cover transition-transform duration-300",
                                          menuAvail.isAvailable ? "group-hover:scale-105" : "grayscale-[40%]"
                                        )}
                                        referrerPolicy="no-referrer"
                                      />
                                    </div>
                                  ) : (
                                    <div className={cn(
                                      "w-16 h-16 sm:w-20 sm:h-20 rounded-2xl border flex items-center justify-center text-3xl sm:text-4xl shrink-0 transition-transform duration-300",
                                      menuAvail.isAvailable
                                        ? "bg-primary/15 border-primary/25 group-hover:scale-105"
                                        : "bg-white/5 border-white/10"
                                    )}>
                                      {menu.emoji || '🍽️'}
                                    </div>
                                  )}
                                  <div className="flex flex-col items-end gap-1.5 shrink-0">
                                    <span className="text-[10px] sm:text-[11px] font-black uppercase tracking-widest text-white/80 bg-white/10 border border-white/15 px-2.5 py-1 rounded-xl">
                                      {!isSelectedRestaurantProductsLoaded && itemCount === 0
                                        ? 'Loading...'
                                        : `${itemCount} ${itemCount === 1 ? 'Dish' : 'Dishes'}`}
                                    </span>
                                    {menuAvail.hasSchedule && (
                                      <span className={cn(
                                        "text-[9px] font-black uppercase tracking-wider px-2 py-0.5 rounded-lg border flex items-center gap-1 max-w-full",
                                        menuAvail.isAvailable
                                          ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/30"
                                          : "bg-amber-500/15 text-amber-300 border-amber-500/30"
                                      )}>
                                        {menuAvail.hasDaySchedule && !menuAvail.hasTimeSchedule ? (
                                          <Calendar size={9} className="shrink-0" />
                                        ) : (
                                          <Clock size={9} className="shrink-0" />
                                        )}
                                        <span className="truncate">{menuAvail.windowLabel}</span>
                                      </span>
                                    )}
                                  </div>
                                </div>

                                <div className="flex items-end justify-between gap-2 w-full mt-4">
                                  <div className="min-w-0">
                                    <h3 className={cn(
                                      "text-base sm:text-xl font-black uppercase italic tracking-tight leading-tight line-clamp-2 transition-colors",
                                      menuAvail.isAvailable ? "text-white group-hover:text-primary" : "text-white/70"
                                    )}>
                                      {menu.name}
                                    </h3>
                                    {!menuAvail.isAvailable ? (
                                      <p className="text-[11px] sm:text-xs font-bold text-amber-300 line-clamp-2 mt-1 leading-snug">
                                        {menuAvail.statusLabel}
                                      </p>
                                    ) : menu.description ? (
                                      <p className="text-[11px] sm:text-xs text-white/50 line-clamp-2 mt-1 leading-snug">
                                        {menu.description}
                                      </p>
                                    ) : null}
                                  </div>
                                  <div className={cn(
                                    "p-2.5 rounded-2xl transition-all shrink-0",
                                    menuAvail.isAvailable
                                      ? "bg-white/5 text-white/50 group-hover:bg-primary group-hover:text-white"
                                      : "bg-amber-500/15 text-amber-300 border border-amber-500/30"
                                  )}>
                                    {menuAvail.isAvailable ? <ArrowRight size={18} /> : <Lock size={16} />}
                                  </div>
                                </div>
                              </button>
                            );
                          })}

                          {unassignedMenuProducts.length > 0 && (
                            <button
                              type="button"
                              onClick={() => setSelectedMenuId('unassigned')}
                              className="group relative aspect-square text-left bg-amber-500/10 hover:bg-amber-500/15 border border-amber-400/25 hover:border-amber-400/60 rounded-[2rem] p-5 sm:p-6 transition-all flex flex-col justify-between overflow-hidden cursor-pointer shadow-lg hover:shadow-amber-500/10"
                            >
                              <div className="flex items-start justify-between gap-2 w-full">
                                <div className="w-16 h-16 sm:w-20 sm:h-20 rounded-2xl bg-amber-500/20 border border-amber-400/30 flex items-center justify-center text-3xl sm:text-4xl shrink-0 group-hover:scale-105 transition-transform duration-300">
                                  ✨
                                </div>
                                <span className="text-[10px] sm:text-[11px] font-black uppercase tracking-widest text-amber-200 bg-amber-500/20 border border-amber-400/30 px-2.5 py-1 rounded-xl shrink-0">
                                  {unassignedMenuProducts.length} {unassignedMenuProducts.length === 1 ? 'Dish' : 'Dishes'}
                                </span>
                              </div>

                              <div className="flex items-end justify-between gap-2 w-full mt-4">
                                <div className="min-w-0">
                                  <h3 className="text-base sm:text-xl font-black text-amber-200 uppercase italic tracking-tight leading-tight line-clamp-2 group-hover:text-amber-100 transition-colors">
                                    More Specials
                                  </h3>
                                  <p className="text-[11px] sm:text-xs text-amber-200/60 line-clamp-2 mt-1 leading-snug">
                                    Signature specials &amp; extras
                                  </p>
                                </div>
                                <div className="p-2.5 rounded-2xl bg-amber-500/20 text-amber-200 group-hover:bg-amber-500 group-hover:text-stone-950 transition-all shrink-0">
                                  <ArrowRight size={18} />
                                </div>
                              </div>
                            </button>
                          )}
                        </div>
                      ) : (
                        <>
                          {restaurantMenus.length > 0 && (
                            <div className="space-y-4">
                              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-white/5 border border-white/10 rounded-3xl p-4 sm:p-5">
                                <div className="flex items-center gap-3.5 min-w-0">
                                  <button
                                    type="button"
                                    onClick={() => setSelectedMenuId(null)}
                                    className="p-2.5 rounded-2xl bg-white/5 hover:bg-white/10 border border-white/10 text-white/70 hover:text-white transition-all shrink-0 cursor-pointer flex items-center gap-1.5 text-xs font-bold"
                                    title="Back to Menu Categories"
                                  >
                                    <ArrowLeft size={16} />
                                    <span>Categories</span>
                                  </button>
                                  <div className="min-w-0">
                                    <div className="flex items-center gap-2">
                                      <span className="text-xl">
                                        {activeSelectedMenu ? (activeSelectedMenu.emoji || '🍽️') : '✨'}
                                      </span>
                                      <h2 className="text-xl font-black text-white uppercase italic tracking-tight truncate">
                                        {activeSelectedMenu
                                          ? activeSelectedMenu.name
                                          : 'More Specials'}
                                      </h2>
                                    </div>
                                    {activeSelectedMenu?.description && (
                                      <p className="text-xs text-white/50 line-clamp-1 mt-0.5">{activeSelectedMenu.description}</p>
                                    )}
                                  </div>
                                </div>
                                <span className="text-[11px] font-black uppercase tracking-widest text-indigo-300 bg-indigo-500/15 border border-indigo-400/25 px-3 py-1.5 rounded-xl shrink-0 self-start sm:self-center">
                                  {!isSelectedRestaurantProductsLoaded && filteredProducts.length === 0
                                    ? 'Loading menu...'
                                    : `${filteredProducts.length} ${filteredProducts.length === 1 ? 'Item' : 'Items'}`}
                                </span>
                              </div>

                              {/* Quick switcher tabs between dedicated menu categories */}
                              <div className="flex items-center gap-2 overflow-x-auto pb-1 no-scrollbar">
                                {restaurantMenus.map((menu) => {
                                  const tabAvail = getMenuPageAvailability(menu);
                                  return (
                                    <button
                                      key={menu.id}
                                      type="button"
                                      onClick={() => setSelectedMenuId(menu.id)}
                                      title={tabAvail.statusLabel}
                                      className={cn(
                                        "px-3.5 py-2 rounded-2xl text-xs font-black uppercase tracking-wider border transition-all shrink-0 flex items-center gap-1.5 cursor-pointer",
                                        selectedMenuId === menu.id
                                          ? !tabAvail.isAvailable
                                            ? "bg-amber-600/80 text-white border-amber-400 shadow-md"
                                            : "bg-primary text-white border-primary shadow-md"
                                          : !tabAvail.isAvailable
                                            ? "bg-white/5 text-white/55 border-amber-500/25 hover:text-white hover:bg-white/10"
                                            : "bg-white/5 text-white/60 border-white/10 hover:text-white hover:bg-white/10"
                                      )}
                                    >
                                      <span>{menu.emoji || '🍽️'}</span>
                                      <span>{menu.name}</span>
                                      {!tabAvail.isAvailable && <Lock size={11} className="text-amber-400" />}
                                    </button>
                                  );
                                })}
                                {unassignedMenuProducts.length > 0 && (
                                  <button
                                    type="button"
                                    onClick={() => setSelectedMenuId('unassigned')}
                                    className={cn(
                                      "px-3.5 py-2 rounded-2xl text-xs font-black uppercase tracking-wider border transition-all shrink-0 cursor-pointer",
                                      selectedMenuId === 'unassigned'
                                        ? "bg-amber-600 text-white border-amber-400 shadow-md"
                                        : "bg-white/5 text-white/60 border-white/10 hover:text-white hover:bg-white/10"
                                    )}
                                  >
                                    ✨ More Specials
                                  </button>
                                )}
                              </div>

                              {(() => {
                                if (!activeSelectedMenu) return null;
                                const activeMenuAvail = getMenuPageAvailability(activeSelectedMenu);
                                if (!activeMenuAvail.hasSchedule) return null;
                                return (
                                  <div className={cn(
                                    "rounded-2xl px-4 py-3 border flex items-center gap-3 text-xs font-bold",
                                    activeMenuAvail.isAvailable
                                      ? "bg-emerald-500/10 border-emerald-500/25 text-emerald-300"
                                      : "bg-amber-500/15 border-amber-500/35 text-amber-200"
                                  )}>
                                    {activeMenuAvail.isAvailable ? (
                                      activeMenuAvail.hasDaySchedule && !activeMenuAvail.hasTimeSchedule ? (
                                        <Calendar size={16} className="shrink-0" />
                                      ) : (
                                        <Clock size={16} className="shrink-0" />
                                      )
                                    ) : (
                                      <Lock size={16} className="shrink-0 text-amber-400" />
                                    )}
                                    <span>
                                      {activeMenuAvail.isAvailable
                                        ? `${activeSelectedMenu.name} menu is open now (${activeMenuAvail.windowLabel}).`
                                        : `${activeSelectedMenu.name} menu is currently locked (${activeMenuAvail.nextUnlockLabel || 'Check back later'}).${activeMenuAvail.windowLabel ? ` Schedule: ${activeMenuAvail.windowLabel}.` : ''} You can browse the dishes below.`}
                                    </span>
                                  </div>
                                );
                              })()}
                            </div>
                          )}

                          {filteredProducts.length > 0 && (
                            <div
                              className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white/5 border border-white/10 rounded-2xl p-3 sm:px-4 sm:py-2.5"
                              aria-label="Menu price sort and filter options"
                            >
                              <div className="flex items-center gap-2 text-xs text-white/60 font-medium whitespace-nowrap">
                                <Sliders size={14} className="text-primary shrink-0" />
                                <span className="font-mono tabular-nums text-white/85 font-semibold">
                                  {sortedMenuProducts.length} {sortedMenuProducts.length === 1 ? 'Item' : 'Items'}
                                </span>
                                <span aria-hidden="true" className="text-white/25">·</span>
                                <span className="truncate">
                                  {menuSortOption === 'price_asc'
                                    ? 'Cheapest to most expensive'
                                    : menuSortOption === 'price_desc'
                                    ? 'Most expensive to cheapest'
                                    : menuSortOption === 'deals_first'
                                    ? activeMenuDealsCount > 0
                                      ? `${activeMenuDealsCount} on sale first`
                                      : '0 on sale · sorted low to high'
                                    : 'Featured kitchen order'}
                                </span>
                              </div>

                              <div
                                role="group"
                                aria-label="Sort menu dishes"
                                className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5 sm:pb-0"
                              >
                                <button
                                  type="button"
                                  onClick={() => setMenuSortOption('price_asc')}
                                  className={cn(
                                    "min-h-[40px] px-3.5 py-2 rounded-xl text-xs font-bold transition-colors whitespace-nowrap shrink-0 flex items-center gap-1.5 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary",
                                    menuSortOption === 'price_asc'
                                      ? "bg-primary text-white shadow-sm"
                                      : "text-white/70 hover:text-white hover:bg-white/10"
                                  )}
                                >
                                  <ArrowUp size={13} className="shrink-0" />
                                  <span>Price: Low to High</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setMenuSortOption('price_desc')}
                                  className={cn(
                                    "min-h-[40px] px-3.5 py-2 rounded-xl text-xs font-bold transition-colors whitespace-nowrap shrink-0 flex items-center gap-1.5 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary",
                                    menuSortOption === 'price_desc'
                                      ? "bg-primary text-white shadow-sm"
                                      : "text-white/70 hover:text-white hover:bg-white/10"
                                  )}
                                >
                                  <ArrowDown size={13} className="shrink-0" />
                                  <span>Price: High to Low</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setMenuSortOption('featured')}
                                  className={cn(
                                    "min-h-[40px] px-3.5 py-2 rounded-xl text-xs font-bold transition-colors whitespace-nowrap shrink-0 flex items-center gap-1.5 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary",
                                    menuSortOption === 'featured'
                                      ? "bg-primary text-white shadow-sm"
                                      : "text-white/70 hover:text-white hover:bg-white/10"
                                  )}
                                >
                                  <Star size={13} className="shrink-0" />
                                  <span>Featured</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setMenuSortOption('deals_first')}
                                  className={cn(
                                    "min-h-[40px] px-3.5 py-2 rounded-xl text-xs font-bold transition-colors whitespace-nowrap shrink-0 flex items-center gap-1.5 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary",
                                    menuSortOption === 'deals_first'
                                      ? "bg-primary text-white shadow-sm"
                                      : "text-white/70 hover:text-white hover:bg-white/10"
                                  )}
                                >
                                  <Tag size={13} className="shrink-0" />
                                  <span>
                                    On Sale First
                                    {activeMenuDealsCount > 0 ? (
                                      <span className="ml-1 font-mono tabular-nums opacity-85">({activeMenuDealsCount})</span>
                                    ) : null}
                                  </span>
                                </button>
                              </div>
                            </div>
                          )}

                          {filteredProducts.length === 0 ? (
                            !isSelectedRestaurantProductsLoaded ? (
                              <div className="space-y-4">
                                <div className="bg-white/5 border border-white/10 rounded-3xl p-8 text-center space-y-2.5">
                                  <Loader2 size={28} className="mx-auto text-[#f58220] animate-spin" />
                                  <h3 className="text-base font-black text-white uppercase italic">Loading menu...</h3>
                                  <p className="text-xs text-white/50">Fetching fresh dishes and prices for {liveSelectedRestaurant.name}.</p>
                                </div>
                                <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                                  {[0, 1, 2, 3].map((idx) => (
                                    <div
                                      key={idx}
                                      className="bg-white/5 border border-white/10 rounded-3xl p-6 animate-pulse flex gap-4"
                                    >
                                      <div className="w-20 h-20 rounded-2xl bg-white/10 shrink-0" />
                                      <div className="flex-1 space-y-3 py-1">
                                        <div className="h-4 bg-white/10 rounded-lg w-2/3" />
                                        <div className="h-3 bg-white/10 rounded-lg w-full" />
                                        <div className="h-4 bg-white/10 rounded-lg w-1/3" />
                                      </div>
                                    </div>
                                  ))}
                                </div>
                              </div>
                            ) : (
                              <div className="bg-white/5 border border-dashed border-white/15 rounded-3xl p-12 text-center space-y-3">
                                <Utensils size={36} className="mx-auto text-white/25" />
                                <h3 className="text-lg font-black text-white uppercase italic">No Dishes Available Yet</h3>
                                <p className="text-xs text-white/50">
                                  {restaurantMenus.length > 0 && selectedMenuId
                                    ? 'No dishes have been added to this category yet.'
                                    : 'This kitchen has not listed any dishes yet.'}
                                </p>
                                {restaurantMenus.length > 0 && selectedMenuId && (
                                  <button
                                    type="button"
                                    onClick={() => setSelectedMenuId(null)}
                                    className="mt-2 inline-flex items-center gap-2 px-5 py-2.5 bg-primary text-white rounded-2xl text-xs font-black uppercase tracking-wider cursor-pointer"
                                  >
                                    <ArrowLeft size={14} />
                                    All Categories
                                  </button>
                                )}
                              </div>
                            )
                          ) : (() => {
                            const targetRestForTut = liveSelectedRestaurant || selectedRestaurant;
                            const firstAvailIdx = sortedMenuProducts.findIndex((p) => {
                              const rOpen = isRestaurantOpen(targetRestForTut);
                              const wLock = Boolean(targetRestForTut?.weatherEmergencyLockOrders);
                              const mAvail = getProductMenuAvailability(p, targetRestForTut);
                              return rOpen && !wLock && mAvail.isAvailable && !isProductOutOfStock(p, targetRestForTut);
                            });
                            const tutorialProdIdx = firstAvailIdx >= 0 ? firstAvailIdx : 0;
                            return (
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                              {sortedMenuProducts.map((product, pIdx) => (
                                <div 
                                  key={product.id}
                                  className="bg-white/5 border border-white/10 rounded-3xl p-6 hover:bg-white/[0.08] transition-all flex flex-col justify-between"
                                >
                                  <div className="flex gap-4">
                                    {product.imageUrl && (
                                      <div className="w-20 h-20 rounded-2xl overflow-hidden shrink-0 bg-white/5 relative">
                                        <img 
                                          src={product.imageUrl} 
                                          alt={product.name} 
                                          className="w-full h-full object-cover" 
                                          referrerPolicy="no-referrer" 
                                        />
                                        {getSaleInfo(product).isOnSale && (
                                          <div className="absolute top-0 right-0 bg-amber-500 text-amber-950 font-black text-[9px] uppercase tracking-tighter px-2 py-0.5 rounded-bl-lg shadow-md">
                                            SALE
                                          </div>
                                        )}
                                      </div>
                                    )}
                                    <div className="flex-1 min-w-0">
                                      <div className="flex items-start justify-between gap-2 mb-1">
                                        <div className="flex items-center gap-2 min-w-0">
                                          <h4 className="text-lg font-bold text-white leading-tight">{product.name}</h4>
                                          {isProductAdultOnly(product) && (
                                            <span className="px-2 py-0.5 bg-red-600 text-white font-black text-[10px] rounded-md uppercase shrink-0 shadow-sm">
                                              +18
                                            </span>
                                          )}
                                        </div>
                                        <ProductPriceBadge product={product} size="lg" />
                                      </div>
                                      <p className="text-[11px] text-white/40 line-clamp-2 leading-relaxed mb-2">{product.description}</p>
                                      <ProductSaleBanner product={product} />
                                    </div>
                                  </div>
                                  {(() => {
                                    const targetRest = liveSelectedRestaurant || selectedRestaurant;
                                    const restOpen = isRestaurantOpen(targetRest);
                                    const isWeatherLocked = Boolean(targetRest?.weatherEmergencyLockOrders);
                                    const prodMenuAvail = getProductMenuAvailability(product, targetRest);
                                    const itemOutOfStock = isProductOutOfStock(product, targetRest);
                                    const canSelectItem = restOpen && !isWeatherLocked && prodMenuAvail.isAvailable && !itemOutOfStock;
                                    return (
                                      <button
                                        data-tutorial={pIdx === tutorialProdIdx ? 'product-add-btn' : undefined}
                                        disabled={!canSelectItem}
                                        onClick={() => handleOpenCustomizeModal(product, targetRest)}
                                        className="mt-6 w-full py-3 bg-white/10 hover:bg-primary disabled:hover:bg-white/5 disabled:opacity-30 disabled:cursor-not-allowed text-white font-black text-[10px] uppercase tracking-[0.2em] rounded-2xl transition-all flex items-center justify-center gap-2 cursor-pointer"
                                      >
                                        {!restOpen ? (
                                          <>
                                            <Lock size={14} />
                                            Restaurant Closed
                                          </>
                                        ) : isWeatherLocked ? (
                                          <>
                                            {getEmergencyCopy(targetRest).reason === 'weather' ? <CloudRain size={14} /> : <TriangleAlert size={14} />}
                                            {getEmergencyCopy(targetRest).pausedButtonText}
                                          </>
                                        ) : !prodMenuAvail.isAvailable ? (
                                          <>
                                            <Lock size={14} />
                                            {prodMenuAvail.buttonLabel}
                                          </>
                                        ) : itemOutOfStock ? (
                                          <>
                                            <Ban size={14} />
                                            Out of Stock
                                          </>
                                        ) : (
                                          <>
                                            <Plus size={14} />
                                            Add to Selection
                                          </>
                                        )}
                                      </button>
                                    );
                                  })()}
                                </div>
                              ))}
                            </div>
                            );
                          })()}
                        </>
                      )}
                    </div>
                </div>

                <div className="lg:col-span-1">
                  <div className="sticky bottom-8 bg-white/5 border border-white/10 rounded-[2.5rem] p-8">
                    <div className="flex items-center gap-3 mb-8">
                      <div className="w-10 h-10 bg-primary/10 rounded-2xl flex items-center justify-center text-primary">
                        <ShoppingBag size={20} />
                      </div>
                      <h3 className="text-xl font-black text-white italic uppercase tracking-tight leading-tight">Your Cart</h3>
                    </div>

                    {cart.length === 0 ? (
                      <div className="text-center py-12">
                        <p className="text-white/20 font-black text-[10px] uppercase tracking-widest">Nothing selected yet</p>
                      </div>
                    ) : (
                      <div className="space-y-6">
                        <div className="max-h-[300px] overflow-y-auto space-y-4 pr-2 custom-scrollbar">
                          {cart.map((item) => (
                            <div key={item.cartItemId || item.productId} className="flex justify-between items-center bg-white/5 p-4 rounded-2xl">
                              <div className="flex-1">
                                <span className="block text-white font-bold text-xs mb-1">{item.name}</span>
                                {item.selectedAddOns && item.selectedAddOns.length > 0 && (
                                  <div className="text-[10px] text-primary/80 font-medium mb-0.5">
                                    Add-ons: {item.selectedAddOns.join(', ')}
                                  </div>
                                )}
                                {item.selectedExtras && item.selectedExtras.length > 0 && (
                                  <div className="text-[10px] text-emerald-400/80 font-medium mb-1">
                                    Extras: {item.selectedExtras.map(e => e.quantity && e.quantity > 1 ? `${e.quantity}x ${e.name}` : e.name).join(', ')}
                                  </div>
                                )}
                                <div className="flex items-center gap-3 mt-1">
                                  <button onClick={() => updateQuantity(item.cartItemId || item.productId, item.quantity - 1)} className="text-white/40 hover:text-white"><Minus size={12} /></button>
                                  <span className="text-white/80 font-mono text-xs font-bold">{item.quantity}</span>
                                  <button onClick={() => updateQuantity(item.cartItemId || item.productId, item.quantity + 1)} className="text-white/40 hover:text-white"><Plus size={12} /></button>
                                </div>
                              </div>
                              <div className="text-right ml-4">
                                <div className="text-white font-bold text-xs mb-1">{formatCurrency(item.price * item.quantity)}</div>
                                <button onClick={() => removeFromCart(item.cartItemId || item.productId)} className="text-red-400 hover:text-red-300"><Trash2 size={12} /></button>
                              </div>
                            </div>
                          ))}
                        </div>

                        <div className="pt-6 border-t border-white/10">
                          <div className="flex justify-between items-center mb-4">
                            <span className="text-white/40 font-bold uppercase tracking-widest text-[10px]">Total Amount</span>
                            <span className="text-white font-black text-xl">{formatCurrency(cartTotal)}</span>
                          </div>
                          <button
                            onClick={() => {
                              if (cartTotal >= MINIMUM_ORDER_SUBTOTAL) setView('cart');
                            }}
                            disabled={cartTotal < MINIMUM_ORDER_SUBTOTAL}
                            className={cn(
                              "w-full py-4 text-white rounded-[1.5rem] font-black text-[11px] uppercase tracking-[0.2em] transition-all flex items-center justify-center gap-2 shadow-xl",
                              cartTotal < MINIMUM_ORDER_SUBTOTAL ? "bg-stone-700 opacity-70 cursor-not-allowed shadow-none" : "bg-primary hover:opacity-90 shadow-primary/20 cursor-pointer"
                            )}
                          >
                            {cartTotal < MINIMUM_ORDER_SUBTOTAL ? `add R${(MINIMUM_ORDER_SUBTOTAL - cartTotal).toFixed(2)} to the cart` : <>Review & Pay <ArrowRight size={16} /></>}
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}

            {/* Interactive Expandable Bottom Cart Sheet (Mobile) */}
            {(view === 'menu' || view === 'restaurants') && cart.length > 0 && (
              <div className="fixed bottom-0 left-0 right-0 lg:hidden z-50">
                <AnimatePresence mode="wait">
                  {!isMobileCartExpanded ? (
                    /* Collapsed Compact Floating Bar */
                    <motion.div
                      key="collapsed-cart"
                      initial={{ y: 100, opacity: 0 }}
                      animate={{ y: 0, opacity: 1 }}
                      exit={{ y: 100, opacity: 0 }}
                      transition={{ type: "spring", stiffness: 300, damping: 30 }}
                      onClick={() => setIsMobileCartExpanded(true)}
                      className="mx-4 mb-6 p-4 bg-black/80 border border-white/10 backdrop-blur-xl rounded-[2rem] shadow-[0_10px_30px_rgba(0,0,0,0.5)] flex items-center justify-between gap-4 cursor-pointer select-none"
                    >
                      <div className="flex items-center gap-3">
                        <div className="relative w-10 h-10 bg-primary rounded-2xl flex items-center justify-center text-white shrink-0 shadow-md shadow-primary/20">
                          <ShoppingBag size={18} />
                          <span className="absolute -top-1.5 -right-1.5 bg-white text-primary text-[9px] font-black rounded-full w-5 h-5 flex items-center justify-center shadow-md">
                            {cart.reduce((sum, item) => sum + item.quantity, 0)}
                          </span>
                        </div>
                        <div className="min-w-0">
                          <span className="block text-white font-black text-xs uppercase tracking-wider italic leading-none">Your Selection</span>
                          <span className="text-white/40 text-[9px] font-bold uppercase tracking-widest mt-0.5 block">{formatCurrency(cartTotal)}</span>
                        </div>
                      </div>

                      <div className="flex flex-col items-center justify-center text-white/30 hover:text-white/60 transition-all">
                        <ChevronUp size={16} className="animate-bounce" />
                        <span className="text-[7px] font-black uppercase tracking-widest leading-none mt-0.5">View Items</span>
                      </div>

                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          if (cartTotal >= MINIMUM_ORDER_SUBTOTAL) setView('cart');
                        }}
                        disabled={cartTotal < MINIMUM_ORDER_SUBTOTAL}
                        className={cn(
                          "px-5 py-3 text-white rounded-xl font-black text-[9px] uppercase tracking-widest flex items-center gap-1 transition-all shadow-lg",
                          cartTotal < MINIMUM_ORDER_SUBTOTAL ? "bg-stone-700 opacity-70 cursor-not-allowed shadow-none" : "bg-primary hover:bg-primary/90 shadow-primary/25 cursor-pointer"
                        )}
                      >
                        <span>{cartTotal < MINIMUM_ORDER_SUBTOTAL ? `add R${(MINIMUM_ORDER_SUBTOTAL - cartTotal).toFixed(2)}` : 'Pay'}</span>
                        {cartTotal >= MINIMUM_ORDER_SUBTOTAL && <ArrowRight size={12} />}
                      </button>
                    </motion.div>
                  ) : (
                    /* Fully Expanded Bottom Sheet */
                    <>
                      {/* Dark overlay backdrop to blur/dim background when expanded */}
                      <motion.div
                        key="backdrop"
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 0.5 }}
                        exit={{ opacity: 0 }}
                        onClick={() => setIsMobileCartExpanded(false)}
                        className="fixed inset-0 bg-black z-40"
                      />
                      
                      <motion.div
                        key="expanded-cart"
                        initial={{ y: "100%" }}
                        animate={{ y: 0 }}
                        exit={{ y: "100%" }}
                        transition={{ type: "spring", damping: 25, stiffness: 220 }}
                        className="fixed bottom-0 left-0 right-0 bg-[#0c0c0c]/95 border-t border-white/10 backdrop-blur-2xl rounded-t-[2.5rem] shadow-[0_-15px_40px_rgba(0,0,0,0.8)] z-50 p-6 pb-8 flex flex-col max-h-[85vh]"
                      >
                        {/* Drag Handle representation */}
                        <div className="w-12 h-1 bg-white/15 rounded-full mx-auto mb-5 shrink-0" onClick={() => setIsMobileCartExpanded(false)} />

                        {/* Sheet Header */}
                        <div className="flex items-center justify-between mb-5 shrink-0">
                          <div className="flex items-center gap-2.5">
                            <div className="w-8 h-8 bg-primary/10 rounded-xl flex items-center justify-center text-primary">
                              <ShoppingBag size={16} />
                            </div>
                            <h3 className="text-lg font-black text-white italic uppercase tracking-tight leading-none">Your Selection</h3>
                          </div>
                          <button
                            onClick={() => setIsMobileCartExpanded(false)}
                            className="p-2 bg-white/5 hover:bg-white/10 rounded-full text-white/50 hover:text-white transition-all cursor-pointer"
                          >
                            <ChevronDown size={18} />
                          </button>
                        </div>

                        {/* Cart List */}
                        <div className="flex-1 overflow-y-auto space-y-3 mb-6 pr-1 custom-scrollbar">
                          {cart.map((item) => {
                            const itemKey = item.cartItemId || item.productId;
                            return (
                            <div key={itemKey} className="flex justify-between items-center bg-white/[0.03] p-3 rounded-2xl border border-white/5">
                              <div className="flex items-center gap-3 flex-1 min-w-0">
                                {item.imageUrl && (
                                  <img src={item.imageUrl} alt="" className="w-11 h-11 rounded-xl object-cover shrink-0 border border-white/5" referrerPolicy="no-referrer" />
                                )}
                                <div className="min-w-0 flex-1">
                                  <span className="block text-white font-bold text-xs truncate">{item.name}</span>
                                  {item.selectedAddOns && item.selectedAddOns.length > 0 && (
                                    <div className="text-[10px] text-primary/80 font-medium">
                                      Add-ons: {item.selectedAddOns.join(', ')}
                                    </div>
                                  )}
                                  {item.selectedExtras && item.selectedExtras.length > 0 && (
                                    <div className="text-[10px] text-emerald-400/80 font-medium">
                                      Extras: {item.selectedExtras.map(e => e.name).join(', ')}
                                    </div>
                                  )}
                                  <div className="flex items-center gap-2 mt-1">
                                    <button
                                      onClick={() => updateQuantity(itemKey, item.quantity - 1)}
                                      className="w-6 h-6 rounded-lg bg-white/5 hover:bg-white/10 text-white/60 hover:text-white flex items-center justify-center transition-all cursor-pointer border border-white/5"
                                    >
                                      <Minus size={10} />
                                    </button>
                                    <span className="text-white/80 font-mono text-[10px] font-bold min-w-[14px] text-center">{item.quantity}</span>
                                    <button
                                      onClick={() => updateQuantity(itemKey, item.quantity + 1)}
                                      className="w-6 h-6 rounded-lg bg-white/5 hover:bg-white/10 text-white/60 hover:text-white flex items-center justify-center transition-all cursor-pointer border border-white/5"
                                    >
                                      <Plus size={10} />
                                    </button>
                                  </div>
                                </div>
                              </div>
                              <div className="text-right pl-3 shrink-0 flex items-center gap-3">
                                <div>
                                  <div className="text-white font-black text-xs">{formatCurrency(item.price * item.quantity)}</div>
                                </div>
                                <button
                                  onClick={() => removeFromCart(itemKey)}
                                  className="p-1.5 bg-red-500/10 hover:bg-red-500/20 text-red-400 hover:text-red-300 rounded-lg transition-all cursor-pointer"
                                >
                                  <Trash2 size={12} />
                                </button>
                              </div>
                            </div>
                          );
                          })}
                        </div>

                        {/* Footer Totals & Action */}
                        <div className="pt-4 border-t border-white/10 space-y-4 shrink-0">
                          <div className="flex justify-between items-center">
                            <span className="text-white/40 font-bold uppercase tracking-widest text-[9px]">Total Amount</span>
                            <span className="text-white font-black text-xl">{formatCurrency(cartTotal)}</span>
                          </div>

                          <button
                            onClick={() => {
                              if (cartTotal >= MINIMUM_ORDER_SUBTOTAL) {
                                setIsMobileCartExpanded(false);
                                setView('cart');
                              }
                            }}
                            disabled={cartTotal < MINIMUM_ORDER_SUBTOTAL}
                            className={cn(
                              "w-full py-4 text-white rounded-[1.5rem] font-black text-[11px] uppercase tracking-[0.2em] transition-all flex items-center justify-center gap-2 shadow-xl",
                              cartTotal < MINIMUM_ORDER_SUBTOTAL ? "bg-stone-700 opacity-70 cursor-not-allowed shadow-none" : "bg-primary hover:opacity-90 shadow-primary/20 cursor-pointer"
                            )}
                          >
                            <span>{cartTotal < MINIMUM_ORDER_SUBTOTAL ? `add R${(MINIMUM_ORDER_SUBTOTAL - cartTotal).toFixed(2)} to the cart` : 'Review & Pay'}</span>
                            {cartTotal >= MINIMUM_ORDER_SUBTOTAL && <ArrowRight size={14} />}
                          </button>
                        </div>
                      </motion.div>
                    </>
                  )}
                </AnimatePresence>
              </div>
            )}

            {view === 'cart' && (
               <div className="grid grid-cols-1 lg:grid-cols-5 gap-12">
                <div className="lg:col-span-3 space-y-10">
                  <section>
                    <h2 className="text-white/30 font-black uppercase tracking-[0.3em] text-[10px] mb-6">1. Review Your Order</h2>
                    <div className="bg-white/5 border border-white/10 rounded-[2.5rem] overflow-hidden">
                      {cart.map((item, idx) => {
                        const itemKey = item.cartItemId || item.productId;
                        const liveCartProd = products.find((p) => p.id === item.productId);
                        const liveCartRest =
                          restaurants.find((r) => r.id === item.restaurantId) ||
                          (liveSelectedRestaurant?.id === item.restaurantId ? liveSelectedRestaurant : null) ||
                          activeCartRestaurant;
                        const isCartItemOutOfStock = isProductOutOfStock(liveCartProd || { id: item.productId }, liveCartRest);
                        return (
                        <div key={itemKey} className={`p-8 flex items-center justify-between ${idx !== cart.length - 1 ? 'border-b border-white/10' : ''}`}>
                          <div className="flex items-center gap-6">
                            {item.imageUrl && (
                              <div className="w-16 h-16 rounded-2xl overflow-hidden hidden sm:block">
                                <img src={item.imageUrl} alt={item.name} className="w-full h-full object-cover" referrerPolicy="no-referrer" />
                              </div>
                            )}
                            <div>
                              <h4 className="text-white font-bold text-lg mb-1">{item.name}</h4>
                              {isCartItemOutOfStock && (
                                <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-lg bg-red-500/20 border border-red-500/40 text-red-300 text-[10px] font-black uppercase tracking-wider mb-1.5">
                                  <Ban size={11} />
                                  <span>Out of Stock — Remove to Continue</span>
                                </div>
                              )}
                              {item.selectedAddOns && item.selectedAddOns.length > 0 && (
                                <p className="text-xs text-primary font-medium mb-0.5">
                                  Add-ons: {item.selectedAddOns.join(', ')}
                                </p>
                              )}
                              {item.selectedExtras && item.selectedExtras.length > 0 && (
                                <p className="text-xs text-emerald-400 font-medium mb-1">
                                  Extras: {item.selectedExtras.map(e => e.quantity && e.quantity > 1 ? `${e.quantity}x ${e.name} (+${formatCurrency(e.price * e.quantity)})` : `${e.name} (+${formatCurrency(e.price)})`).join(', ')}
                                </p>
                              )}
                              <p className="text-primary font-black text-xs uppercase tracking-widest">{formatCurrency(item.price)} each</p>
                            </div>
                          </div>
                          <div className="flex items-center gap-4 sm:gap-8">
                            <div className="flex items-center bg-white/5 rounded-2xl p-2 px-4 gap-4">
                              <button onClick={() => updateQuantity(itemKey, item.quantity - 1)} className="text-white/40 hover:text-white cursor-pointer"><Minus size={16} /></button>
                              <span className="text-white font-mono font-bold text-lg">{item.quantity}</span>
                              <button onClick={() => updateQuantity(itemKey, item.quantity + 1)} className="text-white/40 hover:text-white cursor-pointer"><Plus size={16} /></button>
                            </div>
                            <div className="text-right min-w-[100px] flex items-center gap-3">
                              <div className="text-white font-black text-xl">{formatCurrency(item.price * item.quantity)}</div>
                              <button 
                                onClick={() => removeFromCart(itemKey)} 
                                className="p-2 bg-red-500/10 hover:bg-red-500/20 text-red-400 hover:text-red-300 rounded-xl transition-all cursor-pointer"
                                title="Remove item"
                              >
                                <Trash2 size={16} />
                              </button>
                            </div>
                          </div>
                        </div>
                      );
                      })}
                    </div>
                  </section>

                  <section data-tutorial="fulfillment-choice" className="bg-white/5 border border-white/10 rounded-[2.5rem] p-8 space-y-5">
                    <div className="flex items-center justify-between gap-4 flex-wrap">
                      <div>
                        <h2 className="text-white/30 font-black uppercase tracking-[0.3em] text-[10px] mb-1">2. Choose Pick Up or Delivery</h2>
                        <p className="text-xs text-white/60 font-medium">
                          Select how you would like to receive your order. A delivery fee is only added if you choose delivery.
                        </p>
                      </div>
                      {fulfillmentChoice && (
                        <span className={cn(
                          "px-3 py-1 rounded-full text-[10px] font-black uppercase tracking-wider border",
                          isPickupOrder
                            ? "bg-emerald-500/15 border-emerald-500/30 text-emerald-300"
                            : "bg-primary/15 border-primary/30 text-primary"
                        )}>
                          {isPickupOrder ? 'Pick Up Selected (R0.00 Delivery Fee)' : 'Delivery Selected'}
                        </span>
                      )}
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <button
                        type="button"
                        disabled={isGlobalCollectionOrder}
                        onClick={() => {
                          setFulfillmentChoice('delivery');
                          setPickupDeliveryValidationError(null);
                        }}
                        className={cn(
                          "p-5 rounded-3xl border-2 text-left transition-all flex flex-col justify-between gap-3 cursor-pointer",
                          isGlobalCollectionOrder
                            ? "bg-white/[0.02] border-white/10 opacity-45 cursor-not-allowed"
                            : fulfillmentChoice === 'delivery'
                            ? "bg-primary/15 border-primary shadow-xl shadow-primary/15"
                            : "bg-black/40 border-white/10 hover:border-white/25"
                        )}
                      >
                        <div className="flex items-center justify-between gap-3 w-full">
                          <div className="flex items-center gap-3">
                            <div className={cn(
                              "w-11 h-11 rounded-2xl flex items-center justify-center shrink-0",
                              fulfillmentChoice === 'delivery' && !isGlobalCollectionOrder
                                ? "bg-primary text-white"
                                : "bg-white/10 text-white/70"
                            )}>
                              <Navigation size={20} />
                            </div>
                            <div>
                              <div className="text-sm font-black uppercase tracking-wide text-white">Delivery</div>
                              <div className="text-[11px] text-white/50 font-medium">Delivered to your door</div>
                            </div>
                          </div>
                          <span className={cn(
                            "text-xs font-black font-mono px-2.5 py-1 rounded-xl border",
                            isGlobalCollectionOrder
                              ? "border-white/10 text-white/40"
                              : fulfillmentChoice === 'delivery'
                              ? "bg-primary/20 border-primary/40 text-primary"
                              : "bg-white/5 border-white/10 text-white/70"
                          )}>
                            {isGlobalCollectionOrder
                              ? 'Over 6km'
                              : isCalculatingFee && osmDistance === null
                              ? 'Calc...'
                              : `+${formatCurrency(estimatedDeliveryFee)}`}
                          </span>
                        </div>
                        <div className="text-[11px] text-white/55 leading-snug">
                          {isGlobalCollectionOrder
                            ? 'Your location is over 6 km away. Only in-store pick up is available.'
                            : (effectiveDeliveryLocation?.address || profile?.location?.address)
                            ? `Deliver to: ${effectiveDeliveryLocation?.address || profile?.location?.address}`
                            : 'You can set or confirm your delivery address before paying.'}
                        </div>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setFulfillmentChoice('pickup');
                          setPickupDeliveryValidationError(null);
                        }}
                        className={cn(
                          "p-5 rounded-3xl border-2 text-left transition-all flex flex-col justify-between gap-3 cursor-pointer",
                          isPickupOrder
                            ? "bg-emerald-500/15 border-emerald-500 shadow-xl shadow-emerald-500/15"
                            : "bg-black/40 border-white/10 hover:border-white/25"
                        )}
                      >
                        <div className="flex items-center justify-between gap-3 w-full">
                          <div className="flex items-center gap-3">
                            <div className={cn(
                              "w-11 h-11 rounded-2xl flex items-center justify-center shrink-0",
                              isPickupOrder
                                ? "bg-emerald-500 text-stone-950"
                                : "bg-white/10 text-white/70"
                            )}>
                              <Store size={20} />
                            </div>
                            <div>
                              <div className="text-sm font-black uppercase tracking-wide text-white">Pick Up</div>
                              <div className="text-[11px] text-white/50 font-medium">Collect directly at store</div>
                            </div>
                          </div>
                          <span className={cn(
                            "text-xs font-black font-mono px-2.5 py-1 rounded-xl border",
                            isPickupOrder
                              ? "bg-emerald-500/20 border-emerald-500/40 text-emerald-300"
                              : "bg-white/5 border-white/10 text-emerald-400"
                          )}>
                            R0.00 fee
                          </span>
                        </div>
                        <div className="text-[11px] text-white/55 leading-snug">
                          Pick up at: {targetRestaurantForOrder?.address || targetRestaurantForOrder?.name || 'Restaurant counter'}. We&apos;ll notify you when it&apos;s ready!
                        </div>
                      </button>
                    </div>

                    {pickupDeliveryValidationError && (
                      <div className="p-3.5 bg-amber-500/15 border border-amber-500/30 rounded-2xl text-xs font-bold text-amber-300 flex items-center gap-2">
                        <AlertCircle size={16} className="shrink-0" />
                        <span>{pickupDeliveryValidationError}</span>
                      </div>
                    )}
                  </section>

                  <section className="bg-white/5 border border-white/10 rounded-[2.5rem] p-8 space-y-4">
                    <div className="flex items-center gap-3">
                      <div className="w-10 h-10 rounded-2xl bg-amber-500/10 text-amber-400 border border-amber-500/20 flex items-center justify-center shrink-0">
                        <AlertCircle size={20} />
                      </div>
                      <div>
                        <h3 className="text-sm font-black text-white uppercase tracking-wider">3. Allergies & Special Requests for Kitchen</h3>
                        <p className="text-xs text-white/50">Let the restaurant know if you or anyone in your group has food allergies or specific preparation requests.</p>
                      </div>
                    </div>
                    <textarea
                      value={specialInstructions}
                      onChange={(e) => setSpecialInstructions(e.target.value)}
                      placeholder="e.g. Severe peanut/nut allergy, please exclude garlic, extra crispy, sauce on the side..."
                      rows={3}
                      className="w-full bg-black/40 border border-white/10 rounded-2xl p-4 text-xs text-white placeholder-white/30 focus:outline-none focus:border-amber-400/50 resize-none transition-all"
                    />
                  </section>

                  <section>
                    <h2 className="text-white/30 font-black uppercase tracking-[0.3em] text-[10px] mb-6">4. Secure Payment Gateway</h2>
                    <div className="grid grid-cols-1 gap-6">
                      <div
                        className="group p-8 rounded-[2rem] border-2 border-primary bg-primary/5 transition-all flex flex-col gap-4 text-left"
                      >
                        <div className="w-12 h-12 rounded-2xl flex items-center justify-center bg-primary text-white shadow-xl shadow-primary/30">
                          <CreditCard size={24} />
                        </div>
                        <div>
                          <div className="text-white font-black uppercase tracking-tighter text-xl italic leading-none mb-1">Paystack Secure</div>
                          <div className="text-white/30 font-bold uppercase tracking-widest text-[9px]">Bank, Card & Instant EFT</div>
                        </div>
                      </div>
                    </div>
                  </section>
                </div>

                <div className="lg:col-span-2">
                  <div className="sticky bottom-8 bg-white/[0.03] border border-white/10 backdrop-blur-xl rounded-[3rem] p-10">
                    <h3 className="text-2xl font-black text-white italic uppercase tracking-tight leading-tight mb-8">Final Summary</h3>

                    {activeCartRestaurant?.weatherEmergencyDelayWarning && (() => {
                      const emergencyCopy = getEmergencyCopy(activeCartRestaurant);
                      return (
                        <div className="mb-6 p-4 bg-amber-500/15 border border-amber-400/45 rounded-2xl flex items-start gap-3 text-amber-200 text-left">
                          {emergencyCopy.reason === 'weather' ? (
                            <CloudRain size={20} className="shrink-0 text-amber-300 mt-0.5" />
                          ) : (
                            <TriangleAlert size={20} className="shrink-0 text-amber-300 mt-0.5" />
                          )}
                          <div className="text-xs font-bold leading-relaxed">
                            <span className="uppercase tracking-wider text-amber-300 block font-black mb-0.5">
                              {emergencyCopy.delayTitle}
                            </span>
                            {emergencyCopy.delaySummaryMessage}
                          </div>
                        </div>
                      );
                    })()}

                    {cartTotal < MINIMUM_ORDER_SUBTOTAL && (
                      <div className="mb-6 p-4 bg-amber-500/15 border border-amber-500/30 rounded-2xl flex items-center gap-3 text-amber-300 text-left">
                        <AlertCircle size={20} className="shrink-0 text-amber-400" />
                        <div className="text-xs font-bold leading-relaxed">
                          Minimum order is R{MINIMUM_ORDER_SUBTOTAL.toFixed(2)}. Please add <strong className="text-white font-black underline">R{(MINIMUM_ORDER_SUBTOTAL - cartTotal).toFixed(2)}</strong> to the cart to checkout.
                        </div>
                      </div>
                    )}

                    {/* Courier Tip Option (only for Delivery orders) */}
                    {fulfillmentChoice === 'delivery' && !isGlobalCollectionOrder && (
                      <div className="bg-white/5 border border-white/10 rounded-3xl p-5 mb-6 text-left">
                        <div className="flex items-center gap-2 mb-3">
                          <Heart className="w-4 h-4 text-rose-400 fill-rose-400/20" />
                          <span className="text-xs font-black text-white uppercase tracking-wider">Courier Tip</span>
                        </div>
                        <div className="grid grid-cols-5 gap-1.5 mb-2">
                          {[0, 10, 20, 30, 50].map((preset) => (
                            <button
                              key={preset}
                              type="button"
                              onClick={() => {
                                setIsCustomTip(false);
                                setTipAmount(preset);
                                setCustomTipInput('');
                              }}
                              className={cn(
                                "py-2 px-1 rounded-xl text-xs font-bold transition-all border text-center",
                                !isCustomTip && tipAmount === preset
                                  ? "bg-amber-500 border-amber-400 text-black shadow-lg shadow-amber-500/20"
                                  : "bg-black/30 border-white/10 text-white/70 hover:bg-white/10"
                              )}
                            >
                              {preset === 0 ? 'No tip' : `R${preset}`}
                            </button>
                          ))}
                        </div>
                        <div className="flex items-center gap-2 mt-2">
                          <button
                            type="button"
                            onClick={() => {
                              setIsCustomTip(true);
                            }}
                            className={cn(
                              "py-1.5 px-3 rounded-xl text-xs font-bold transition-all border shrink-0",
                              isCustomTip
                                ? "bg-amber-500 border-amber-400 text-black shadow-lg shadow-amber-500/20"
                                : "bg-black/30 border-white/10 text-white/70 hover:bg-white/10"
                            )}
                          >
                            Custom Amount
                          </button>
                          {isCustomTip && (
                            <div className="relative flex-1">
                              <span className="absolute left-3 top-1/2 -translate-y-1/2 text-xs font-bold text-white/40">R</span>
                              <input
                                type="number"
                                min="0"
                                step="1"
                                placeholder="e.g. 25"
                                value={customTipInput}
                                onChange={(e) => {
                                  const val = e.target.value;
                                  setCustomTipInput(val);
                                  const num = parseFloat(val);
                                  setTipAmount(isNaN(num) || num < 0 ? 0 : num);
                                }}
                                className="w-full bg-black/40 border border-white/20 rounded-xl py-1.5 pl-7 pr-3 text-xs text-white placeholder-white/30 focus:outline-none focus:border-amber-400 font-bold"
                              />
                            </div>
                          )}
                        </div>
                      </div>
                    )}

                    {isPickupOrder && (
                      <div className={cn(
                        "mb-6 p-4 rounded-2xl border text-xs",
                        isGlobalCollectionOrder ? "bg-amber-500/15 border-amber-500/30" : "bg-emerald-500/10 border-emerald-500/30"
                      )}>
                        <div className={cn(
                          "flex items-center gap-2 font-bold uppercase tracking-tight mb-1",
                          isGlobalCollectionOrder ? "text-amber-300" : "text-emerald-300"
                        )}>
                          <Store size={16} className={isGlobalCollectionOrder ? "text-amber-400 shrink-0" : "text-emerald-400 shrink-0"} />
                          <span>{isGlobalCollectionOrder ? 'In-Store Collection Order' : 'Pick Up Order Selected'}</span>
                        </div>
                        {isGlobalCollectionOrder && (
                          <p className="text-amber-200/90 leading-relaxed text-[11px]">
                            Not eligible for delivery because your location is over 6km from the restaurant.
                          </p>
                        )}
                        <p className="text-white font-black mt-1.5 text-[11px] flex items-center gap-1">
                          <MapPin size={12} className={isGlobalCollectionOrder ? "text-amber-400 shrink-0" : "text-emerald-400 shrink-0"} />
                          <span>Pick up your food at: <span className="underline">{targetRestaurantForOrder?.address || targetRestaurantForOrder?.name || 'Restaurant Premises'}</span></span>
                        </p>
                        <p className={cn("font-extrabold text-[10px] mt-2", isGlobalCollectionOrder ? "text-amber-300" : "text-emerald-300")}>
                          Delivery fee waived (R0.00). Only {formatCurrency(serviceFee)} service fee applies.
                        </p>
                      </div>
                    )}

                    <div className="space-y-4 mb-10 pb-10 border-b border-white/10">
                      <div className="flex justify-between text-sm">
                        <span className="text-white/40 font-bold uppercase tracking-widest text-[10px]">Subtotal</span>
                        <span className="text-white font-bold">{formatCurrency(cartTotal)}</span>
                      </div>
                      <div className="flex justify-between text-sm items-start">
                        <div className="flex flex-col text-left">
                          <span className="text-white/40 font-bold uppercase tracking-widest text-[10px]">
                            {isPickupOrder ? 'Delivery Fee' : 'Logistics Fee'}
                          </span>
                          {isPickupOrder ? (
                            <span className="text-emerald-400 font-mono text-[9px] mt-0.5 uppercase tracking-wider font-bold">
                              Waived for Pick Up / Collection
                            </span>
                          ) : fulfillmentChoice === null ? (
                            <span className="text-amber-300 font-mono text-[9px] mt-0.5 uppercase tracking-wider font-bold">
                              Choose Pick Up or Delivery above
                            </span>
                          ) : (
                            <>
                              <div className="flex items-center gap-1.5 min-h-[16px] mt-0.5">
                                {isCalculatingFee && osmDistance === null ? (
                                  <span className="text-white/40 font-mono text-[9px] animate-pulse">
                                    Calculating route...
                                  </span>
                                ) : osmDistance !== null ? (
                                  <span className="text-emerald-400 font-mono text-[9px] uppercase tracking-wider flex items-center gap-1.5 flex-wrap">
                                    <span>
                                      OSM Route ({osmDistance < 0.1 ? '< 0.1 km (Store Vicinity)' : `${osmDistance.toFixed(2)} km`})
                                    </span>
                                    {hasOnlyInHouseBicycleDrivers(targetRestaurantForOrder) && osmDistance > 3 ? (
                                      <span className="px-1.5 py-0.5 rounded text-[8px] font-black border bg-amber-500/15 border-amber-500/30 text-amber-300">
                                        🛵 Platform Courier Rate (&gt;3km)
                                      </span>
                                    ) : targetRestaurantForOrder?.weatherEmergencyCarsOnly ? (
                                      <span className="px-1.5 py-0.5 rounded text-[8px] font-black border bg-sky-500/15 border-sky-400/35 text-sky-300">
                                        {getEmergencyCopy(targetRestaurantForOrder).carsCheckoutChip}
                                      </span>
                                    ) : targetRestaurantForOrder?.inHouseDeliveryFeeMode === 'bicycle_vehicle' && (
                                      <span className={cn(
                                        "px-1.5 py-0.5 rounded text-[8px] font-black border",
                                        osmDistance <= 3
                                          ? "bg-emerald-500/15 border-emerald-500/30 text-emerald-300"
                                          : "bg-blue-500/15 border-blue-500/30 text-blue-300"
                                      )}>
                                        {osmDistance <= 3 ? '🚲 Bicycle Rate (≤3km)' : '🚗/🛵 Vehicle Rate (>3km)'}
                                      </span>
                                    )}
                                    {isCalculatingFee && (
                                      <span className="inline-block w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" title="Updating in background..." />
                                    )}
                                  </span>
                                ) : null}
                              </div>
                            </>
                          )}
                        </div>
                        <span className={cn("font-bold", isPickupOrder ? "text-emerald-400" : fulfillmentChoice === null ? "text-white/40" : "text-primary")}>
                          {isPickupOrder ? "R0.00" : fulfillmentChoice === null ? "R0.00" : formatCurrency(deliveryFee)}
                        </span>
                      </div>
                      <div className="flex justify-between text-sm items-center">
                        <div className="flex items-center gap-1.5">
                          <span className="text-white/40 font-bold uppercase tracking-widest text-[10px]">Service Fee</span>
                          <span className="text-[8px] bg-white/10 border border-white/15 text-white/75 px-1.5 py-0.5 rounded-md uppercase font-extrabold tracking-wider">
                            {cartTotal < 50 ? 'Under R50 Order (R2.70)' : 'R50+ Order (R3.00)'}
                          </span>
                        </div>
                        <span className="text-white font-bold">{formatCurrency(serviceFee)}</span>
                      </div>
                      {effectiveTipAmount > 0 && (
                        <div className="flex justify-between text-sm items-center">
                          <div className="flex items-center gap-1.5">
                            <span className="text-rose-300 font-bold uppercase tracking-widest text-[10px]">Courier Tip</span>
                            <span className="text-[8px] bg-rose-500/15 border border-rose-500/30 text-rose-300 px-1.5 py-0.5 rounded-md uppercase font-extrabold tracking-wider">100% to Driver</span>
                          </div>
                          <span className="text-rose-300 font-bold">{formatCurrency(effectiveTipAmount)}</span>
                        </div>
                      )}
                      <div className="pt-6 flex justify-between items-end">
                        <div className="flex flex-col">
                          <span className="text-white font-black uppercase tracking-tighter text-3xl italic leading-none">Total</span>
                          <span className="text-white/20 text-[9px] font-bold uppercase tracking-[0.2em] mt-1">VAT Included where applicable</span>
                        </div>
                        <span className="text-primary font-black text-4xl font-mono tracking-tighter">{formatCurrency(totalPrice)}</span>
                      </div>
                    </div>

                    <div className="space-y-6">
                      {paymentStatusMessage && (
                        <div className="p-4 rounded-2xl border bg-amber-500/15 border-amber-400/30 text-amber-200 flex items-center gap-3 text-xs">
                          <Loader2 size={16} className="text-amber-300 shrink-0 animate-spin" />
                          <p className="font-bold leading-relaxed">{paymentStatusMessage}</p>
                        </div>
                      )}

                      {paymentErrorNotice && (
                        <div className="p-4 rounded-2xl border bg-red-500/15 border-red-400/30 text-red-200 flex items-start gap-3 text-xs">
                          <AlertCircle size={16} className="shrink-0 mt-0.5 text-red-300" />
                          <p className="flex-1 font-bold leading-relaxed">{paymentErrorNotice}</p>
                          <button
                            type="button"
                            onClick={() => setPaymentErrorNotice(null)}
                            className="text-white/60 hover:text-white cursor-pointer"
                          >
                            <X size={14} />
                          </button>
                        </div>
                      )}

                      {/* Payment Method Selector (when COD is enabled on the restaurant) */}
                      {(() => {
                        const targetRestForCod = selectedRestaurant || restaurants.find(r => r.id === cart[0]?.restaurantId);
                        const isCodEnabledOnRest = Boolean(targetRestForCod?.codEnabled);
                        const userEmailNorm = (profile?.email || user?.email || '').toLowerCase().trim();
                        const isAllowedCodForCustomer = isCodEnabledOnRest && (
                          !targetRestForCod?.codMode || 
                          targetRestForCod.codMode === 'all' || 
                          (targetRestForCod.codMode === 'selected' && (targetRestForCod.allowedCodEmails || []).some(e => e.toLowerCase().trim() === userEmailNorm))
                        );

                        if (!isAllowedCodForCustomer || !isCustomerProfileComplete || (!isGlobalCollectionOrder && fulfillmentChoice === null)) return null;

                        return (
                          <div className="space-y-3 p-5 bg-stone-900/90 border border-white/10 rounded-3xl mb-4">
                            <label className="text-[10px] font-black uppercase tracking-widest text-white/50 block mb-1">
                              Payment Option
                            </label>
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                              <button
                                type="button"
                                onClick={() => {
                                  if (paystackPublicKey) {
                                    setPaymentMethod('online');
                                  }
                                }}
                                disabled={!paystackPublicKey}
                                className={cn(
                                  "p-3.5 rounded-2xl border flex items-center justify-between transition-all cursor-pointer text-left",
                                  paymentMethod === 'online'
                                    ? "bg-primary/20 border-primary text-white shadow-lg shadow-primary/10 font-bold"
                                    : "bg-white/5 border-white/10 text-white/60 hover:border-white/20",
                                  !paystackPublicKey && "opacity-40 cursor-not-allowed"
                                )}
                              >
                                <div className="flex items-center gap-2.5">
                                  <div className={cn("p-2 rounded-xl", paymentMethod === 'online' ? "bg-primary text-stone-950 font-bold" : "bg-white/10 text-white")}>
                                    <CreditCard size={18} />
                                  </div>
                                  <div>
                                    <div className="flex items-center gap-1.5 flex-wrap">
                                      <span className="font-extrabold text-xs text-white uppercase">Online Card</span>
                                      {isTargetTheCrave && isAuthorizedTestUser && (
                                        <span className="px-1.5 py-0.5 rounded text-[8px] font-black uppercase bg-amber-500 text-stone-950">
                                          TEST GATE
                                        </span>
                                      )}
                                      {!isTargetTheCrave && paystackPublicKey && (
                                        <span className="px-1.5 py-0.5 rounded text-[8px] font-black uppercase bg-emerald-500 text-stone-950">
                                          LIVE GATE
                                        </span>
                                      )}
                                    </div>
                                    <div className="text-[9px] text-white/50">
                                      {isTargetTheCrave ? 'Paystack Sandbox (Reviewer Mode)' : paystackPublicKey ? 'Instant Paystack' : 'Online payment unavailable'}
                                    </div>
                                  </div>
                                </div>
                                <span className={cn("w-4 h-4 rounded-full border flex items-center justify-center shrink-0 text-[10px]", paymentMethod === 'online' ? "border-primary bg-primary text-stone-950 font-black" : "border-white/30")}>
                                  {paymentMethod === 'online' && '✓'}
                                </span>
                              </button>

                              <button
                                type="button"
                                onClick={() => setPaymentMethod('cod')}
                                className={cn(
                                  "p-3.5 rounded-2xl border flex items-center justify-between transition-all cursor-pointer text-left",
                                  paymentMethod === 'cod'
                                    ? "bg-emerald-500/20 border-emerald-500 text-white shadow-lg shadow-emerald-500/10 font-bold"
                                    : "bg-white/5 border-white/10 text-white/60 hover:border-white/20"
                                )}
                              >
                                <div className="flex items-center gap-2.5">
                                  <div className={cn("p-2 rounded-xl", paymentMethod === 'cod' ? "bg-emerald-500 text-stone-950 font-bold" : "bg-white/10 text-white")}>
                                    <Banknote size={18} />
                                  </div>
                                  <div>
                                    <div className="font-extrabold text-xs text-white uppercase">{isPickupOrder ? 'Cash on Pick Up' : 'Cash on Delivery'}</div>
                                    <div className="text-[9px] text-white/50">{isPickupOrder ? 'Pay at store counter' : 'Pay driver on arrival'}</div>
                                  </div>
                                </div>
                                <span className={cn("w-4 h-4 rounded-full border flex items-center justify-center shrink-0 text-[10px]", paymentMethod === 'cod' ? "border-emerald-500 bg-emerald-500 text-stone-950 font-black" : "border-white/30")}>
                                  {paymentMethod === 'cod' && '✓'}
                                </span>
                              </button>
                            </div>
                          </div>
                        );
                      })()}

                      <div data-tutorial="checkout-button">
                      {activeCartRestaurant && !isRestaurantOpen(activeCartRestaurant) ? (
                        <div className="p-6 bg-red-950/50 border-2 border-red-500/40 rounded-3xl text-center space-y-3 shadow-2xl">
                          <div className="w-12 h-12 rounded-2xl bg-red-500/20 border border-red-500/40 text-red-400 flex items-center justify-center mx-auto">
                            <Clock size={24} />
                          </div>
                          <div>
                            <h3 className="text-lg font-black text-white italic uppercase tracking-tight">Restaurant Currently Closed</h3>
                            <p className="text-xs text-red-200/90 font-medium mt-1 leading-relaxed">
                              {activeCartRestaurant.name} is outside its Operating Hours ({getRestaurantOperatingStatus(activeCartRestaurant).todayHoursText}). {getRestaurantOperatingStatus(activeCartRestaurant).nextChangeText}.
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => setView('restaurants')}
                            className="w-full py-3 bg-white/10 hover:bg-white/20 text-white rounded-2xl font-black text-xs uppercase tracking-wider transition-all cursor-pointer"
                          >
                            Browse Open Restaurants
                          </button>
                        </div>
                      ) : activeCartRestaurant?.weatherEmergencyLockOrders ? (() => {
                        const emergencyCopy = getEmergencyCopy(activeCartRestaurant);
                        return (
                          <div className="p-6 bg-red-950/50 border-2 border-red-500/40 rounded-3xl text-center space-y-3 shadow-2xl">
                            <div className="w-12 h-12 rounded-2xl bg-red-500/20 border border-red-500/40 text-red-300 flex items-center justify-center mx-auto">
                              {emergencyCopy.reason === 'weather' ? <CloudRain size={24} /> : <TriangleAlert size={24} />}
                            </div>
                            <div>
                              <h3 className="text-lg font-black text-white italic uppercase tracking-tight">Ordering Temporarily Paused</h3>
                              <p className="text-xs text-red-200/90 font-medium mt-1 leading-relaxed">
                                {emergencyCopy.checkoutLockDescription}
                              </p>
                            </div>
                            <button
                              type="button"
                              onClick={() => setView('restaurants')}
                              className="w-full py-3 bg-white/10 hover:bg-white/20 text-white rounded-2xl font-black text-xs uppercase tracking-wider transition-all cursor-pointer"
                            >
                              Browse Other Restaurants
                            </button>
                          </div>
                        );
                      })() : outOfStockCartItems.length > 0 ? (
                        <div className="p-6 bg-red-950/50 border-2 border-red-500/40 rounded-3xl text-center space-y-4 shadow-2xl">
                          <div className="w-12 h-12 rounded-2xl bg-red-500/20 border border-red-500/40 text-red-300 flex items-center justify-center mx-auto">
                            <Ban size={24} />
                          </div>
                          <div>
                            <h3 className="text-lg font-black text-white italic uppercase tracking-tight">Item Out of Stock</h3>
                            <p className="text-xs text-red-200/90 font-medium mt-1 leading-relaxed">
                              {Array.from(new Set(outOfStockCartItems.map((i) => i.name))).join(', ')}{' '}
                              {outOfStockCartItems.length === 1 ? 'is' : 'are'} currently out of stock due to missing ingredients. Remove{' '}
                              {outOfStockCartItems.length === 1 ? 'it' : 'them'} to proceed with checkout.
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              outOfStockCartItems.forEach((item) => removeFromCart(item.cartItemId || item.productId));
                            }}
                            className="w-full py-3 bg-red-500 hover:bg-red-400 text-stone-950 rounded-2xl font-black text-xs uppercase tracking-wider transition-all cursor-pointer flex items-center justify-center gap-2"
                          >
                            <Trash2 size={14} />
                            <span>Remove Unavailable {outOfStockCartItems.length === 1 ? 'Item' : 'Items'}</span>
                          </button>
                        </div>
                      ) : !isGlobalCollectionOrder && fulfillmentChoice === null ? (
                        <div className="p-6 bg-stone-900 border-2 border-amber-500/40 rounded-3xl text-center space-y-4 shadow-2xl">
                          <div className="w-12 h-12 rounded-2xl bg-amber-500/20 border border-amber-500/40 text-amber-400 flex items-center justify-center mx-auto">
                            <Store size={24} />
                          </div>
                          <div>
                            <h3 className="text-lg font-black text-white italic uppercase tracking-tight">Pick Up or Delivery?</h3>
                            <p className="text-xs text-stone-300 font-medium mt-1 leading-relaxed">
                              Choose whether you want to pick up your order in store (R0.00 fee) or have it delivered.
                            </p>
                          </div>
                          <div className="grid grid-cols-2 gap-3">
                            <button
                              type="button"
                              onClick={() => {
                                setFulfillmentChoice('pickup');
                                setPickupDeliveryValidationError(null);
                              }}
                              className="py-3.5 px-3 bg-emerald-500 hover:bg-emerald-400 text-stone-950 rounded-2xl font-black text-xs uppercase tracking-wider transition-all cursor-pointer flex flex-col items-center justify-center gap-0.5 shadow-lg shadow-emerald-500/20"
                            >
                              <span>Pick Up</span>
                              <span className="text-[10px] font-bold opacity-80">R0.00 Fee</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setFulfillmentChoice('delivery');
                                setPickupDeliveryValidationError(null);
                              }}
                              className="py-3.5 px-3 bg-primary hover:opacity-90 text-white rounded-2xl font-black text-xs uppercase tracking-wider transition-all cursor-pointer flex flex-col items-center justify-center gap-0.5 shadow-lg shadow-primary/30"
                            >
                              <span>Delivery</span>
                              <span className="text-[10px] font-bold opacity-90">+{formatCurrency(estimatedDeliveryFee)}</span>
                            </button>
                          </div>
                        </div>
                      ) : !isCustomerProfileComplete ? (
                        <div className="p-6 bg-stone-900 border-2 border-amber-500/40 rounded-3xl text-center space-y-4 shadow-2xl">
                          <div className="w-14 h-14 rounded-2xl bg-amber-500/20 border border-amber-500/40 text-amber-400 flex items-center justify-center mx-auto shadow-inner">
                            <UserPlus size={28} />
                          </div>
                          <div>
                            <h3 className="text-xl font-black text-white italic uppercase tracking-tight">Create Profile Before Payment</h3>
                            <p className="text-xs text-stone-300 font-medium mt-1 leading-relaxed">
                              {isPickupOrder
                                ? 'Please set up your customer name and phone number before proceeding to payment.'
                                : 'Please set up your customer profile details (Name, Phone & Delivery Address) before proceeding to payment.'}
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => setShowProfileRequiredModal(true)}
                            className="w-full py-4 bg-primary hover:bg-primary-dark text-white rounded-2xl font-black text-sm uppercase tracking-wider transition-all shadow-xl shadow-primary/30 cursor-pointer flex items-center justify-center gap-2"
                          >
                            <UserPlus size={18} />
                            <span>Create / Complete Profile to Pay</span>
                          </button>
                        </div>
                      ) : paymentMethod === 'online' && paystackPublicKey ? (
                        <PaystackGateway 
                          email={profile?.email || user?.email || ''}
                          amount={totalPrice}
                          deliveryFee={deliveryFee}
                          isInHouseDelivery={Boolean(
                            !isPickupOrder &&
                            activeCartRestaurant?.hasInHouseDrivers &&
                            !(hasOnlyInHouseBicycleDrivers(activeCartRestaurant) && (effectiveOrderDistanceKm ?? 0) > 3)
                          )}
                          serviceFee={serviceFee}
                          smallOrderFee={smallOrderFee}
                          tipAmount={effectiveTipAmount}
                          cartTotal={cartTotal}
                          estimatedCommissionFee={estimatedCartCommissionFee}
                          restaurantPendingRefundDebt={activeCartRestaurant?.pendingRefundDebt || 0}
                          restaurantPendingCodDebt={activeCartRestaurant?.pendingCodDebt || 0}
                          subaccountCode={restaurants.find(r => r.id === cart[0]?.restaurantId)?.paystackSubaccountCode}
                          publicKey={paystackPublicKey}
                          onBeforeOpen={handleBeforeOpenPaystack}
                          onSuccess={(response: any, recoveredRefundDebt: number, recoveredCodDebt: number) =>
                            handlePaymentSuccess(response.reference, recoveredRefundDebt, recoveredCodDebt)
                          }
                          onClose={(attemptedRef: string, recoveredRefundDebt: number, recoveredCodDebt: number) =>
                            handlePaystackModalClose(attemptedRef, recoveredRefundDebt, recoveredCodDebt)
                          }
                          loading={loading}
                        />
                      ) : (
                        <button
                          onClick={() => {
                            if (!isCustomerProfileComplete) {
                              setShowProfileRequiredModal(true);
                              return;
                            }
                            handleOrder();
                          }}
                          disabled={loading || cart.length === 0 || cartTotal < MINIMUM_ORDER_SUBTOTAL}
                          className={cn(
                            "w-full py-5 text-white rounded-[2rem] font-black text-lg uppercase tracking-[0.15em] transition-all shadow-2xl flex items-center justify-center gap-3",
                            cartTotal < MINIMUM_ORDER_SUBTOTAL
                              ? "bg-stone-700 opacity-70 cursor-not-allowed shadow-none"
                              : "bg-primary hover:opacity-90 shadow-primary/40 cursor-pointer"
                          )}
                        >
                          {loading ? <Loader2 className="animate-spin" /> : <Lock size={20} />}
                          {loading
                            ? 'Processing...'
                            : cartTotal < MINIMUM_ORDER_SUBTOTAL
                            ? `add R${(MINIMUM_ORDER_SUBTOTAL - cartTotal).toFixed(2)} to the cart`
                            : !user
                            ? 'Sign In'
                            : paymentMethod === 'online'
                            ? 'Setup Required'
                            : 'Authorize Order'}
                        </button>
                      )}
                      </div>
                      
                      <div className="p-6 bg-white/5 rounded-2xl flex items-center justify-center gap-3">
                        <ShieldCheck className="text-emerald-500" size={18} />
                        <span className="text-[9px] font-black text-white/40 uppercase tracking-widest">GSR Encryption Active</span>
                      </div>
                    </div>
                  </div>
                </div>
               </div>
            )}
          </div>
        )}
      </div>

      {/* Product Customization Modal */}
      {customizingProduct && (() => {
        const prod = customizingProduct.product;
        const rest = customizingProduct.restaurant;

        const isGroupApplicable = (g: MenuAddOnGroup | MenuExtraGroup) => {
          const matchesRestaurant = 
            g.restaurantId === rest.id || 
            (rest.franchiseId && g.restaurantId === rest.franchiseId) || 
            (prod.restaurantId && g.restaurantId === prod.restaurantId);
          if (!matchesRestaurant) return false;

          const targetProductIds = (g.appliesToProductIds && g.appliesToProductIds.length > 0)
            ? g.appliesToProductIds
            : (g as any).productIds;

          if (!targetProductIds || targetProductIds.length === 0) return true;
          return targetProductIds.includes(prod.id);
        };

        // Filter applicable add-on groups
        const productAddOnGroups = addOnGroups.filter(isGroupApplicable);

        // Filter applicable extra groups
        const productExtraGroups = extraGroups.filter(isGroupApplicable);

        // Category emoji mapping helper
        const getExtraCategoryEmoji = (title: string) => {
          const t = title.toLowerCase();
          if (t.includes('soda') || t.includes('drink') || t.includes('beverage') || t.includes('milkshake') || t.includes('juice') || t.includes('shake')) return '🥤';
          if (t.includes('alcohol') || t.includes('beer') || t.includes('wine') || t.includes('cider') || t.includes('spirit') || t.includes('liquor')) return '🍺';
          if (t.includes('ice') || t.includes('cream') || t.includes('dessert') || t.includes('sweet') || t.includes('cake') || t.includes('waffle')) return '🍦';
          if (t.includes('salad') || t.includes('green') || t.includes('veg') || t.includes('healthy')) return '🥗';
          if (t.includes('side') || t.includes('fry') || t.includes('fries') || t.includes('chip') || t.includes('snack')) return '🍟';
          if (t.includes('sauce') || t.includes('dip') || t.includes('condiment') || t.includes('extra') || t.includes('topping')) return '🫙';
          if (t.includes('burger') || t.includes('slider')) return '🍔';
          if (t.includes('pizza') || t.includes('slice')) return '🍕';
          if (t.includes('chicken') || t.includes('wing') || t.includes('nugget')) return '🍗';
          return '✨';
        };

        // Validate forced add-on selection across all items in customizingQuantity
        const isAddOnsValid = (() => {
          if (productAddOnGroups.length === 0) return true;
          for (let i = 0; i < customizingQuantity; i++) {
            const itemMap = itemAddOnsMap[i] || {};
            for (const group of productAddOnGroups) {
              const choices = itemMap[group.id] || [];
              if (choices.length === 0) return false;
            }
          }
          return true;
        })();

        // Calculate total extras price and item total
        const saleInfo = getSaleInfo(prod);
        const effectiveBasePrice = saleInfo.isOnSale ? saleInfo.effectivePrice : prod.price;

        const extrasList = (Object.values(selectedExtrasMap) as { name: string; price: number; originalPrice?: number; quantity: number }[])
          .filter(item => item && item.quantity > 0)
          .map(item => ({
            name: item.name,
            price: item.price,
            ...(typeof item.originalPrice === 'number' && item.originalPrice > 0 ? { originalPrice: item.originalPrice } : {}),
            quantity: item.quantity,
          }));
        const extrasTotal = extrasList.reduce((sum, item) => sum + (item.price * item.quantity), 0);
        const mainItemTotal = effectiveBasePrice * customizingQuantity;
        const totalPrice = mainItemTotal + extrasTotal;
        const unitPrice = effectiveBasePrice + (extrasTotal / customizingQuantity);
        const modalPricing = getNormalizedProductPricing(prod, rest);
        const baseOrigForCart = saleInfo.isOnSale
          ? Math.round((saleInfo.effectivePrice / (1 + (modalPricing.commissionPercentage / 100))) * 100) / 100
          : modalPricing.originalPrice;
        const originalExtrasTotal = extrasList.reduce((sum, item) => {
          const origItemPrice = typeof item.originalPrice === 'number' && item.originalPrice > 0 ? item.originalPrice : item.price;
          return sum + (origItemPrice * item.quantity);
        }, 0);
        const originalUnitPrice = Math.round((baseOrigForCart + (originalExtrasTotal / customizingQuantity)) * 100) / 100;

        const handleConfirmAdd = () => {
          if (!isAddOnsValid) return;

          // Check if all items have identical add-ons
          const firstItemOptions = JSON.stringify(itemAddOnsMap[0] || {});
          let allIdentical = true;
          for (let i = 1; i < customizingQuantity; i++) {
            if (JSON.stringify(itemAddOnsMap[i] || {}) !== firstItemOptions) {
              allIdentical = false;
              break;
            }
          }

          const addOnsList: string[] = [];
          const cleanAddOnArr = (arr: string[]) => arr.filter(o => o !== "None of the above");

          if (customizingQuantity === 1) {
            const singleMap = itemAddOnsMap[0] || {};
            (Object.values(singleMap) as string[][]).forEach((arr: string[]) => {
              addOnsList.push(...cleanAddOnArr(arr));
            });
          } else if (allIdentical) {
            const singleMap = itemAddOnsMap[0] || {};
            (Object.values(singleMap) as string[][]).forEach((arr: string[]) => {
              addOnsList.push(...cleanAddOnArr(arr));
            });
          } else {
            for (let i = 0; i < customizingQuantity; i++) {
              const itemMap = itemAddOnsMap[i] || {};
              const rawChoices = (Object.values(itemMap) as string[][]).reduce((acc: string[], curr: string[]) => acc.concat(curr), []);
              const itemChoices = cleanAddOnArr(rawChoices);
              if (itemChoices.length > 0) {
                addOnsList.push(`Item ${i + 1}: ${itemChoices.join(', ')}`);
              } else {
                addOnsList.push(`Item ${i + 1}: Standard`);
              }
            }
          }

          const cartItemId = `${prod.id}_${Date.now()}_${Math.random().toString(36).substring(2, 5)}`;

          addToCart({
            cartItemId,
            productId: prod.id,
            name: prod.name,
            price: unitPrice,
            ...(originalUnitPrice !== undefined ? { originalPrice: originalUnitPrice } : {}),
            basePrice: effectiveBasePrice,
            quantity: customizingQuantity,
            restaurantId: rest.id,
            restaurantName: rest.name,
            imageUrl: prod.imageUrl,
            selectedAddOns: addOnsList,
            selectedExtras: extrasList
          });

          setCustomizingProduct(null);
        };

        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-md animate-fadeIn">
            <div className="bg-stone-900 border border-white/10 w-full max-w-lg rounded-3xl overflow-hidden shadow-2xl flex flex-col max-h-[90vh] relative">
              {/* Header */}
              <div id="modal-top-header" className="relative p-6 border-b border-white/10 bg-white/5 flex items-start justify-between gap-4">
                <div className="flex gap-4 items-center">
                  {prod.imageUrl && (
                    <div className="w-16 h-16 rounded-2xl overflow-hidden shrink-0 bg-white/5 relative">
                      <img src={prod.imageUrl} alt={prod.name} className="w-full h-full object-cover" referrerPolicy="no-referrer" />
                      {saleInfo.isOnSale && (
                        <div className="absolute top-0 right-0 bg-amber-500 text-amber-950 font-black text-[8px] uppercase tracking-tighter px-1.5 py-0.5 rounded-bl-lg shadow-md">
                          SALE
                        </div>
                      )}
                    </div>
                  )}
                  <div>
                    <span className="text-[10px] font-black uppercase tracking-widest text-primary block">{rest.name}</span>
                    <h3 className="text-lg font-black text-white leading-tight">{prod.name}</h3>
                    {saleInfo.isOnSale ? (
                      <div className="mt-1 space-y-0.5">
                        <div className="flex items-center gap-2">
                          <span className="line-through text-white/40 text-xs font-mono">{formatCurrency(saleInfo.originalPrice)}</span>
                          <span className="text-amber-400 font-black text-sm font-mono">{formatCurrency(saleInfo.effectivePrice)}</span>
                          <span className="text-[9px] font-black text-emerald-400 bg-emerald-500/10 border border-emerald-500/20 px-1.5 py-0.5 rounded">
                            Save {formatCurrency(saleInfo.savings)}
                          </span>
                        </div>
                        <span className="text-[10px] text-amber-300/80 font-bold block">
                          ⏰ {saleInfo.timeRemainingText}
                        </span>
                      </div>
                    ) : (
                      <p className="text-xs text-white/50 font-bold mt-0.5">{formatCurrency(prod.price)} base price</p>
                    )}
                  </div>
                </div>
                <button
                  onClick={() => setCustomizingProduct(null)}
                  className="p-2 rounded-xl bg-white/5 hover:bg-white/10 text-white/60 hover:text-white transition-all cursor-pointer shrink-0"
                >
                  <X size={18} />
                </button>
              </div>

              {/* Scrollable Options */}
              <div ref={modalScrollRef} className="p-6 overflow-y-auto space-y-6 custom-scrollbar flex-1 relative">
                {/* Main Item Quantity Selector */}
                <div className="bg-white/5 border border-white/10 p-4 rounded-2xl flex items-center justify-between gap-4">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-[10px] font-black uppercase tracking-widest text-primary">Dish Quantity</span>
                      <span className="text-[10px] text-white/40">({prod.name})</span>
                    </div>
                    <p className="text-xs text-white/60 font-bold mt-0.5">
                      {formatCurrency(effectiveBasePrice)} x {customizingQuantity} = <span className="text-primary font-mono">{formatCurrency(mainItemTotal)}</span>
                    </p>
                  </div>
                  <div className="flex items-center gap-3 bg-stone-950 border border-white/10 px-3 py-1.5 rounded-xl">
                    <button
                      type="button"
                      onClick={() => changeCustomizingQuantity(-1)}
                      className="text-white/60 hover:text-white cursor-pointer disabled:opacity-30"
                      disabled={customizingQuantity <= 1}
                    >
                      <Minus size={14} />
                    </button>
                    <span className="text-white font-mono font-bold text-sm min-w-[20px] text-center">{customizingQuantity}</span>
                    <button
                      type="button"
                      onClick={() => changeCustomizingQuantity(1)}
                      className="text-white/60 hover:text-white cursor-pointer"
                    >
                      <Plus size={14} />
                    </button>
                  </div>
                </div>

                {/* Multi-Item Selector when quantity > 1 */}
                {productAddOnGroups.length > 0 && customizingQuantity > 1 && (
                  <div className="flex items-center justify-between gap-2 overflow-x-auto pb-1 custom-scrollbar bg-white/5 p-2 rounded-xl border border-white/10">
                    <div className="flex items-center gap-1.5 shrink-0">
                      <span className="text-[10px] font-black uppercase text-primary">Item:</span>
                    </div>
                    <div className="flex items-center gap-1.5 overflow-x-auto custom-scrollbar">
                      {Array.from({ length: customizingQuantity }).map((_, idx) => {
                        const isActive = activeItemIndex === idx;
                        const countAddOns = (Object.values(itemAddOnsMap[idx] || {}) as string[][]).reduce((acc: number, arr: string[]) => acc + arr.length, 0);
                        return (
                          <button
                            key={idx}
                            type="button"
                            onClick={() => setActiveItemIndex(idx)}
                            className={cn(
                              "px-2.5 py-1 rounded-lg text-[11px] font-bold transition-all cursor-pointer whitespace-nowrap flex items-center gap-1.5 border",
                              isActive
                                ? "bg-primary text-black font-black border-primary"
                                : "bg-white/5 hover:bg-white/10 text-white/70 border-white/10"
                            )}
                          >
                            <span>Item {idx + 1}</span>
                            {countAddOns > 0 && (
                              <span className={cn(
                                "px-1.5 py-0.2 rounded-full text-[9px] font-mono font-bold",
                                isActive ? "bg-black/20 text-black" : "bg-primary/20 text-primary"
                              )}>
                                {countAddOns}
                              </span>
                            )}
                          </button>
                        );
                      })}
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        const item1Map = itemAddOnsMap[0] || {};
                        const newMap: { [idx: number]: { [gId: string]: string[] } } = {};
                        for (let i = 0; i < customizingQuantity; i++) {
                          newMap[i] = JSON.parse(JSON.stringify(item1Map));
                        }
                        setItemAddOnsMap(newMap);
                      }}
                      className="text-[10px] font-extrabold text-primary hover:underline cursor-pointer bg-primary/10 px-2 py-1 rounded border border-primary/20 shrink-0 ml-auto"
                    >
                      Copy 1 to All
                    </button>
                  </div>
                )}

                {/* Add-On Groups for active item index */}
                {productAddOnGroups.map((group, gIdx) => {
                  const currentItemMap = itemAddOnsMap[activeItemIndex] || {};
                  const selectedOptions = currentItemMap[group.id] || [];
                  const allowNone = group.includeNoneOption !== false;
                  const optionsWithNone = allowNone ? [...group.options, "None of the above"] : group.options;

                  return (
                    <div key={group.id} data-tutorial={gIdx === 0 ? 'addon-section' : undefined} className="space-y-3">
                      <div className="flex items-center justify-between border-b border-white/10 pb-2">
                        <div className="flex items-center gap-2">
                          <h4 className="text-xs font-black text-white uppercase tracking-wider">{group.title}</h4>
                          {customizingQuantity > 1 && (
                            <span className="text-[10px] text-primary/80 font-mono font-bold bg-primary/10 px-1.5 py-0.5 rounded">
                              Item {activeItemIndex + 1}
                            </span>
                          )}
                        </div>
                        <span className="text-[10px] text-primary font-bold">
                          {group.required ? 'Required' : 'Optional'} ({group.maxChoices === 1 ? 'Choose 1' : `Up to ${group.maxChoices}`})
                        </span>
                      </div>

                      {/* Multi-choice info banner */}
                      {group.maxChoices > 1 && (
                        <div className="text-[11px] text-primary bg-primary/10 border border-primary/20 px-3 py-1.5 rounded-xl font-bold flex items-center gap-1.5">
                          <Info size={13} className="text-primary shrink-0" />
                          <span>You are allowed to choose up to <strong className="underline decoration-primary">{group.maxChoices} options</strong> for this group!</span>
                        </div>
                      )}

                      {/* Indicator arrow pointing to add-ons if none chosen yet */}
                      {selectedOptions.length === 0 && (
                        <div className="bg-amber-500/15 border border-amber-500/40 p-2.5 rounded-xl flex items-center gap-2 text-amber-300 text-xs font-bold animate-pulse">
                          <ArrowDown size={16} className="text-amber-400 shrink-0 animate-bounce" />
                          <span>Choose an option {allowNone ? 'or "🚫 None of the above" ' : ''}below to unlock Add to Order</span>
                        </div>
                      )}

                      <div className="grid grid-cols-1 gap-2">
                        {optionsWithNone.map(option => {
                          const isNone = option === "None of the above";
                          const isSelected = selectedOptions.includes(option);
                          return (
                            <button
                              key={option}
                              type="button"
                              onClick={() => toggleItemAddOnOption(activeItemIndex, group.id, option, group.maxChoices)}
                              className={cn(
                                "w-full p-3 rounded-xl border text-left flex items-center justify-between transition-all cursor-pointer text-xs font-medium",
                                isSelected 
                                  ? (isNone ? "bg-amber-500/20 border-amber-500 text-amber-200 font-bold" : "bg-primary/20 border-primary text-white font-bold")
                                  : "bg-white/5 border-white/10 text-white/70 hover:bg-white/10 hover:text-white"
                              )}
                            >
                              <span className={cn(isNone && "font-bold text-amber-300 flex items-center gap-1.5")}>
                                {isNone ? "🚫 None of the above" : option}
                              </span>
                              <div className={cn(
                                "w-4 h-4 rounded-full border flex items-center justify-center transition-all",
                                isSelected ? (isNone ? "border-amber-500 bg-amber-500 text-black" : "border-primary bg-primary text-black") : "border-white/30"
                              )}>
                                {isSelected && <Check size={10} strokeWidth={3} />}
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}

                {/* Extra Groups (Individual Quantities) */}
                {productExtraGroups.length > 0 && (
                  <div id="extras-section-root" data-tutorial="extras-section" className="space-y-4 pt-4 border-t border-white/10">
                    {/* Extra Groups List */}
                    {productExtraGroups.map(group => (
                      <div key={group.id} id={`extra-group-${group.id}`} className="space-y-3 pt-2">
                        <div className="flex items-center justify-between border-b border-white/10 pb-2">
                          <h4 className="text-xs font-black text-white uppercase tracking-wider">{group.title}</h4>
                          <span className="text-[10px] text-primary font-bold">Extras & Additions</span>
                        </div>
                        <div className="grid grid-cols-1 gap-2">
                          {group.items.map(extra => {
                            const current = selectedExtrasMap[extra.id];
                            const qty = current ? current.quantity : 0;
                            return (
                              <div
                                key={extra.id}
                                className={cn(
                                  "w-full p-3.5 rounded-xl border flex items-center justify-between transition-all text-xs font-medium",
                                  qty > 0 
                                    ? "bg-primary/15 border-primary text-white" 
                                    : "bg-white/5 border-white/10 text-white/70 hover:bg-white/[0.07]"
                                )}
                              >
                                <div>
                                  <span className="text-white font-bold block">{extra.name}</span>
                                  <span className="text-[10px] text-primary font-mono font-bold">{formatCurrency(extra.price)} each</span>
                                </div>

                                <div className="flex items-center gap-3">
                                  {qty > 0 && (
                                    <span className="text-xs font-mono font-black text-emerald-400 mr-1">
                                      {formatCurrency(extra.price * qty)}
                                    </span>
                                  )}
                                  {qty === 0 ? (
                                    <button
                                      type="button"
                                      onClick={() => updateExtraQuantity(extra.id, extra.name, extra.price, 1, extra.originalPrice)}
                                      className="px-3 py-1.5 bg-primary/20 hover:bg-primary/30 border border-primary/40 rounded-xl text-primary font-extrabold text-xs flex items-center gap-1 transition-all cursor-pointer"
                                    >
                                      <Plus size={13} />
                                      <span>Add</span>
                                    </button>
                                  ) : (
                                    <div className="flex items-center gap-2 bg-stone-950 border border-primary/40 px-2.5 py-1 rounded-xl shadow-inner">
                                      <button
                                        type="button"
                                        onClick={() => updateExtraQuantity(extra.id, extra.name, extra.price, qty - 1, extra.originalPrice)}
                                        className="text-white/70 hover:text-white cursor-pointer p-0.5"
                                      >
                                        <Minus size={13} />
                                      </button>
                                      <span className="text-white font-mono font-black text-xs min-w-[18px] text-center">{qty}</span>
                                      <button
                                        type="button"
                                        onClick={() => updateExtraQuantity(extra.id, extra.name, extra.price, qty + 1, extra.originalPrice)}
                                        className="text-white/70 hover:text-white cursor-pointer p-0.5"
                                      >
                                        <Plus size={13} />
                                      </button>
                                    </div>
                                  )}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {(() => {
                  const acceptedPopUps = (
                    Object.entries(selectedExtrasMap) as [
                      string,
                      { name: string; price: number; originalPrice?: number; quantity: number; imageUrl?: string; isPopUpExtra?: boolean; isAdultOnly?: boolean }
                    ][]
                  ).filter(
                    ([key, val]) => key.startsWith('popup_') && val && val.quantity > 0
                  );
                  return (
                    <>
                      {acceptedPopUps.length > 0 && (
                        <div className="space-y-3 pt-4 border-t border-white/10">
                          <div className="flex items-center justify-between border-b border-white/10 pb-2">
                            <h4 className="text-xs font-black text-white uppercase tracking-wider flex items-center gap-1.5">
                              <Zap size={13} className="text-purple-400" />
                              Added Pop-Up Extras
                            </h4>
                            <span className="text-[10px] text-purple-300 font-bold">Quick Selection</span>
                          </div>
                          <div className="grid grid-cols-1 gap-2">
                            {acceptedPopUps.map(([itemId, item]) => (
                              <div
                                key={itemId}
                                className="w-full p-3 rounded-xl border bg-purple-500/15 border-purple-400/50 text-white flex items-center justify-between gap-3 text-xs font-medium"
                              >
                                <div className="flex items-center gap-3 min-w-0">
                                  {item.imageUrl ? (
                                    <img
                                      src={item.imageUrl}
                                      alt={item.name}
                                      className="w-10 h-10 rounded-lg object-cover border border-white/15 shrink-0"
                                      referrerPolicy="no-referrer"
                                    />
                                  ) : (
                                    <div className="w-10 h-10 rounded-lg bg-purple-500/20 border border-purple-400/30 flex items-center justify-center shrink-0">
                                      <Zap size={15} className="text-purple-300" />
                                    </div>
                                  )}
                                  <div className="min-w-0">
                                    <span className="text-white font-bold block truncate">{item.name}</span>
                                    <span className="text-[10px] text-purple-300 font-mono font-bold">
                                      {formatCurrency(item.price)} each
                                    </span>
                                  </div>
                                </div>
                                <div className="flex items-center gap-3 shrink-0">
                                  <span className="text-xs font-mono font-black text-emerald-400">
                                    {formatCurrency(item.price * item.quantity)}
                                  </span>
                                  <div className="flex items-center gap-2 bg-stone-950 border border-purple-400/40 px-2.5 py-1 rounded-xl shadow-inner">
                                    <button
                                      type="button"
                                      onClick={() => updateExtraQuantity(itemId, item.name, item.price, item.quantity - 1, item.originalPrice)}
                                      className="text-white/70 hover:text-white cursor-pointer p-0.5"
                                    >
                                      <Minus size={13} />
                                    </button>
                                    <span className="text-white font-mono font-black text-xs min-w-[18px] text-center">{item.quantity}</span>
                                    <button
                                      type="button"
                                      onClick={() => updateExtraQuantity(itemId, item.name, item.price, item.quantity + 1, item.originalPrice)}
                                      className="text-white/70 hover:text-white cursor-pointer p-0.5"
                                    >
                                      <Plus size={13} />
                                    </button>
                                  </div>
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      {productAddOnGroups.length === 0 && productExtraGroups.length === 0 && acceptedPopUps.length === 0 && (
                        <p className="text-xs text-white/40 italic text-center py-2">
                          No custom add-ons or extras configured for this dish. Ready to add to order!
                        </p>
                      )}
                    </>
                  );
                })()}
              </div>

              {/* Popup Prompt Overlay for Add-on Selected */}
              {addOnPromptState && addOnPromptState.isOpen && (
                <div className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-black/80 backdrop-blur-md animate-fadeIn">
                  <div className="bg-stone-900 border border-primary/40 p-6 rounded-3xl max-w-md w-full shadow-2xl space-y-5 text-center relative overflow-hidden">
                    <div className="absolute top-0 left-0 right-0 h-1.5 bg-gradient-to-r from-primary/30 via-primary to-primary/30" />
                    
                    <div className="w-12 h-12 rounded-2xl bg-primary/20 border border-primary/30 flex items-center justify-center mx-auto text-primary shadow-inner">
                      <Sparkles size={24} />
                    </div>

                    <div className="space-y-1.5">
                      <span className="text-[10px] font-black uppercase tracking-widest text-primary block">
                        Item {addOnPromptState.itemIndex + 1} Customized
                      </span>
                      <h4 className="text-lg font-black text-white leading-snug">Add-on Selection Saved!</h4>
                      <p className="text-xs text-white/70 leading-relaxed max-w-xs mx-auto">
                        Would you like to add another item to your dish quantity, or jump to extras?
                      </p>
                    </div>

                    {/* Category Headings in Popup Alert for Quick Jumping */}
                    {productExtraGroups.length > 0 && (
                      <div className="bg-stone-950/90 border border-white/10 p-3.5 rounded-2xl space-y-2 text-left">
                        <span className="text-[10px] font-black uppercase tracking-wider text-primary block">
                          Jump directly to Extra Category:
                        </span>
                        <div className="flex flex-wrap gap-1.5">
                          {productExtraGroups.map(group => (
                            <button
                              key={group.id}
                              type="button"
                              onClick={() => {
                                setAddOnPromptState(null);
                                const el = document.getElementById(`extra-group-${group.id}`);
                                smoothScrollToElement(modalScrollRef.current, el, 950);
                              }}
                              className="px-3 py-1.5 bg-white/5 hover:bg-primary/20 border border-white/10 hover:border-primary/50 text-white hover:text-primary rounded-xl text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5"
                            >
                              <span>{group.title}</span>
                              <span className="text-[9px] text-primary/80 font-mono font-bold bg-primary/10 px-1.5 py-0.5 rounded">
                                {group.items.length}
                              </span>
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                    <div className="grid grid-cols-1 gap-2.5 pt-1">
                      <button
                        type="button"
                        onClick={() => {
                          const nextIdx = customizingQuantity;
                          changeCustomizingQuantity(1);
                          setActiveItemIndex(nextIdx);
                          setAddOnPromptState(null);
                          setTimeout(() => {
                            const topEl = document.getElementById('modal-top-header');
                            smoothScrollToElement(modalScrollRef.current, topEl, 850);
                          }, 100);
                        }}
                        className="w-full py-3.5 px-4 bg-primary hover:opacity-90 text-black font-black text-xs uppercase tracking-wider rounded-xl transition-all shadow-lg shadow-primary/20 flex items-center justify-center gap-2 cursor-pointer"
                      >
                        <Plus size={16} />
                        <span>Add Another Item (Item {customizingQuantity + 1})</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setAddOnPromptState(null);
                          const extrasEl = document.getElementById('extras-section-root');
                          smoothScrollToElement(modalScrollRef.current, extrasEl, 950);
                        }}
                        className="w-full py-3 px-4 bg-white/10 hover:bg-white/20 text-white font-bold text-xs uppercase tracking-wider rounded-xl transition-all border border-white/10 flex items-center justify-center gap-2 cursor-pointer"
                      >
                        <span>Continue to Extras</span>
                        <ArrowRight size={14} />
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {/* Footer / Actions */}
              <div className="p-6 border-t border-white/10 bg-stone-900/90 space-y-4">
                {/* Quick Jump Buttons for Available Extras right on top of Dish Subtotal */}
                {productExtraGroups.length > 0 && (
                  <div data-tutorial="extras-quick-jump" className="pb-2.5 border-b border-white/10 flex items-center gap-2 overflow-x-auto custom-scrollbar text-[10px]">
                    <span className="font-black uppercase tracking-wider text-primary flex items-center gap-1 shrink-0">
                      <Sparkles size={11} /> Extras:
                    </span>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {productExtraGroups.map(group => {
                        const emoji = getExtraCategoryEmoji(group.title);
                        return (
                          <button
                            key={group.id}
                            type="button"
                            onClick={() => {
                              const el = document.getElementById(`extra-group-${group.id}`);
                              smoothScrollToElement(modalScrollRef.current, el, 900);
                            }}
                            className="px-2 py-1 bg-white/5 hover:bg-primary/20 border border-white/10 hover:border-primary/50 text-white hover:text-primary rounded-lg text-[10px] font-bold transition-all cursor-pointer whitespace-nowrap flex items-center gap-1 shrink-0"
                          >
                            <span>{group.title}</span>
                            <span>{emoji}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                <div className="flex flex-col gap-1.5 text-xs text-white/60">
                  <div className="flex justify-between items-center">
                    <span>Dish Subtotal ({customizingQuantity}x {prod.name})</span>
                    <span className="font-mono text-white font-bold">{formatCurrency(mainItemTotal)}</span>
                  </div>
                  {extrasTotal > 0 && (
                    <div className="flex justify-between items-center text-emerald-400">
                      <span>Extras & Additions Subtotal</span>
                      <span className="font-mono font-bold">{formatCurrency(extrasTotal)}</span>
                    </div>
                  )}
                </div>

                <div className="pt-3 border-t border-white/10 flex items-center justify-between">
                  <div>
                    <span className="text-[10px] font-black uppercase text-white/40 tracking-wider block">Total Package</span>
                    <span className="text-xl font-black text-white">{formatCurrency(totalPrice)}</span>
                  </div>
                  <button
                    type="button"
                    onClick={handleConfirmAdd}
                    disabled={!isAddOnsValid}
                    className={cn(
                      "py-3 px-6 rounded-2xl font-black text-xs uppercase tracking-[0.15em] transition-all flex items-center gap-2 shadow-lg",
                      !isAddOnsValid
                        ? "bg-stone-800 text-amber-300/80 border border-amber-500/30 cursor-not-allowed shadow-none"
                        : "bg-primary hover:opacity-90 text-white shadow-primary/20 cursor-pointer"
                    )}
                  >
                    {!isAddOnsValid ? (
                      <>
                        <ArrowUp size={15} className="animate-bounce text-amber-400" />
                        <span>Select Add-on First</span>
                      </>
                    ) : (
                      <>
                        <Plus size={16} />
                        <span>Add to Order</span>
                      </>
                    )}
                  </button>
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Pop-Up Extra Question Modal (triggered immediately on "+ Add to Selection") */}
      {popUpExtraPromptQueue && (() => {
        const currentPopUp = popUpExtraPromptQueue.queue[popUpExtraPromptQueue.index];
        if (!currentPopUp) return null;

        const finishOrAdvance = (nextAccepted: { [extraItemId: string]: { name: string; price: number; originalPrice?: number; quantity: number; imageUrl?: string; isPopUpExtra?: boolean; isAdultOnly?: boolean } }) => {
          const nextIndex = popUpExtraPromptQueue.index + 1;
          if (nextIndex < popUpExtraPromptQueue.queue.length) {
            setPopUpExtraPromptQueue({
              ...popUpExtraPromptQueue,
              index: nextIndex,
              acceptedExtras: nextAccepted
            });
          } else {
            const { product, restaurant } = popUpExtraPromptQueue;
            setPopUpExtraPromptQueue(null);
            setCustomizingProduct({ product, restaurant });
            setCustomizingQuantity(1);
            setActiveItemIndex(0);
            setItemAddOnsMap({ 0: {} });
            setSelectedExtrasMap(nextAccepted);
            setAddOnPromptState(null);
          }
        };

        const handleAcceptPopUp = () => {
          const key = `popup_${currentPopUp.id}`;
          const prevEntry = popUpExtraPromptQueue.acceptedExtras[key];
          const nextAccepted = {
            ...popUpExtraPromptQueue.acceptedExtras,
            [key]: {
              name: currentPopUp.productName,
              price: currentPopUp.price,
              ...(typeof currentPopUp.originalPrice === 'number' && currentPopUp.originalPrice > 0 ? { originalPrice: currentPopUp.originalPrice } : {}),
              quantity: (prevEntry?.quantity || 0) + 1,
              imageUrl: currentPopUp.imageUrl,
              isPopUpExtra: true,
              isAdultOnly: currentPopUp.isAdultOnly
            }
          };
          finishOrAdvance(nextAccepted);
        };

        const handleDeclinePopUp = () => {
          finishOrAdvance(popUpExtraPromptQueue.acceptedExtras);
        };

        return (
          <div className="fixed inset-0 z-[70] flex items-center justify-center p-4 bg-black/80 backdrop-blur-md">
            <motion.div
              initial={{ opacity: 0, scale: 0.94, y: 12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.94, y: 12 }}
              className="bg-[#121212] border border-purple-500/35 rounded-[2.25rem] max-w-md w-full overflow-hidden shadow-2xl relative"
            >
              <button
                type="button"
                onClick={() => setPopUpExtraPromptQueue(null)}
                aria-label="Close pop-up extra"
                className="absolute top-3.5 right-3.5 z-10 p-2 rounded-full bg-black/60 hover:bg-black/80 text-white/80 hover:text-white border border-white/10 transition-colors cursor-pointer"
              >
                <X size={18} />
              </button>

              <div className="h-52 w-full bg-gradient-to-br from-purple-950/60 via-stone-900 to-stone-950 relative overflow-hidden flex items-center justify-center">
                {currentPopUp.imageUrl ? (
                  <img
                    src={currentPopUp.imageUrl}
                    alt={currentPopUp.productName}
                    className="w-full h-full object-cover"
                    referrerPolicy="no-referrer"
                  />
                ) : (
                  <div className="flex flex-col items-center gap-2 text-purple-300/70">
                    <div className="w-16 h-16 rounded-2xl bg-purple-500/20 border border-purple-400/30 flex items-center justify-center">
                      <Zap size={30} />
                    </div>
                  </div>
                )}
                <div className="absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-[#121212] to-transparent pointer-events-none" />
                {currentPopUp.isAdultOnly && (
                  <span className="absolute top-3.5 left-3.5 px-2.5 py-1 rounded-lg bg-red-600 text-white text-[10px] font-black uppercase tracking-wider shadow">
                    +18
                  </span>
                )}
              </div>

              <div className="p-6 pt-3 text-center space-y-5">
                <div className="flex items-center justify-center gap-2 flex-wrap">
                  <span className="text-[10px] font-black uppercase tracking-widest text-purple-300 bg-purple-500/15 border border-purple-500/30 px-2.5 py-1 rounded-lg">
                    Adding to {popUpExtraPromptQueue.product.name}
                  </span>
                  {popUpExtraPromptQueue.queue.length > 1 && (
                    <span className="text-[10px] font-bold text-white/50 font-mono">
                      {popUpExtraPromptQueue.index + 1} of {popUpExtraPromptQueue.queue.length}
                    </span>
                  )}
                </div>

                <h3 className="text-xl font-black text-white leading-snug">
                  Would you like to add {currentPopUp.productName} for {formatCurrency(currentPopUp.price)}?
                </h3>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                  <button
                    type="button"
                    onClick={handleDeclinePopUp}
                    className="w-full py-3.5 px-4 bg-white/10 hover:bg-white/15 border border-white/10 text-white font-bold text-xs uppercase tracking-wider rounded-2xl transition-all cursor-pointer"
                  >
                    No Thanks
                  </button>
                  <button
                    type="button"
                    onClick={handleAcceptPopUp}
                    className="w-full py-3.5 px-4 bg-purple-600 hover:bg-purple-500 text-white font-black text-xs uppercase tracking-wider rounded-2xl transition-all shadow-lg shadow-purple-600/25 flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Plus size={15} />
                    <span>Yes, Add ({formatCurrency(currentPopUp.price)})</span>
                  </button>
                </div>
              </div>
            </motion.div>
          </div>
        );
      })()}

      {/* Post-Order Allergy & Special Request Modal */}
      {postOrderModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-md">
          <div className="bg-[#121212] border border-amber-500/30 rounded-[2.5rem] max-w-lg w-full p-6 sm:p-8 space-y-6 shadow-2xl relative overflow-hidden animate-in fade-in zoom-in duration-200">
            {/* Top decorative glow */}
            <div className="absolute -top-24 -left-24 w-48 h-48 bg-amber-500/20 rounded-full blur-3xl pointer-events-none" />
            <div className="absolute -bottom-24 -right-24 w-48 h-48 bg-primary/20 rounded-full blur-3xl pointer-events-none" />

            <div className="flex items-start justify-between relative z-10">
              <div className="flex items-center gap-3">
                <div className="w-12 h-12 rounded-2xl bg-amber-500/15 border border-amber-500/30 text-amber-400 flex items-center justify-center shrink-0 shadow-lg shadow-amber-500/10">
                  <AlertCircle size={24} />
                </div>
                <div>
                  <span className="text-[10px] font-black uppercase tracking-widest text-amber-400">Order #{postOrderModal.id.slice(-6).toUpperCase()} Placed</span>
                  <h3 className="text-xl font-black text-white italic uppercase tracking-tight">
                    Allergies & Special Requests
                  </h3>
                </div>
              </div>
            </div>

            <div className="space-y-3 relative z-10">
              <p className="text-xs text-white/70 leading-relaxed font-medium">
                Do you have any food allergies or specific kitchen instructions for <strong className="text-white">{postOrderModal.restaurantName}</strong>?
              </p>
              
              <div className="space-y-1.5">
                <label className="text-[10px] font-bold uppercase tracking-wider text-white/40 block">
                  Allergies & Custom Kitchen Instructions
                </label>
                <textarea
                  value={postOrderModal.text}
                  onChange={(e) => setPostOrderModal({ ...postOrderModal, text: e.target.value })}
                  placeholder="e.g. Peanut/nut allergy, extra spicy, no onions, dressing on side..."
                  rows={4}
                  className="w-full bg-black/60 border border-white/15 rounded-2xl p-4 text-xs text-white placeholder-white/30 focus:outline-none focus:border-amber-400/60 resize-none shadow-inner"
                />
              </div>
            </div>

            <div className="flex flex-col sm:flex-row items-center gap-3 relative z-10 pt-2 border-t border-white/10">
              <button
                type="button"
                disabled={isSavingPostOrderNotes}
                onClick={async () => {
                  if (!db || !postOrderModal.id) return;
                  setIsSavingPostOrderNotes(true);
                  try {
                    const orderRef = doc(db, 'orders', postOrderModal.id);
                    await updateDoc(orderRef, {
                      specialInstructions: postOrderModal.text.trim(),
                      allergiesAndSpecialRequests: postOrderModal.text.trim()
                    });
                    setPostOrderModal(null);
                    setSpecialInstructions('');
                    navigate(`/track?orderId=${postOrderModal.id}`);
                  } catch (err) {
                    console.error("Error saving special instructions:", err);
                    appToast("Failed to update special instructions.");
                  } finally {
                    setIsSavingPostOrderNotes(false);
                  }
                }}
                className="w-full sm:flex-1 py-3.5 bg-amber-400 hover:bg-amber-300 text-amber-950 font-black text-xs uppercase tracking-wider rounded-2xl transition-all shadow-lg shadow-amber-400/20 flex items-center justify-center gap-2 cursor-pointer"
              >
                {isSavingPostOrderNotes ? (
                  <>
                    <Loader2 size={16} className="animate-spin text-amber-950" />
                    <span>Saving Instructions...</span>
                  </>
                ) : (
                  <>
                    <CheckCircle2 size={16} />
                    <span>Send to Kitchen & Track Order</span>
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={() => {
                  const targetId = postOrderModal.id;
                  setPostOrderModal(null);
                  setSpecialInstructions('');
                  navigate(`/track?orderId=${targetId}`);
                }}
                className="w-full sm:w-auto px-5 py-3.5 bg-white/5 hover:bg-white/10 text-white/70 hover:text-white font-bold text-xs uppercase tracking-wider rounded-2xl transition-all border border-white/10 cursor-pointer"
              >
                Skip / Continue
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Automatic Late-Payment Verification Notice Popup */}
      <AnimatePresence>
        {latePaymentWaitModal && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[110] bg-black/80 backdrop-blur-md flex items-center justify-center p-4"
          >
            <motion.div
              initial={{ scale: 0.94, y: 16 }}
              animate={{ scale: 1, y: 0 }}
              exit={{ scale: 0.94, y: 16 }}
              className="bg-[#121215] border border-amber-500/40 rounded-[2rem] max-w-md w-full p-6 sm:p-7 space-y-5 shadow-2xl relative overflow-hidden text-left"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="absolute -top-20 -right-20 w-44 h-44 bg-amber-500/15 rounded-full blur-3xl pointer-events-none" />

              <div className="flex items-start gap-3.5 relative z-10">
                <div className="w-12 h-12 rounded-2xl bg-amber-500/15 border border-amber-500/35 text-amber-400 flex items-center justify-center shrink-0">
                  <Clock size={24} className="animate-pulse" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10px] font-black uppercase tracking-widest text-amber-400">
                      Checking Payment
                    </span>
                    <span className="text-[11px] font-mono font-bold text-amber-200 bg-amber-500/15 border border-amber-500/30 px-2.5 py-0.5 rounded-full">
                      ~{lateWatchSecondsLeft}s
                    </span>
                  </div>
                  <h3 className="text-lg font-black text-white italic uppercase tracking-tight mt-0.5">
                    Waiting on Bank Confirmation
                  </h3>
                </div>
              </div>

              <div className="space-y-3 text-xs text-stone-200 leading-relaxed relative z-10">
                <p className="font-semibold">
                  Paystack indicated that your payment for <strong className="text-white">{latePaymentWaitModal.restaurantName}</strong> ({formatCurrency(latePaymentWaitModal.totalAmount)}) did not go through immediately.
                </p>
                <p className="text-stone-300">
                  Sometimes banks approve payments a bit late. Please wait about <strong className="text-amber-300">{lateWatchSecondsLeft} seconds</strong> (up to 60 seconds) while we quickly check with Paystack.
                </p>
                <p className="text-stone-300">
                  Even if you close this message, we will send you a push notification to let you know whether your payment was successful late (and your order was placed) or if it really failed.
                </p>
              </div>

              <button
                type="button"
                onClick={() => dismissLateWaitModalPermanently(latePaymentWaitModal.reference)}
                className="w-full py-3.5 bg-amber-400 hover:bg-amber-300 text-stone-950 font-black text-xs uppercase tracking-widest rounded-2xl transition-all shadow-lg shadow-amber-400/20 cursor-pointer relative z-10"
              >
                Okay
              </button>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Immediate Pre-Order Entry Delay Warning Modal */}
      <AnimatePresence>
        {(() => {
          const entryRest = view === 'menu' ? (liveSelectedRestaurant || selectedRestaurant) : null;
          if (!entryRest?.weatherEmergencyDelayWarning) return null;
          const entryModalKey = `${menuVisitNonce}:${entryRest.id}:${entryRest.weatherEmergencyUpdatedAt || 'on'}`;
          if (dismissedEntryDelayKeys[entryModalKey]) return null;
          const emergencyCopy = getEmergencyCopy(entryRest);
          const acknowledgeEntryModal = () => {
            setDismissedEntryDelayKeys((prev) => ({ ...prev, [entryModalKey]: true }));
          };

          return (
            <motion.div
              key={entryModalKey}
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={acknowledgeEntryModal}
              className="fixed inset-0 z-[115] bg-black/80 backdrop-blur-md flex items-center justify-center p-4"
            >
              <motion.div
                initial={{ scale: 0.94, y: 16 }}
                animate={{ scale: 1, y: 0 }}
                exit={{ scale: 0.94, y: 16 }}
                onClick={(e) => e.stopPropagation()}
                className="bg-[#121215] border border-amber-500/45 rounded-[2rem] max-w-md w-full p-6 sm:p-7 space-y-5 shadow-2xl relative overflow-hidden text-left"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-start gap-3.5 min-w-0">
                    <div className="w-12 h-12 rounded-2xl bg-amber-500/20 border border-amber-400/40 text-amber-300 flex items-center justify-center shrink-0">
                      {emergencyCopy.reason === 'weather' ? (
                        <CloudRain size={24} />
                      ) : (
                        <TriangleAlert size={24} />
                      )}
                    </div>
                    <div className="min-w-0">
                      <span className="text-[10px] font-black uppercase tracking-widest text-amber-300 block">
                        Delivery Delay Alert • {emergencyCopy.reasonLabel}
                      </span>
                      <h3 className="text-lg font-black text-white tracking-tight leading-snug mt-0.5">
                        {emergencyCopy.delayEntryHeadline}
                      </h3>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={acknowledgeEntryModal}
                    className="p-1.5 rounded-xl text-white/50 hover:text-white hover:bg-white/10 transition-colors cursor-pointer shrink-0"
                    aria-label="Close delay warning"
                  >
                    <X size={18} />
                  </button>
                </div>

                <div className="p-4 rounded-2xl bg-amber-500/10 border border-amber-500/25 text-xs sm:text-sm text-amber-100/95 leading-relaxed font-medium">
                  {emergencyCopy.delayEntryBody}
                </div>

                <div className="flex flex-col sm:flex-row gap-2.5">
                  <button
                    type="button"
                    onClick={acknowledgeEntryModal}
                    className="flex-1 py-3.5 px-4 bg-amber-400 hover:bg-amber-300 text-stone-950 font-black text-xs uppercase tracking-wider rounded-2xl transition-all cursor-pointer"
                  >
                    I Understand, View Menu
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      acknowledgeEntryModal();
                      setView('restaurants');
                    }}
                    className="py-3.5 px-4 bg-white/5 hover:bg-white/10 border border-white/10 text-white/80 hover:text-white font-bold text-xs uppercase tracking-wider rounded-2xl transition-all cursor-pointer whitespace-nowrap"
                  >
                    Other Kitchens
                  </button>
                </div>
              </motion.div>
            </motion.div>
          );
        })()}
      </AnimatePresence>

      {/* Customer Lock Screen Phone Notification Popup for Active Ad Banners */}
      {/* Customer Lock Screen Phone Notification Popup for Active Ad Banners */}
      <AnimatePresence>
        {notificationAdImages.length > 0 && isAdNotificationOpen && !hasDismissedAdNotification && (() => {
          const activeAd = notificationAdImages[activeAdNotificationIndex] || notificationAdImages[0];
          if (!activeAd) return null;
          const associatedRestaurant = activeAd.restaurantId ? restaurants.find(r => r.id === activeAd.restaurantId) : null;

          return (
            <motion.div
              initial={{ opacity: 0, y: -60, scale: 0.95 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -40, scale: 0.95 }}
              transition={{ type: "spring", stiffness: 350, damping: 25 }}
              className="fixed top-4 left-4 right-4 md:left-auto md:right-6 md:max-w-md z-[100] cursor-pointer group"
              onClick={() => {
                handleDismissNotification(activeAd.id);
                if (associatedRestaurant) {
                  openRestaurantMenu(associatedRestaurant, null);
                  window.scrollTo({ top: 0, behavior: 'smooth' });
                }
              }}
            >
              <div className="bg-[#121215]/95 backdrop-blur-2xl border border-white/20 rounded-3xl p-4 shadow-[0_20px_60px_rgba(0,0,0,0.85)] relative overflow-hidden transition-all duration-300 group-hover:border-primary/60 group-hover:shadow-primary/20">
                {/* Phone lockscreen top header bar */}
                <div className="flex items-center justify-between border-b border-white/10 pb-2.5 mb-3">
                  <div className="flex items-center gap-2">
                    <div className="w-5 h-5 rounded-md bg-primary flex items-center justify-center text-white text-[10px] font-black shadow-sm">
                      C
                    </div>
                    <span className="text-[10px] font-black uppercase tracking-widest text-white/70">
                      THE CRAVE • PUSH NOTIFICATION
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-[10px] font-bold font-mono text-emerald-400 bg-emerald-500/10 px-2 py-0.5 rounded-full border border-emerald-500/20">
                      NOW
                    </span>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleDismissNotification(activeAd.id);
                      }}
                      className="p-1 hover:bg-white/10 text-white/50 hover:text-white rounded-full transition-all cursor-pointer"
                      title="Dismiss Notification"
                    >
                      <X size={14} />
                    </button>
                  </div>
                </div>

                {/* Main Notification Content */}
                <div className="flex items-start gap-3.5">
                  {/* Restaurant Avatar / Image */}
                  <div className="relative w-12 h-12 rounded-2xl overflow-hidden border border-white/15 bg-black/60 shrink-0 shadow-md">
                    <img
                      src={associatedRestaurant?.imageUrl || activeAd.imageUrl}
                      alt={activeAd.restaurantName}
                      className="w-full h-full object-cover"
                      referrerPolicy="no-referrer"
                    />
                    <div className="absolute inset-0 bg-gradient-to-t from-black/50 to-transparent" />
                  </div>

                  {/* Notification Body Text */}
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <h4 className="text-xs sm:text-sm font-black text-white italic uppercase tracking-wider truncate">
                        {activeAd.restaurantName}
                      </h4>
                      <span className="text-[9px] font-black uppercase tracking-widest px-2 py-0.5 bg-primary/20 text-primary border border-primary/30 rounded-full shrink-0">
                        Ad Special
                      </span>
                    </div>

                    {/* The custom message typed by the restaurant on the ad banner */}
                    <p className="text-xs text-stone-200 font-medium leading-snug line-clamp-2">
                      {activeAd.message || `🔥 Special offer posted on our ad banner! Tap to view full menu and order.`}
                    </p>

                    {/* Tap Instruction Button */}
                    <div className="pt-2 flex items-center justify-between text-[10px] text-primary font-black uppercase tracking-wider">
                      <span className="flex items-center gap-1 group-hover:translate-x-1 transition-transform">
                        Tap to view menu & order ➔
                      </span>
                      {notificationAdImages.length > 1 && (
                        <span className="text-[9px] text-white/40 normal-case font-normal">
                          ({activeAdNotificationIndex + 1} of {notificationAdImages.length})
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                {/* Next/Prev pagination control if multiple ad banners exist */}
                {notificationAdImages.length > 1 && (
                  <div className="flex justify-end gap-1 mt-2.5 pt-2 border-t border-white/10" onClick={(e) => e.stopPropagation()}>
                    <button
                      type="button"
                      onClick={() => setActiveAdNotificationIndex((prev) => (prev - 1 + notificationAdImages.length) % notificationAdImages.length)}
                      className="px-2.5 py-1 text-[9px] font-bold text-white/60 hover:text-white bg-white/5 hover:bg-white/10 rounded-lg transition-all"
                    >
                      ◀ Prev Promo
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveAdNotificationIndex((prev) => (prev + 1) % notificationAdImages.length)}
                      className="px-2.5 py-1 text-[9px] font-bold text-white/60 hover:text-white bg-white/5 hover:bg-white/10 rounded-lg transition-all"
                    >
                      Next Promo ▶
                    </button>
                  </div>
                )}
              </div>
            </motion.div>
          );
        })()}
      </AnimatePresence>

      {/* Floating Push Notification Bell Trigger when unread ad banner notifications exist */}
      {notificationAdImages.length > 0 && !isAdNotificationOpen && !hasDismissedAdNotification && (
        <button
          type="button"
          onClick={() => {
            setIsAdNotificationOpen(true);
            setHasDismissedAdNotification(false);
          }}
          className="fixed bottom-24 right-5 z-40 p-3.5 bg-primary hover:bg-primary-dark text-white rounded-2xl shadow-[0_10px_30px_rgba(230,57,70,0.5)] border border-white/20 transition-all hover:scale-110 active:scale-95 flex items-center gap-2 group cursor-pointer"
          title="View Store Push Notifications"
        >
          <div className="relative">
            <Bell size={20} className="animate-bounce" />
            <span className="absolute -top-1 -right-1 w-2.5 h-2.5 bg-emerald-400 rounded-full border-2 border-primary animate-ping" />
          </div>
          <span className="text-xs font-black uppercase tracking-wider hidden sm:inline">
            {notificationAdImages.length} Store Notification{notificationAdImages.length > 1 ? 's' : ''}
          </span>
        </button>
      )}

      <CustomerOnboardingTutorial
        activeStage={
          customizingProduct
            ? 'customizer'
            : view === 'menu'
            ? (restaurantMenus.length > 0 && !selectedMenuId ? 'menu_categories' : 'menu_dishes')
            : view
        }
        enabledForUser={!profile?.role || profile.role === 'customer'}
        replayNonce={tutorialReplayNonce}
        isReady={
          customizingProduct
            ? true
            : view === 'restaurants'
            ? hasLoadedRestaurants
            : view === 'menu'
            ? isSelectedRestaurantProductsLoaded
            : true
        }
      />
    </div>
  );
}

const PaystackGateway = memo(({ 
  email,
  amount,
  deliveryFee,
  isInHouseDelivery = false,
  serviceFee,
  smallOrderFee,
  tipAmount = 0,
  cartTotal = 0,
  estimatedCommissionFee = 0,
  restaurantPendingRefundDebt = 0,
  restaurantPendingCodDebt = 0,
  subaccountCode,
  publicKey,
  onBeforeOpen,
  onSuccess,
  onClose,
  loading
}: { 
  email: string;
  amount: number;
  deliveryFee: number;
  isInHouseDelivery?: boolean;
  serviceFee: number;
  smallOrderFee?: number;
  tipAmount?: number;
  cartTotal?: number;
  estimatedCommissionFee?: number;
  restaurantPendingRefundDebt?: number;
  restaurantPendingCodDebt?: number;
  subaccountCode?: string;
  publicKey: string;
  onBeforeOpen?: (recoveredRefundDebt: number, recoveredCodDebt: number) => Promise<string | null>;
  onSuccess: (response: any, recoveredRefundDebt: number, recoveredCodDebt: number) => void;
  onClose: (attemptedReference: string, recoveredRefundDebt: number, recoveredCodDebt: number) => void;
  loading: boolean;
}) => {
  const [isPreparingAttempt, setIsPreparingAttempt] = useState(false);

  const { config, plannedRefundDebtRecovery, plannedCodDebtRecovery } = useMemo(() => {
    const baseConfig: any = {
      reference: `CRV-${Date.now()}`,
      email: email || 'customer@thecrave.co.za',
      amount: Math.round(amount * 100),
      publicKey,
      currency: 'ZAR',
    };

    const restaurantPaystackShare = calculateRestaurantPaystackFeeShare(amount);
    const commissionShare = Math.max(0, Math.round((Number(estimatedCommissionFee) || 0) * 100) / 100);
    const platformDeliveryShare = isInHouseDelivery
      ? calculateInHousePlatformDeliveryFee(deliveryFee || 0)
      : (deliveryFee || 0);
    // Paystack overrides subaccount percentage_charge whenever transaction_charge is provided,
    // so platform commission/markup must be included explicitly in transaction_charge.
    const basePlatformShare =
      platformDeliveryShare +
      (serviceFee || 0) +
      (smallOrderFee || 0) +
      (tipAmount || 0) +
      commissionShare +
      restaurantPaystackShare;
    const estimatedRestaurantNet = Math.max(
      0,
      Math.round((amount - basePlatformShare) * 100) / 100
    );

    const refundRecoveryAmount = Math.round(
      Math.min(
        Math.max(0, Number(restaurantPendingRefundDebt) || 0),
        estimatedRestaurantNet
      ) * 100
    ) / 100;

    const remainingForCodDebt = Math.max(0, Math.round((estimatedRestaurantNet - refundRecoveryAmount) * 100) / 100);
    const codRecoveryAmount = Math.round(
      Math.min(
        Math.max(0, Number(restaurantPendingCodDebt) || 0),
        remainingForCodDebt
      ) * 100
    ) / 100;

    if (subaccountCode) {
      const totalTransactionCharge = basePlatformShare + refundRecoveryAmount + codRecoveryAmount;
      // Paystack rejects split payments if transaction_charge + subaccount share reaches/exceeds order amount.
      // Leave a safe margin for the subaccount when splitting; otherwise capture 100% into the main platform account cleanly.
      const maxSafeSubaccountCharge = Math.max(0, amount - Math.max(5, Math.round(amount * 0.25 * 100) / 100));

      if (
        totalTransactionCharge >= amount - 0.01 ||
        ((refundRecoveryAmount > 0 || codRecoveryAmount > 0) && totalTransactionCharge > maxSafeSubaccountCharge)
      ) {
        // Omit subaccount so 100% settles directly to platform account safely
      } else {
        baseConfig.subaccount = subaccountCode;
        baseConfig.bearer = "account"; // Platform absorbs 100% of Paystack fee; restaurant pays 0%
        if (totalTransactionCharge > 0) {
          baseConfig.transaction_charge = Math.round(totalTransactionCharge * 100);
        }
      }
    }

    return {
      config: baseConfig,
      plannedRefundDebtRecovery: refundRecoveryAmount,
      plannedCodDebtRecovery: codRecoveryAmount
    };
  }, [email, amount, deliveryFee, isInHouseDelivery, serviceFee, smallOrderFee, tipAmount, estimatedCommissionFee, restaurantPendingRefundDebt, restaurantPendingCodDebt, subaccountCode, publicKey]);

  const initializePayment = usePaystackPayment(config);

  const handleCheckoutClick = async () => {
    if (cartTotal < MINIMUM_ORDER_SUBTOTAL || isPreparingAttempt || loading) return;
    setIsPreparingAttempt(true);
    let freshRef = `CRV-${Date.now()}-${Math.random().toString(36).slice(2, 7).toUpperCase()}`;
    try {
      if (onBeforeOpen) {
        const resolvedRef = await onBeforeOpen(plannedRefundDebtRecovery, plannedCodDebtRecovery);
        if (!resolvedRef) {
          // Prior payment was recovered and order completed (or error notice displayed) — do not open Paystack again
          return;
        }
        freshRef = resolvedRef;
      }
    } catch (prepErr) {
      console.error('[PaystackGateway] Failed preparing checkout attempt:', prepErr);
      return;
    } finally {
      setIsPreparingAttempt(false);
    }

    try {
      initializePayment({
        config: { ...config, reference: freshRef },
        onSuccess: (resp: any) =>
          onSuccess(
            { ...(resp || {}), reference: resp?.reference || freshRef },
            plannedRefundDebtRecovery,
            plannedCodDebtRecovery
          ),
        onClose: () => onClose(freshRef, plannedRefundDebtRecovery, plannedCodDebtRecovery),
      });
    } catch (payInitErr) {
      console.error('[PaystackGateway] Could not open Paystack popup:', payInitErr);
    }
  };

  return (
    <div 
      className="p-6 bg-white border-2 border-primary/20 rounded-3xl shadow-xl mb-6 text-left relative overflow-hidden transition-all"
    >
      <div className="flex items-center justify-between mb-6">
        <div>
          <div className="flex items-center gap-2">
            <h3 className="font-black text-text-main text-lg italic uppercase tracking-tight">Paystack Gateway</h3>
          </div>
          <p className="text-[10px] text-text-dim uppercase font-bold tracking-widest">
            Card, EFT, Bank &amp; Mobile Checkout
          </p>
        </div>
        <div className="flex items-center gap-1.5">
          <div className="h-7 w-11 bg-white border border-stone-200 rounded-md flex items-center justify-center p-1 shadow-xs">
            <MastercardLogo className="h-4 w-auto" />
          </div>
          <div className="h-7 w-11 bg-white border border-stone-200 rounded-md flex items-center justify-center p-1 shadow-xs">
            <VisaLogo className="h-3.5 w-auto" />
          </div>
        </div>
      </div>

      <div className="bg-stone-50 rounded-2xl p-6 mb-8 border border-stone-100 text-center relative overflow-hidden">
        <p className="text-[10px] text-text-dim uppercase font-bold tracking-widest mb-1">Total Amount Payable</p>
        <div className="text-4xl font-black text-primary font-mono tracking-tighter">
          {formatCurrency(amount)}
        </div>
        <div className="mt-2 text-[10px] text-text-dim font-bold flex items-center justify-center gap-2">
          <span className="px-2 py-0.5 bg-stone-200 rounded text-stone-600">ZAR</span>
          <ShieldCheck size={12} className="text-emerald-500" />
          <span className="text-emerald-500">256-Bit SSL Encrypted</span>
        </div>
      </div>

      <button
        onClick={handleCheckoutClick}
        disabled={loading || isPreparingAttempt || cartTotal < MINIMUM_ORDER_SUBTOTAL}
        className={cn(
          "w-full py-4 text-white rounded-xl font-bold text-lg transition-all flex items-center justify-center gap-2 shadow-lg disabled:opacity-50",
          cartTotal < MINIMUM_ORDER_SUBTOTAL
            ? "bg-stone-700 cursor-not-allowed shadow-none"
            : "bg-primary hover:opacity-90 shadow-primary/20 cursor-pointer"
        )}
      >
        {(loading || isPreparingAttempt) ? <Loader2 className="animate-spin" /> : <Lock size={18} />}
        {isPreparingAttempt
          ? 'Checking...'
          : loading
          ? 'Processing...'
          : cartTotal < MINIMUM_ORDER_SUBTOTAL
          ? `add R${(MINIMUM_ORDER_SUBTOTAL - cartTotal).toFixed(2)} to the cart`
          : `Secure Checkout`}
      </button>

      <div className="mt-8 pt-8 border-t border-stone-100 text-center">
        <p className="text-[10px] text-text-dim uppercase font-bold tracking-widest mb-4">
          Trusted by thousands of African businesses
        </p>
        <div className="flex justify-center items-center gap-4 flex-wrap">
          <div className="px-3 py-1.5 bg-stone-50 border border-stone-200 rounded-xl shadow-xs flex items-center justify-center">
            <PaystackLogo className="h-5" />
          </div>
          <PciDssBadge className="h-7" />
        </div>
      </div>
    </div>
  );
});
