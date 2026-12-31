import React, { useState, useEffect, useRef, useMemo } from 'react';
import { useLocation } from 'react-router-dom';
import { compressImage } from '../utils/imageCompressor';
import { useAuth, db, handleFirestoreError, OperationType, isSystemOwnerEmail } from '../firebase';
import { appToast } from '../context/DialogContext';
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
  deleteField,
  serverTimestamp,
  arrayUnion,
  arrayRemove,
  limit
} from 'firebase/firestore';
import { OperatingSchedule, OperatingHours, Order, OrderMessage, Restaurant, RestaurantMenu, FoodProduct, AuthorizedUser, MenuAddOnGroup, MenuExtraGroup, MenuExtraItem, MenuPopUpExtra, InHouseDriver, VehicleType, TransportRentalContractor, TransportRentalPayment } from '../types';
import {
  findAndQueueDrivers,
  moveToNextDriver,
  escalateHqOfferAtOneMinute,
  normalizeVehicleType,
  getEffectiveDeliveryDistanceKm,
  getHaversineDistance,
  getBearing,
  getBearingDifference,
  isValidCoordinates,
  evaluateSmartBatchGroup,
  findSmartBatchCandidatesForOrder,
  evaluateEtaScheduledDispatch,
  DRIVER_DISPATCH_BUFFER_SECONDS,
  type SmartBatchProposal,
  NormalizedVehicleType
} from '../utils/assignment';
import { isRestaurantOpen, getRestaurantOperatingStatus, DEFAULT_OPERATING_SCHEDULE, hasConfiguredOperatingSchedule, formatCurrency, cn, toISODate, getSaleInfo, calculateCommissionFeeAmount, calculatePriceWithCommission, getEffectiveCommissionPercentage, getMenuPageAvailability, isProductOutOfStock, MENU_WEEKDAYS, normalizeAvailableDays, formatMenuDaysSummary, EXTRAS_COMMISSION_PERCENTAGE, getExtraPricingWithTenPercentFee } from '../lib/utils';
import { calculateOrderPaystackFeeSplit, calculateDriverTipShare, calculateInHousePlatformDeliveryFee, calculateNetInHouseDeliveryPayout } from '../lib/payouts';
import { calculateOrderServiceFee, getEffectiveVisibilityCommission } from '../utils/restaurantUtils';
import { playOrderAlarm, stopOrderAlarm } from '../lib/sound';
import { notifyAdminsForPendingBanner } from '../services/adminNotificationService';
import { dispatchCustomerReadyForPickupPush, dispatchOrderMessagePush, savePushTokenToUserAccount, setActivePushRestaurantId } from '../services/pushNotificationService';
import { completeOrderDeliveryWithCodSettlement } from '../utils/codSettlement';
import {
  OWNER_TEST_EMAIL,
  isOwnerAccount236,
  isTheCraveRestaurant,
  hasOtherAssignedEmailOnRestaurantDoc,
} from '../utils/ownerScoping';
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
  Layers,
  Bike,
  Key,
  UserPlus,
  Copy,
  ShieldCheck,
  QrCode,
  Banknote,
  Truck,
  Users,
  ShoppingBag,
  BookOpen,
  MessageSquare,
  Send,
  Check,
  ChevronDown,
  ChevronUp,
  Award,
  CreditCard,
  Calendar,
  Wallet,
  CloudRain,
  Car,
  Lock,
  Phone,
  Ban
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import imageCompression from 'browser-image-compression';
import RestaurantAgreementGate from './RestaurantAgreementGate';
import RestaurantQrPromotions from './RestaurantQrPromotions';
import { getInHouseDriverTierInfo, hasInHouseDriverProgram, hasOnlyInHouseBicycleDrivers, shouldDispatchToPlatformDrivers } from '../utils/restaurantUtils';
import { EmergencyReason, getEmergencyReasonLabel, resolveEmergencyReason } from '../utils/emergency';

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

const isPickupOrderRecord = (order: Partial<Order> | null | undefined): boolean => {
  if (!order) return false;
  return Boolean(
    order.isCollection ||
    order.orderType === 'collection' ||
    /\[(CUSTOMER PICK UP|IN-STORE COLLECTION)/i.test(String(order.specialInstructions || ''))
  );
};

export default function RestaurantPortal() {
  const { user, profile, logout, isOwner } = useAuth();
  const routeLocation = useLocation();
  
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
  const [scheduleTick, setScheduleTick] = useState(0);

  useEffect(() => {
    const interval = setInterval(() => {
      setScheduleTick(t => t + 1);
    }, 30000);
    return () => clearInterval(interval);
  }, []);

  const operatingStatus = useMemo(() => {
    return getRestaurantOperatingStatus(restaurant);
  }, [restaurant, scheduleTick]);

  // Keep Firestore isOpen strictly synchronized with Operating Hours and remove legacy manualStatus override
  useEffect(() => {
    if (!restaurant?.id || !hasConfiguredOperatingSchedule(restaurant.operatingSchedule)) return;
    const scheduledOpen = isRestaurantOpen(restaurant);
    if (restaurant.isOpen !== scheduledOpen || restaurant.manualStatus !== undefined) {
      const { manualStatus: _removed, ...restWithoutManual } = restaurant;
      setRestaurant({ ...restWithoutManual, isOpen: scheduledOpen });
      updateDoc(doc(db, 'restaurants', restaurant.id), {
        isOpen: scheduledOpen,
        manualStatus: deleteField(),
      }).catch((err) => {
        console.warn('Could not auto-sync operating hours status to Firestore:', err);
      });
    }
  }, [restaurant?.id, restaurant?.operatingSchedule, restaurant?.isOpen, restaurant?.manualStatus, scheduleTick]);
  const [recentOrders, setRecentOrders] = useState<Order[]>([]);
  const [olderOrders, setOlderOrders] = useState<Order[]>([]);
  const [hasLoadedOlderOrders, setHasLoadedOlderOrders] = useState(false);
  const [loadingOlderOrders, setLoadingOlderOrders] = useState(false);
  const thirtyDaysCutoffRef = useRef<string>(new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString());
  const orders = useMemo(() => {
    const map = new Map<string, Order>();
    olderOrders.forEach(o => map.set(o.id, o));
    recentOrders.forEach(o => map.set(o.id, o));
    return Array.from(map.values()).sort((a, b) => {
      const ta = new Date((a.createdAt as any) || 0).getTime() || 0;
      const tb = new Date((b.createdAt as any) || 0).getTime() || 0;
      return tb - ta;
    });
  }, [recentOrders, olderOrders]);
  const [products, setProducts] = useState<FoodProduct[]>([]);
  const [hasLoadedProducts, setHasLoadedProducts] = useState<boolean>(false);
  const [driverLocations, setDriverLocations] = useState<any[]>([]);
  const [driverProfileMap, setDriverProfileMap] = useState<Record<string, any>>({});
  const [ownerTestUserIds, setOwnerTestUserIds] = useState<string[]>([]);
  const [otherAssignedCurrentRestaurant, setOtherAssignedCurrentRestaurant] = useState<boolean>(false);
  const [checkingRestaurantAssignment, setCheckingRestaurantAssignment] = useState<boolean>(false);
  const lastEscalatedOfferRef = useRef<Record<string, string>>({});
  const lastHqReminderCheckRef = useRef<Record<string, string>>({});
  const lastRetrySwitchCheckRef = useRef<Record<string, string>>({});
  const [manualAssigningOrderId, setManualAssigningOrderId] = useState<string | null>(null);
  const [manualAssignFeedback, setManualAssignFeedback] = useState<Record<string, { type: 'success' | 'error'; text: string }>>({});
  const [driverOfferTick, setDriverOfferTick] = useState(0);
  const [driverPickupEtaMap, setDriverPickupEtaMap] = useState<Record<string, {
    durationMins: number;
    distanceKm: number;
    isLiveRoad: boolean;
    updatedAt: number;
  }>>({});
  const fetchedEtaKeysRef = useRef<Record<string, number>>({});
  const [activeTab, setActiveTab] = useState<'orders' | 'menu' | 'drivers' | 'customers' | 'promo' | 'emergency' | 'settings'>('orders');
  const [selectedCustomerForOrders, setSelectedCustomerForOrders] = useState<any | null>(null);
  const [customerSearchInput, setCustomerSearchInput] = useState('');
  const [ordersTab, setOrdersTab] = useState<'active' | 'history'>('active');

  // In-House Drivers State
  const [inHouseDriverName, setInHouseDriverName] = useState('');
  const [inHouseDriverEmail, setInHouseDriverEmail] = useState('');
  const [inHouseDriverVehicle, setInHouseDriverVehicle] = useState<VehicleType>('bicycle');
  const [inHouseDriverCode, setInHouseDriverCode] = useState(() => Math.floor(100000 + Math.random() * 900000).toString());
  const [isAssigningDriver, setIsAssigningDriver] = useState(false);
  const [assignDriverMessage, setAssignDriverMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [driverStatsPeriod, setDriverStatsPeriod] = useState<'today' | '7d' | '30d' | 'all'>('all');
  const [expandedDriverStatsKey, setExpandedDriverStatsKey] = useState<string | null>(null);
  const [copiedDriverCodeEmail, setCopiedDriverCodeEmail] = useState<string | null>(null);

  // Informal Spot / Kota Spot & In-House Drivers pricing settings state
  const isInformalSpot = Boolean(restaurant?.isInformalSpot || restaurant?.spotType === 'kota_spot');
  const [customDeliveryFee, setCustomDeliveryFee] = useState('20');
  const [inHouseDeliveryFeeMode, setInHouseDeliveryFeeMode] = useState<'fixed' | 'formula' | 'bicycle_vehicle'>('fixed');
  const [inHouseBicycleFee, setInHouseBicycleFee] = useState('10');
  const [inHouseBaseFee, setInHouseBaseFee] = useState('15');
  const [inHousePerKmRate, setInHousePerKmRate] = useState('6');
  const [inHouseFallbackFee, setInHouseFallbackFee] = useState('20');
  const [isSavingSpotSettings, setIsSavingSpotSettings] = useState(false);
  const [spotSettingsMessage, setSpotSettingsMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [pickupPushSendingIds, setPickupPushSendingIds] = useState<string[]>([]);
  const [pickupPushFeedback, setPickupPushFeedback] = useState<Record<string, { type: 'success' | 'error'; text: string }>>({});
  const [weatherToggleBusy, setWeatherToggleBusy] = useState<'weatherEmergencyLockOrders' | 'weatherEmergencyCarsOnly' | 'weatherEmergencyDelayWarning' | 'weatherEmergencyReason' | null>(null);
  const [prepModalOrder, setPrepModalOrder] = useState<Order | null>(null);
  const [prepMinutesInput, setPrepMinutesInput] = useState('');
  const [prepTimeError, setPrepTimeError] = useState<string | null>(null);
  const [isSavingPrepTime, setIsSavingPrepTime] = useState(false);
  const [deferredPrepOrderIds, setDeferredPrepOrderIds] = useState<string[]>([]);
  const [batchProposalModal, setBatchProposalModal] = useState<SmartBatchProposal | null>(null);
  const [isApplyingBatchProposal, setIsApplyingBatchProposal] = useState(false);
  const [chatOrderId, setChatOrderId] = useState<string | null>(null);
  const [orderChatMessages, setOrderChatMessages] = useState<OrderMessage[]>([]);
  const [orderChatInput, setOrderChatInput] = useState('');
  const [isSendingOrderMessage, setIsSendingOrderMessage] = useState(false);
  const [orderChatFeedback, setOrderChatFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const orderChatEndRef = useRef<HTMLDivElement>(null);
  const handledChatQueryRef = useRef<string>('');
  const [highlightedOrderId, setHighlightedOrderId] = useState<string | null>(null);
  const [dateRange, setDateRange] = useState<{ from: string; to: string }>({
    from: new Date(new Date().setDate(new Date().getDate() - 7)).toISOString().split('T')[0],
    to: new Date().toISOString().split('T')[0]
  });
  const [authUserInfo, setAuthUserInfo] = useState<AuthorizedUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [editingProduct, setEditingProduct] = useState<FoodProduct | null>(null);
  const [isAddingProduct, setIsAddingProduct] = useState(false);
  const [defaultProductMenuId, setDefaultProductMenuId] = useState<string>('');
  const [editingMenu, setEditingMenu] = useState<RestaurantMenu | null>(null);
  const [isAddingMenu, setIsAddingMenu] = useState(false);
  const [selectedMenuFilter, setSelectedMenuFilter] = useState<string>('all');
  const [franchiseHqRestaurant, setFranchiseHqRestaurant] = useState<Restaurant | null>(null);
  const [pendingDeleteTarget, setPendingDeleteTarget] = useState<{
    type: 'product' | 'menu' | 'addon' | 'extra' | 'popup_extra';
    id: string;
    name: string;
    description: string;
  } | null>(null);
  const [isDeletingMenuTarget, setIsDeletingMenuTarget] = useState(false);
  const [togglingStockProductId, setTogglingStockProductId] = useState<string | null>(null);
  const [menuActionFeedback, setMenuActionFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const [addOnGroups, setAddOnGroups] = useState<MenuAddOnGroup[]>([]);
  const [extraGroups, setExtraGroups] = useState<MenuExtraGroup[]>([]);
  const [popUpExtras, setPopUpExtras] = useState<MenuPopUpExtra[]>([]);
  const [editingAddOnGroup, setEditingAddOnGroup] = useState<MenuAddOnGroup | null>(null);
  const [isAddingAddOnGroup, setIsAddingAddOnGroup] = useState(false);
  const [editingExtraGroup, setEditingExtraGroup] = useState<MenuExtraGroup | null>(null);
  const [isAddingExtraGroup, setIsAddingExtraGroup] = useState(false);
  const [editingPopUpExtra, setEditingPopUpExtra] = useState<MenuPopUpExtra | null>(null);
  const [isAddingPopUpExtra, setIsAddingPopUpExtra] = useState(false);

  const activeMenus = useMemo<RestaurantMenu[]>(() => {
    const raw = restaurant?.franchiseId ? (franchiseHqRestaurant?.menus || []) : (restaurant?.menus || []);
    return [...raw].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  }, [restaurant?.menus, restaurant?.franchiseId, franchiseHqRestaurant?.menus]);

  const [adImages, setAdImages] = useState<any[]>([]);
  const [isUploadingAd, setIsUploadingAd] = useState(false);
  const [adToDelete, setAdToDelete] = useState<any | null>(null);
  const [isDeletingAd, setIsDeletingAd] = useState(false);
  const [adUploadError, setAdUploadError] = useState<string | null>(null);
  const [adUploadSuccess, setAdUploadSuccess] = useState<string | null>(null);
  const adFileInputRef = useRef<HTMLInputElement>(null);

  // Cash on Delivery (COD) Settings State
  const [codEnabled, setCodEnabled] = useState(restaurant?.codEnabled ?? false);
  const [codMode, setCodMode] = useState<'all' | 'selected'>(restaurant?.codMode ?? 'all');
  const [allowedCodEmails, setAllowedCodEmails] = useState<string[]>(restaurant?.allowedCodEmails ?? []);
  const [newCodEmailInput, setNewCodEmailInput] = useState('');
  const [isSavingCodSettings, setIsSavingCodSettings] = useState(false);
  const [codMessage, setCodMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Transport Rental Service Gateway State
  const [assignedContractor, setAssignedContractor] = useState<TransportRentalContractor | null>(null);
  const [rentalPayments, setRentalPayments] = useState<TransportRentalPayment[]>([]);
  const [isPayingRental, setIsPayingRental] = useState(false);
  const [rentalPayMessage, setRentalPayMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const currentRentalBillingMonth = useMemo(() => {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  }, []);

  const currentRentalBillingMonthLabel = useMemo(() => {
    return new Date().toLocaleDateString('en-ZA', { month: 'long', year: 'numeric' });
  }, []);

  const currentMonthRentalPayment = useMemo(() => {
    if (!assignedContractor || !restaurant) return null;
    return (
      rentalPayments.find(
        (p) =>
          p.contractorId === assignedContractor.id &&
          p.billingMonth === currentRentalBillingMonth &&
          p.status === 'paid'
      ) || null
    );
  }, [rentalPayments, assignedContractor, restaurant, currentRentalBillingMonth]);

  const rentalPaymentDueDetails = useMemo(() => {
    if (!assignedContractor || !restaurant) return null;
    const vehicleType: 'bicycle' | 'scooter' =
      restaurant.transportRentalVehicleType ||
      (assignedContractor.transportType === 'scooter' ? 'scooter' : 'bicycle');
    const unitPrice =
      vehicleType === 'scooter'
        ? Number(assignedContractor.monthlyRateScooter ?? 200)
        : Number(assignedContractor.monthlyRateBicycle ?? 200);
    const units = Math.max(1, Number(restaurant.transportRentalUnits || 1));
    const totalAmount = unitPrice * units;
    return { vehicleType, unitPrice, units, totalAmount };
  }, [assignedContractor, restaurant]);

  useEffect(() => {
    if (restaurant) {
      setCodEnabled(restaurant.codEnabled ?? false);
      setCodMode(restaurant.codMode ?? 'all');
      setAllowedCodEmails(restaurant.allowedCodEmails ?? []);
    }
  }, [restaurant?.codEnabled, restaurant?.codMode, JSON.stringify(restaurant?.allowedCodEmails)]);

  const handleToggleCod = async (enabled: boolean) => {
    if (!restaurant) return;
    setCodEnabled(enabled);
    setIsSavingCodSettings(true);
    setCodMessage(null);
    try {
      await updateDoc(doc(db, 'restaurants', restaurant.id), {
        codEnabled: enabled
      });
      setCodMessage({ type: 'success', text: `Cash on Delivery ${enabled ? 'enabled' : 'disabled'} successfully!` });
    } catch (err) {
      console.error('Error toggling COD:', err);
      setCodMessage({ type: 'error', text: 'Failed to update Cash on Delivery setting.' });
    } finally {
      setIsSavingCodSettings(false);
    }
  };

  const handleSaveCodMode = async (mode: 'all' | 'selected') => {
    if (!restaurant) return;
    setCodMode(mode);
    setIsSavingCodSettings(true);
    setCodMessage(null);
    try {
      await updateDoc(doc(db, 'restaurants', restaurant.id), {
        codMode: mode
      });
      setCodMessage({ type: 'success', text: `COD customer rule set to: ${mode === 'all' ? 'All Customers' : 'Selected Allowed Customers Only'}.` });
    } catch (err) {
      console.error('Error updating COD mode:', err);
      setCodMessage({ type: 'error', text: 'Failed to update COD customer rule.' });
    } finally {
      setIsSavingCodSettings(false);
    }
  };

  const handleAddAllowedCodEmail = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!restaurant) return;
    const emailToAdd = newCodEmailInput.trim().toLowerCase();
    if (!emailToAdd || !emailToAdd.includes('@')) {
      setCodMessage({ type: 'error', text: 'Please enter a valid customer email address.' });
      return;
    }
    if (allowedCodEmails.some(e => e.toLowerCase() === emailToAdd)) {
      setCodMessage({ type: 'error', text: 'This customer email is already in the allowed list.' });
      return;
    }

    const updatedList = [...allowedCodEmails, emailToAdd];
    setAllowedCodEmails(updatedList);
    setNewCodEmailInput('');
    setIsSavingCodSettings(true);
    setCodMessage(null);
    try {
      await updateDoc(doc(db, 'restaurants', restaurant.id), {
        allowedCodEmails: updatedList
      });
      setCodMessage({ type: 'success', text: `Added ${emailToAdd} to allowed COD customers.` });
    } catch (err) {
      console.error('Error adding allowed COD email:', err);
      setCodMessage({ type: 'error', text: 'Failed to add customer email.' });
    } finally {
      setIsSavingCodSettings(false);
    }
  };

  const handleRemoveAllowedCodEmail = async (emailToRemove: string) => {
    if (!restaurant) return;
    const updatedList = allowedCodEmails.filter(e => e.toLowerCase() !== emailToRemove.toLowerCase());
    setAllowedCodEmails(updatedList);
    setIsSavingCodSettings(true);
    setCodMessage(null);
    try {
      await updateDoc(doc(db, 'restaurants', restaurant.id), {
        allowedCodEmails: updatedList
      });
      setCodMessage({ type: 'success', text: `Removed ${emailToRemove} from allowed COD list.` });
    } catch (err) {
      console.error('Error removing allowed COD email:', err);
      setCodMessage({ type: 'error', text: 'Failed to remove email.' });
    } finally {
      setIsSavingCodSettings(false);
    }
  };

  // Outlet / Restaurant free monthly ad posts tracking based on unified 7%-9% commission tier:
  // 9% (Gold) = 10 ads, 8% (Silver) = 4 ads, 7% (Basic) & 5%-6.9% (Owner Special) = 2 ads
  const currentCommissionRate = getEffectiveCommissionPercentage(restaurant);
  const effectiveVisibilityCommission = useMemo(() => {
    return getEffectiveVisibilityCommission(restaurant);
  }, [restaurant]);

  const freeMonthlyAllowance = useMemo(() => {
    if (effectiveVisibilityCommission >= 18) return 10;
    if (effectiveVisibilityCommission >= 16) return 4;
    return 2;
  }, [effectiveVisibilityCommission]);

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
    message?: string;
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

  const [restaurantCommissionRate, setRestaurantCommissionRate] = useState<string>('7');
  const [commissionError, setCommissionError] = useState<string | null>(null);
  const [commissionSuccess, setCommissionSuccess] = useState<string | null>(null);

  useEffect(() => {
    if (restaurant) {
      setRestaurantCommissionRate(
        String(getEffectiveCommissionPercentage(restaurant))
      );
      setCustomDeliveryFee(String(restaurant.customDeliveryFee ?? 20));
      setInHouseDeliveryFeeMode(restaurant.inHouseDeliveryFeeMode || 'fixed');
      setInHouseBicycleFee(String(restaurant.inHouseBicycleDeliveryFee ?? 10));
      setInHouseBaseFee(String(restaurant.inHouseDeliveryBaseFee ?? 15));
      setInHousePerKmRate(String(restaurant.inHouseDeliveryPerKmRate ?? 6));
      setInHouseFallbackFee(String(restaurant.inHouseDeliveryFallbackFee ?? restaurant.customDeliveryFee ?? 20));
    }
  }, [
    restaurant?.id,
    restaurant?.commissionPercentage,
    restaurant?.customDeliveryFee,
    restaurant?.commissionRate,
    restaurant?.inHouseDeliveryFeeMode,
    restaurant?.inHouseBicycleDeliveryFee,
    restaurant?.inHouseDeliveryBaseFee,
    restaurant?.inHouseDeliveryPerKmRate,
    restaurant?.inHouseDeliveryFallbackFee
  ]);

  const handleAssignInHouseDriver = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!restaurant) return;
    if (!inHouseDriverEmail.trim()) {
      setAssignDriverMessage({ type: 'error', text: 'Driver email is required' });
      return;
    }
    if (!inHouseDriverCode.trim()) {
      setAssignDriverMessage({ type: 'error', text: 'Access code is required' });
      return;
    }

    setIsAssigningDriver(true);
    setAssignDriverMessage(null);

    const cleanEmail = inHouseDriverEmail.trim().toLowerCase();
    const cleanCode = inHouseDriverCode.trim();

    const newDriverObj: InHouseDriver = {
      id: 'drv-' + Date.now(),
      email: cleanEmail,
      name: inHouseDriverName.trim() || 'In-House Driver',
      vehicleType: inHouseDriverVehicle,
      accessCode: cleanCode,
      assignedAt: new Date().toISOString(),
      status: 'active'
    };

    const existingDrivers = restaurant.inHouseDrivers || [];
    const updatedDrivers = [...existingDrivers.filter(d => d.email !== cleanEmail), newDriverObj];

    try {
      await updateDoc(doc(db, 'restaurants', restaurant.id), {
        inHouseDrivers: updatedDrivers
      });

      await setDoc(doc(db, 'in_house_drivers', `${restaurant.id}_${cleanEmail}`), {
        restaurantId: restaurant.id,
        restaurantName: restaurant.name,
        email: cleanEmail,
        name: newDriverObj.name,
        vehicleType: newDriverObj.vehicleType,
        accessCode: cleanCode,
        assignedAt: newDriverObj.assignedAt,
        status: 'active'
      });

      setRestaurant({ ...restaurant, inHouseDrivers: updatedDrivers });
      setAssignDriverMessage({
        type: 'success',
        text: `Driver "${newDriverObj.name}" assigned successfully! Access Code: ${cleanCode}`
      });

      setInHouseDriverEmail('');
      setInHouseDriverName('');
      setInHouseDriverCode(Math.floor(100000 + Math.random() * 900000).toString());
    } catch (err: any) {
      setAssignDriverMessage({ type: 'error', text: err.message || 'Failed to assign driver' });
    } finally {
      setIsAssigningDriver(false);
    }
  };

  const handleRevokeInHouseDriver = async (driverEmail: string) => {
    if (!restaurant) return;
    const cleanEmail = driverEmail.trim().toLowerCase();
    const existingDrivers = restaurant.inHouseDrivers || [];
    const updatedDrivers = existingDrivers.filter(d => d.email?.toLowerCase() !== cleanEmail);

    try {
      await updateDoc(doc(db, 'restaurants', restaurant.id), {
        inHouseDrivers: updatedDrivers
      });
      await deleteDoc(doc(db, 'in_house_drivers', `${restaurant.id}_${cleanEmail}`)).catch(() => {});

      const uSnap = await getDocs(query(collection(db, 'users'), where('email', '==', cleanEmail)));
      await Promise.all(
        uSnap.docs.map((ds) => {
          const data = ds.data() as any;
          if (data.inHouseRestaurantId === restaurant.id || data.isInHouseDriver) {
            return updateDoc(ds.ref, {
              isInHouseDriver: false,
              inHouseRestaurantId: null,
              inHouseRestaurantName: null,
              inHouseDriverEmail: null
            });
          }
          return Promise.resolve();
        })
      );

      const locSnap = await getDocs(query(collection(db, 'driver_locations'), where('driverEmail', '==', cleanEmail)));
      await Promise.all(
        locSnap.docs.map((ds) => {
          const data = ds.data() as any;
          if (data.inHouseRestaurantId === restaurant.id || data.isInHouseDriver) {
            return updateDoc(ds.ref, {
              status: 'offline',
              trackingActive: false,
              isInHouseDriver: deleteField(),
              inHouseRestaurantId: deleteField(),
              inHouseDriverId: deleteField()
            });
          }
          return Promise.resolve();
        })
      );

      setRestaurant({ ...restaurant, inHouseDrivers: updatedDrivers });
    } catch (err: any) {
      setAssignDriverMessage({ type: 'error', text: 'Failed to revoke driver: ' + (err?.message || 'Unknown error') });
    }
  };

  const handleSaveSpotSettings = async () => {
    if (!restaurant) return;
    setIsSavingSpotSettings(true);
    setSpotSettingsMessage(null);

    const delFee = Number(customDeliveryFee);
    const bicycleFee = Number(inHouseBicycleFee);
    const baseFee = Number(inHouseBaseFee);
    const perKm = Number(inHousePerKmRate);
    const fallbackFee = Number(inHouseFallbackFee);

    if (inHouseDeliveryFeeMode === 'fixed') {
      if (isNaN(delFee) || delFee < 0) {
        setSpotSettingsMessage({ type: 'error', text: 'Please enter a valid fixed delivery fee.' });
        setIsSavingSpotSettings(false);
        return;
      }
    } else if (inHouseDeliveryFeeMode === 'bicycle_vehicle') {
      if (isNaN(bicycleFee) || bicycleFee < 0 || isNaN(baseFee) || baseFee < 0 || isNaN(perKm) || perKm < 0 || isNaN(fallbackFee) || fallbackFee < 0) {
        setSpotSettingsMessage({ type: 'error', text: 'Please enter valid non-negative values for Bicycle Delivery Fee, OSM Base Fee, Per KM Rate, and Fallback Fee.' });
        setIsSavingSpotSettings(false);
        return;
      }
    } else {
      if (isNaN(baseFee) || baseFee < 0 || isNaN(perKm) || perKm < 0 || isNaN(fallbackFee) || fallbackFee < 0) {
        setSpotSettingsMessage({ type: 'error', text: 'Please enter valid non-negative values for OSM Base Fee, Per KM Rate, and Fallback Fee.' });
        setIsSavingSpotSettings(false);
        return;
      }
    }

    try {
      const updatePayload: any = inHouseDeliveryFeeMode === 'bicycle_vehicle'
        ? {
            inHouseDeliveryFeeMode: 'bicycle_vehicle',
            inHouseBicycleDeliveryFee: bicycleFee,
            inHouseDeliveryBaseFee: baseFee,
            inHouseDeliveryPerKmRate: perKm,
            inHouseDeliveryFallbackFee: fallbackFee,
          }
        : inHouseDeliveryFeeMode === 'formula'
          ? {
              inHouseDeliveryFeeMode: 'formula',
              inHouseDeliveryBaseFee: baseFee,
              inHouseDeliveryPerKmRate: perKm,
              inHouseDeliveryFallbackFee: fallbackFee,
            }
          : {
              inHouseDeliveryFeeMode: 'fixed',
              customDeliveryFee: delFee,
            };

      await updateDoc(doc(db, 'restaurants', restaurant.id), updatePayload);

      setRestaurant({
        ...restaurant,
        ...updatePayload
      });

      setSpotSettingsMessage({
        type: 'success',
        text: inHouseDeliveryFeeMode === 'bicycle_vehicle'
          ? `Saved Bicycle + Vehicle pricing: R${bicycleFee.toFixed(2)} bicycle (≤3km) & Vehicle R${baseFee.toFixed(2)} + R${perKm.toFixed(2)}/km (>3km, fallback R${fallbackFee.toFixed(2)}).`
          : inHouseDeliveryFeeMode === 'formula'
            ? `Saved formula delivery pricing: R${baseFee.toFixed(2)} base (≤3km) + R${perKm.toFixed(2)}/km (fallback R${fallbackFee.toFixed(2)}).`
            : `Updated fixed in-house delivery fee to R${delFee.toFixed(2)}.`
      });
    } catch (err: any) {
      setSpotSettingsMessage({ type: 'error', text: err.message || 'Failed to save settings' });
    } finally {
      setIsSavingSpotSettings(false);
    }
  };

  const handleSaveCommissionRate = async () => {
    if (!restaurant) return;
    setCommissionError(null);
    setCommissionSuccess(null);
    const rate = Number(restaurantCommissionRate);

    if (isNaN(rate) || rate < 7) {
      setCommissionError('Commission rate cannot drop below 7% in the Restaurant Portal. Only the Platform Owner can set 5% - 6.9% in the Owner Portal.');
      return;
    }
    if (rate > 9) {
      setCommissionError('Commission rate cannot exceed 9%. Standard range is 7% - 9% added on top of original menu price.');
      return;
    }

    const currentRate = getEffectiveCommissionPercentage(restaurant);

    // Anti-tinkering downgrade check for free monthly ad banners:
    if (rate < currentRate) {
      const equivTargetRate = rate >= 9 ? 18 : (rate >= 8 ? 16 : 13);
      const targetAllowance = equivTargetRate >= 18 ? 10 : (equivTargetRate >= 16 ? 4 : 2);
      if (currentMonthOutletAdPostsCount > targetAllowance) {
        const excess = currentMonthOutletAdPostsCount - targetAllowance;
        setCommissionError(
          `Cannot reduce commission rate to ${rate}%. You have used ${currentMonthOutletAdPostsCount} free ad banners this month. To reduce your rate, you must delete at least ${excess} ad banner(s) so that at most ${targetAllowance} remain.`
        );
        return;
      }
    }

    try {
      await updateDoc(doc(db, 'restaurants', restaurant.id), {
        commissionPercentage: rate
      });
      setRestaurant({ ...restaurant, commissionPercentage: rate });

      // Automatically recalculate and update all menu products, paid extras, and pop-up extras for this restaurant
      const [prodSnap, extrasSnap, popUpSnap] = await Promise.all([
        getDocs(query(collection(db, 'products'), where('restaurantId', '==', restaurant.id))),
        getDocs(query(collection(db, 'menu_extras'), where('restaurantId', '==', restaurant.id))),
        getDocs(query(collection(db, 'menu_pop_up_extras'), where('restaurantId', '==', restaurant.id))),
      ]);

      let updatedProductsCount = 0;
      let updatedExtrasCount = 0;
      let updatedPopUpCount = 0;

      if (!prodSnap.empty) {
        await Promise.all(
          prodSnap.docs.map(async (pDoc) => {
            const pData = pDoc.data() as FoodProduct;
            const baseOriginal = typeof pData.originalPrice === 'number' && pData.originalPrice > 0
              ? pData.originalPrice
              : Number(pData.price || 0);
            if (baseOriginal > 0) {
              const nextSellingPrice = calculatePriceWithCommission(baseOriginal, rate);
              await updateDoc(pDoc.ref, {
                originalPrice: baseOriginal,
                price: nextSellingPrice,
                appliedCommissionPercentage: rate,
                updatedAt: serverTimestamp(),
              });
              updatedProductsCount++;
            }
          })
        );
      }

      if (!extrasSnap.empty) {
        await Promise.all(
          extrasSnap.docs.map(async (eDoc) => {
            const eData = eDoc.data() as MenuExtraGroup;
            let groupUpdated = false;
            const updatedItems = (eData.items || []).map((item) => {
              const pricing = getExtraPricingWithTenPercentFee(item);
              if (pricing.originalPrice > 0) {
                if (
                  item.originalPrice !== pricing.originalPrice ||
                  item.price !== pricing.customerPrice ||
                  item.appliedCommissionPercentage !== pricing.commissionPercentage
                ) {
                  groupUpdated = true;
                  updatedExtrasCount++;
                }
                return {
                  ...item,
                  originalPrice: pricing.originalPrice,
                  price: pricing.customerPrice,
                  appliedCommissionPercentage: pricing.commissionPercentage,
                };
              }
              return item;
            });
            if (groupUpdated) {
              await updateDoc(eDoc.ref, {
                items: updatedItems,
                updatedAt: new Date().toISOString(),
              });
            }
          })
        );
      }

      if (!popUpSnap.empty) {
        await Promise.all(
          popUpSnap.docs.map(async (pDoc) => {
            const popData = pDoc.data() as MenuPopUpExtra;
            const pricing = getExtraPricingWithTenPercentFee(popData);
            if (
              pricing.originalPrice > 0 &&
              (popData.originalPrice !== pricing.originalPrice ||
                popData.price !== pricing.customerPrice ||
                popData.appliedCommissionPercentage !== pricing.commissionPercentage)
            ) {
              await updateDoc(pDoc.ref, {
                originalPrice: pricing.originalPrice,
                price: pricing.customerPrice,
                appliedCommissionPercentage: pricing.commissionPercentage,
                updatedAt: new Date().toISOString(),
              });
              updatedPopUpCount++;
            }
          })
        );
      }

      const equivNewRate = rate >= 9 ? 18 : (rate >= 8 ? 16 : 13);
      const adsCount = equivNewRate >= 18 ? 10 : (equivNewRate >= 16 ? 4 : 2);
      const totalExtrasUpdated = updatedExtrasCount + updatedPopUpCount;
      const syncParts: string[] = [];
      if (updatedProductsCount > 0) {
        syncParts.push(`${updatedProductsCount} menu item${updatedProductsCount === 1 ? '' : 's'}`);
      }
      if (totalExtrasUpdated > 0) {
        syncParts.push(`${totalExtrasUpdated} extra${totalExtrasUpdated === 1 ? '' : 's'}`);
      }
      const priceSyncNote = syncParts.length > 0
        ? ` Automatically updated ${syncParts.join(' and ')} price${(updatedProductsCount + totalExtrasUpdated) === 1 ? '' : 's'}.`
        : '';

      setCommissionSuccess(
        rate > currentRate
          ? `Commission rate increased to ${rate}%! You now have access to ${adsCount} free ad banners per month.${priceSyncNote}`
          : `Commission rate updated successfully to ${rate}%!${priceSyncNote}`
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
      const base64data = await compressImage(file, { maxWidth: 1000, maxHeight: 1000, quality: 0.82 });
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
        periodText: pricing.periodText,
        message: `🔥 Special offer from ${restaurant.name}! Tap to open our menu and order now.`
      });

      setIsUploadingAd(false);
      if (adFileInputRef.current) adFileInputRef.current.value = '';
    } catch (err: any) {
      console.error('Ad Compression error:', err);
      setAdUploadError('Failed to process image for ad: ' + (err.message || ''));
      setIsUploadingAd(false);
    }
  };

  const handleSubmitAdBanner = async () => {
    if (!pendingAdData || !restaurant) return;

    setIsPaying(true);
    setAdUploadError(null);

    try {
      const isFree = freeOutletAdsRemaining > 0;
      const adId = 'ad_' + Math.random().toString(36).substring(2, 9);
      await setDoc(doc(db, 'ad_images', adId), {
        id: adId,
        restaurantId: restaurant.id,
        restaurantName: restaurant.name,
        imageUrl: pendingAdData.imageUrl,
        message: pendingAdData.message || `🔥 Special offer from ${restaurant.name}! Tap to open menu and order now.`,
        status: 'pending',
        createdAt: new Date().toISOString(),
        activeFrom: pendingAdData.activeFrom.toISOString(),
        expiresAt: pendingAdData.expiresAt.toISOString(),
        pricePaid: isFree ? 0 : (pendingAdData.price || 0),
        isFreePost: isFree,
        paystackReference: isFree ? 'free_monthly_allowance' : 'submitted_for_admin_approval'
      });

      // Dispatch push notification to all devices with admin role
      notifyAdminsForPendingBanner({
        bannerId: adId,
        restaurantName: restaurant.name,
        imageUrl: pendingAdData.imageUrl,
        pricePaid: isFree ? 0 : (pendingAdData.price || 0)
      }).catch(err => console.warn('Admin notification error:', err));

      const remainingAfter = isFree ? Math.max(0, freeOutletAdsRemaining - 1) : freeOutletAdsRemaining;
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

  const handleDeleteAdImage = (adOrId?: any) => {
    if (typeof adOrId === 'string') {
      const target = adImages.find(a => a.id === adOrId) || { id: adOrId };
      setAdToDelete(target);
    } else if (adOrId && typeof adOrId === 'object') {
      setAdToDelete(adOrId);
    } else if (adImages.length > 0) {
      setAdToDelete(adImages[0]);
    }
  };

  const handleConfirmDeleteAd = async (adId: string) => {
    if (!adId) return;
    setIsDeletingAd(true);
    setAdUploadError(null);
    setAdUploadSuccess(null);
    try {
      await deleteDoc(doc(db, 'ad_images', adId));
      setAdUploadSuccess('Promotional ad banner deleted successfully.');
      setAdToDelete(null);
    } catch (err: any) {
      console.error('Error deleting ad image:', err);
      setAdUploadError('Failed to delete promotional banner: ' + (err.message || ''));
    } finally {
      setIsDeletingAd(false);
    }
  };

  const handleDeleteAllAds = async () => {
    if (adImages.length === 0) return;
    setIsDeletingAd(true);
    setAdUploadError(null);
    setAdUploadSuccess(null);
    try {
      for (const ad of adImages) {
        await deleteDoc(doc(db, 'ad_images', ad.id));
      }
      setAdUploadSuccess(`All ${adImages.length} promotional ad banners deleted successfully.`);
      setAdToDelete(null);
    } catch (err: any) {
      console.error('Error deleting all ad images:', err);
      setAdUploadError('Failed to delete all promotional banners: ' + (err.message || ''));
    } finally {
      setIsDeletingAd(false);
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
                const isVerifiedLiveGateway =
                  verifyResult?.isLiveGateway === true &&
                  verifyResult?.gatewayMode === 'live' &&
                  verifyResult?.data?.domain !== 'test' &&
                  Boolean(paystackKey?.trim().startsWith('pk_live_'));
                const adId = 'ad_' + Math.random().toString(36).substring(2, 9);
                await setDoc(doc(db, 'ad_images', adId), {
                  id: adId,
                  restaurantId: restaurant.id,
                  restaurantName: restaurant.name,
                  imageUrl: pendingAdData.imageUrl,
                  message: pendingAdData.message || `🔥 Special offer from ${restaurant.name}! Tap to open menu and order now.`,
                  status: 'pending',
                  createdAt: new Date().toISOString(),
                  activeFrom: pendingAdData.activeFrom.toISOString(),
                  expiresAt: pendingAdData.expiresAt.toISOString(),
                  pricePaid: pendingAdData.price,
                  paystackReference: response.reference,
                  paymentMode: isVerifiedLiveGateway ? 'live' : 'test',
                  isTestPayment: !isVerifiedLiveGateway
                });

                // Dispatch push notification to all devices with admin role
                notifyAdminsForPendingBanner({
                  bannerId: adId,
                  restaurantName: restaurant.name,
                  imageUrl: pendingAdData.imageUrl,
                  pricePaid: pendingAdData.price
                }).catch(err => console.warn('Admin notification error:', err));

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

  const handlePayTransportRental = () => {
    if (!restaurant || !assignedContractor || !rentalPaymentDueDetails) return;
    if (currentMonthRentalPayment) {
      setRentalPayMessage({
        type: 'error',
        text: `Monthly rental for ${currentRentalBillingMonthLabel} has already been paid.`
      });
      return;
    }
    if (!assignedContractor.paystackSubaccountCode?.trim()) {
      setRentalPayMessage({
        type: 'error',
        text: 'Contractor Paystack subaccount is missing. Contact the platform owner.'
      });
      return;
    }

    const paystackKey = settings?.bankDetails?.paystackPublicKey || import.meta.env.VITE_PAYSTACK_PUBLIC_KEY;
    if (!paystackKey) {
      setRentalPayMessage({
        type: 'error',
        text: 'Paystack public key is not configured in Owner Portal > Bank Details.'
      });
      return;
    }

    setIsPayingRental(true);
    setRentalPayMessage(null);
    const reference =
      'tr_rent_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6);

    try {
      if (!(window as any).PaystackPop) {
        const script = document.createElement('script');
        script.src = 'https://js.paystack.co/v1/inline.js';
        script.async = true;
        script.onload = () => {
          triggerRentalPaystackInline(paystackKey, reference);
        };
        script.onerror = () => {
          setIsPayingRental(false);
          setRentalPayMessage({
            type: 'error',
            text: 'Failed to load Paystack script. Please check your connection.'
          });
        };
        document.body.appendChild(script);
      } else {
        triggerRentalPaystackInline(paystackKey, reference);
      }
    } catch (err: any) {
      setIsPayingRental(false);
      setRentalPayMessage({
        type: 'error',
        text: err?.message || 'Could not start Paystack payment.'
      });
    }
  };

  const triggerRentalPaystackInline = (paystackKey: string, reference: string) => {
    if (!restaurant || !assignedContractor || !rentalPaymentDueDetails) return;
    try {
      const handler = (window as any).PaystackPop.setup({
        key: paystackKey,
        email: profile?.email || user?.email || 'restaurant@thecrave.co.za',
        amount: Math.round(rentalPaymentDueDetails.totalAmount * 100),
        currency: 'ZAR',
        ref: reference,
        subaccount: assignedContractor.paystackSubaccountCode.trim(),
        bearer: 'subaccount',
        callback: (response: any) => {
          (async () => {
            try {
              const verifyResp = await fetch(`/api/paystack/verify/${response.reference}`);
              const verifyResult = await verifyResp.json();

              if (verifyResult.status === 'success') {
                const isVerifiedLiveGateway =
                  verifyResult?.isLiveGateway === true &&
                  verifyResult?.gatewayMode === 'live' &&
                  verifyResult?.data?.domain !== 'test' &&
                  Boolean(paystackKey?.trim().startsWith('pk_live_'));
                const nowIso = new Date().toISOString();
                const paymentId = `trp_${assignedContractor.id}_${restaurant.id}_${currentRentalBillingMonth}`;
                const paymentRecord: TransportRentalPayment = {
                  id: paymentId,
                  contractorId: assignedContractor.id,
                  contractorName: assignedContractor.name,
                  restaurantId: restaurant.id,
                  restaurantName: restaurant.name,
                  billingMonth: currentRentalBillingMonth,
                  billingMonthLabel: currentRentalBillingMonthLabel,
                  vehicleType: rentalPaymentDueDetails.vehicleType,
                  units: rentalPaymentDueDetails.units,
                  unitPrice: rentalPaymentDueDetails.unitPrice,
                  amount: rentalPaymentDueDetails.totalAmount,
                  status: 'paid',
                  paystackReference: response.reference,
                  paystackSubaccountCode: assignedContractor.paystackSubaccountCode.trim(),
                  paymentMode: isVerifiedLiveGateway ? 'live' : 'test',
                  isTestPayment: !isVerifiedLiveGateway,
                  paidByUid: user?.uid || '',
                  paidByEmail: profile?.email || user?.email || '',
                  paidAt: nowIso,
                  createdAt: nowIso
                };

                await setDoc(doc(db, 'transport_rental_payments', paymentId), paymentRecord);
                setRentalPayMessage({
                  type: 'success',
                  text: `Monthly transport rental (${formatCurrency(rentalPaymentDueDetails.totalAmount)}) paid to ${assignedContractor.name} for ${currentRentalBillingMonthLabel}!`
                });
              } else {
                setRentalPayMessage({
                  type: 'error',
                  text: 'Payment verification failed: ' + (verifyResult.message || 'Please contact support.')
                });
              }
            } catch (verifyErr: any) {
              console.error('Error verifying transport rental Paystack payment:', verifyErr);
              setRentalPayMessage({
                type: 'error',
                text: verifyErr?.message || 'Payment verification failed. Please try again.'
              });
            } finally {
              setIsPayingRental(false);
            }
          })();
        },
        onClose: () => {
          setIsPayingRental(false);
        }
      });
      handler.openIframe();
    } catch (err: any) {
      console.error('Error in rental Paystack setup:', err);
      setIsPayingRental(false);
      setRentalPayMessage({
        type: 'error',
        text: err?.message || 'Paystack initialization failed.'
      });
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

    if (ordersToBatch.length > 4) {
      setBatchMessage({ type: 'error', text: 'Cannot batch: A single batch cannot exceed 4 orders.' });
      return;
    }

    const invalidStatusOrder = ordersToBatch.find(o => !['pending', 'preparing', 'paid', 'ready_for_collection'].includes(o.status));
    if (invalidStatusOrder) {
      setBatchMessage({ type: 'error', text: `Cannot batch: Order #${invalidStatusOrder.id.slice(-6).toUpperCase()} is already ${invalidStatusOrder.status}.` });
      return;
    }

    const alreadyAssigned = ordersToBatch.find(o => o.driverId);
    if (alreadyAssigned) {
      setBatchMessage({ type: 'error', text: `Cannot batch: Order #${alreadyAssigned.id.slice(-6).toUpperCase()} is already assigned to a driver.` });
      return;
    }

    const alreadyBatched = ordersToBatch.find(o => o.batchId);
    if (alreadyBatched) {
      setBatchMessage({ type: 'error', text: `Cannot batch: Order #${alreadyBatched.id.slice(-6).toUpperCase()} is already in another batch.` });
      return;
    }

    const restLoc = {
      lat: Number(restaurant.lat || ordersToBatch[0].pickupLocation?.lat || ordersToBatch[0].location?.lat || 0),
      lng: Number(restaurant.lng || ordersToBatch[0].pickupLocation?.lng || ordersToBatch[0].location?.lng || 0),
    };

    const hasAllReadyTimes = ordersToBatch.every(o => o.status === 'ready_for_collection' || Boolean(o.estimatedReadyAt));
    let orderedOrders = ordersToBatch;
    let combinedReadyAtIso: string | undefined;

    if (hasAllReadyTimes && isValidCoordinates(restLoc.lat, restLoc.lng)) {
      const evalResult = evaluateSmartBatchGroup(ordersToBatch, restLoc);
      if (!evalResult.valid) {
        setBatchMessage({ type: 'error', text: `Cannot batch: ${evalResult.reason || 'Orders do not meet anti-zig-zag & 5-min ready rules.'}` });
        return;
      }
      orderedOrders = evalResult.orderedOrders;
      combinedReadyAtIso = evalResult.combinedReadyAtIso;
    } else {
      // Fallback spatial check if prep times have not been entered yet
      for (let i = 0; i < ordersToBatch.length; i++) {
        for (let j = i + 1; j < ordersToBatch.length; j++) {
          const o1 = ordersToBatch[i];
          const o2 = ordersToBatch[j];
          if (o1.location?.lat && o1.location?.lng && o2.location?.lat && o2.location?.lng) {
            const dist = calculateDistance(o1.location.lat, o1.location.lng, o2.location.lat, o2.location.lng);
            if (dist > 2.5) {
              setBatchMessage({ type: 'error', text: `Cannot batch: Detour distance between ${o1.customerName} and ${o2.customerName} is ${dist.toFixed(2)}km (max 2.5km).` });
              return;
            }
            if (isValidCoordinates(restLoc.lat, restLoc.lng)) {
              const cone = getBearingDifference(getBearing(restLoc, o1.location), getBearing(restLoc, o2.location));
              if (cone > 45) {
                setBatchMessage({ type: 'error', text: `Cannot batch: Route direction difference is ${Math.round(cone)}° (max 45° allowed).` });
                return;
              }
            }
          }
        }
      }
      if (isValidCoordinates(restLoc.lat, restLoc.lng)) {
        orderedOrders = [...ordersToBatch].sort(
          (a, b) => getHaversineDistance(restLoc, a.location) - getHaversineDistance(restLoc, b.location)
        );
      }
    }

    try {
      const newBatchId = 'batch_' + Math.random().toString(36).substring(2, 9);
      const batchCreatedAt = new Date().toISOString();
      const basePercentage = getEffectiveCommissionPercentage(restaurant);

      for (let idx = 0; idx < orderedOrders.length; idx++) {
        const o = orderedOrders[idx];
        const isFirst = idx === 0;

        await updateDoc(doc(db, 'orders', o.id), {
          batchId: newBatchId,
          is_batched: true,
          batchStatus: 'pending',
          batchCreatedAt,
          isFirstInBatch: isFirst,
          batchAddedOrder: !isFirst,
          batchStopOrder: idx + 1,
          ...(combinedReadyAtIso ? { estimatedReadyAt: combinedReadyAtIso } : {}),
          appliedCommissionPercentage: basePercentage,
          smallOrderFee: 0,
          splitFromThreeOrderBatchDueToNoCar: false
        });
      }

      if (combinedReadyAtIso && orderedOrders[0]) {
        void evaluateEtaScheduledDispatch(
          db,
          { ...orderedOrders[0], batchId: newBatchId, isFirstInBatch: true, estimatedReadyAt: combinedReadyAtIso },
          restaurant
        );
      }

      setSelectedOrderIds([]);
      setBatchMessage({
        type: 'success',
        text: `Batch created successfully! ${orderedOrders.length} stops ordered outbound.`
      });
    } catch (err: any) {
      console.error('Error creating batch:', err);
      setBatchMessage({ type: 'error', text: err.message || 'Failed to create batch.' });
    }
  };

  const handleDissolveBatch = async (targetBatchId: string) => {
    if (!restaurant) return;
    setBatchMessage(null);

    const batchOrders = orders.filter(o => o.batchId === targetBatchId);
    if (batchOrders.length === 0) return;

    const isAutoTimeout = batchOrders.every(o => {
      if (!o.batchCreatedAt || o.estimatedReadyAt) return false;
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
      const wasSmallOrderFeeWaived = false;
      const basePercentage = getEffectiveCommissionPercentage(restaurant);

      for (const o of batchOrders) {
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

        await updateDoc(doc(db, 'orders', o.id), {
          batchId: null,
          is_batched: false,
          batchStatus: null,
          batchCreatedAt: null,
          isFirstInBatch: null,
          batchAddedOrder: null,
          batchStopOrder: null,
          appliedCommissionPercentage: null,
          smallOrderFee: 0,
        });

        const oRestLoc = o.pickupLocation || { lat: restaurant.lat || o.location?.lat || 0, lng: restaurant.lng || o.location?.lng || 0 };
        const oDistKm = getEffectiveDeliveryDistanceKm(o, oRestLoc);
        const shouldRequeueOnPreparing = o.status === 'preparing' && shouldDispatchToPlatformDrivers(restaurant, oDistKm, driverLocations);
        if (o.status === 'ready_for_collection' || shouldRequeueOnPreparing) {
          const updatedOrderForQueue = {
            ...o,
            batchId: undefined,
            is_batched: false,
            batchStatus: undefined,
            isFirstInBatch: undefined,
            batchAddedOrder: undefined,
            batchStopOrder: undefined,
            appliedCommissionPercentage: undefined,
            smallOrderFee: 0,
            totalAmount: o.totalAmount
          } as Order;
          await evaluateEtaScheduledDispatch(db, updatedOrderForQueue, restaurant, {
            forceImmediate: o.status === 'ready_for_collection' || !o.estimatedReadyAt
          });
        }
      }

      let penaltyAccumulator = 0;
      if (wasSmallOrderFeeWaived) {
        penaltyAccumulator = takebackAccumulator + activeDiscountReturnAccumulator;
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
      for (const bo of batchOrders) {
        await updateDoc(doc(db, 'orders', bo.id), {
          status: 'ready_for_collection',
          batchStatus: 'ready',
          scheduledDispatchAt: null,
        });
      }

      const firstOrder = batchOrders.find(o => o.isFirstInBatch) || batchOrders[0];
      const batchAlreadyAssignedOrOffered = batchOrders.some(o => o.driverId || o.assignmentStatus === 'offered');
      if (firstOrder && !batchAlreadyAssignedOrOffered) {
        await evaluateEtaScheduledDispatch(
          db,
          { ...firstOrder, status: 'ready_for_collection', scheduledDispatchAt: undefined },
          restaurant,
          { forceImmediate: true }
        );
      }

      setBatchMessage({ type: 'success', text: 'All orders in batch marked Ready for Collection!' });
    } catch (err: any) {
      console.error('Error marking batch ready:', err);
      setBatchMessage({ type: 'error', text: err.message || 'Failed to mark batch ready.' });
    }
  };

  const openPrepTimeModal = (order: Order) => {
    setPrepModalOrder(order);
    setPrepMinutesInput(order.estimatedPrepMinutes ? String(order.estimatedPrepMinutes) : '');
    setPrepTimeError(null);
  };

  const handleConfirmPrepTime = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!prepModalOrder || isSavingPrepTime) return;

    const parsedMins = Number(prepMinutesInput.trim());
    if (!Number.isInteger(parsedMins) || parsedMins < 1 || parsedMins > 180) {
      setPrepTimeError('Enter whole minutes between 1 and 180.');
      return;
    }

    setIsSavingPrepTime(true);
    setPrepTimeError(null);

    try {
      const targetOrder = prepModalOrder;
      const nowMs = Date.now();
      const nowIso = new Date(nowMs).toISOString();
      const readyIso = new Date(nowMs + parsedMins * 60_000).toISOString();
      const isPickup = isPickupOrderRecord(targetOrder);
      const nextStatus = (targetOrder.status === 'pending' || targetOrder.status === 'paid') ? 'preparing' : targetOrder.status;
      const canScheduleDispatch = !isPickup && !targetOrder.driverId && targetOrder.assignmentStatus !== 'offered' && targetOrder.assignmentStatus !== 'accepted';

      const updateFields: Record<string, any> = {
        status: nextStatus,
        restaurantAcceptedAt: targetOrder.restaurantAcceptedAt || nowIso,
        estimatedPrepMinutes: parsedMins,
        prepAcceptedAt: nowIso,
        estimatedReadyAt: readyIso,
        ...(canScheduleDispatch ? { assignmentStatus: 'pending' } : {}),
      };

      await updateDoc(doc(db, 'orders', targetOrder.id), updateFields);
      setDeferredPrepOrderIds(prev => prev.filter(id => id !== targetOrder.id));
      setPrepModalOrder(null);
      setPrepMinutesInput('');

      const updatedOrder: Order = {
        ...targetOrder,
        ...updateFields,
      };

      if (canScheduleDispatch) {
        if (updatedOrder.batchId) {
          await evaluateEtaScheduledDispatch(db, updatedOrder, restaurant);
        } else {
          const proposal = findSmartBatchCandidatesForOrder(updatedOrder, orders, restaurant, nowMs);
          if (proposal) {
            setBatchProposalModal(proposal);
          } else {
            await evaluateEtaScheduledDispatch(db, updatedOrder, restaurant);
          }
        }
      }
    } catch (err: any) {
      console.error('Failed to save prep time:', err);
      setPrepTimeError(err?.message || 'Failed to save preparation time.');
    } finally {
      setIsSavingPrepTime(false);
    }
  };

  const handleRemoveCandidateFromProposal = async (removeOrderId: string) => {
    if (!batchProposalModal || isApplyingBatchProposal) return;
    const remainingCandidates = batchProposalModal.candidateOrders.filter(o => o.id !== removeOrderId);

    if (remainingCandidates.length === 0) {
      const anchor = batchProposalModal.anchorOrder;
      setBatchProposalModal(null);
      await evaluateEtaScheduledDispatch(db, anchor, restaurant);
      return;
    }

    const restLoc = batchProposalModal.anchorOrder.pickupLocation && isValidCoordinates(batchProposalModal.anchorOrder.pickupLocation.lat, batchProposalModal.anchorOrder.pickupLocation.lng)
      ? batchProposalModal.anchorOrder.pickupLocation
      : {
          lat: Number(restaurant?.lat || batchProposalModal.anchorOrder.location?.lat || 0),
          lng: Number(restaurant?.lng || batchProposalModal.anchorOrder.location?.lng || 0),
        };

    const reEval = evaluateSmartBatchGroup([batchProposalModal.anchorOrder, ...remainingCandidates], restLoc);
    if (!reEval.valid) {
      const anchor = batchProposalModal.anchorOrder;
      setBatchProposalModal(null);
      await evaluateEtaScheduledDispatch(db, anchor, restaurant);
      return;
    }

    setBatchProposalModal({
      anchorOrder: batchProposalModal.anchorOrder,
      candidateOrders: remainingCandidates,
      evaluation: reEval,
    });
  };

  const handleApproveSmartBatchProposal = async () => {
    if (!batchProposalModal || !restaurant || isApplyingBatchProposal) return;
    setIsApplyingBatchProposal(true);
    try {
      const existingBatchOrder = batchProposalModal.candidateOrders.find(o => o.batchId);
      const targetBatchId = existingBatchOrder?.batchId || ('batch_' + Math.random().toString(36).substring(2, 9));
      const batchCreatedAt = existingBatchOrder?.batchCreatedAt || new Date().toISOString();
      const basePercentage = getEffectiveCommissionPercentage(restaurant);
      const ordered = batchProposalModal.evaluation.orderedOrders;
      const combinedReadyAtIso = batchProposalModal.evaluation.combinedReadyAtIso;

      for (let idx = 0; idx < ordered.length; idx++) {
        const o = ordered[idx];
        const isFirst = idx === 0;
        const canResetStatus = !o.driverId && o.assignmentStatus !== 'offered' && o.assignmentStatus !== 'accepted';
        await updateDoc(doc(db, 'orders', o.id), {
          batchId: targetBatchId,
          is_batched: true,
          batchStatus: 'pending',
          batchCreatedAt,
          isFirstInBatch: isFirst,
          batchAddedOrder: !isFirst,
          batchStopOrder: idx + 1,
          estimatedReadyAt: combinedReadyAtIso,
          appliedCommissionPercentage: basePercentage,
          smallOrderFee: 0,
          splitFromThreeOrderBatchDueToNoCar: false,
          ...(canResetStatus ? { assignmentStatus: 'pending' } : {}),
        });
      }

      const repOrder: Order = {
        ...ordered[0],
        batchId: targetBatchId,
        isFirstInBatch: true,
        batchStopOrder: 1,
        estimatedReadyAt: combinedReadyAtIso,
        assignmentStatus: (!ordered[0].driverId && ordered[0].assignmentStatus !== 'offered' && ordered[0].assignmentStatus !== 'accepted')
          ? 'pending'
          : ordered[0].assignmentStatus,
      };

      setBatchProposalModal(null);
      setBatchMessage({
        type: 'success',
        text: `Batch approved (${ordered.length} stops, +${batchProposalModal.evaluation.detourKm.toFixed(1)} km detour). Dispatch synced to driver ETA.`
      });

      await evaluateEtaScheduledDispatch(db, repOrder, restaurant);
    } catch (err: any) {
      console.error('Error approving smart batch:', err);
      setBatchMessage({ type: 'error', text: err?.message || 'Failed to approve batch.' });
    } finally {
      setIsApplyingBatchProposal(false);
    }
  };

  const handleRejectSmartBatchProposal = async () => {
    if (!batchProposalModal || isApplyingBatchProposal) return;
    setIsApplyingBatchProposal(true);
    try {
      const { anchorOrder, candidateOrders } = batchProposalModal;
      const anchorDismissed = new Set(anchorOrder.smartBatchDismissedIds || []);
      candidateOrders.forEach(c => anchorDismissed.add(c.id));

      await updateDoc(doc(db, 'orders', anchorOrder.id), {
        smartBatchDismissedIds: Array.from(anchorDismissed),
      });

      for (const cand of candidateOrders) {
        const candDismissed = new Set(cand.smartBatchDismissedIds || []);
        candDismissed.add(anchorOrder.id);
        await updateDoc(doc(db, 'orders', cand.id), {
          smartBatchDismissedIds: Array.from(candDismissed),
        });
      }

      setBatchProposalModal(null);
      await evaluateEtaScheduledDispatch(db, anchorOrder, restaurant);
    } catch (err: any) {
      console.error('Error rejecting smart batch:', err);
    } finally {
      setIsApplyingBatchProposal(false);
    }
  };

  useEffect(() => {
    const q = query(collection(db, 'driver_locations'), where('status', '==', 'online'));
    const unsubDrivers = onSnapshot(q, (snapshot) => {
      setDriverLocations(snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() })));
    });

    const qDriverProfiles = query(collection(db, 'users'), where('role', '==', 'driver'));
    const unsubProfiles = onSnapshot(qDriverProfiles, (snapshot) => {
      const nextMap: Record<string, any> = {};
      snapshot.docs.forEach((d) => {
        const data = { uid: d.id, ...d.data() } as any;
        nextMap[d.id] = data;
        if (typeof data.email === 'string' && data.email.trim()) {
          nextMap[data.email.trim().toLowerCase()] = data;
        }
      });
      setDriverProfileMap(nextMap);
    }, (err) => {
      console.warn('Driver profiles listener notice:', err);
    });

    const qOwnerUsers = query(collection(db, 'users'), where('email', '==', OWNER_TEST_EMAIL));
    const unsubOwnerUsers = onSnapshot(qOwnerUsers, (snapshot) => {
      setOwnerTestUserIds(snapshot.docs.map((d) => d.id));
    }, (err) => {
      console.warn('Owner test user listener notice:', err);
    });

    return () => {
      unsubDrivers();
      unsubProfiles();
      unsubOwnerUsers();
    };
  }, []);

  interface AvailableDriverOption {
    driverId: string;
    driverName: string;
    driverEmail?: string;
    vehicleType: NormalizedVehicleType;
    distanceKm: number | null;
    isOnline: boolean;
    isInHouse: boolean;
    isBusy: boolean;
  }

  const availableDriversOverview = useMemo<AvailableDriverOption[]>(() => {
    const restLat = restaurant?.lat;
    const restLng = restaurant?.lng;
    const hasRestCoords = typeof restLat === 'number' && typeof restLng === 'number' && !isNaN(restLat) && !isNaN(restLng) && restLat !== 0 && restLng !== 0;
    const inHouseList = Array.isArray(restaurant?.inHouseDrivers) ? restaurant.inHouseDrivers : [];
    const matchedInHouseKeys = new Set<string>();
    const isCraveRest = isTheCraveRestaurant(restaurant);
    const ownerUidSet = new Set(ownerTestUserIds);
    const result: AvailableDriverOption[] = [];

    for (const d of driverLocations) {
      const dId = d.driverId || d.id;
      const belongsToOtherRestaurant =
        Boolean(d.inHouseRestaurantId && restaurant?.id && d.inHouseRestaurantId !== restaurant.id) ||
        (typeof dId === 'string' && dId.startsWith('inhouse_') && Boolean(restaurant?.id) && !dId.startsWith(`inhouse_${restaurant.id}_`));
      if (belongsToOtherRestaurant) continue;

      const lastUpdatedMs = typeof d.lastUpdated?.toMillis === 'function'
        ? d.lastUpdated.toMillis()
        : typeof d.lastUpdated === 'number'
          ? d.lastUpdated
          : Date.parse(d.lastUpdated || '');
      const locUpdatedMs = typeof d.locationUpdatedAt?.toMillis === 'function'
        ? d.locationUpdatedAt.toMillis()
        : typeof d.locationUpdatedAt === 'number'
          ? d.locationUpdatedAt
          : Date.parse(d.locationUpdatedAt || '');
      const latestMs = Math.max(
        Number.isFinite(lastUpdatedMs) ? lastUpdatedMs : 0,
        Number.isFinite(locUpdatedMs) ? locUpdatedMs : 0
      );
      if (d.trackingActive === false) continue;
      void latestMs;

      const hasCoords = typeof d.lat === 'number' && typeof d.lng === 'number' && !isNaN(d.lat) && !isNaN(d.lng) && d.lat !== 0 && d.lng !== 0;
      const distKm = hasRestCoords && hasCoords
        ? getHaversineDistance({ lat: restLat!, lng: restLng! }, { lat: d.lat, lng: d.lng })
        : null;
      if (distKm !== null && distKm > 5) continue;

      const prof = driverProfileMap[dId] || (typeof d.driverEmail === 'string' ? driverProfileMap[d.driverEmail.toLowerCase()] : undefined) || {};
      const resolvedEmail = (d.driverEmail || prof.email || '').toLowerCase();
      if (!isCraveRest && (isOwnerAccount236(resolvedEmail) || ownerUidSet.has(String(dId)))) {
        continue;
      }
      const matchedInHouse = inHouseList.find(ih =>
        ih.id === dId ||
        (d.inHouseDriverId && ih.id === d.inHouseDriverId) ||
        (resolvedEmail && ih.email?.toLowerCase() === resolvedEmail)
      );
      if (matchedInHouse) {
        matchedInHouseKeys.add(matchedInHouse.email?.toLowerCase() || matchedInHouse.id);
      }

      const vType = normalizeVehicleType(matchedInHouse?.vehicleType || prof.vehicleType || d.vehicleType);
      const isBusy = orders.some(o =>
        o.status === 'out_for_delivery' &&
        (o.driverId === dId || (resolvedEmail && o.driverEmail?.toLowerCase() === resolvedEmail))
      );

      const isOwnInHouse = Boolean(
        matchedInHouse ||
        d.isInHouseDriver ||
        (d.inHouseRestaurantId && d.inHouseRestaurantId === restaurant?.id) ||
        (typeof dId === 'string' && restaurant?.id && dId.startsWith(`inhouse_${restaurant.id}_`))
      );

      result.push({
        driverId: dId,
        driverName: matchedInHouse?.name || d.driverName || `${prof.firstName || ''} ${prof.lastName || ''}`.trim() || 'Driver',
        driverEmail: resolvedEmail || undefined,
        vehicleType: vType,
        distanceKm: distKm,
        isOnline: true,
        isInHouse: isOwnInHouse,
        isBusy,
      });
    }

    for (const ih of inHouseList) {
      if (!isCraveRest && isOwnerAccount236(ih.email)) continue;
      const key = ih.email?.toLowerCase() || ih.id;
      if (matchedInHouseKeys.has(key)) continue;
      const isBusy = orders.some(o =>
        o.status === 'out_for_delivery' &&
        (o.driverId === ih.id || (ih.email && o.driverEmail?.toLowerCase() === ih.email.toLowerCase()))
      );
      result.push({
        driverId: ih.id,
        driverName: ih.name || 'In-House Driver',
        driverEmail: ih.email,
        vehicleType: normalizeVehicleType(ih.vehicleType),
        distanceKm: null,
        isOnline: false,
        isInHouse: true,
        isBusy,
      });
    }

    return result.sort((a, b) => {
      if (a.isOnline !== b.isOnline) return a.isOnline ? -1 : 1;
      if (a.distanceKm !== null && b.distanceKm !== null) return a.distanceKm - b.distanceKm;
      if (a.distanceKm !== null) return -1;
      if (b.distanceKm !== null) return 1;
      return a.driverName.localeCompare(b.driverName);
    });
  }, [driverLocations, driverProfileMap, ownerTestUserIds, restaurant?.lat, restaurant?.lng, restaurant?.id, restaurant?.name, restaurant?.inHouseDrivers, orders]);

  interface DriverPerformanceStats {
    canonicalKey: string;
    name: string;
    email?: string;
    phone?: string;
    vehicleType: NormalizedVehicleType;
    driverType: 'in_house' | 'platform_fleet';
    isRegisteredInHouse: boolean;
    registeredDriver?: InHouseDriver;
    isOnline: boolean;
    isBusy: boolean;
    distanceFromStoreKm: number | null;
    completedCount: number;
    todayCompletedCount: number;
    allTimeCompletedCount: number;
    activeCount: number;
    cancelledCount: number;
    deliveryFeesEarned: number;
    tipsEarned: number;
    totalPayoutDue: number;
    totalDistanceKm: number;
    pendingCodCash: number;
    completedOrders: Order[];
    allAssignedOrders: Order[];
  }

  const inHouseDriverStats = useMemo(() => {
    const inHouseRoster = Array.isArray(restaurant?.inHouseDrivers) ? restaurant.inHouseDrivers : [];
    const restId = restaurant?.id || '';
    const now = new Date();
    const todayStr = now.toDateString();
    const startOf7Days = new Date(now);
    startOf7Days.setHours(0, 0, 0, 0);
    startOf7Days.setDate(startOf7Days.getDate() - 6);
    const startOf30Days = new Date(now);
    startOf30Days.setHours(0, 0, 0, 0);
    startOf30Days.setDate(startOf30Days.getDate() - 29);

    const matchesPeriod = (ord: Order) => {
      if (driverStatsPeriod === 'all') return true;
      const dateVal = parseOrderDate(ord.status === 'delivered' ? (ord.deliveredAt || ord.createdAt) : ord.createdAt);
      if (dateVal.getTime() === 0) return false;
      if (driverStatsPeriod === 'today') return dateVal.toDateString() === todayStr;
      if (driverStatsPeriod === '7d') return dateVal >= startOf7Days;
      if (driverStatsPeriod === '30d') return dateVal >= startOf30Days;
      return true;
    };

    const sanitizeKey = (val: string) => val.toLowerCase().replace(/[^a-z0-9]/g, '_');

    const findMatchingInHouse = (ord: Order): InHouseDriver | undefined => {
      const ordEmail = (ord.driverEmail || '').trim().toLowerCase();
      const ordId = (ord.driverId || '').trim();
      const ordIdLower = ordId.toLowerCase();
      const ordNameLower = (ord.driverName || '').trim().toLowerCase();

      if (ordEmail) {
        const byEmail = inHouseRoster.find(ih => (ih.email || '').trim().toLowerCase() === ordEmail);
        if (byEmail) return byEmail;
      }
      if (ordId) {
        const byIdOrEmail = inHouseRoster.find(ih => {
          const ihEmail = (ih.email || '').trim().toLowerCase();
          const legacyLocId = restId && ihEmail ? `inhouse_${restId}_${sanitizeKey(ihEmail)}` : '';
          return ih.id === ordId || ihEmail === ordIdLower || (legacyLocId && legacyLocId === ordIdLower);
        });
        if (byIdOrEmail) return byIdOrEmail;
      }
      if (ordNameLower && (ord.driverType === 'in_house' || !ord.driverId)) {
        const nameMatches = inHouseRoster.filter(ih => (ih.name || '').trim().toLowerCase() === ordNameLower);
        if (nameMatches.length === 1) return nameMatches[0];
      }
      return undefined;
    };

    const bucketMap = new Map<string, {
      canonicalKey: string;
      name: string;
      email?: string;
      phone?: string;
      vehicleType: NormalizedVehicleType;
      driverType: 'in_house' | 'platform_fleet';
      isRegisteredInHouse: boolean;
      registeredDriver?: InHouseDriver;
      orders: Order[];
    }>();

    // Seed with every registered in-house driver so even newly assigned drivers with 0 deliveries appear with stats
    for (const ih of inHouseRoster) {
      const ihEmail = (ih.email || '').trim().toLowerCase();
      const canonicalKey = ihEmail ? `ih:${ihEmail}` : `ih:${ih.id}`;
      bucketMap.set(canonicalKey, {
        canonicalKey,
        name: ih.name || 'In-House Driver',
        email: ih.email,
        vehicleType: normalizeVehicleType(ih.vehicleType),
        driverType: 'in_house',
        isRegisteredInHouse: true,
        registeredDriver: ih,
        orders: []
      });
    }

    // Aggregate all non-pickup delivery orders that have a driver attached
    for (const ord of orders) {
      if (isPickupOrderRecord(ord)) continue;
      if (!ord.driverId && !ord.driverEmail && !ord.driverName) continue;

      const matchedIh = findMatchingInHouse(ord);
      let canonicalKey: string;
      if (matchedIh) {
        const ihEmail = (matchedIh.email || '').trim().toLowerCase();
        canonicalKey = ihEmail ? `ih:${ihEmail}` : `ih:${matchedIh.id}`;
      } else if (ord.driverEmail) {
        canonicalKey = `email:${ord.driverEmail.trim().toLowerCase()}`;
      } else if (ord.driverId) {
        canonicalKey = `id:${ord.driverId}`;
      } else {
        canonicalKey = `name:${(ord.driverName || 'driver').trim().toLowerCase()}`;
      }

      if (!bucketMap.has(canonicalKey)) {
        bucketMap.set(canonicalKey, {
          canonicalKey,
          name: ord.driverName || 'Assigned Driver',
          email: ord.driverEmail,
          phone: ord.driverPhone,
          vehicleType: normalizeVehicleType(ord.driverVehicleType),
          driverType: ord.driverType === 'in_house' ? 'in_house' : 'platform_fleet',
          isRegisteredInHouse: false,
          orders: []
        });
      }

      const bucket = bucketMap.get(canonicalKey)!;
      bucket.orders.push(ord);
      if (!bucket.phone && ord.driverPhone) bucket.phone = ord.driverPhone;
      if (!bucket.email && ord.driverEmail) bucket.email = ord.driverEmail;
      if (ord.driverType === 'in_house') bucket.driverType = 'in_house';
    }

    const driversList: DriverPerformanceStats[] = [];

    for (const bucket of bucketMap.values()) {
      const allCompleted = bucket.orders
        .filter(o => o.status === 'delivered')
        .sort((a, b) => {
          const tB = parseOrderDate(b.deliveredAt || b.createdAt).getTime();
          const tA = parseOrderDate(a.deliveredAt || a.createdAt).getTime();
          return tB - tA;
        });

      const periodCompleted = allCompleted.filter(matchesPeriod);
      const todayCompletedCount = allCompleted.filter(o => {
        const d = parseOrderDate(o.deliveredAt || o.createdAt);
        return d.getTime() !== 0 && d.toDateString() === todayStr;
      }).length;

      const activeOrders = bucket.orders.filter(o =>
        o.status === 'preparing' || o.status === 'ready_for_collection' || o.status === 'out_for_delivery'
      );
      const cancelledCount = bucket.orders.filter(o => o.status === 'cancelled' && matchesPeriod(o)).length;

      const deliveryFeesEarned = periodCompleted.reduce((sum, o) => {
        const rawFee = Number(o.deliveryFee || 0);
        return sum + (o.driverType === 'in_house' ? calculateNetInHouseDeliveryPayout(rawFee) : rawFee);
      }, 0);
      const tipsEarned = periodCompleted.reduce((sum, o) => sum + calculateDriverTipShare(Number(o.tipAmount || 0)), 0);
      const totalDistanceKm = periodCompleted.reduce((sum, o) => sum + Number(o.osmDistance || 0), 0);
      const pendingCodCash = bucket.orders
        .filter(o => (o.paymentMethod === 'cod' || o.isCod) && o.status !== 'cancelled' && !o.cashHandedOver)
        .reduce((sum, o) => sum + Number(o.totalAmount || 0), 0);

      const onlineMatch = availableDriversOverview.find(d =>
        (bucket.email && d.driverEmail?.toLowerCase() === bucket.email.toLowerCase()) ||
        (bucket.registeredDriver && d.driverId === bucket.registeredDriver.id)
      );

      driversList.push({
        canonicalKey: bucket.canonicalKey,
        name: bucket.name,
        email: bucket.email,
        phone: bucket.phone,
        vehicleType: bucket.vehicleType,
        driverType: bucket.driverType,
        isRegisteredInHouse: bucket.isRegisteredInHouse,
        registeredDriver: bucket.registeredDriver,
        isOnline: onlineMatch?.isOnline || false,
        isBusy: onlineMatch?.isBusy || activeOrders.length > 0,
        distanceFromStoreKm: onlineMatch?.distanceKm ?? null,
        completedCount: periodCompleted.length,
        todayCompletedCount,
        allTimeCompletedCount: allCompleted.length,
        activeCount: activeOrders.length,
        cancelledCount,
        deliveryFeesEarned,
        tipsEarned,
        totalPayoutDue: deliveryFeesEarned + tipsEarned,
        totalDistanceKm,
        pendingCodCash,
        completedOrders: periodCompleted,
        allAssignedOrders: [...bucket.orders].sort((a, b) =>
          parseOrderDate(b.createdAt).getTime() - parseOrderDate(a.createdAt).getTime()
        )
      });
    }

    const inHouseDriversOnly = driversList
      .filter(d => d.isRegisteredInHouse || d.driverType === 'in_house')
      .sort((a, b) => {
        if (b.completedCount !== a.completedCount) return b.completedCount - a.completedCount;
        if (b.activeCount !== a.activeCount) return b.activeCount - a.activeCount;
        return a.name.localeCompare(b.name);
      });

    const deliveryConfirmationDrivers = driversList
      .filter(d => d.allAssignedOrders.length > 0)
      .sort((a, b) => b.allAssignedOrders.length - a.allAssignedOrders.length);

    const summary = inHouseDriversOnly.reduce(
      (acc, d) => ({
        totalCompleted: acc.totalCompleted + d.completedCount,
        totalTodayCompleted: acc.totalTodayCompleted + d.todayCompletedCount,
        totalActive: acc.totalActive + d.activeCount,
        totalDeliveryFees: acc.totalDeliveryFees + d.deliveryFeesEarned,
        totalTips: acc.totalTips + d.tipsEarned,
        totalPayoutDue: acc.totalPayoutDue + d.totalPayoutDue,
        totalDistanceKm: acc.totalDistanceKm + d.totalDistanceKm,
        totalPendingCod: acc.totalPendingCod + d.pendingCodCash
      }),
      {
        totalCompleted: 0,
        totalTodayCompleted: 0,
        totalActive: 0,
        totalDeliveryFees: 0,
        totalTips: 0,
        totalPayoutDue: 0,
        totalDistanceKm: 0,
        totalPendingCod: 0
      }
    );

    return {
      inHouseDriversOnly,
      deliveryConfirmationDrivers,
      summary
    };
  }, [orders, restaurant?.inHouseDrivers, restaurant?.id, driverStatsPeriod, availableDriversOverview]);

  useEffect(() => {
    const interval = setInterval(() => {
      const processedBatches = new Set<string>();
      orders.forEach((order) => {
        // Driver offer timeout
        if (
          (order.status === 'preparing' || order.status === 'ready_for_collection') &&
          order.assignmentStatus === 'offered' &&
          order.assignmentOfferTime
        ) {
          const offerTime = new Date(order.assignmentOfferTime).getTime();
          const elapsed = Math.floor((Date.now() - offerTime) / 1000);
          const offerKey = `${order.id}:${order.assignmentOfferTime}`;
          const totalAllowedSeconds = order.assignmentOfferDurationSeconds || (order.assignmentCandidateHqId ? 120 : 60);

          if (
            order.assignmentCandidateHqId &&
            !order.driverId &&
            elapsed >= 60 &&
            !order.assignmentHqReminderSent &&
            !order.assignmentHqReminderCheckedNoPeer &&
            lastHqReminderCheckRef.current[order.id] !== offerKey
          ) {
            lastHqReminderCheckRef.current[order.id] = offerKey;
            void escalateHqOfferAtOneMinute(db, order);
          }

          if (elapsed >= totalAllowedSeconds && lastEscalatedOfferRef.current[order.id] !== offerKey) {
            lastEscalatedOfferRef.current[order.id] = offerKey;
            void moveToNextDriver(db, order, { reason: 'timeout' });
          }
        }

        // Automatic batch countdown check (strict 5-minute/300s dissolution only for legacy manual batches without prep sync)
        if (order.batchId && order.batchStatus === 'pending' && order.batchCreatedAt && !order.estimatedReadyAt && !processedBatches.has(order.batchId)) {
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

  // While retrying a sole available driver, hand off as soon as another eligible online driver becomes available
  useEffect(() => {
    if (driverLocations.length === 0 || orders.length === 0) return;

    orders.forEach((order) => {
      if (
        (order.status !== 'preparing' && order.status !== 'ready_for_collection') ||
        order.assignmentStatus !== 'offered' ||
        order.driverId ||
        !order.assignmentCandidateId ||
        (order.assignmentRetryCount || 0) < 1
      ) {
        return;
      }

      const declinedIds = new Set(order.declinedDriverIds || []);
      const isCraveRest = isTheCraveRestaurant(restaurant || { restaurantId: order.restaurantId, restaurantName: order.restaurantName });
      const ownerUidSet = new Set(ownerTestUserIds);
      const otherOnlineDriverIds = driverLocations
        .filter((d) => {
          const dId = String(d.driverId || d.id || '');
          if (!dId) return false;
          const dEmail = (d.driverEmail || driverProfileMap[dId]?.email || '').toLowerCase();
          if (!isCraveRest && (isOwnerAccount236(dEmail) || ownerUidSet.has(dId))) return false;
          return true;
        })
        .map(d => String(d.driverId || d.id || ''))
        .filter(dId =>
          Boolean(dId) &&
          dId !== order.assignmentCandidateId &&
          !declinedIds.has(dId)
        )
        .sort();

      if (otherOnlineDriverIds.length === 0) return;

      const checkKey = `${order.id}:${order.assignmentOfferTime || ''}:${otherOnlineDriverIds.join(',')}`;
      if (lastRetrySwitchCheckRef.current[order.id] === checkKey) return;

      lastRetrySwitchCheckRef.current[order.id] = checkKey;
      void moveToNextDriver(db, order, { reason: 'timeout' });
    });
  }, [orders, driverLocations, driverProfileMap, ownerTestUserIds, restaurant]);

  // Live 1-second tick while any active order has a pending driver offer OR scheduled prep dispatch countdown
  const hasActiveDriverOffer = useMemo(
    () =>
      orders.some(
        o =>
          (o.status === 'preparing' || o.status === 'ready_for_collection') &&
          ((o.assignmentStatus === 'offered' && !o.driverId) || o.assignmentStatus === 'scheduled_prep' || Boolean(o.estimatedReadyAt))
      ),
    [orders]
  );

  useEffect(() => {
    if (!hasActiveDriverOffer) return;
    const timer = setInterval(() => {
      setDriverOfferTick(t => t + 1);
    }, 1000);
    return () => clearInterval(timer);
  }, [hasActiveDriverOffer]);

  // Fetch live OSRM road ETA to restaurant pickup for assigned or offered platform drivers
  useEffect(() => {
    let cancelled = false;
    const activeDeliveryOrders = orders.filter(
      o =>
        !isPickupOrderRecord(o) &&
        (o.status === 'preparing' || o.status === 'ready_for_collection' || o.status === 'paid' || o.status === 'pending') &&
        (o.driverId || (o.assignmentStatus === 'offered' && o.assignmentCandidateId))
    );

    if (activeDeliveryOrders.length === 0) return;

    const run = async () => {
      for (const ord of activeDeliveryOrders) {
        const targetDriverId = ord.driverId || ord.assignmentCandidateId;
        if (!targetDriverId) continue;

        const restLat = Number(ord.pickupLocation?.lat || restaurant?.lat || 0);
        const restLng = Number(ord.pickupLocation?.lng || restaurant?.lng || 0);
        if (!restLat || !restLng || isNaN(restLat) || isNaN(restLng)) continue;

        const drvLoc = driverLocations.find(d => d.id === targetDriverId || d.driverId === targetDriverId);
        const drvProf = driverProfileMap[targetDriverId];
        const drvLat = Number(drvLoc?.lat || drvProf?.location?.lat || 0);
        const drvLng = Number(drvLoc?.lng || drvProf?.location?.lng || 0);
        if (!drvLat || !drvLng || isNaN(drvLat) || isNaN(drvLng)) continue;

        const cacheKey = `${targetDriverId}:${restLat.toFixed(4)},${restLng.toFixed(4)}:${drvLat.toFixed(3)},${drvLng.toFixed(3)}`;
        const lastFetched = fetchedEtaKeysRef.current[cacheKey] || 0;
        if (Date.now() - lastFetched < 30000) continue;
        fetchedEtaKeysRef.current[cacheKey] = Date.now();

        try {
          const resp = await fetch(
            `https://router.project-osrm.org/route/v1/driving/${drvLng},${drvLat};${restLng},${restLat}?overview=false`
          );
          if (!resp.ok) continue;
          const data = await resp.json();
          if (cancelled) return;
          if (data?.code === 'Ok' && Array.isArray(data.routes) && data.routes.length > 0) {
            const route = data.routes[0];
            const distKm = Math.max(0, Number(route.distance || 0) / 1000);
            const durMins = Math.max(1, Math.round(Number(route.duration || 0) / 60));
            setDriverPickupEtaMap(prev => ({
              ...prev,
              [cacheKey]: {
                durationMins: durMins,
                distanceKm: distKm,
                isLiveRoad: true,
                updatedAt: Date.now()
              }
            }));
          }
        } catch {
          // Fallback Haversine ETA handles display seamlessly
        }
      }
    };

    void run();
    return () => {
      cancelled = true;
    };
  }, [orders, driverLocations, driverProfileMap, restaurant?.lat, restaurant?.lng]);

  const getDriverPickupEtaInfo = (
    targetDriverId: string | undefined,
    restLoc: { lat: number; lng: number },
    fallbackVehicle?: string | null
  ) => {
    const drvLoc = targetDriverId
      ? driverLocations.find(d => d.id === targetDriverId || d.driverId === targetDriverId)
      : null;
    const drvProf = targetDriverId ? driverProfileMap[targetDriverId] : undefined;
    const vType = normalizeVehicleType(fallbackVehicle || drvLoc?.vehicleType || drvProf?.vehicleType);
    const driverName = drvLoc?.driverName || (drvProf?.firstName ? `${drvProf.firstName} ${drvProf.lastName || ''}`.trim() : undefined);
    const driverPhone = drvProf?.phone || drvLoc?.driverPhone;

    const restLat = Number(restLoc?.lat || 0);
    const restLng = Number(restLoc?.lng || 0);
    const drvLat = Number(drvLoc?.lat || drvProf?.location?.lat || 0);
    const drvLng = Number(drvLoc?.lng || drvProf?.location?.lng || 0);
    const hasGps = Boolean(restLat && restLng && drvLat && drvLng && !isNaN(restLat) && !isNaN(restLng) && !isNaN(drvLat) && !isNaN(drvLng));

    if (!hasGps) {
      return {
        hasGps: false,
        distanceKm: 0,
        durationMins: 0,
        arrivalTimeLabel: '',
        isArrived: false,
        isLiveRoad: false,
        driverName,
        driverPhone,
        vehicleType: vType
      };
    }

    const cacheKey = `${targetDriverId}:${restLat.toFixed(4)},${restLng.toFixed(4)}:${drvLat.toFixed(3)},${drvLng.toFixed(3)}`;
    const cached = driverPickupEtaMap[cacheKey];
    const haversineKm = getHaversineDistance({ lat: drvLat, lng: drvLng }, { lat: restLat, lng: restLng });
    const distanceKm = cached ? cached.distanceKm : haversineKm;
    const avgSpeedKmh = vType === 'bicycle' ? 15 : vType === 'car' ? 35 : 30;
    const durationMins = cached
      ? cached.durationMins
      : Math.max(1, Math.round(((haversineKm * 1.3) / avgSpeedKmh) * 60));
    const arrivalTimeLabel = new Date(Date.now() + durationMins * 60000).toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit'
    });

    return {
      hasGps: true,
      distanceKm,
      durationMins,
      arrivalTimeLabel,
      isArrived: distanceKm <= 0.15,
      isLiveRoad: Boolean(cached?.isLiveRoad),
      driverName,
      driverPhone,
      vehicleType: vType
    };
  };

  const selectRestaurant = (selectedRest: Restaurant) => {
    setRestaurant(selectedRest);
    setSelectedMenuFilter('all');
    if (user?.email) {
      localStorage.setItem(`crave_selected_restaurant_${user.email}`, selectedRest.id);
      window.dispatchEvent(new CustomEvent('crave_restaurant_selected', { detail: selectedRest.id }));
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
        const isAdminOrOwner = isSystemOwnerEmail(user.email) || 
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
          const chosen = match || restaurantList[0];
          setRestaurant(chosen);
          if (chosen?.id) {
            localStorage.setItem(`crave_selected_restaurant_${user.email!}`, chosen.id);
            window.dispatchEvent(new CustomEvent('crave_restaurant_selected', { detail: chosen.id }));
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

  // Link the device's Expo push token to this restaurant ONLY when the logged-in account is explicitly assigned to it
  useEffect(() => {
    if (!user?.uid || !restaurant?.id || typeof window === 'undefined') return;
    const userEmailLower = (user.email || '').trim().toLowerCase();
    const explicitAssignedEmails = [
      restaurant.ownerEmail,
      restaurant.assignedEmail,
      restaurant.email,
    ]
      .filter((v): v is string => typeof v === 'string' && v.includes('@'))
      .map((v) => v.trim().toLowerCase());

    const isExplicitlyAssignedToRestaurant = Boolean(
      (userEmailLower && explicitAssignedEmails.includes(userEmailLower)) ||
      profile?.restaurantId === restaurant.id ||
      authUserInfo?.restaurantId === restaurant.id ||
      restaurant.ownerId === user.uid ||
      restaurant.userId === user.uid
    );

    if (!isExplicitlyAssignedToRestaurant) {
      setActivePushRestaurantId(profile?.restaurantId || null);
      return;
    }

    setActivePushRestaurantId(restaurant.id);
    const win = window as any;
    const token =
      win.NATIVE_PUSH_TOKEN ||
      win.expoPushToken ||
      localStorage.getItem('crave_native_push_token') ||
      localStorage.getItem('native_expo_push_token') ||
      (typeof profile?.pushToken === 'string' ? profile.pushToken : null);
    if (typeof token === 'string' && token.trim()) {
      void savePushTokenToUserAccount(token, user.uid, restaurant.id, profile?.role);
    } else if (win.ReactNativeWebView?.postMessage) {
      try {
        win.ReactNativeWebView.postMessage(JSON.stringify({ type: 'GET_PUSH_TOKEN' }));
        win.ReactNativeWebView.postMessage(JSON.stringify({ type: 'REQUEST_PUSH_TOKEN' }));
      } catch {}
    }

    return () => {
      setActivePushRestaurantId(profile?.restaurantId || null);
    };
  }, [
    user?.uid,
    user?.email,
    restaurant?.id,
    restaurant?.ownerEmail,
    restaurant?.assignedEmail,
    restaurant?.email,
    restaurant?.ownerId,
    restaurant?.userId,
    profile?.restaurantId,
    profile?.role,
    profile?.pushToken,
    authUserInfo?.restaurantId
  ]);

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
    setHasLoadedProducts(false);

    const qOrders = query(
      collection(db, 'orders'), 
      where('restaurantId', '==', currentRestaurantId),
      where('createdAt', '>=', thirtyDaysCutoffRef.current),
      orderBy('createdAt', 'desc')
    );
    
    const unsubOrders = onSnapshot(qOrders, 
      (snapshot) => {
        setRecentOrders(snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as Order)));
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
        setHasLoadedProducts(true);
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, 'products');
        setHasLoadedProducts(true);
      }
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

    const qPopUpExtras = query(
      collection(db, 'menu_pop_up_extras'),
      where('restaurantId', '==', targetRestaurantId)
    );
    const unsubPopUpExtras = onSnapshot(qPopUpExtras,
      (snapshot) => {
        setPopUpExtras(snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as MenuPopUpExtra)));
      },
      (error) => console.warn("Error listening to menu_pop_up_extras:", error)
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

    const unsubMenusSource = onSnapshot(
      doc(db, 'restaurants', targetRestaurantId),
      (snap) => {
        if (snap.exists()) {
          const data = { id: snap.id, ...snap.data() } as Restaurant;
          if (restaurant?.franchiseId) {
            setFranchiseHqRestaurant(data);
          } else {
            setRestaurant(prev => (prev && prev.id === data.id) ? { ...prev, menus: data.menus || [], outOfStockProductIds: data.outOfStockProductIds || [] } : prev);
          }
        }
      },
      (error) => console.warn('Error listening to menu pages:', error)
    );

    const unsubOutletStock = restaurant?.franchiseId
      ? onSnapshot(
          doc(db, 'restaurants', currentRestaurantId),
          (snap) => {
            if (snap.exists()) {
              const data = snap.data() as Restaurant;
              setRestaurant(prev => (prev && prev.id === currentRestaurantId) ? { ...prev, outOfStockProductIds: data.outOfStockProductIds || [] } : prev);
            }
          },
          (error) => console.warn('Error listening to outlet stock state:', error)
        )
      : () => {};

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
      unsubPopUpExtras();
      unsubAdImages();
      unsubMenusSource();
      unsubOutletStock();
      unsubSettings();
    };
  }, [authUserInfo, restaurant?.id, restaurant?.franchiseId]);

  // Listen to assigned Transport Rental Contractor & monthly payments for this restaurant
  useEffect(() => {
    if (!restaurant?.id) {
      setAssignedContractor(null);
      setRentalPayments([]);
      return;
    }

    let unsubContractor: (() => void) | null = null;
    if (restaurant.transportContractorId) {
      unsubContractor = onSnapshot(
        doc(db, 'transport_contractors', restaurant.transportContractorId),
        (snap) => {
          if (snap.exists()) {
            setAssignedContractor({ id: snap.id, ...snap.data() } as TransportRentalContractor);
          } else {
            setAssignedContractor(null);
          }
        },
        (error) => {
          console.warn('Error listening to transport contractor:', error);
        }
      );
    } else {
      setAssignedContractor(null);
    }

    const qRentalPayments = query(
      collection(db, 'transport_rental_payments'),
      where('restaurantId', '==', restaurant.id)
    );
    const unsubRentalPayments = onSnapshot(
      qRentalPayments,
      (snap) => {
        const list = snap.docs.map(d => ({ id: d.id, ...d.data() } as TransportRentalPayment));
        list.sort((a, b) => new Date(b.paidAt || b.createdAt).getTime() - new Date(a.paidAt || a.createdAt).getTime());
        setRentalPayments(list);
      },
      (error) => {
        console.warn('Error listening to transport rental payments:', error);
      }
    );

    return () => {
      if (unsubContractor) unsubContractor();
      unsubRentalPayments();
    };
  }, [restaurant?.id, restaurant?.transportContractorId]);

  const resolveOrderDistanceForDispatch = async (orderToCheck: Order): Promise<number> => {
    const restLoc = orderToCheck.pickupLocation || {
      lat: restaurant?.lat || orderToCheck.location?.lat || 0,
      lng: restaurant?.lng || orderToCheck.location?.lng || 0
    };
    let distKm = getEffectiveDeliveryDistanceKm(orderToCheck, restLoc);
    if (
      !(typeof orderToCheck.osmDistance === 'number' && Number.isFinite(orderToCheck.osmDistance) && orderToCheck.osmDistance > 0) &&
      hasInHouseDriverProgram(restaurant) &&
      orderToCheck.location?.lat &&
      orderToCheck.location?.lng &&
      restLoc.lat &&
      restLoc.lng
    ) {
      try {
        const routeResp = await fetch(
          `https://router.project-osrm.org/route/v1/driving/${restLoc.lng},${restLoc.lat};${orderToCheck.location.lng},${orderToCheck.location.lat}?overview=false`
        );
        if (routeResp.ok) {
          const routeData = await routeResp.json();
          if (routeData.code === 'Ok' && routeData.routes && routeData.routes.length > 0) {
            distKm = routeData.routes[0].distance / 1000;
          }
        }
      } catch {
        // Keep Haversine distance computed by getEffectiveDeliveryDistanceKm
      }
    }
    return distKm;
  };

  const updateOrderStatus = async (orderId: string, status: string) => {
    try {
      const targetOrder = orders.find(o => o.id === orderId);
      const isPickup = isPickupOrderRecord(targetOrder);

      if (status === 'delivered') {
        await completeOrderDeliveryWithCodSettlement(db, orderId);
      } else {
        const patch: Record<string, any> = { status };
        if (status === 'preparing' && !targetOrder?.restaurantAcceptedAt) {
          patch.restaurantAcceptedAt = new Date().toISOString();
        }
        if (
          status === 'preparing' &&
          !isPickup &&
          !targetOrder?.driverId &&
          targetOrder?.assignmentStatus !== 'offered' &&
          !targetOrder?.estimatedReadyAt
        ) {
          patch.assignmentStatus = 'awaiting_prep_time';
        }
        if (status === 'ready_for_collection') {
          patch.scheduledDispatchAt = null;
        }
        await updateDoc(doc(db, 'orders', orderId), patch);
      }

      // If marked preparing and prep timing is already present, schedule/trigger via ETA dispatcher
      if (status === 'preparing' && targetOrder && !isPickup) {
        const batchAlreadyHasDriverOrOffer = Boolean(
          targetOrder.batchId &&
          orders.some(
            o =>
              o.batchId === targetOrder.batchId &&
              o.status !== 'cancelled' &&
              (o.driverId || o.assignmentStatus === 'offered')
          )
        );
        if (
          !targetOrder.driverId &&
          targetOrder.assignmentStatus !== 'offered' &&
          !batchAlreadyHasDriverOrOffer &&
          targetOrder.estimatedReadyAt
        ) {
          await evaluateEtaScheduledDispatch(db, { ...targetOrder, status: 'preparing' }, restaurant);
        }
      }

      // Trigger immediate driver dispatch when marked Ready for Collection (early ready overrides scheduled prep hold)
      if (status === 'ready_for_collection' && targetOrder && !isPickup) {
        if (!targetOrder.driverId && targetOrder.assignmentStatus !== 'offered') {
          await evaluateEtaScheduledDispatch(
            db,
            { ...targetOrder, status: 'ready_for_collection', scheduledDispatchAt: undefined },
            restaurant,
            { forceImmediate: true }
          );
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

  const handleToggleWeatherAction = async (
    field: 'weatherEmergencyLockOrders' | 'weatherEmergencyCarsOnly' | 'weatherEmergencyDelayWarning'
  ) => {
    if (!restaurant?.id || weatherToggleBusy) return;
    const nextValue = !Boolean(restaurant[field]);
    const currentReason = resolveEmergencyReason(restaurant);
    const nowIso = new Date().toISOString();
    setWeatherToggleBusy(field);
    try {
      await updateDoc(doc(db, 'restaurants', restaurant.id), {
        [field]: nextValue,
        weatherEmergencyReason: currentReason,
        weatherEmergencyUpdatedAt: nowIso,
      });
      setRestaurant((prev) =>
        prev
          ? {
              ...prev,
              [field]: nextValue,
              weatherEmergencyReason: currentReason,
              weatherEmergencyUpdatedAt: nowIso,
            }
          : prev
      );
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `restaurants/${restaurant.id}`);
    } finally {
      setWeatherToggleBusy(null);
    }
  };

  const handleSetEmergencyReason = async (reason: EmergencyReason) => {
    if (!restaurant?.id || weatherToggleBusy) return;
    if (resolveEmergencyReason(restaurant) === reason && restaurant.weatherEmergencyReason === reason) return;
    const nowIso = new Date().toISOString();
    setWeatherToggleBusy('weatherEmergencyReason');
    try {
      await updateDoc(doc(db, 'restaurants', restaurant.id), {
        weatherEmergencyReason: reason,
        weatherEmergencyUpdatedAt: nowIso,
      });
      setRestaurant((prev) =>
        prev
          ? {
              ...prev,
              weatherEmergencyReason: reason,
              weatherEmergencyUpdatedAt: nowIso,
            }
          : prev
      );
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `restaurants/${restaurant.id}`);
    } finally {
      setWeatherToggleBusy(null);
    }
  };

  const handleManualAssignDriver = async (order: Order, candidate: AvailableDriverOption) => {
    if (manualAssigningOrderId) return;
    const isCraveOrder = isTheCraveRestaurant(restaurant || { restaurantId: order.restaurantId, restaurantName: order.restaurantName });
    const isOwner236Candidate =
      isOwnerAccount236(candidate.driverEmail) || ownerTestUserIds.includes(candidate.driverId);
    if (!isCraveOrder && isOwner236Candidate) {
      setManualAssignFeedback(prev => ({
        ...prev,
        [order.id]: {
          type: 'error',
          text: 'The owner account only accepts delivery requests from The Crave.'
        }
      }));
      return;
    }

    setManualAssigningOrderId(order.id);
    setManualAssignFeedback(prev => {
      const next = { ...prev };
      delete next[order.id];
      return next;
    });

    try {
      const targetStatus = (order.status === 'pending' || order.status === 'paid') ? 'ready_for_collection' : order.status;
      await updateDoc(doc(db, 'orders', order.id), {
        driverId: candidate.driverId,
        driverName: candidate.driverName,
        ...(candidate.driverEmail ? { driverEmail: candidate.driverEmail } : {}),
        driverVehicleType: candidate.vehicleType,
        driverType: candidate.isInHouse ? 'in_house' : 'platform_fleet',
        dispatchedToPlatformDriver: !candidate.isInHouse,
        assignmentCandidateId: candidate.driverId,
        assignmentCandidateEmail: candidate.driverEmail || null,
        assignmentStatus: 'accepted',
        assignmentAcceptedAt: new Date().toISOString(),
        status: targetStatus,
      });

      if (candidate.isOnline && candidate.driverId && !candidate.driverId.startsWith('drv-') && !candidate.driverId.startsWith('inhouse_')) {
        try {
          const idToken = user ? await user.getIdToken() : '';
          await fetch('/api/notify-driver-offer', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              ...(idToken ? { 'X-Firebase-Auth': idToken } : {}),
            },
            body: JSON.stringify({
              orderId: order.id,
              driverId: candidate.driverId,
              ...(idToken ? { firebaseIdToken: idToken } : {}),
            }),
          });
        } catch {}
      }

      setManualAssignFeedback(prev => ({
        ...prev,
        [order.id]: {
          type: 'success',
          text: `Assigned to ${candidate.driverName} (${candidate.vehicleType}).`,
        }
      }));
    } catch (err: any) {
      setManualAssignFeedback(prev => ({
        ...prev,
        [order.id]: {
          type: 'error',
          text: err?.message || 'Failed to assign driver.',
        }
      }));
    } finally {
      setManualAssigningOrderId(null);
    }
  };

  const handleMarkReadyForPickup = async (order: Order, resendOnly = false) => {
    if (pickupPushSendingIds.includes(order.id)) return;
    setPickupPushSendingIds(prev => [...prev, order.id]);
    setPickupPushFeedback(prev => {
      const next = { ...prev };
      delete next[order.id];
      return next;
    });

    try {
      const nowIso = new Date().toISOString();
      const updatePayload: any = {
        pickupReadyNotified: true,
        pickupReadyNotifiedAt: nowIso,
        pickupReadyNotificationCount: (order.pickupReadyNotificationCount || 0) + 1
      };

      if (!resendOnly || order.status !== 'ready_for_pickup') {
        updatePayload.status = 'ready_for_pickup';
        updatePayload.readyForPickupAt = order.readyForPickupAt || nowIso;
      }

      await updateDoc(doc(db, 'orders', order.id), updatePayload);

      const pushResult = await dispatchCustomerReadyForPickupPush({ orderId: order.id });
      if (pushResult.success) {
        const sent = pushResult.sentCount ?? 0;
        setPickupPushFeedback(prev => ({
          ...prev,
          [order.id]: {
            type: 'success',
            text: sent > 0
              ? `Expo push notification sent to customer (${sent} device${sent === 1 ? '' : 's'}).`
              : 'Marked Ready for Pick Up! Customer mobile push token not registered yet.'
          }
        }));
      } else {
        setPickupPushFeedback(prev => ({
          ...prev,
          [order.id]: {
            type: 'error',
            text: pushResult.error || 'Marked Ready for Pick Up, but push notification failed.'
          }
        }));
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `orders/${order.id}`);
    } finally {
      setPickupPushSendingIds(prev => prev.filter(id => id !== order.id));
    }
  };

  const activeChatOrder = useMemo(
    () => (chatOrderId ? orders.find(o => o.id === chatOrderId) || null : null),
    [orders, chatOrderId]
  );

  // Support deep-links such as /restaurant?orderId=...&openChat=1 or &orderAction=accept|reject from push notifications
  const handledOrderActionRef = useRef<string | null>(null);
  useEffect(() => {
    if (orders.length === 0) return;
    const params = new URLSearchParams(routeLocation.search);
    const paramOrderId = params.get('orderId');
    const openChat = params.get('openChat') === '1';
    const orderAction = params.get('orderAction')?.trim().toLowerCase();
    const key = `${paramOrderId || ''}|${openChat ? '1' : '0'}|${orderAction || ''}`;
    if (!paramOrderId || handledChatQueryRef.current === key) return;

    const matchedOrder = orders.find(o => o.id === paramOrderId);
    if (!matchedOrder) return;
    handledChatQueryRef.current = key;
    setActiveTab('orders');
    if (matchedOrder.status === 'delivered' || matchedOrder.status === 'cancelled') {
      setOrdersTab('history');
    } else {
      setOrdersTab('active');
    }
    setHighlightedOrderId(matchedOrder.id);
    if (openChat) {
      setChatOrderId(matchedOrder.id);
      setOrderChatFeedback(null);
    }

    if (orderAction === 'accept' || orderAction === 'reject' || orderAction === 'cancel') {
      const actionKey = `${matchedOrder.id}:${orderAction}`;
      const statusLower = String(matchedOrder.status || '').toLowerCase();
      if (handledOrderActionRef.current !== actionKey && (statusLower === 'pending' || statusLower === 'paid')) {
        handledOrderActionRef.current = actionKey;
        try {
          params.delete('orderAction');
          const nextSearch = params.toString();
          window.history.replaceState({}, '', `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ''}`);
        } catch {}
        if (orderAction === 'accept') {
          void updateOrderStatus(matchedOrder.id, 'preparing').then(() => {
            if (!matchedOrder.estimatedPrepMinutes) {
              openPrepTimeModal({ ...matchedOrder, status: 'preparing' });
            }
          });
        } else {
          void updateOrderStatus(matchedOrder.id, 'cancelled');
        }
      }
    }
  }, [orders, routeLocation.search]);

  // Auto-open custom prep time pop-up when an accepted delivery order is awaiting prep time (e.g. accepted from lock-screen push)
  useEffect(() => {
    if (prepModalOrder || batchProposalModal || orders.length === 0) return;
    const awaitingOrder = orders.find(
      o =>
        !isPickupOrderRecord(o) &&
        o.status === 'preparing' &&
        o.assignmentStatus === 'awaiting_prep_time' &&
        !o.estimatedPrepMinutes &&
        !o.driverId &&
        !deferredPrepOrderIds.includes(o.id)
    );
    if (awaitingOrder) {
      openPrepTimeModal(awaitingOrder);
    }
  }, [orders, prepModalOrder, batchProposalModal, deferredPrepOrderIds]);

  // Listen to messages for the currently open order chat
  useEffect(() => {
    if (!chatOrderId) {
      setOrderChatMessages([]);
      return;
    }

    const qMessages = query(
      collection(db, 'orders', chatOrderId, 'messages'),
      orderBy('createdAt', 'asc')
    );

    const unsubscribe = onSnapshot(
      qMessages,
      (snapshot) => {
        const msgs = snapshot.docs.map(d => ({ id: d.id, ...d.data() } as OrderMessage));
        setOrderChatMessages(msgs);
        setTimeout(() => {
          orderChatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
        }, 80);
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, `orders/${chatOrderId}/messages`);
      }
    );

    return () => unsubscribe();
  }, [chatOrderId]);

  // Clear unread customer replies counter when restaurant opens or views the chat
  useEffect(() => {
    if (!chatOrderId || !activeChatOrder) return;
    if ((activeChatOrder.unreadForRestaurantCount || 0) > 0) {
      updateDoc(doc(db, 'orders', chatOrderId), {
        unreadForRestaurantCount: 0
      }).catch((err) => console.warn('Could not clear unreadForRestaurantCount:', err));
    }
  }, [chatOrderId, activeChatOrder?.unreadForRestaurantCount]);

  const handleSendOrderChatMessage = async (e?: React.FormEvent, presetText?: string) => {
    if (e) e.preventDefault();
    if (!activeChatOrder || isSendingOrderMessage) return;
    const text = (presetText !== undefined ? presetText : orderChatInput).trim();
    if (!text) return;

    setIsSendingOrderMessage(true);
    setOrderChatFeedback(null);
    const nowIso = new Date().toISOString();
    const senderName = restaurant?.name || activeChatOrder.restaurantName || 'Restaurant';

    try {
      await addDoc(collection(db, 'orders', activeChatOrder.id, 'messages'), {
        orderId: activeChatOrder.id,
        restaurantId: activeChatOrder.restaurantId || restaurant?.id || '',
        customerId: activeChatOrder.customerId || '',
        senderRole: 'restaurant',
        senderUid: user?.uid || '',
        senderName,
        senderEmail: user?.email || '',
        text,
        createdAt: nowIso
      });

      await updateDoc(doc(db, 'orders', activeChatOrder.id), {
        hasRestaurantMessage: true,
        restaurantMessageCount: (activeChatOrder.restaurantMessageCount || 0) + 1,
        lastOrderMessageText: text,
        lastOrderMessageSender: 'restaurant',
        lastOrderMessageSenderName: senderName,
        lastOrderMessageAt: nowIso,
        unreadForCustomerCount: (activeChatOrder.unreadForCustomerCount || 0) + 1,
        unreadForRestaurantCount: 0
      });

      if (presetText === undefined) {
        setOrderChatInput('');
      }

      const pushRes = await dispatchOrderMessagePush({
        orderId: activeChatOrder.id,
        text,
        senderRole: 'restaurant'
      });

      if (pushRes.success && (pushRes.sentCount ?? 0) > 0) {
        setOrderChatFeedback({
          type: 'success',
          text: `Sent & pushed to client's phone (${pushRes.sentCount} device${pushRes.sentCount === 1 ? '' : 's'}). Client can now reply.`
        });
      } else {
        setOrderChatFeedback({
          type: 'success',
          text: 'Message delivered in order tracker. Client now has a Reply button.'
        });
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, `orders/${activeChatOrder.id}/messages`);
    } finally {
      setIsSendingOrderMessage(false);
    }
  };

  const handleSaveMenu = async (menuData: Partial<RestaurantMenu>) => {
    const restId = restaurant?.id || authUserInfo?.restaurantId;
    if (!restId || !menuData.name?.trim()) return;

    const existingMenus = restaurant?.menus || [];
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
      await updateDoc(doc(db, 'restaurants', restId), {
        menus: updatedMenus
      });
      setRestaurant(prev => (prev ? { ...prev, menus: updatedMenus } : null));

      // Keep product.menuName synchronized if the menu was renamed
      if (exists) {
        const affectedProducts = products.filter(p => p.menuId === menuId && p.menuName !== trimmedName);
        for (const prod of affectedProducts) {
          await updateDoc(doc(db, 'products', prod.id), {
            menuName: trimmedName,
            updatedAt: serverTimestamp()
          });
        }
      }

      setEditingMenu(null);
      setIsAddingMenu(false);
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `restaurants/${restId}`);
    }
  };

  const handleDeleteMenu = (menuId: string) => {
    const restId = restaurant?.id || authUserInfo?.restaurantId;
    if (!restId) return;
    const menuObj = activeMenus.find(m => m.id === menuId);
    setPendingDeleteTarget({
      type: 'menu',
      id: menuId,
      name: menuObj?.name || 'Menu Page',
      description: 'Delete this menu page? Dishes assigned to it will remain in your menu as unassigned.'
    });
  };

  const handleSaveProduct = async (productData: Partial<FoodProduct>) => {
    const targetRestId = restaurant?.id || authUserInfo?.restaurantId;
    if (!targetRestId) return;

    const productId = productData.id || `prod_${Date.now()}`;
    const productRef = doc(db, 'products', productId);
    const resolvedMenu = activeMenus.find(m => m.id === productData.menuId);
    const activeRate = Number(currentCommissionRate || 13);
    const baseOriginal = typeof productData.originalPrice === 'number' && productData.originalPrice > 0
      ? productData.originalPrice
      : Number(productData.price || 0);
    const computedPrice = baseOriginal > 0
      ? calculatePriceWithCommission(baseOriginal, activeRate)
      : Number(productData.price || 0);
    const normalizedData: Partial<FoodProduct> = {
      ...productData,
      originalPrice: baseOriginal,
      price: computedPrice,
      appliedCommissionPercentage: activeRate,
      menuId: resolvedMenu ? resolvedMenu.id : '',
      menuName: resolvedMenu ? resolvedMenu.name : ''
    };
    const cleanProductData = Object.fromEntries(
      Object.entries(normalizedData).filter(([_, v]) => v !== undefined)
    );

    try {
      if (productData.id) {
        // Update
        await updateDoc(productRef, {
          ...cleanProductData,
          updatedAt: serverTimestamp()
        });
      } else {
        // Create
        await setDoc(productRef, {
          ...cleanProductData,
          id: productId,
          restaurantId: targetRestId,
          order: products.length,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        });
      }
      setEditingProduct(null);
      setIsAddingProduct(false);
      setDefaultProductMenuId('');
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, `products/${productId}`);
    }
  };

  const handleDeleteProduct = (productOrId: FoodProduct | string) => {
    const productId = typeof productOrId === 'string' ? productOrId : productOrId.id;
    const productObj = typeof productOrId === 'string' ? products.find(p => p.id === productId) : productOrId;
    setPendingDeleteTarget({
      type: 'product',
      id: productId,
      name: productObj?.name || 'Menu Item',
      description: 'Are you sure you want to delete this menu item? Customers will no longer see it on your menu.'
    });
  };

  const handleToggleProductStock = async (product: FoodProduct) => {
    if (!restaurant?.id || togglingStockProductId) return;
    const nextOutOfStock = !isProductOutOfStock(product, restaurant);
    setTogglingStockProductId(product.id);
    setMenuActionFeedback(null);

    try {
      if (restaurant.franchiseId) {
        const nextIds = nextOutOfStock
          ? Array.from(new Set([...(restaurant.outOfStockProductIds || []), product.id]))
          : (restaurant.outOfStockProductIds || []).filter((id) => id !== product.id);
        await updateDoc(doc(db, 'restaurants', restaurant.id), {
          outOfStockProductIds: nextOutOfStock ? arrayUnion(product.id) : arrayRemove(product.id),
        });
        setRestaurant((prev) => (prev && prev.id === restaurant.id ? { ...prev, outOfStockProductIds: nextIds } : prev));
        setAssignedRestaurants((prev) =>
          prev.map((r) => (r.id === restaurant.id ? { ...r, outOfStockProductIds: nextIds } : r))
        );
      } else {
        await updateDoc(doc(db, 'products', product.id), {
          isOutOfStock: nextOutOfStock,
          outOfStockUpdatedAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      setMenuActionFeedback({
        type: 'success',
        text: nextOutOfStock
          ? `${product.name} marked Out of Stock on customer menus.`
          : `${product.name} is back In Stock and available for ordering.`,
      });
    } catch (error) {
      console.error('Error updating product stock state:', error);
      setMenuActionFeedback({
        type: 'error',
        text: `Could not update stock status for ${product.name}. Please try again.`,
      });
    } finally {
      setTogglingStockProductId(null);
    }
  };

  const handleSaveAddOnGroup = async (groupData: Partial<MenuAddOnGroup>) => {
    if (!restaurant?.id) return;
    try {
      const cleanGroup = Object.fromEntries(
        Object.entries(groupData).filter(([_, v]) => v !== undefined)
      );
      if (groupData.id) {
        await updateDoc(doc(db, 'menu_add_ons', groupData.id), {
          ...cleanGroup,
          restaurantId: restaurant.id,
          updatedAt: new Date().toISOString()
        });
      } else {
        delete cleanGroup.id;
        await addDoc(collection(db, 'menu_add_ons'), {
          ...cleanGroup,
          restaurantId: restaurant.id,
          createdAt: new Date().toISOString()
        });
      }
      setEditingAddOnGroup(null);
      setIsAddingAddOnGroup(false);
    } catch (error) {
      console.error('Error saving add-on group:', error);
      setMenuActionFeedback({ type: 'error', text: 'Failed to save add-on group. Please try again.' });
    }
  };

  const handleDeleteAddOnGroup = (groupId: string) => {
    const grp = addOnGroups.find(g => g.id === groupId);
    setPendingDeleteTarget({
      type: 'addon',
      id: groupId,
      name: grp?.title || 'Add-On Group',
      description: 'Are you sure you want to delete this Add-On group?'
    });
  };

  const handleSaveExtraGroup = async (groupData: Partial<MenuExtraGroup>) => {
    if (!restaurant?.id) return;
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
          restaurantId: restaurant.id,
          updatedAt: new Date().toISOString()
        });
      } else {
        delete cleanGroup.id;
        await addDoc(collection(db, 'menu_extras'), {
          ...cleanGroup,
          restaurantId: restaurant.id,
          createdAt: new Date().toISOString()
        });
      }
      setEditingExtraGroup(null);
      setIsAddingExtraGroup(false);
    } catch (error) {
      console.error('Error saving extra group:', error);
      setMenuActionFeedback({ type: 'error', text: 'Failed to save extra group. Please try again.' });
    }
  };

  const handleDeleteExtraGroup = (groupId: string) => {
    const grp = extraGroups.find(g => g.id === groupId);
    setPendingDeleteTarget({
      type: 'extra',
      id: groupId,
      name: grp?.title || 'Extra Group',
      description: 'Are you sure you want to delete this Extra group?'
    });
  };

  const handleSavePopUpExtra = async (popUpData: Partial<MenuPopUpExtra>) => {
    if (!restaurant?.id) return;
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
          restaurantId: restaurant.id,
          updatedAt: new Date().toISOString()
        });
        setMenuActionFeedback({ type: 'success', text: `Updated Pop-Up Extra "${popUpData.productName}".` });
      } else {
        delete cleanData.id;
        await addDoc(collection(db, 'menu_pop_up_extras'), {
          ...cleanData,
          restaurantId: restaurant.id,
          isActive: popUpData.isActive !== false,
          createdAt: new Date().toISOString()
        });
        setMenuActionFeedback({ type: 'success', text: `Created Pop-Up Extra "${popUpData.productName}".` });
      }
      setEditingPopUpExtra(null);
      setIsAddingPopUpExtra(false);
    } catch (error) {
      console.error('Error saving pop-up extra:', error);
      setMenuActionFeedback({ type: 'error', text: 'Failed to save Pop-Up Extra. Please try again.' });
    }
  };

  const handleDeletePopUpExtra = (popUpId: string) => {
    const item = popUpExtras.find(p => p.id === popUpId);
    setPendingDeleteTarget({
      type: 'popup_extra',
      id: popUpId,
      name: item?.productName || 'Pop-Up Extra',
      description: 'Are you sure you want to delete this Pop-Up Extra prompt?'
    });
  };

  const handleConfirmPendingMenuDelete = async () => {
    if (!pendingDeleteTarget || isDeletingMenuTarget) return;
    const target = pendingDeleteTarget;
    setIsDeletingMenuTarget(true);
    setMenuActionFeedback(null);

    try {
      if (target.type === 'product') {
        await deleteDoc(doc(db, 'products', target.id));
        setProducts(prev => prev.filter(p => p.id !== target.id));
        if (editingProduct?.id === target.id) {
          setEditingProduct(null);
        }
        setMenuActionFeedback({ type: 'success', text: `Deleted "${target.name}" from your menu.` });
      } else if (target.type === 'menu') {
        const restId = restaurant?.id || authUserInfo?.restaurantId;
        if (restId) {
          const updatedMenus = (restaurant?.menus || []).filter(m => m.id !== target.id);
          await updateDoc(doc(db, 'restaurants', restId), { menus: updatedMenus });
          setRestaurant(prev => (prev ? { ...prev, menus: updatedMenus } : null));
          const affectedProducts = products.filter(p => p.menuId === target.id);
          for (const prod of affectedProducts) {
            await updateDoc(doc(db, 'products', prod.id), {
              menuId: '',
              menuName: '',
              updatedAt: serverTimestamp()
            });
          }
          if (selectedMenuFilter === target.id) {
            setSelectedMenuFilter('all');
          }
        }
        setMenuActionFeedback({ type: 'success', text: `Deleted menu page "${target.name}".` });
      } else if (target.type === 'addon') {
        await deleteDoc(doc(db, 'menu_add_ons', target.id));
        setAddOnGroups(prev => prev.filter(g => g.id !== target.id));
        setMenuActionFeedback({ type: 'success', text: `Deleted add-on group "${target.name}".` });
      } else if (target.type === 'extra') {
        await deleteDoc(doc(db, 'menu_extras', target.id));
        setExtraGroups(prev => prev.filter(g => g.id !== target.id));
        setMenuActionFeedback({ type: 'success', text: `Deleted extra group "${target.name}".` });
      } else if (target.type === 'popup_extra') {
        await deleteDoc(doc(db, 'menu_pop_up_extras', target.id));
        setPopUpExtras(prev => prev.filter(p => p.id !== target.id));
        setMenuActionFeedback({ type: 'success', text: `Deleted pop-up extra "${target.name}".` });
      }
      setPendingDeleteTarget(null);
    } catch (error: any) {
      console.error(`Error deleting ${target.type}:`, error);
      setMenuActionFeedback({ type: 'error', text: error?.message || `Failed to delete "${target.name}".` });
      if (target.type === 'product') {
        handleFirestoreError(error, OperationType.DELETE, `products/${target.id}`);
      }
    } finally {
      setIsDeletingMenuTarget(false);
    }
  };

  const batchQualificationMap = React.useMemo(() => {
    const active = orders.filter(o => o.status !== 'delivered' && o.status !== 'cancelled');
    const map: { [orderId: string]: { label: string; bgClass: string; partnerOrderIds: string[] } } = {};
    const unbatched = active.filter(
      o =>
        !o.batchId &&
        !isPickupOrderRecord(o) &&
        !o.driverId &&
        ['preparing', 'ready_for_collection'].includes(o.status) &&
        (o.status === 'ready_for_collection' || Boolean(o.estimatedReadyAt))
    );
    if (unbatched.length < 2) return map;

    const restLoc = {
      lat: Number(restaurant?.lat || unbatched[0]?.pickupLocation?.lat || 0),
      lng: Number(restaurant?.lng || unbatched[0]?.pickupLocation?.lng || 0),
    };
    if (!isValidCoordinates(restLoc.lat, restLoc.lng)) return map;

    const clusters: Order[][] = [];
    const visited = new Set<string>();

    for (let i = 0; i < unbatched.length; i++) {
      const o1 = unbatched[i];
      if (visited.has(o1.id)) continue;

      const currentCluster: Order[] = [o1];
      visited.add(o1.id);

      for (let j = i + 1; j < unbatched.length; j++) {
        const o2 = unbatched[j];
        if (visited.has(o2.id)) continue;
        if ((o1.smartBatchDismissedIds || []).includes(o2.id) || (o2.smartBatchDismissedIds || []).includes(o1.id)) {
          continue;
        }
        const check = evaluateSmartBatchGroup([...currentCluster, o2], restLoc);
        if (check.valid) {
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
  }, [orders, restaurant?.lat, restaurant?.lng]);

  // When signed in as 236lack@gmail.com, check whether the currently opened restaurant is assigned to another email.
  useEffect(() => {
    if (!isOwnerAccount236(user?.email) || !restaurant?.id || isTheCraveRestaurant(restaurant)) {
      setOtherAssignedCurrentRestaurant(false);
      setCheckingRestaurantAssignment(false);
      return;
    }

    if (hasOtherAssignedEmailOnRestaurantDoc(restaurant)) {
      setOtherAssignedCurrentRestaurant(true);
      setCheckingRestaurantAssignment(false);
      return;
    }

    setCheckingRestaurantAssignment(true);
    let hasAuthOther = false;
    let hasUserOther = false;
    let authReady = false;
    let usersReady = false;

    const syncState = () => {
      setOtherAssignedCurrentRestaurant(hasAuthOther || hasUserOther);
      if (authReady && usersReady) {
        setCheckingRestaurantAssignment(false);
      }
    };

    const unsubAuth = onSnapshot(
      query(collection(db, 'authorized_users'), where('restaurantId', '==', restaurant.id)),
      (snap) => {
        hasAuthOther = snap.docs.some((d) => {
          const data = d.data() || {};
          const em = String(data.email || d.id || '').trim().toLowerCase();
          return Boolean(em && em !== OWNER_TEST_EMAIL);
        });
        authReady = true;
        syncState();
      },
      () => {
        authReady = true;
        syncState();
      }
    );

    const unsubUsers = onSnapshot(
      query(collection(db, 'users'), where('restaurantId', '==', restaurant.id)),
      (snap) => {
        hasUserOther = snap.docs.some((d) => {
          const data = d.data() || {};
          const em = String(data.email || '').trim().toLowerCase();
          return Boolean(em && em !== OWNER_TEST_EMAIL);
        });
        usersReady = true;
        syncState();
      },
      () => {
        usersReady = true;
        syncState();
      }
    );

    return () => {
      unsubAuth();
      unsubUsers();
    };
  }, [user?.email, restaurant?.id, restaurant?.name, restaurant?.ownerEmail, restaurant?.assignedEmail, restaurant?.email]);

  const hasUnrespondedIncomingOrder = React.useMemo(() => {
    return orders.some(o => o.status === 'pending' || o.status === 'paid');
  }, [orders]);

  const canRingForCurrentRestaurant =
    !isOwnerAccount236(user?.email) ||
    isTheCraveRestaurant(restaurant) ||
    (!checkingRestaurantAssignment && !otherAssignedCurrentRestaurant && !hasOtherAssignedEmailOnRestaurantDoc(restaurant));

  useEffect(() => {
    if (hasUnrespondedIncomingOrder && canRingForCurrentRestaurant) {
      playOrderAlarm("NEW INCOMING RESTAURANT ORDER!", "/restaurant", "restaurant-portal");
    } else {
      stopOrderAlarm("restaurant-portal");
    }
    return () => {
      stopOrderAlarm("restaurant-portal");
    };
  }, [hasUnrespondedIncomingOrder, canRingForCurrentRestaurant]);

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

  const isSystemOwnerAccount = Boolean(isOwner || isSystemOwnerEmail(user?.email));

  if (restaurant.contractAccepted !== true && !isSystemOwnerAccount) {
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
      <div className="fixed inset-0 z-0 bg-[#0a0a0a] pointer-events-none">
        <div 
          className="absolute inset-0 bg-cover bg-center bg-no-repeat opacity-25"
          style={{ backgroundImage: `url('https://images.unsplash.com/photo-1555396273-367ea4eb4db5?auto=format&fit=crop&q=80&w=2074')` }}
        />
        <div className="absolute inset-0 bg-gradient-to-b from-black/75 via-stone-950/85 to-black/95" />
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
                <div className="flex items-center gap-2 mt-0.5 flex-wrap">
                  <span className={`w-2 h-2 rounded-full ${operatingStatus.isOpen ? 'bg-green-500 animate-pulse' : 'bg-red-500'}`} />
                  <span className="text-[10px] font-black uppercase tracking-widest text-white/60">
                    {operatingStatus.isOpen ? 'Open for Orders' : 'Closed'}
                  </span>
                  <span className="text-[10px] font-bold text-white/35">
                    • {operatingStatus.nextChangeText}
                  </span>
                  {restaurant?.address && (
                    <span className="text-[10px] text-white/30 font-medium truncate max-w-[200px] hidden sm:inline">
                      • {restaurant.address}
                    </span>
                  )}
                  {isSystemOwnerAccount && restaurant?.contractAccepted !== true && (
                    <span className="text-[10px] font-bold text-amber-400/90">
                      • Merchant Contract Pending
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
          {/* Monthly Transport Rental Payment Due Banner */}
          {assignedContractor && rentalPaymentDueDetails && !currentMonthRentalPayment && (
            <div className="mb-6 bg-cyan-500/10 border border-cyan-500/30 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-start sm:items-center gap-3">
                <div className="p-2.5 rounded-xl bg-cyan-500/20 text-cyan-300 border border-cyan-500/30 shrink-0">
                  <Bike size={20} />
                </div>
                <div>
                  <div className="text-xs font-black uppercase tracking-wider text-cyan-300 flex items-center gap-2 flex-wrap">
                    <span>Transport Rental Due — {currentRentalBillingMonthLabel}</span>
                    <span className="px-2 py-0.5 rounded-full text-[9px] bg-amber-500/20 text-amber-300 border border-amber-500/30">
                      Paid Once Per Month
                    </span>
                  </div>
                  <p className="text-xs text-white/75 mt-0.5">
                    Contractor: <strong className="text-white">{assignedContractor.name}</strong> ({rentalPaymentDueDetails.vehicleType} × {rentalPaymentDueDetails.units}) — Monthly fee:{' '}
                    <strong className="text-cyan-300 font-mono">{formatCurrency(rentalPaymentDueDetails.totalAmount)}</strong>
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setActiveTab('settings')}
                className="px-4 py-2.5 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-stone-950 font-black text-xs uppercase tracking-wider transition-all shrink-0 cursor-pointer flex items-center justify-center gap-1.5"
              >
                <CreditCard size={14} />
                Open Rental Gateway
              </button>
            </div>
          )}

          {/* Navigation Tabs */}
          <div className="flex bg-white/5 border border-white/10 p-1 rounded-2xl shadow-sm mb-8 max-w-full overflow-x-auto">
            <button 
              onClick={() => setActiveTab('orders')}
              className={cn(
                "px-5 sm:px-6 py-3 rounded-xl text-sm font-bold flex items-center gap-2 transition-all whitespace-nowrap shrink-0 cursor-pointer",
                activeTab === 'orders' ? "bg-primary text-white shadow-lg" : "text-white/60 hover:text-white"
              )}
            >
              <Package size={18} />
              Orders
            </button>
            <button 
              onClick={() => setActiveTab('menu')}
              className={cn(
                "px-5 sm:px-6 py-3 rounded-xl text-sm font-bold flex items-center gap-2 transition-all whitespace-nowrap shrink-0 cursor-pointer",
                activeTab === 'menu' ? "bg-primary text-white shadow-lg" : "text-white/60 hover:text-white"
              )}
            >
              <ChefHat size={18} />
              Menu
            </button>
            {(isInformalSpot || restaurant?.hasInHouseDrivers || (restaurant?.inHouseDrivers && restaurant.inHouseDrivers.length > 0)) && (
              <button 
                onClick={() => setActiveTab('drivers')}
                className={cn(
                  "px-5 sm:px-6 py-3 rounded-xl text-sm font-bold flex items-center gap-2 transition-all whitespace-nowrap shrink-0 cursor-pointer",
                  activeTab === 'drivers' ? "bg-primary text-white shadow-lg" : "text-white/60 hover:text-white"
                )}
              >
                <Bike size={18} />
                In-House Drivers
                {restaurant?.inHouseDrivers && restaurant.inHouseDrivers.length > 0 && (
                  <span className="px-2 py-0.5 text-[10px] font-mono bg-white/20 rounded-full">
                    {restaurant.inHouseDrivers.length}
                  </span>
                )}
              </button>
            )}
            <button 
              onClick={() => setActiveTab('customers')}
              className={cn(
                "px-5 sm:px-6 py-3 rounded-xl text-sm font-bold flex items-center gap-2 transition-all whitespace-nowrap shrink-0 cursor-pointer",
                activeTab === 'customers' ? "bg-primary text-white shadow-lg" : "text-white/60 hover:text-white"
              )}
            >
              <Users size={18} />
              Customers
            </button>
            <button 
              onClick={() => setActiveTab('promo')}
              className={cn(
                "px-5 sm:px-6 py-3 rounded-xl text-sm font-bold flex items-center gap-2 transition-all whitespace-nowrap shrink-0 cursor-pointer",
                activeTab === 'promo' ? "bg-primary text-white shadow-lg" : "text-white/60 hover:text-white"
              )}
            >
              <QrCode size={18} />
              QR Code & Links
            </button>
            {(() => {
              const activeEmergencyCount = [
                restaurant?.weatherEmergencyLockOrders,
                restaurant?.weatherEmergencyCarsOnly,
                restaurant?.weatherEmergencyDelayWarning,
              ].filter(Boolean).length;
              return (
                <button
                  onClick={() => setActiveTab('emergency')}
                  className={cn(
                    "px-5 sm:px-6 py-3 rounded-xl text-sm font-bold flex items-center gap-2 transition-all whitespace-nowrap shrink-0 cursor-pointer",
                    activeTab === 'emergency'
                      ? "bg-primary text-white shadow-lg"
                      : activeEmergencyCount > 0
                        ? "text-amber-300 hover:text-amber-200 bg-amber-500/10"
                        : "text-white/60 hover:text-white"
                  )}
                >
                  <TriangleAlert size={18} />
                  Emergency Actions
                  {activeEmergencyCount > 0 && (
                    <span className={cn(
                      "px-2 py-0.5 text-[10px] font-black uppercase tracking-wider rounded-full",
                      activeTab === 'emergency'
                        ? "bg-white/25 text-white"
                        : "bg-amber-500 text-stone-950"
                    )}>
                      {activeEmergencyCount} ON
                    </span>
                  )}
                </button>
              );
            })()}
            <button 
              onClick={() => setActiveTab('settings')}
              className={cn(
                "px-5 sm:px-6 py-3 rounded-xl text-sm font-bold flex items-center gap-2 transition-all whitespace-nowrap shrink-0 cursor-pointer",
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
                {/* Compact Active Emergency Reminder Bar (Orders Tab) */}
                {(() => {
                  const isLockActive = Boolean(restaurant?.weatherEmergencyLockOrders);
                  const isCarsOnlyActive = Boolean(restaurant?.weatherEmergencyCarsOnly);
                  const isDelayWarnActive = Boolean(restaurant?.weatherEmergencyDelayWarning);
                  if (!isLockActive && !isCarsOnlyActive && !isDelayWarnActive) return null;

                  const activeLabels = [
                    isLockActive ? 'Orders Locked' : null,
                    isCarsOnlyActive ? 'Cars Only' : null,
                    isDelayWarnActive ? 'Delay Warning ON' : null,
                  ].filter(Boolean) as string[];
                  const reasonLabel = getEmergencyReasonLabel(resolveEmergencyReason(restaurant));

                  return (
                    <div className="rounded-2xl px-4 py-3 border border-amber-500/40 bg-amber-500/[0.08] flex flex-wrap items-center justify-between gap-3 shadow-sm">
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="w-8 h-8 rounded-xl bg-amber-500/20 border border-amber-400/40 text-amber-300 flex items-center justify-center shrink-0">
                          <TriangleAlert size={16} />
                        </div>
                        <div className="min-w-0">
                          <p className="text-xs font-black uppercase tracking-wider text-amber-200 truncate">
                            Emergency Active ({reasonLabel}): {activeLabels.join(' • ')}
                          </p>
                          <p className="text-[11px] text-white/65 truncate">
                            Customers see active restrictions and entry delay notices.
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setActiveTab('emergency')}
                        className="px-4 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 text-stone-950 font-black text-[11px] uppercase tracking-wider transition-all whitespace-nowrap shrink-0 cursor-pointer flex items-center gap-1.5"
                      >
                        Manage Emergency Actions
                        <ArrowRight size={13} />
                      </button>
                    </div>
                  );
                })()}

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
                    <div className="text-[10px] font-black uppercase text-emerald-400 tracking-widest mb-1">Today's Net Payout (Est.)</div>
                    <div className="text-3xl font-black text-emerald-400">
                      {formatCurrency(orders.filter(o => {
                        const date = parseOrderDate(o.createdAt);
                        return date.getTime() !== 0 && date.toDateString() === new Date().toDateString() && o.status !== 'cancelled';
                      }).reduce((sum, o) => {
                        const sub = o.items.reduce((s, item) => s + (item.price * item.quantity), 0);
                        const hasOrig = o.items.length > 0 && o.items.every(item => typeof item.originalPrice === 'number' && item.originalPrice > 0);
                        const origSub = hasOrig ? o.items.reduce((s, item) => s + ((item.originalPrice || 0) * item.quantity), 0) : 0;
                        const baseRate = getEffectiveCommissionPercentage(restaurant);
                        const commRate = o.appliedCommissionPercentage !== undefined ? o.appliedCommissionPercentage : baseRate;
                        const commFraction = commRate / 100;
                        const paystackShare = o.paymentMethod === 'online' ? calculateOrderPaystackFeeSplit(o).restaurantShare : 0;
                        const hasBatchDiscount = o.appliedCommissionPercentage !== undefined && o.appliedCommissionPercentage < baseRate;
                        const restShare = hasOrig
                          ? (hasBatchDiscount ? ((sub - (origSub * commFraction)) - paystackShare) : (origSub - paystackShare))
                          : (sub / (1 + commFraction)) - paystackShare;
                        const inHouseNet = (o.deliveryFee > 0 && o.driverType === 'in_house') ? calculateNetInHouseDeliveryPayout(Number(o.deliveryFee)) : 0;
                        return sum + Math.max(0, Math.round((restShare + inHouseNet) * 100) / 100);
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

                {(isInformalSpot || restaurant?.hasInHouseDrivers || (restaurant?.inHouseDrivers && restaurant.inHouseDrivers.length > 0)) && (
                  <button
                    type="button"
                    onClick={() => setActiveTab('drivers')}
                    className="w-full text-left bg-amber-500/10 hover:bg-amber-500/15 border border-amber-500/25 p-4 rounded-2xl transition-all flex flex-wrap items-center justify-between gap-4 cursor-pointer"
                  >
                    <div className="flex items-center gap-3">
                      <div className="w-10 h-10 rounded-xl bg-amber-500/20 border border-amber-500/30 flex items-center justify-center text-amber-300 shrink-0">
                        <Bike size={20} />
                      </div>
                      <div>
                        <div className="text-xs font-black uppercase tracking-wider text-amber-300">
                          In-House Driver Stats & Restaurant Payout Tracker
                        </div>
                        <div className="text-[11px] text-white/60">
                          Track completed trips, delivery fees, tips & cash handovers for your {inHouseDriverStats.inHouseDriversOnly.length} in-house driver(s).
                        </div>
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-4 text-xs">
                      <div className="px-3 py-1.5 rounded-xl bg-black/30 border border-white/10">
                        <span className="text-white/40 text-[10px] block font-bold uppercase">Completed ({driverStatsPeriod === 'all' ? 'All Time' : driverStatsPeriod})</span>
                        <span className="font-black text-emerald-300">{inHouseDriverStats.summary.totalCompleted} deliveries</span>
                      </div>
                      <div className="px-3 py-1.5 rounded-xl bg-black/30 border border-white/10">
                        <span className="text-white/40 text-[10px] block font-bold uppercase">Today Completed</span>
                        <span className="font-black text-white">{inHouseDriverStats.summary.totalTodayCompleted} trips</span>
                      </div>
                      <div className="px-3 py-1.5 rounded-xl bg-black/30 border border-white/10">
                        <span className="text-white/40 text-[10px] block font-bold uppercase">Driver Fees + Tips</span>
                        <span className="font-black text-amber-300">{formatCurrency(inHouseDriverStats.summary.totalPayoutDue)}</span>
                      </div>
                      <span className="text-[11px] font-black uppercase text-primary flex items-center gap-1">
                        View Driver Stats <ArrowRight size={14} />
                      </span>
                    </div>
                  </button>
                )}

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
                    <div className="flex flex-col gap-1 ml-auto">
                      <span className="text-[10px] font-black uppercase text-white/40 tracking-widest">Live Window: Last 30 Days</span>
                      {!hasLoadedOlderOrders ? (
                        <button
                          type="button"
                          disabled={loadingOlderOrders}
                          onClick={async () => {
                            const currentRestaurantId = restaurant?.id || authUserInfo?.restaurantId;
                            if (!currentRestaurantId || loadingOlderOrders) return;
                            setLoadingOlderOrders(true);
                            try {
                              const snap = await getDocs(
                                query(
                                  collection(db, 'orders'),
                                  where('restaurantId', '==', currentRestaurantId),
                                  where('createdAt', '<', thirtyDaysCutoffRef.current),
                                  orderBy('createdAt', 'desc'),
                                  limit(400)
                                )
                              );
                              setOlderOrders(snap.docs.map(d => ({ id: d.id, ...d.data() } as Order)));
                              setHasLoadedOlderOrders(true);
                            } catch (err) {
                              console.warn('Could not load older restaurant orders:', err);
                            } finally {
                              setLoadingOlderOrders(false);
                            }
                          }}
                          className="px-4 py-2 bg-white/10 hover:bg-white/20 text-white rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
                        >
                          {loadingOlderOrders ? <Loader2 size={13} className="animate-spin" /> : <Clock size={13} />}
                          {loadingOlderOrders ? 'Loading Older Orders...' : 'Load Older Orders (>30d)'}
                        </button>
                      ) : (
                        <span className="px-3 py-2 bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 rounded-xl text-xs font-bold whitespace-nowrap">
                          Older Archive Loaded ({olderOrders.length})
                        </span>
                      )}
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
                      <p className="text-[10px] text-white/40 font-bold uppercase tracking-widest mt-0.5">Select multiple orders to combine into a batched delivery run</p>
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
                  displayOrders.map(order => {
                    const isPickupOrderCard = isPickupOrderRecord(order);
                    const unreadCustomerReplies = order.unreadForRestaurantCount || 0;
                    return (
                    <div key={order.id} className={cn(
                      "bg-white/5 p-4 sm:p-6 rounded-[2rem] border transition-all shadow-sm hover:border-white/20",
                      highlightedOrderId === order.id
                        ? "border-primary ring-2 ring-primary/30 bg-primary/[0.04]"
                        : order.batchId
                        ? "border-primary/20 bg-primary/[0.01]"
                        : isPickupOrderCard
                        ? "border-emerald-500/25"
                        : "border-white/10"
                    )}>
                      {order.batchId && (
                        <div className="mb-6 bg-primary/5 border border-primary/10 p-4 rounded-2xl flex flex-wrap items-center justify-between gap-4">
                          <div className="flex items-center gap-2">
                            <span className="px-2.5 py-1 bg-primary text-stone-950 font-black text-[9px] rounded-lg tracking-wider uppercase">
                              BATCH #{order.batchId.slice(-4).toUpperCase()}
                            </span>
                            {order.batchStatus === 'pending' && (
                              order.estimatedReadyAt ? (
                                <span className="text-[10px] font-mono font-bold uppercase tabular-nums text-amber-300 flex items-center gap-1.5 bg-amber-500/10 px-2.5 py-1 rounded-lg border border-amber-500/20">
                                  <Clock size={12} />
                                  Stop {order.batchStopOrder || '1'} • Ready ~{new Date(order.estimatedReadyAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                                </span>
                              ) : (
                                <span className="text-[10px] font-mono font-black uppercase tabular-nums text-amber-400 flex items-center gap-1 bg-amber-500/10 px-2 py-0.5 rounded-lg border border-amber-500/20">
                                  <Clock size={12} />
                                  Dissolving in {getBatchCountdown(order)}
                                </span>
                              )
                            )}
                            {order.batchStatus === 'ready' && (
                              <span className="text-[10px] font-black uppercase text-green-400 flex items-center gap-1 bg-green-500/10 px-2 py-0.5 rounded-lg border border-green-500/20">
                                <CheckCircle size={12} /> Ready
                              </span>
                            )}
                          </div>
                          <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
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
                      <div className="flex flex-col md:flex-row justify-between gap-5 md:gap-6">
                        <div className="flex-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-2 mb-4">
                            {ordersTab === 'active' && !order.batchId && !isPickupOrderCard && (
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
                              order.status === 'ready_for_pickup' ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300' :
                              order.status === 'ready_for_collection' ? 'bg-green-500/10 border-green-500/20 text-green-400' :
                              order.status === 'out_for_delivery' ? 'bg-blue-500/10 border-blue-500/20 text-blue-400' :
                              order.status === 'paid' ? 'bg-blue-500/10 border-blue-500/20 text-blue-400' :
                              order.status === 'delivered' ? 'bg-emerald-500/10 border-emerald-500/20 text-emerald-400' :
                              'bg-white/10 border-white/15 text-white/60'
                            )}>
                              {order.status.replace(/_/g, ' ')}
                            </span>
                            {isPickupOrderCard ? (
                              <span className="px-3 py-1 rounded-full text-[10px] font-black uppercase tracking-widest border bg-emerald-500/20 border-emerald-400/50 text-emerald-300 flex items-center gap-1.5 shadow-sm">
                                <ShoppingBag size={12} />
                                Pick Up Order
                              </span>
                            ) : (
                              <span className="px-3 py-1 rounded-full text-[10px] font-black uppercase tracking-widest border bg-blue-500/20 border-blue-400/50 text-blue-300 flex items-center gap-1.5 shadow-sm">
                                <Truck size={12} />
                                Delivery Order
                              </span>
                            )}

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

                          {/* Clear Fulfillment Type Banner: Pick Up vs Delivery */}
                          <div className={cn(
                            "mb-4 p-3.5 rounded-2xl border flex flex-col sm:flex-row sm:items-center justify-between gap-2.5",
                            isPickupOrderCard
                              ? "bg-emerald-500/10 border-emerald-500/35 text-emerald-200"
                              : "bg-blue-500/10 border-blue-500/35 text-blue-100"
                          )}>
                            <div className="flex items-start gap-3">
                              <div className={cn(
                                "w-9 h-9 rounded-xl flex items-center justify-center shrink-0 mt-0.5",
                                isPickupOrderCard ? "bg-emerald-500/25 text-emerald-300" : "bg-blue-500/25 text-blue-300"
                              )}>
                                {isPickupOrderCard ? <ShoppingBag size={18} /> : <Truck size={18} />}
                              </div>
                              <div>
                                <div className="text-[11px] font-black uppercase tracking-wider flex flex-wrap items-center gap-2">
                                  <span>{isPickupOrderCard ? '🛍️ CUSTOMER PICK UP — Collect at Counter' : '🚚 COURIER DELIVERY'}</span>
                                  {order.osmDistance && !isPickupOrderCard && (
                                    <span className="text-[10px] px-2 py-0.5 rounded-full bg-blue-500/20 border border-blue-400/30 text-blue-200">
                                      {Number(order.osmDistance).toFixed(1)} km
                                    </span>
                                  )}
                                </div>
                                <p className="text-xs text-white/80 font-semibold mt-0.5 leading-snug">
                                  {isPickupOrderCard
                                    ? `Client ${order.customerName || ''} will come collect this order in-store (No driver required).`
                                    : `Deliver to: ${order.location?.address || 'Customer address not specified'}`}
                                </p>
                              </div>
                            </div>
                            {order.customerPhone && (
                              <span className="text-[11px] font-mono font-bold text-white/75 bg-black/30 border border-white/10 px-2.5 py-1 rounded-lg shrink-0 self-start sm:self-center">
                                📞 {order.customerPhone}
                              </span>
                            )}
                          </div>

                          {/* Prep Timing & Scheduled Driver Dispatch Banner */}
                          {!isPickupOrderCard && (order.status === 'preparing' || order.status === 'ready_for_collection' || order.dispatchedToPlatformDriver || order.driverId || order.assignmentStatus === 'offered' || order.assignmentStatus === 'no_drivers_available' || order.assignmentStatus === 'awaiting_prep_time' || order.assignmentStatus === 'scheduled_prep') && (() => {
                            const restLocForEta = order.pickupLocation || {
                              lat: restaurant?.lat || order.location?.lat || 0,
                              lng: restaurant?.lng || order.location?.lng || 0
                            };
                            const distKmForDispatch = getEffectiveDeliveryDistanceKm(order, restLocForEta);
                            const isPlatformModel =
                              order.driverType === 'platform_fleet' ||
                              Boolean(order.dispatchedToPlatformDriver) ||
                              shouldDispatchToPlatformDrivers(restaurant, distKmForDispatch, driverLocations);

                            if (order.status === 'preparing' && !order.driverId && order.assignmentStatus === 'awaiting_prep_time') {
                              return (
                                <div className="mb-4 p-3.5 rounded-2xl border bg-amber-500/10 border-amber-500/35 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                                  <div className="flex items-start gap-3">
                                    <div className="w-9 h-9 rounded-xl bg-amber-500/20 text-amber-300 flex items-center justify-center shrink-0 mt-0.5">
                                      <Clock size={18} />
                                    </div>
                                    <div className="space-y-0.5">
                                      <span className="text-[11px] font-black uppercase tracking-wider text-amber-300 block">
                                        Preparation Time Needed
                                      </span>
                                      <p className="text-xs text-white/80 font-medium">
                                        Enter custom kitchen prep minutes to sync driver dispatch and check route batching.
                                      </p>
                                    </div>
                                  </div>
                                  <button
                                    type="button"
                                    onClick={() => openPrepTimeModal(order)}
                                    className="min-h-[44px] px-4 py-2 bg-amber-500 hover:bg-amber-400 text-stone-950 rounded-xl text-xs font-black uppercase tracking-wider shrink-0 whitespace-nowrap cursor-pointer transition-colors"
                                  >
                                    Set Prep Time
                                  </button>
                                </div>
                              );
                            }

                            if (order.status === 'preparing' && !order.driverId && order.assignmentStatus === 'scheduled_prep' && order.estimatedReadyAt) {
                              void driverOfferTick;
                              const nowMs = Date.now();
                              const readyMs = Date.parse(order.estimatedReadyAt);
                              const readyRemSecs = Number.isFinite(readyMs) ? Math.max(0, Math.floor((readyMs - nowMs) / 1000)) : 0;
                              const readyMins = Math.floor(readyRemSecs / 60);
                              const readySecs = readyRemSecs % 60;
                              const readyLabel = `${readyMins}:${readySecs < 10 ? '0' : ''}${readySecs}`;

                              const dispatchMs = order.scheduledDispatchAt ? Date.parse(order.scheduledDispatchAt) : NaN;
                              const dispatchRemSecs = Number.isFinite(dispatchMs) ? Math.max(0, Math.floor((dispatchMs - nowMs) / 1000)) : 0;
                              const dispatchMins = Math.floor(dispatchRemSecs / 60);
                              const dispatchSecs = dispatchRemSecs % 60;
                              const dispatchCountdownLabel = `${dispatchMins}:${dispatchSecs < 10 ? '0' : ''}${dispatchSecs}`;
                              const driverEtaMins = order.lastEstimatedDriverEtaSeconds
                                ? Math.max(1, Math.round(order.lastEstimatedDriverEtaSeconds / 60))
                                : null;

                              return (
                                <div className="mb-4 p-3.5 rounded-2xl border bg-blue-500/10 border-blue-400/30 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                                  <div className="flex items-start gap-3">
                                    <div className="w-9 h-9 rounded-xl bg-blue-500/20 text-blue-300 flex items-center justify-center shrink-0 mt-0.5">
                                      <Clock size={18} />
                                    </div>
                                    <div className="space-y-1">
                                      <div className="flex flex-wrap items-center gap-2">
                                        <span className="text-[11px] font-black uppercase tracking-wider text-blue-200">
                                          Driver Request Scheduled Around Prep Time
                                        </span>
                                        <span className="px-2 py-0.5 rounded bg-blue-500/20 border border-blue-400/30 text-blue-100 text-[10px] font-mono tabular-nums font-bold">
                                          Ready in {readyLabel}
                                        </span>
                                      </div>
                                      <p className="text-xs text-white/80 font-medium">
                                        {driverEtaMins !== null
                                          ? `Closest driver ETA ~${driverEtaMins} min (+${Math.round(DRIVER_DISPATCH_BUFFER_SECONDS / 60)} min buffer) — requesting driver in `
                                          : 'Requesting driver in '}
                                        <span className="font-mono tabular-nums font-bold text-white">{dispatchCountdownLabel}</span>
                                        {order.scheduledDispatchAt
                                          ? ` (at ${new Date(order.scheduledDispatchAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })})`
                                          : ''}
                                        .
                                      </p>
                                    </div>
                                  </div>
                                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                                    <button
                                      type="button"
                                      onClick={() => openPrepTimeModal(order)}
                                      className="min-h-[44px] px-3.5 py-2 bg-white/10 hover:bg-white/15 border border-white/15 text-white rounded-xl text-[11px] font-bold uppercase tracking-wider whitespace-nowrap shrink-0 cursor-pointer"
                                    >
                                      Edit Prep Time
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => void evaluateEtaScheduledDispatch(db, order, restaurant, { forceImmediate: true })}
                                      className="min-h-[44px] px-3.5 py-2 bg-blue-600 hover:bg-blue-500 text-white rounded-xl text-[11px] font-black uppercase tracking-wider whitespace-nowrap shrink-0 cursor-pointer"
                                    >
                                      Dispatch Now
                                    </button>
                                  </div>
                                </div>
                              );
                            }

                            if (!isPlatformModel && !order.driverId && order.assignmentStatus !== 'offered' && order.assignmentStatus !== 'no_drivers_available') {
                              return null;
                            }

                            const vehicleEmoji = (v: NormalizedVehicleType) =>
                              v === 'bicycle' ? '🚲 Bicycle' : v === 'scooter' ? '🛵 Scooter' : v === 'car' ? '🚗 Car' : '🏍️ Motorbike';

                            if (order.driverId) {
                              const isPlatformDriver = order.driverType !== 'in_house';
                              if (!isPlatformDriver && order.status === 'out_for_delivery') return null;
                              const eta = getDriverPickupEtaInfo(order.driverId, restLocForEta, order.driverVehicleType);
                              const acceptedPhone = order.driverPhone || eta.driverPhone;
                              const acceptedTimeLabel = order.assignmentAcceptedAt
                                ? parseOrderDate(order.assignmentAcceptedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
                                : null;

                              if (order.status === 'out_for_delivery') return null;

                              return (
                                <div className="mb-4 p-3.5 rounded-2xl border bg-emerald-500/12 border-emerald-500/35 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                                  <div className="flex items-start gap-3">
                                    <div className="w-9 h-9 rounded-xl bg-emerald-500/25 text-emerald-300 flex items-center justify-center shrink-0 mt-0.5">
                                      <CheckCircle size={18} />
                                    </div>
                                    <div className="space-y-0.5">
                                      <div className="flex flex-wrap items-center gap-2">
                                        <span className="text-[11px] font-black uppercase tracking-wider text-emerald-300">
                                          {isPlatformDriver
                                            ? '✅ Platform Driver Accepted — Start Preparing Food'
                                            : '✅ In-House Driver Assigned'}
                                        </span>
                                        <span className="px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-200 text-[9px] font-black uppercase">
                                          {vehicleEmoji(eta.vehicleType)}
                                        </span>
                                      </div>
                                      <p className="text-xs text-white/90 font-bold">
                                        Driver: {order.driverName || eta.driverName || 'Assigned Courier'}
                                        {acceptedTimeLabel ? <span className="text-white/50 font-medium"> • Accepted at {acceptedTimeLabel}</span> : null}
                                      </p>
                                      {acceptedPhone && (
                                        <p className="text-[11px] text-white/70">
                                          📞 <a href={`tel:${acceptedPhone}`} className="text-emerald-300 hover:underline font-semibold">{acceptedPhone}</a>
                                        </p>
                                      )}
                                    </div>
                                  </div>
                                  <div className="bg-black/35 border border-emerald-500/30 rounded-xl px-3.5 py-2 text-left sm:text-right shrink-0">
                                    <span className="text-[9px] font-black uppercase tracking-widest text-emerald-300/80 block">
                                      Est. Pickup Arrival
                                    </span>
                                    {eta.hasGps ? (
                                      eta.isArrived ? (
                                        <span className="text-xs font-black text-emerald-300">At Restaurant Now (~1 min)</span>
                                      ) : (
                                        <>
                                          <span className="text-sm font-black text-white block">
                                            ~{eta.durationMins} min{eta.durationMins === 1 ? '' : 's'}{' '}
                                            <span className="text-emerald-300 text-xs">({eta.arrivalTimeLabel})</span>
                                          </span>
                                          <span className="text-[10px] text-white/60 font-semibold">
                                            {eta.distanceKm.toFixed(1)} km away • {eta.isLiveRoad ? 'Live Road ETA' : 'Est. ETA'}
                                          </span>
                                        </>
                                      )
                                    ) : (
                                      <span className="text-[11px] font-bold text-white/70">Locating driver GPS...</span>
                                    )}
                                  </div>
                                </div>
                              );
                            }

                            if (!isPlatformModel) return null;

                            if (order.assignmentStatus === 'offered') {
                              void driverOfferTick;
                              const offerAllowedSecs = order.assignmentOfferDurationSeconds || (order.assignmentCandidateHqId ? 120 : 60);
                              const offerSecsLeft = order.assignmentOfferTime
                                ? Math.max(0, offerAllowedSecs - Math.floor((Date.now() - new Date(order.assignmentOfferTime).getTime()) / 1000))
                                : null;
                              const candEta = getDriverPickupEtaInfo(order.assignmentCandidateId, restLocForEta);
                              return (
                                <div className="mb-4 p-3.5 rounded-2xl border bg-amber-500/12 border-amber-500/40 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                                  <div className="flex items-start gap-3">
                                    <div className="w-9 h-9 rounded-xl bg-amber-500/25 text-amber-300 flex items-center justify-center shrink-0 mt-0.5">
                                      <Clock size={18} className="animate-spin" />
                                    </div>
                                    <div className="space-y-0.5">
                                      <div className="flex flex-wrap items-center gap-2">
                                        <span className="text-[11px] font-black uppercase tracking-wider text-amber-300">
                                          ⏳ Platform Driver Not Accepted Yet — Waiting Response
                                        </span>
                                        {offerSecsLeft !== null && (
                                          <span className="px-2 py-0.5 rounded-full bg-amber-500/25 border border-amber-400/40 text-amber-200 text-[10px] font-mono font-black">
                                            {offerSecsLeft}s left
                                          </span>
                                        )}
                                      </div>
                                      <p className="text-xs text-white/90 font-semibold">
                                        Offering to: <strong>{candEta.driverName || order.assignmentCandidateEmail || 'Nearest Platform Driver'}</strong>
                                      </p>
                                      <p className="text-[11px] text-amber-200/80">
                                        Pickup arrival ETA will lock in once the driver accepts this delivery request.
                                      </p>
                                    </div>
                                  </div>
                                  {candEta.hasGps && (
                                    <div className="bg-black/35 border border-amber-500/30 rounded-xl px-3.5 py-2 text-left sm:text-right shrink-0">
                                      <span className="text-[9px] font-black uppercase tracking-widest text-amber-300/80 block">
                                        Est. ETA If Accepted
                                      </span>
                                      <span className="text-sm font-black text-white block">
                                        ~{candEta.durationMins} min{candEta.durationMins === 1 ? '' : 's'}
                                      </span>
                                      <span className="text-[10px] text-white/60 font-semibold">
                                        {candEta.distanceKm.toFixed(1)} km away • {vehicleEmoji(candEta.vehicleType)}
                                      </span>
                                    </div>
                                  )}
                                </div>
                              );
                            }

                            if (order.assignmentStatus === 'no_drivers_available') {
                              return (
                                <div className="mb-4 p-3.5 rounded-2xl border bg-rose-500/12 border-rose-500/40 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                                  <div className="flex items-start gap-3">
                                    <div className="w-9 h-9 rounded-xl bg-rose-500/25 text-rose-300 flex items-center justify-center shrink-0 mt-0.5">
                                      <AlertCircle size={18} />
                                    </div>
                                    <div className="space-y-0.5">
                                      <span className="text-[11px] font-black uppercase tracking-wider text-rose-300 block">
                                        ⚠️ No Platform Driver Has Accepted Yet
                                      </span>
                                      <p className="text-xs text-white/80 font-medium">
                                        No nearby platform driver accepted the request yet. Hold or tap Retry to request drivers again.
                                      </p>
                                    </div>
                                  </div>
                                  <button
                                    type="button"
                                    onClick={() => findAndQueueDrivers(db, order, restaurant)}
                                    className="px-3.5 py-2 bg-rose-600 hover:bg-rose-500 text-white rounded-xl text-[10px] font-black uppercase tracking-wider shrink-0 cursor-pointer"
                                  >
                                    Retry Driver Request
                                  </button>
                                </div>
                              );
                            }

                            return null;
                          })()}

                          {/* Latest Client / Restaurant Order Message Preview */}
                          {order.lastOrderMessageText && (
                            <button
                              type="button"
                              onClick={() => {
                                setChatOrderId(order.id);
                                setOrderChatFeedback(null);
                              }}
                              className={cn(
                                "w-full text-left mb-4 p-3 rounded-2xl border transition-all flex items-center justify-between gap-3 cursor-pointer",
                                unreadCustomerReplies > 0
                                  ? "bg-indigo-500/20 border-indigo-400/60 hover:bg-indigo-500/25 shadow-md shadow-indigo-500/10"
                                  : "bg-white/[0.04] border-white/10 hover:border-indigo-400/40"
                              )}
                            >
                              <div className="flex items-start gap-2.5 min-w-0">
                                <MessageSquare size={16} className={unreadCustomerReplies > 0 ? "text-indigo-300 shrink-0 mt-0.5 animate-pulse" : "text-indigo-400 shrink-0 mt-0.5"} />
                                <div className="min-w-0">
                                  <div className="flex items-center gap-2 text-[10px] font-black uppercase tracking-wider">
                                    <span className={order.lastOrderMessageSender === 'customer' ? "text-amber-300" : "text-indigo-300"}>
                                      {order.lastOrderMessageSender === 'customer' ? `💬 Client Reply (${order.customerName || 'Customer'})` : '💬 Sent to Client'}
                                    </span>
                                    {unreadCustomerReplies > 0 && (
                                      <span className="px-2 py-0.5 rounded-full bg-indigo-500 text-white text-[9px] font-black">
                                        {unreadCustomerReplies} NEW
                                      </span>
                                    )}
                                  </div>
                                  <p className="text-xs text-white/85 font-medium truncate mt-0.5">
                                    "{order.lastOrderMessageText}"
                                  </p>
                                </div>
                              </div>
                              <span className="text-[10px] font-black uppercase tracking-wider text-indigo-300 shrink-0">
                                Open Chat →
                              </span>
                            </button>
                          )}
                          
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

                          <div className="space-y-2.5 mb-6">
                            {order.items.map((item, idx) => (
                              <div key={idx} className="bg-white/[0.03] border border-white/10 rounded-xl p-3 space-y-1.5">
                                <div className="flex justify-between items-start gap-3 text-sm">
                                  <span className="font-bold text-white/95">
                                    {item.quantity}x {item.name}
                                  </span>
                                  <span className="text-white/70 font-mono font-semibold shrink-0">{formatCurrency(item.price * item.quantity)}</span>
                                </div>
                                {item.optionsText && (
                                  <div className="pl-2.5 border-l-2 border-blue-400/50 text-xs text-blue-200 font-medium">
                                    <span className="text-[10px] font-black uppercase tracking-wider text-blue-300 mr-1.5">Options:</span>
                                    {item.optionsText}
                                  </div>
                                )}
                                {Array.isArray(item.selectedAddOns) && item.selectedAddOns.length > 0 && (
                                  <div className="pl-2.5 border-l-2 border-amber-400/60 flex flex-wrap items-center gap-1.5 pt-0.5">
                                    <span className="text-[10px] font-black uppercase tracking-wider text-amber-300">Add-ons:</span>
                                    {item.selectedAddOns.map((addOn, aIdx) => (
                                      <span
                                        key={aIdx}
                                        className="px-2 py-0.5 rounded-md bg-amber-500/15 border border-amber-500/30 text-[11px] font-bold text-amber-200"
                                      >
                                        {addOn}
                                      </span>
                                    ))}
                                  </div>
                                )}
                                {Array.isArray(item.selectedExtras) && item.selectedExtras.length > 0 && (
                                  <div className="pl-2.5 border-l-2 border-emerald-400/60 flex flex-wrap items-center gap-1.5 pt-0.5">
                                    <span className="text-[10px] font-black uppercase tracking-wider text-emerald-300">Extras:</span>
                                    {item.selectedExtras.map((extra, eIdx) => {
                                      const qty = extra.quantity && extra.quantity > 1 ? `${extra.quantity}x ` : '';
                                      const lineExtraPrice = typeof extra.price === 'number' && extra.price > 0
                                        ? ` (+${formatCurrency(extra.price * (extra.quantity || 1))})`
                                        : '';
                                      return (
                                        <span
                                          key={eIdx}
                                          className="px-2 py-0.5 rounded-md bg-emerald-500/15 border border-emerald-500/30 text-[11px] font-bold text-emerald-200"
                                        >
                                          {qty}{extra.name}{lineExtraPrice}
                                        </span>
                                      );
                                    })}
                                  </div>
                                )}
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
                                <span>{formatCurrency(order.serviceFee !== undefined ? order.serviceFee : calculateOrderServiceFee(Number(order.totalAmount || 0)))}</span>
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

                            {/* Cash on Delivery / Cash on Pick Up Panel for Restaurant */}
                            {(order.paymentMethod === 'cod' || order.isCod) && (
                              <div className="mt-4 bg-emerald-500/10 border border-emerald-500/30 p-4 rounded-2xl space-y-3">
                                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-emerald-500/20 pb-2">
                                  <div className="flex items-center gap-2">
                                    <Banknote className="text-emerald-400" size={18} />
                                    <span className="text-xs font-black uppercase text-emerald-300 tracking-wider">
                                      {(order.isCollection || order.orderType === 'collection')
                                        ? `Cash on Pick Up Order — Collect R${order.totalAmount.toFixed(2)} at Counter`
                                        : `Cash on Delivery Order — Collect R${order.totalAmount.toFixed(2)}`}
                                    </span>
                                  </div>
                                  {!(order.isCollection || order.orderType === 'collection') && (
                                    <span className={cn(
                                      "text-[10px] font-black uppercase px-2.5 py-0.5 rounded-full border",
                                      order.cashHandedOver 
                                        ? "bg-emerald-500/20 border-emerald-500/40 text-emerald-300"
                                        : "bg-amber-500/20 border-amber-500/40 text-amber-300 animate-pulse"
                                    )}>
                                      {order.cashHandedOver ? '✓ Cash Handed Over' : '⏳ Awaiting Cash Handover'}
                                    </span>
                                  )}
                                </div>

                                {!(order.isCollection || order.orderType === 'collection') && (
                                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                                    {/* Driver Contact Info */}
                                    <div className="bg-black/30 p-3 rounded-xl border border-white/5 space-y-1">
                                      <span className="text-[9px] font-black uppercase text-white/40 tracking-widest block">Assigned Driver Contact</span>
                                      {order.driverName ? (
                                        <div>
                                          <div className="font-bold text-white flex items-center gap-1.5">
                                            <Truck size={13} className="text-primary" /> {order.driverName}
                                          </div>
                                          {order.driverPhone && (
                                            <div className="text-white/70 mt-0.5">📞 <a href={`tel:${order.driverPhone}`} className="hover:underline text-primary">{order.driverPhone}</a></div>
                                          )}
                                          {order.driverEmail && (
                                            <div className="text-white/50 text-[10px]">{order.driverEmail}</div>
                                          )}
                                        </div>
                                      ) : (
                                        <p className="text-white/40 italic">Driver not assigned yet.</p>
                                      )}
                                    </div>

                                    {/* 4-Digit Handover PIN to give to Driver */}
                                    <div className="bg-black/30 p-3 rounded-xl border border-white/5 space-y-1 flex flex-col justify-center">
                                      <span className="text-[9px] font-black uppercase text-white/40 tracking-widest block">4-Digit Cash Handover PIN</span>
                                      <div className="flex items-center gap-2">
                                        <span className="font-mono text-xl font-black text-amber-300 tracking-widest bg-amber-500/20 border border-amber-500/30 px-3 py-1 rounded-lg">
                                          {order.codHandoverPin || 'Generating...'}
                                        </span>
                                        <span className="text-[10px] text-white/50 leading-tight">
                                          Give this 4-digit PIN to the driver when receiving cash.
                                        </span>
                                      </div>
                                    </div>
                                  </div>
                                )}
                              </div>
                            )}
                            {(() => {
                              const productSubtotal = order.items.reduce((sum, item) => sum + (item.price * item.quantity), 0);
                              const hasTrackedOriginal = order.items.length > 0 && order.items.every(item => typeof item.originalPrice === 'number' && item.originalPrice > 0);
                              const originalSubtotal = hasTrackedOriginal
                                ? order.items.reduce((sum, item) => sum + ((item.originalPrice || 0) * item.quantity), 0)
                                : 0;
                              const baseRate = getEffectiveCommissionPercentage(restaurant);
                              const commRate = order.appliedCommissionPercentage !== undefined ? order.appliedCommissionPercentage : baseRate;
                              const commFraction = commRate / 100;
                              const isOnline = order.paymentMethod === 'online';
                              const feeSplit = isOnline ? calculateOrderPaystackFeeSplit(order) : null;
                              const totalPaystack = feeSplit ? feeSplit.totalFee : 0;
                              const platformPaystackShare = feeSplit ? feeSplit.platformShare : 0;
                              const paystackShare = feeSplit ? feeSplit.restaurantShare : 0;
                              const platformFeePctLabel = feeSplit ? Math.round(feeSplit.platformRatio * 100) : 100;
                              const restaurantFeePctLabel = feeSplit ? Math.round(feeSplit.restaurantRatio * 100) : 0;
                              const hasBatchDiscount = order.appliedCommissionPercentage !== undefined && order.appliedCommissionPercentage < baseRate;
                              const serviceRenderedShare = hasTrackedOriginal
                                ? (hasBatchDiscount
                                    ? Math.round(originalSubtotal * commFraction * 100) / 100
                                    : Math.round(Math.max(0, productSubtotal - originalSubtotal) * 100) / 100)
                                : productSubtotal * commFraction;
                              const restaurantShare = hasTrackedOriginal
                                ? (hasBatchDiscount
                                    ? Math.round(((productSubtotal - serviceRenderedShare) - paystackShare) * 100) / 100
                                    : Math.round((originalSubtotal - paystackShare) * 100) / 100)
                                : (productSubtotal * (1 - commFraction)) - paystackShare;
                              const inHouseDeliveryGross = order.deliveryFee > 0 && order.driverType === 'in_house' ? Number(order.deliveryFee) : 0;
                              const inHouseDeliveryPlatformCut = calculateInHousePlatformDeliveryFee(inHouseDeliveryGross);
                              const inHouseDeliveryNet = calculateNetInHouseDeliveryPayout(inHouseDeliveryGross);
                              const totalRestaurantEarnings = Math.round((restaurantShare + inHouseDeliveryNet) * 100) / 100;
                              return (
                                <div className="mt-4 bg-white/[0.02] border border-white/5 p-4 rounded-2xl space-y-2">
                                  <div className="text-[9px] font-black uppercase text-white/40 tracking-widest border-b border-white/5 pb-2 flex justify-between">
                                    <span>Revenue Allocation Breakdown</span>
                                    {order.batchId && (
                                      <span className="text-primary text-[8px] font-black">BATCHED RUN</span>
                                    )}
                                  </div>
                                  <div className="flex justify-between items-center text-xs">
                                    <span className="text-white/50">Food/Product Subtotal</span>
                                    <span className="text-white font-bold">{formatCurrency(productSubtotal)}</span>
                                  </div>
                                  {hasTrackedOriginal && (
                                    <div className="flex justify-between items-center text-xs">
                                      <span className="text-white/50">Original Menu Amount</span>
                                      <span className="text-white/80 font-bold">{formatCurrency(originalSubtotal)}</span>
                                    </div>
                                  )}
                                  <div className="flex justify-between items-center text-xs text-amber-500">
                                    <span>Platform Commission ({commRate.toFixed(1)}% added on top{hasTrackedOriginal ? ' • 10% Extras' : ''})</span>
                                    <span className="font-bold">-{formatCurrency(serviceRenderedShare)}</span>
                                  </div>
                                  {inHouseDeliveryGross > 0 && (
                                    <>
                                      <div className="flex justify-between items-center text-xs text-blue-300">
                                        <span>In-House Delivery Fee</span>
                                        <span className="font-bold">+{formatCurrency(inHouseDeliveryGross)}</span>
                                      </div>
                                      {inHouseDeliveryPlatformCut > 0 && (
                                        <div className="flex justify-between items-center text-xs text-amber-400">
                                          <span>Platform Delivery Cut (5% on fees &gt; R10)</span>
                                          <span className="font-bold">-{formatCurrency(inHouseDeliveryPlatformCut)}</span>
                                        </div>
                                      )}
                                    </>
                                  )}
                                  {isOnline && (
                                    <>
                                      <div className="flex justify-between items-center text-xs text-amber-500">
                                        <span>Total Paystack Fee:</span>
                                        <span className="font-bold">{formatCurrency(totalPaystack)}</span>
                                      </div>
                                      <div className="flex justify-between items-center text-xs text-white/60">
                                        <span>Platform Share of Fee ({platformFeePctLabel}%):</span>
                                        <span className="font-bold">{formatCurrency(platformPaystackShare)}</span>
                                      </div>
                                      <div className={cn("flex justify-between items-center text-xs", paystackShare > 0 ? "text-red-400" : "text-emerald-400")}>
                                        <span>Your Share of Fee ({restaurantFeePctLabel}%):</span>
                                        <span className="font-bold">{paystackShare > 0 ? `-${formatCurrency(paystackShare)}` : 'R0.00 (Platform Absorbed)'}</span>
                                      </div>
                                    </>
                                  )}
                                  <div className="flex justify-between items-center text-xs text-emerald-400 border-t border-white/5 pt-2">
                                    <span className="font-bold">Restaurant Earnings</span>
                                    <span className="font-extrabold">{formatCurrency(totalRestaurantEarnings)}</span>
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

                        <div className="flex flex-col gap-2.5 w-full md:w-[240px] lg:w-[260px] shrink-0 pt-4 md:pt-0 border-t border-white/10 md:border-t-0">
                          {(() => {
                            const isSendingPush = pickupPushSendingIds.includes(order.id);
                            const pushNotice = pickupPushFeedback[order.id];

                            return (
                              <>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setChatOrderId(order.id);
                                    setOrderChatFeedback(null);
                                  }}
                                  className={cn(
                                    "w-full px-4 py-3 rounded-2xl text-xs font-black uppercase tracking-widest transition-all flex items-center justify-center gap-2 cursor-pointer border",
                                    unreadCustomerReplies > 0
                                      ? "bg-indigo-600 hover:bg-indigo-500 text-white border-indigo-400 shadow-lg shadow-indigo-900/40 animate-pulse"
                                      : "bg-indigo-500/15 hover:bg-indigo-500/25 text-indigo-200 border-indigo-400/35"
                                  )}
                                >
                                  <MessageSquare size={14} className="shrink-0" />
                                  <span>
                                    {unreadCustomerReplies > 0
                                      ? `Client Reply (${unreadCustomerReplies})`
                                      : order.hasRestaurantMessage
                                      ? 'Order Chat'
                                      : 'Message Client'}
                                  </span>
                                </button>
                                {(order.status === 'pending' || order.status === 'paid') && (
                                  <div className="flex flex-col gap-2.5 w-full">
                                    <button 
                                      type="button"
                                      onClick={() => openPrepTimeModal(order)}
                                      className="w-full min-h-[44px] px-4 py-3 bg-primary text-white rounded-2xl text-xs font-black uppercase tracking-widest hover:opacity-95 transition-all shadow-lg shadow-primary/20 cursor-pointer flex items-center justify-center whitespace-nowrap"
                                    >
                                      Accept &amp; Prepare
                                    </button>
                                    {isPickupOrderCard ? (
                                      <button 
                                        onClick={() => handleMarkReadyForPickup(order)}
                                        disabled={isSendingPush}
                                        className="w-full px-4 py-3 bg-emerald-600 text-white rounded-2xl text-xs font-black uppercase tracking-widest hover:bg-emerald-500 transition-all shadow-lg shadow-emerald-900/20 flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
                                      >
                                        {isSendingPush ? <Loader2 size={14} className="animate-spin shrink-0" /> : <Bell size={14} className="shrink-0" />}
                                        <span>Ready for Pick Up</span>
                                      </button>
                                    ) : (
                                      <button 
                                        onClick={() => updateOrderStatus(order.id, 'ready_for_collection')}
                                        className="w-full px-4 py-3 bg-green-600 text-white rounded-2xl text-xs font-black uppercase tracking-widest hover:opacity-95 transition-all shadow-lg shadow-green-900/20 flex items-center justify-center gap-2 cursor-pointer"
                                      >
                                        <CheckCircle size={14} className="shrink-0" />
                                        <span>Ready for Collection</span>
                                      </button>
                                    )}
                                    {order.status === 'pending' && (
                                      <button 
                                        onClick={() => updateOrderStatus(order.id, 'paid')}
                                        className="w-full px-4 py-3 bg-white/5 border border-white/10 text-white rounded-2xl text-xs font-bold hover:bg-white/10 transition-colors cursor-pointer flex items-center justify-center"
                                      >
                                        Mark as Paid
                                      </button>
                                    )}
                                  </div>
                                )}

                                {order.status === 'preparing' && (
                                  isPickupOrderCard ? (
                                    <button 
                                      onClick={() => handleMarkReadyForPickup(order)}
                                      disabled={isSendingPush}
                                      className="w-full px-4 py-3 bg-emerald-600 text-white rounded-2xl text-xs font-black uppercase tracking-widest hover:bg-emerald-500 transition-all shadow-lg shadow-emerald-900/20 flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
                                    >
                                      {isSendingPush ? <Loader2 size={14} className="animate-spin shrink-0" /> : <Bell size={14} className="shrink-0" />}
                                      <span>Ready for Pick Up</span>
                                    </button>
                                  ) : (
                                    <button 
                                      onClick={() => updateOrderStatus(order.id, 'ready_for_collection')}
                                      className="w-full px-4 py-3 bg-green-600 text-white rounded-2xl text-xs font-black uppercase tracking-widest hover:opacity-95 transition-all shadow-lg shadow-green-900/20 flex items-center justify-center gap-2 cursor-pointer"
                                    >
                                      <CheckCircle size={14} className="shrink-0" />
                                      <span>Ready for Collection</span>
                                    </button>
                                  )
                                )}

                                {(order.status === 'ready_for_pickup' || (isPickupOrderCard && order.status === 'ready_for_collection')) && (
                                  <div className="p-4 bg-emerald-500/15 border border-emerald-500/30 rounded-2xl text-center space-y-2.5">
                                    <p className="text-[10px] font-black text-emerald-300 uppercase tracking-widest flex items-center justify-center gap-1.5">
                                      <ShoppingBag size={13} /> Ready for Pick Up
                                    </p>
                                    <p className="text-[10px] text-white/65 leading-tight">
                                      {order.pickupReadyNotified
                                        ? `Customer notified (${order.pickupReadyNotificationCount || 1}x). Waiting for counter pickup.`
                                        : 'Order ready at counter. Notify customer to collect.'}
                                    </p>
                                    <button
                                      type="button"
                                      onClick={() => handleMarkReadyForPickup(order, true)}
                                      disabled={isSendingPush}
                                      className="w-full py-2 px-3 bg-amber-500 hover:bg-amber-400 text-stone-950 rounded-xl text-[10px] font-black uppercase tracking-wider transition-all flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
                                    >
                                      {isSendingPush ? <Loader2 size={12} className="animate-spin" /> : <Bell size={12} />}
                                      {order.pickupReadyNotified ? 'Resend Push Notification' : 'Notify Customer'}
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => updateOrderStatus(order.id, 'delivered')}
                                      className="w-full py-2 px-3 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl text-[10px] font-black uppercase tracking-wider transition-all flex items-center justify-center gap-1.5 cursor-pointer"
                                    >
                                      <CheckCircle size={12} />
                                      Mark as Picked Up
                                    </button>
                                  </div>
                                )}

                                {!isPickupOrderCard && (order.status === 'preparing' || order.status === 'ready_for_collection') && (() => {
                                  const assignedDriver = order.driverId 
                                    ? driverLocations.find(d => d.id === order.driverId || d.driverId === order.driverId)
                                    : null;
                                  const candidateDriver = order.assignmentCandidateId
                                    ? driverLocations.find(d => d.id === order.assignmentCandidateId || d.driverId === order.assignmentCandidateId)
                                    : null;
                                  const restLoc = order.pickupLocation || { lat: restaurant?.lat || order.location?.lat || 0, lng: restaurant?.lng || order.location?.lng || 0 };
                                  const deliveryDistKm = getEffectiveDeliveryDistanceKm(order, restLoc);
                                  const isShortOrder = deliveryDistKm <= 3;

                                  const vehicleLabel = (v: NormalizedVehicleType) => {
                                    if (v === 'bicycle') return '🚲 Bicycle';
                                    if (v === 'scooter') return '🛵 Scooter';
                                    if (v === 'car') return '🚗 Car';
                                    return '🏍️ Motorcycle';
                                  };

                                  const isEmergencyCarsOnly = Boolean(restaurant?.weatherEmergencyCarsOnly);
                                  const hasInHouse = hasInHouseDriverProgram(restaurant);
                                  const onlyInHouseBicycles = hasOnlyInHouseBicycleDrivers(restaurant, driverLocations);
                                  const routeToPlatformDrivers = !hasInHouse || (!isShortOrder && onlyInHouseBicycles);
                                  const excludeBicycles = isEmergencyCarsOnly || !isShortOrder;
                                  const visibleDriversForPicker = availableDriversOverview.filter((d) => {
                                    if (isEmergencyCarsOnly && d.vehicleType !== 'car') return false;
                                    if (excludeBicycles && d.vehicleType === 'bicycle') return false;
                                    if (routeToPlatformDrivers && (d.isInHouse || !d.isOnline)) return false;
                                    return true;
                                  });
                                  const bicycleDrivers = visibleDriversForPicker.filter(d => d.vehicleType === 'bicycle');
                                  const motoScooterDrivers = visibleDriversForPicker.filter(d => d.vehicleType === 'scooter' || d.vehicleType === 'motorbike');
                                  const carDrivers = visibleDriversForPicker.filter(d => d.vehicleType === 'car');
                                  const assignMsg = manualAssignFeedback[order.id];

                                  if (order.driverId) {
                                    const assignedVehicle = order.driverVehicleType ? normalizeVehicleType(order.driverVehicleType) : null;
                                    const isPlatformCourier = order.driverType !== 'in_house';
                                    const pickupEta = getDriverPickupEtaInfo(order.driverId, restLoc, order.driverVehicleType);
                                    const courierPhone = order.driverPhone || pickupEta.driverPhone;
                                    return (
                                      <div className="p-4 bg-emerald-500/10 border border-emerald-500/25 rounded-2xl text-center space-y-2">
                                        <p className="text-[10px] font-black text-emerald-400 uppercase tracking-widest flex items-center justify-center gap-1">
                                          <CheckCircle size={12} /> {isPlatformCourier ? 'Platform Driver Accepted' : 'Assigned to Courier'}
                                        </p>
                                        <p className="text-xs font-bold text-white uppercase italic">
                                          {order.driverName || assignedDriver?.driverName || 'Courier Assigned'}
                                        </p>
                                        {assignedVehicle && (
                                          <span className="inline-block px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-300 text-[9px] font-black uppercase">
                                            {vehicleLabel(assignedVehicle)}
                                          </span>
                                        )}
                                        <div className="mt-1.5 pt-2 border-t border-emerald-500/20 space-y-0.5">
                                          <span className="text-[9px] font-black uppercase tracking-widest text-emerald-300/80 block">
                                            Est. Pickup Arrival
                                          </span>
                                          {pickupEta.hasGps ? (
                                            pickupEta.isArrived ? (
                                              <p className="text-xs font-black text-emerald-300">At Restaurant (~1 min)</p>
                                            ) : (
                                              <>
                                                <p className="text-xs font-black text-white">
                                                  ~{pickupEta.durationMins} min{pickupEta.durationMins === 1 ? '' : 's'} ({pickupEta.arrivalTimeLabel})
                                                </p>
                                                <p className="text-[10px] text-white/60 font-semibold">
                                                  {pickupEta.distanceKm.toFixed(1)} km away • {pickupEta.isLiveRoad ? 'Live Road ETA' : 'Est. ETA'}
                                                </p>
                                              </>
                                            )
                                          ) : (
                                            <p className="text-[10px] text-white/60">Waiting for live driver GPS...</p>
                                          )}
                                          {courierPhone && (
                                            <a href={`tel:${courierPhone}`} className="inline-flex items-center gap-1 text-[10px] font-bold text-emerald-300 hover:underline pt-1">
                                              <Phone size={10} /> {courierPhone}
                                            </a>
                                          )}
                                        </div>
                                      </div>
                                    );
                                  }

                                  const candidateEta = getDriverPickupEtaInfo(order.assignmentCandidateId, restLoc);
                                  const candidateAllowedSecs = order.assignmentOfferDurationSeconds || (order.assignmentCandidateHqId ? 120 : 60);
                                  const candidateSecondsLeft = order.assignmentOfferTime
                                    ? Math.max(0, candidateAllowedSecs - Math.floor((Date.now() - new Date(order.assignmentOfferTime).getTime()) / 1000))
                                    : null;

                                  return (
                                    <div className="p-3.5 bg-white/[0.03] border border-white/15 rounded-2xl space-y-2.5 text-left w-full md:max-w-xs">
                                      {/* Auto-Request Status Banner */}
                                      {(order.status === 'preparing' || order.status === 'ready_for_collection') && order.assignmentStatus === 'offered' && (
                                        <div className="p-2.5 bg-amber-500/15 border border-amber-500/30 rounded-xl text-center space-y-1">
                                          <p className="text-[10px] font-black text-amber-300 uppercase tracking-widest animate-pulse flex items-center justify-center gap-1">
                                            <Clock size={11} className="animate-spin" /> {routeToPlatformDrivers ? 'Not Accepted Yet • Waiting Driver' : 'Offering to Driver'}
                                          </p>
                                          <p className="text-[11px] font-bold text-white">
                                            Candidate: {candidateDriver?.driverName || (order.assignmentCandidateId ? driverProfileMap[order.assignmentCandidateId]?.firstName : '') || order.assignmentCandidateEmail || 'Scanning...'}
                                          </p>
                                          <div className="flex flex-wrap items-center justify-center gap-1.5 text-[10px] text-amber-200/90 font-semibold">
                                            {candidateSecondsLeft !== null && (
                                              <span className="px-1.5 py-0.5 rounded bg-amber-500/20 font-mono font-black">
                                                {candidateSecondsLeft}s
                                              </span>
                                            )}
                                            {candidateEta.hasGps && (
                                              <span>
                                                Est. ETA if accepted: ~{candidateEta.durationMins} min{candidateEta.durationMins === 1 ? '' : 's'} ({candidateEta.distanceKm.toFixed(1)} km)
                                              </span>
                                            )}
                                          </div>
                                        </div>
                                      )}

                                      {(order.status === 'preparing' || order.status === 'ready_for_collection') && order.assignmentStatus === 'no_drivers_available' && (
                                        <div className="p-2.5 bg-rose-500/15 border border-rose-500/30 rounded-xl text-center space-y-2">
                                          <p className="text-[10px] font-black text-rose-300 uppercase tracking-widest">
                                            No Platform Driver Accepted Yet
                                          </p>
                                          <p className="text-[10px] text-white/60 leading-tight">
                                            {isEmergencyCarsOnly
                                              ? 'Weather Mode: Only car drivers are eligible and none responded within 5km.'
                                              : !hasInHouse
                                              ? (isShortOrder
                                                  ? 'No online platform drivers responded within 5km.'
                                                  : 'No online motorized platform drivers (scooters, motorcycles, or cars) responded for this >3km route.')
                                              : routeToPlatformDrivers
                                              ? 'No in-house motorcycle/car for >3km: No online motorized platform drivers responded yet.'
                                              : isShortOrder
                                              ? 'No bicycles or motorized couriers responded within 5km.'
                                              : 'No scooters, motorcycles, or cars responded within 5km for >3km route.'}
                                          </p>
                                          <button
                                            type="button"
                                            onClick={() => findAndQueueDrivers(db, order, restaurant)}
                                            className="w-full py-1.5 bg-rose-600 text-white rounded-lg text-[9px] font-black uppercase tracking-widest hover:opacity-90 transition-all cursor-pointer"
                                          >
                                            Retry Auto-Request
                                          </button>
                                        </div>
                                      )}

                                      {isEmergencyCarsOnly && (
                                        <div className="px-2.5 py-1.5 rounded-xl bg-sky-500/15 border border-sky-400/35 text-sky-200 text-[9px] font-black uppercase tracking-wider flex items-center gap-1.5">
                                          <Car size={12} className="shrink-0" />
                                          <span>Weather Mode: Cars Only Dispatch</span>
                                        </div>
                                      )}

                                      {routeToPlatformDrivers && (
                                        <div className="px-2.5 py-1.5 rounded-xl bg-amber-500/15 border border-amber-400/35 text-amber-200 text-[9px] font-black uppercase tracking-wider flex items-center gap-1.5">
                                          <Truck size={12} className="shrink-0" />
                                          <span>
                                            {!hasInHouse
                                              ? 'Platform Driver Requested on Accept'
                                              : '>3km (No In-House Motor/Car) • Platform Driver'}
                                          </span>
                                        </div>
                                      )}

                                      {/* Fair Manual Driver Visibility Header */}
                                      <div className="space-y-1">
                                        <div className="flex items-center justify-between gap-2">
                                          <span className="text-[10px] font-black text-blue-300 uppercase tracking-wider flex items-center gap-1">
                                            <Bike size={12} /> {routeToPlatformDrivers ? 'Online Platform Drivers' : 'Available Drivers'} ({visibleDriversForPicker.length})
                                          </span>
                                          <span className={cn(
                                            "px-1.5 py-0.5 rounded text-[9px] font-black uppercase",
                                            isShortOrder
                                              ? "bg-emerald-500/20 text-emerald-300 border border-emerald-500/30"
                                              : "bg-amber-500/20 text-amber-300 border border-amber-500/30"
                                          )}>
                                            {deliveryDistKm.toFixed(1)} km
                                          </span>
                                        </div>
                                        <p className="text-[9px] text-white/50 leading-snug">
                                          {isEmergencyCarsOnly
                                            ? 'Only car drivers can be requested or assigned while Weather Cars-Only mode is active:'
                                            : !hasInHouse
                                            ? (isShortOrder
                                                ? '≤3km Platform fleet: Auto-requests closest platform driver as soon as you accept the order:'
                                                : '>3km Platform fleet: Auto-requests closest scooter, motorcycle, or car platform driver as soon as you accept:')
                                            : routeToPlatformDrivers
                                            ? '>3km (No in-house motorcycle/car): Auto-requests an online platform driver as soon as you accept:'
                                            : isShortOrder
                                            ? '≤3km: In-house & nearby drivers eligible. Assign manually or trigger on Ready for Collection:'
                                            : '>3km (In-house motorcycle/car available): Motorized in-house/local drivers eligible:'}
                                        </p>
                                      </div>

                                      {/* Vehicle Type Availability Pills */}
                                      <div className="flex flex-wrap gap-1 text-[9px] font-bold">
                                        {!isEmergencyCarsOnly && (
                                          <>
                                            {!excludeBicycles && (
                                              <span className="px-1.5 py-0.5 rounded bg-emerald-500/10 border border-emerald-500/25 text-emerald-300">
                                                🚲 {bicycleDrivers.length}
                                              </span>
                                            )}
                                            <span className="px-1.5 py-0.5 rounded bg-blue-500/10 border border-blue-500/25 text-blue-300">
                                              🛵/🏍️ {motoScooterDrivers.length}
                                            </span>
                                          </>
                                        )}
                                        <span className="px-1.5 py-0.5 rounded bg-purple-500/10 border border-purple-500/25 text-purple-300">
                                          🚗 {carDrivers.length}
                                        </span>
                                      </div>

                                      {/* Available Drivers List */}
                                      {visibleDriversForPicker.length === 0 ? (
                                        <div className="p-2.5 bg-black/30 border border-dashed border-white/10 rounded-xl text-[10px] text-white/45 text-center">
                                          {isEmergencyCarsOnly
                                            ? 'No car drivers online nearby or configured in-house yet.'
                                            : routeToPlatformDrivers
                                            ? 'No online motorized platform drivers nearby yet.'
                                            : 'No online drivers nearby or in-house drivers configured yet.'}
                                        </div>
                                      ) : (
                                        <div className="space-y-1.5 max-h-44 overflow-y-auto pr-0.5">
                                          {visibleDriversForPicker.map((drv) => (
                                            <div
                                              key={`${drv.driverId}-${drv.driverEmail || ''}`}
                                              className="flex items-center justify-between gap-2 p-2 rounded-xl bg-black/40 border border-white/10"
                                            >
                                              <div className="min-w-0">
                                                <div className="flex items-center gap-1.5 flex-wrap">
                                                  <span className="text-[11px] font-bold text-white truncate max-w-[115px]">
                                                    {drv.driverName}
                                                  </span>
                                                  {drv.isInHouse && (
                                                    <span className="px-1 py-0.2 bg-amber-500/20 text-amber-300 rounded text-[8px] font-black uppercase">
                                                      In-House
                                                    </span>
                                                  )}
                                                  {drv.isBusy && (
                                                    <span className="px-1 py-0.2 bg-rose-500/20 text-rose-300 rounded text-[8px] font-black uppercase">
                                                      Busy
                                                    </span>
                                                  )}
                                                </div>
                                                <div className="text-[9px] text-white/55 font-semibold flex items-center gap-1.5 mt-0.5">
                                                  <span>{vehicleLabel(drv.vehicleType)}</span>
                                                  <span>•</span>
                                                  <span>
                                                    {drv.distanceKm !== null
                                                      ? `${drv.distanceKm.toFixed(1)} km`
                                                      : drv.isOnline
                                                        ? 'Online'
                                                        : 'Standby'}
                                                  </span>
                                                </div>
                                              </div>
                                              <button
                                                type="button"
                                                disabled={manualAssigningOrderId === order.id}
                                                onClick={() => handleManualAssignDriver(order, drv)}
                                                className="px-2.5 py-1.5 bg-blue-600 hover:bg-blue-500 text-white rounded-lg text-[9px] font-black uppercase tracking-wider shrink-0 transition-all cursor-pointer disabled:opacity-50"
                                              >
                                                {manualAssigningOrderId === order.id ? '...' : 'Assign'}
                                              </button>
                                            </div>
                                          ))}
                                        </div>
                                      )}

                                      {assignMsg && (
                                        <div className={cn(
                                          "p-2 rounded-lg text-[10px] font-bold border text-center",
                                          assignMsg.type === 'success'
                                            ? "bg-emerald-500/15 border-emerald-500/30 text-emerald-300"
                                            : "bg-red-500/15 border-red-500/30 text-red-300"
                                        )}>
                                          {assignMsg.text}
                                        </div>
                                      )}

                                      {(order.status === 'ready_for_collection' || (order.status === 'preparing' && routeToPlatformDrivers)) &&
                                        order.assignmentStatus !== 'offered' &&
                                        order.assignmentStatus !== 'no_drivers_available' && (
                                        <button
                                          type="button"
                                          onClick={() => findAndQueueDrivers(db, order, restaurant)}
                                          className="w-full py-2 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl text-[10px] font-black uppercase tracking-wider transition-all flex items-center justify-center gap-1.5 cursor-pointer"
                                        >
                                          <Zap size={12} />
                                          Auto-Request Closest Driver
                                        </button>
                                      )}
                                    </div>
                                  );
                                })()}

                                {order.status === 'out_for_delivery' && (
                                  <div className="text-center p-3 bg-blue-500/10 border border-blue-500/25 rounded-2xl">
                                    <p className="text-[10px] font-black text-blue-400 uppercase tracking-widest font-bold">En Route</p>
                                  </div>
                                )}

                                {pushNotice && (
                                  <div className={cn(
                                    "p-2.5 rounded-xl text-[10px] font-bold border text-center leading-snug",
                                    pushNotice.type === 'success'
                                      ? "bg-emerald-500/10 border-emerald-500/25 text-emerald-300"
                                      : "bg-red-500/10 border-red-500/25 text-red-300"
                                  )}>
                                    {pushNotice.text}
                                  </div>
                                )}

                                {order.status !== 'cancelled' && order.status !== 'delivered' && (
                                  <button 
                                    onClick={() => updateOrderStatus(order.id, 'cancelled')}
                                    className="w-full px-4 py-3 bg-[#111] border border-white/10 text-white/60 rounded-2xl text-xs font-bold hover:text-white transition-colors cursor-pointer flex items-center justify-center"
                                  >
                                    Cancel
                                  </button>
                                )}
                              </>
                            );
                          })()}
                        </div>
                      </div>
                    </div>
                  );
                  })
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
                  <p className="text-xs text-white/40 mt-1">Create separate cuisine menu pages (e.g. Kota, Burgers, Fries, Sides), dishes, add-ons and extras.</p>
                </div>
                {!restaurant?.franchiseId && (
                  <div className="flex flex-wrap items-center gap-2">
                    <button 
                      onClick={() => {
                        setEditingMenu(null);
                        setIsAddingMenu(true);
                      }}
                      className="flex items-center gap-1.5 px-4 py-2.5 bg-indigo-600 hover:bg-indigo-500 text-white rounded-2xl text-xs font-black uppercase tracking-wider transition-all shadow-lg cursor-pointer"
                    >
                      <BookOpen size={14} />
                      + New Menu Page
                    </button>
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
                      onClick={() => {
                        setEditingPopUpExtra(null);
                        setIsAddingPopUpExtra(true);
                      }}
                      className="flex items-center gap-1.5 px-4 py-2.5 bg-purple-600 hover:bg-purple-500 text-white rounded-2xl text-xs font-black uppercase tracking-wider transition-all shadow-lg cursor-pointer"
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
                        setIsAddingProduct(true);
                      }}
                      className="flex items-center gap-1.5 px-4 py-2.5 bg-primary hover:opacity-95 text-white rounded-2xl text-xs font-black uppercase tracking-wider transition-all shadow-lg cursor-pointer"
                    >
                      <Plus size={14} />
                      Add Item
                    </button>
                  </div>
                )}
              </div>

              {menuActionFeedback && (
                <div className={cn(
                  "p-3.5 rounded-2xl border text-xs font-bold flex items-center justify-between gap-3",
                  menuActionFeedback.type === 'success'
                    ? "bg-emerald-500/15 border-emerald-500/30 text-emerald-300"
                    : "bg-red-500/15 border-red-500/30 text-red-300"
                )}>
                  <div className="flex items-center gap-2">
                    {menuActionFeedback.type === 'success' ? <CheckCircle size={15} /> : <AlertCircle size={15} />}
                    <span>{menuActionFeedback.text}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setMenuActionFeedback(null)}
                    className="p-1 rounded-lg hover:bg-white/10 cursor-pointer"
                  >
                    <X size={14} />
                  </button>
                </div>
              )}

              {/* Menu Pages Section */}
              <div className="bg-white/5 border border-indigo-500/25 rounded-3xl p-5 space-y-4">
                <div className="flex flex-wrap justify-between items-center gap-3">
                  <div>
                    <div className="flex items-center gap-2 text-indigo-300 font-extrabold text-xs uppercase tracking-wider">
                      <BookOpen size={15} />
                      Customer Menu Pages ({activeMenus.length})
                    </div>
                    <p className="text-[11px] text-white/45 mt-1">
                      When menu pages are added, customers first choose which menu page to open (e.g., Kota, Burgers, Fries, Sides) before browsing its dishes.
                    </p>
                  </div>
                  {!restaurant?.franchiseId && (
                    <button
                      onClick={() => {
                        setEditingMenu(null);
                        setIsAddingMenu(true);
                      }}
                      className="px-3.5 py-2 bg-indigo-500/20 hover:bg-indigo-500/30 border border-indigo-400/30 text-indigo-200 rounded-xl text-[11px] font-black uppercase tracking-wider flex items-center gap-1.5 transition-all cursor-pointer"
                    >
                      <Plus size={13} />
                      Create Menu Page
                    </button>
                  )}
                </div>

                {activeMenus.length === 0 ? (
                  <div className="p-4 bg-black/30 border border-dashed border-white/10 rounded-2xl text-xs text-white/45 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <span>No separate menu pages created yet. All dishes currently appear on a single page for customers.</span>
                    {!restaurant?.franchiseId && (
                      <button
                        onClick={() => {
                          setEditingMenu(null);
                          setIsAddingMenu(true);
                        }}
                        className="text-indigo-300 hover:text-indigo-200 font-black uppercase tracking-wider text-[10px] shrink-0 cursor-pointer"
                      >
                        + Create Your First Menu Page (e.g. Kota, Burgers)
                      </button>
                    )}
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                    {activeMenus.map(menu => {
                      const itemCount = products.filter(p => p.menuId === menu.id).length;
                      const isSelected = selectedMenuFilter === menu.id;
                      return (
                        <div
                          key={menu.id}
                          onClick={() => setSelectedMenuFilter(isSelected ? 'all' : menu.id)}
                          className={cn(
                            "p-4 rounded-2xl border transition-all cursor-pointer flex flex-col justify-between gap-3",
                            isSelected
                              ? "bg-indigo-500/20 border-indigo-400 shadow-lg shadow-indigo-500/10"
                              : "bg-black/30 border-white/10 hover:border-white/25"
                          )}
                        >
                          <div className="flex items-start justify-between gap-3">
                            <div className="flex items-center gap-3 min-w-0">
                              <div className="w-11 h-11 rounded-xl bg-white/10 border border-white/10 overflow-hidden flex items-center justify-center text-xl shrink-0">
                                {menu.imageUrl ? (
                                  <img src={menu.imageUrl} alt={menu.name} className="w-full h-full object-cover" referrerPolicy="no-referrer" />
                                ) : (
                                  <span>{menu.emoji || '🍽️'}</span>
                                )}
                              </div>
                              <div className="min-w-0">
                                <h4 className="font-black text-white text-sm truncate">{menu.name}</h4>
                                <span className="text-[10px] font-bold text-indigo-300 font-mono">
                                  {itemCount} {itemCount === 1 ? 'dish' : 'dishes'}
                                </span>
                              </div>
                            </div>
                            {!restaurant?.franchiseId && (
                              <div className="flex items-center gap-1 shrink-0" onClick={e => e.stopPropagation()}>
                                <button
                                  onClick={() => setEditingMenu(menu)}
                                  className="p-1.5 bg-white/10 hover:bg-white/20 text-white rounded-lg transition-colors cursor-pointer"
                                  title="Edit menu page"
                                >
                                  <Edit2 size={12} />
                                </button>
                                <button
                                  onClick={() => handleDeleteMenu(menu.id)}
                                  className="p-1.5 bg-red-600/80 hover:bg-red-600 text-white rounded-lg transition-colors cursor-pointer"
                                  title="Delete menu page"
                                >
                                  <Trash2 size={12} />
                                </button>
                              </div>
                            )}
                          </div>
                          {menu.description && (
                            <p className="text-[11px] text-white/50 line-clamp-2">{menu.description}</p>
                          )}
                          {(() => {
                            const avail = getMenuPageAvailability(menu);
                            if (!avail.hasSchedule) return null;
                            return (
                              <div className={cn(
                                "flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl border text-[10px] font-bold",
                                avail.isAvailable
                                  ? "bg-emerald-500/10 border-emerald-500/25 text-emerald-300"
                                  : "bg-amber-500/10 border-amber-500/25 text-amber-300"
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
                          <div className="flex items-center justify-between pt-2 border-t border-white/10">
                            <span className="text-[10px] font-bold uppercase tracking-wider text-white/50">
                              {isSelected ? 'Filtering Items' : 'Click to filter'}
                            </span>
                            {!restaurant?.franchiseId && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setDefaultProductMenuId(menu.id);
                                  setEditingProduct(null);
                                  setIsAddingProduct(true);
                                }}
                                className="text-[10px] font-black uppercase tracking-wider text-indigo-300 hover:text-white flex items-center gap-1 cursor-pointer"
                              >
                                <Plus size={11} />
                                Add Dish Here
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Configured Add-Ons, Extras & Pop-Up Extras Summary Cards */}
              {(addOnGroups.length > 0 || extraGroups.length > 0 || popUpExtras.length > 0) && (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 mb-6">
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
                              <div className="flex-1 pr-2">
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  <span className="font-bold text-white">{group.title}</span>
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
                                      <span key={i.id} className="inline-flex items-center gap-1 bg-white/5 border border-white/10 px-2 py-0.5 rounded-lg text-[10px]">
                                        <span className="text-white/90">{i.name}</span>
                                        <span className="text-amber-400 font-mono font-bold">({formatCurrency(pricing.customerPrice)})</span>
                                        {pricing.originalPrice > 0 && (
                                          <span className="text-[9px] text-white/45 font-mono">
                                            [Base {formatCurrency(pricing.originalPrice)} + {pricing.commissionPercentage}%]
                                          </span>
                                        )}
                                        {(i.isAdultOnly || group.isAdultOnly) && (
                                          <span className="bg-red-500/20 text-red-400 border border-red-500/40 px-1 py-0.2 rounded text-[8px] font-black uppercase">
                                            +18
                                          </span>
                                        )}
                                      </span>
                                    );
                                  })}
                                </div>
                                <div className="text-[9px] text-white/40 mt-1">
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

                  {/* Pop-Up Extras */}
                  <div className="bg-white/5 border border-purple-500/20 rounded-3xl p-5 space-y-3">
                    <div className="flex justify-between items-center">
                      <div className="flex items-center gap-2 text-purple-300 font-extrabold text-xs uppercase tracking-wider">
                        <Zap size={14} />
                        Pop-Up Extras (Prompt on Add)
                      </div>
                      <span className="text-[10px] font-bold text-white/40 font-mono">{popUpExtras.length} Active</span>
                    </div>

                    {popUpExtras.length === 0 ? (
                      <p className="text-xs text-white/40 italic">No pop-up extras configured yet. Click "+ Pop Up Extras" above to create one.</p>
                    ) : (
                      <div className="space-y-2 max-h-48 overflow-y-auto pr-1">
                        {popUpExtras.map(popUp => {
                          const attachedCount = popUp.appliesToProductIds?.length || 0;
                          return (
                            <div key={popUp.id} className="p-3 bg-white/5 border border-white/10 rounded-2xl flex justify-between items-center text-xs gap-2">
                              <div className="flex items-center gap-2.5 min-w-0 flex-1">
                                <div className="w-10 h-10 rounded-xl bg-white/10 border border-white/10 overflow-hidden flex items-center justify-center shrink-0">
                                  {popUp.imageUrl ? (
                                    <img src={popUp.imageUrl} alt={popUp.productName} className="w-full h-full object-cover" referrerPolicy="no-referrer" />
                                  ) : (
                                    <Zap size={15} className="text-purple-400" />
                                  )}
                                </div>
                                <div className="min-w-0">
                                  <div className="flex items-center gap-1.5 flex-wrap">
                                    <span className="font-bold text-white truncate">{popUp.productName}</span>
                                    {(() => {
                                      const pricing = getExtraPricingWithTenPercentFee(popUp);
                                      return (
                                        <>
                                          <span className="text-purple-300 font-mono font-bold">({formatCurrency(pricing.customerPrice)})</span>
                                          {pricing.originalPrice > 0 && (
                                            <span className="text-[9px] text-white/45 font-mono">
                                              Base {formatCurrency(pricing.originalPrice)} + {pricing.commissionPercentage}%
                                            </span>
                                          )}
                                        </>
                                      );
                                    })()}
                                    {popUp.isAdultOnly && (
                                      <span className="bg-red-500/20 text-red-400 border border-red-500/40 px-1 py-0.2 rounded text-[8px] font-black uppercase">
                                        +18
                                      </span>
                                    )}
                                  </div>
                                  <div className="text-[9px] text-white/45 mt-0.5 truncate">
                                    {attachedCount === 0
                                      ? 'Prompts on All Menu Items'
                                      : `Prompts on ${attachedCount} menu item${attachedCount === 1 ? '' : 's'}`}
                                  </div>
                                </div>
                              </div>
                              {!restaurant?.franchiseId && (
                                <div className="flex items-center gap-1.5 shrink-0">
                                  <button
                                    onClick={() => setEditingPopUpExtra(popUp)}
                                    className="p-1.5 bg-white/10 hover:bg-white/20 text-white rounded-lg transition-colors cursor-pointer"
                                  >
                                    <Edit2 size={12} />
                                  </button>
                                  <button
                                    onClick={() => handleDeletePopUpExtra(popUp.id)}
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

              {activeMenus.length > 0 && (
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    onClick={() => setSelectedMenuFilter('all')}
                    className={cn(
                      "px-3.5 py-2 rounded-xl text-xs font-black uppercase tracking-wider border transition-all cursor-pointer",
                      selectedMenuFilter === 'all'
                        ? "bg-primary text-white border-primary shadow-md"
                        : "bg-white/5 text-white/60 border-white/10 hover:text-white"
                    )}
                  >
                    All Items ({products.length})
                  </button>
                  {activeMenus.map(m => {
                    const count = products.filter(p => p.menuId === m.id).length;
                    return (
                      <button
                        key={m.id}
                        onClick={() => setSelectedMenuFilter(m.id)}
                        className={cn(
                          "px-3.5 py-2 rounded-xl text-xs font-black uppercase tracking-wider border transition-all cursor-pointer flex items-center gap-1.5",
                          selectedMenuFilter === m.id
                            ? "bg-indigo-600 text-white border-indigo-400 shadow-md"
                            : "bg-white/5 text-white/60 border-white/10 hover:text-white"
                        )}
                      >
                        <span>{m.emoji || '🍽️'}</span>
                        <span>{m.name}</span>
                        <span className="opacity-70 font-mono">({count})</span>
                      </button>
                    );
                  })}
                  {(() => {
                    const validIds = new Set(activeMenus.map(m => m.id));
                    const unassignedCount = products.filter(p => !p.menuId || !validIds.has(p.menuId)).length;
                    if (unassignedCount === 0) return null;
                    return (
                      <button
                        onClick={() => setSelectedMenuFilter('unassigned')}
                        className={cn(
                          "px-3.5 py-2 rounded-xl text-xs font-black uppercase tracking-wider border transition-all cursor-pointer",
                          selectedMenuFilter === 'unassigned'
                            ? "bg-amber-600 text-white border-amber-400 shadow-md"
                            : "bg-white/5 text-white/60 border-white/10 hover:text-white"
                        )}
                      >
                        Unassigned ({unassignedCount})
                      </button>
                    );
                  })()}
                </div>
              )}

              {(() => {
                const validMenuIds = new Set(activeMenus.map(m => m.id));
                const displayedProducts = products.filter(p => {
                  if (selectedMenuFilter === 'all') return true;
                  if (selectedMenuFilter === 'unassigned') return !p.menuId || !validMenuIds.has(p.menuId);
                  return p.menuId === selectedMenuFilter;
                });

                return (
                  <>
                    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                      {displayedProducts.map(product => {
                        const attachedAddOns = addOnGroups.filter(g => g.appliesToProductIds?.includes(product.id));
                        const attachedExtras = extraGroups.filter(g => g.appliesToProductIds?.includes(product.id));
                        const attachedPopUpExtras = popUpExtras.filter(p => (p.appliesToProductIds?.length || 0) === 0 || p.appliesToProductIds?.includes(product.id));
                        const assignedMenu = activeMenus.find(m => m.id === product.menuId);
                        const itemOutOfStock = isProductOutOfStock(product, restaurant);
                        const isTogglingStock = togglingStockProductId === product.id;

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
                              
                              {product.isAdultOnly && (
                                <div className="absolute top-2 left-2 px-2.5 py-1 bg-red-600 text-white font-black text-[10px] uppercase tracking-wider rounded-xl shadow-lg border border-red-400/40">
                                  +18 Only
                                </div>
                              )}
                              
                              {!restaurant?.franchiseId && (
                                <div className="absolute top-2 right-2 z-10 flex gap-2 opacity-100 md:opacity-0 md:group-hover:opacity-100 transition-opacity">
                                  <button 
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setEditingProduct(product);
                                    }}
                                    title="Edit menu item"
                                    className="p-2 bg-[#141414]/90 border border-white/20 text-white rounded-xl shadow-md hover:bg-[#222] cursor-pointer"
                                  >
                                    <Edit2 size={14} />
                                  </button>
                                  <button 
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      handleDeleteProduct(product);
                                    }}
                                    title="Delete menu item"
                                    className="p-2 bg-red-600/95 text-white rounded-xl shadow-md hover:bg-red-700 cursor-pointer"
                                  >
                                    <Trash2 size={14} />
                                  </button>
                                </div>
                              )}
                            </div>
                            <div className="p-6 flex-1 flex flex-col text-white">
                              <div className="flex justify-between items-start mb-2">
                                <div className="flex items-center gap-2">
                                  <h3 className="font-bold text-white text-lg">{product.name}</h3>
                                  {product.isAdultOnly && (
                                    <span className="px-1.5 py-0.5 bg-red-500/20 border border-red-500/40 text-red-400 font-black text-[10px] rounded uppercase">
                                      +18
                                    </span>
                                  )}
                                </div>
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
                                    <div className="text-right">
                                      <span className="font-black text-primary font-mono">{formatCurrency(product.price)}</span>
                                      {typeof product.originalPrice === 'number' && product.originalPrice > 0 && (
                                        <div className="text-[9px] text-white/45 font-mono">
                                          Base {formatCurrency(product.originalPrice)} + {product.appliedCommissionPercentage ?? currentCommissionRate}%
                                        </div>
                                      )}
                                    </div>
                                  );
                                })()}
                              </div>
                              <p className="text-xs text-white/40 mb-3 line-clamp-2">
                                {product.description || 'No description available.'}
                              </p>

                              <div className="mt-auto pt-4 border-t border-white/10 flex flex-wrap items-center gap-1.5">
                                {assignedMenu ? (
                                  <span className="text-[9px] font-black uppercase text-indigo-300 bg-indigo-500/20 border border-indigo-400/30 px-2 py-0.5 rounded flex items-center gap-1">
                                    <span>{assignedMenu.emoji || '🍽️'}</span>
                                    <span>{assignedMenu.name}</span>
                                  </span>
                                ) : activeMenus.length > 0 ? (
                                  <span className="text-[9px] font-black uppercase text-amber-300 bg-amber-500/15 border border-amber-500/30 px-2 py-0.5 rounded">
                                    Unassigned Menu
                                  </span>
                                ) : null}
                                {product.isAdultOnly && (
                                  <span className="text-[9px] font-black uppercase text-red-300 bg-red-500/20 border border-red-500/30 px-2 py-0.5 rounded">
                                    +18 Restricted
                                  </span>
                                )}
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
                                {attachedPopUpExtras.length > 0 && (
                                  <span className="text-[9px] font-bold uppercase text-purple-300 bg-purple-500/15 border border-purple-500/30 px-2 py-0.5 rounded flex items-center gap-1">
                                    <Zap size={10} />
                                    {attachedPopUpExtras.length} Pop-Up{attachedPopUpExtras.length === 1 ? '' : 's'}
                                  </span>
                                )}
                              </div>

                              <div className="mt-3 pt-3 border-t border-white/10">
                                <button
                                  type="button"
                                  disabled={isTogglingStock || Boolean(togglingStockProductId)}
                                  onClick={() => handleToggleProductStock(product)}
                                  aria-pressed={itemOutOfStock}
                                  className={cn(
                                    "w-full py-2.5 px-3.5 rounded-xl font-bold text-xs uppercase tracking-wider border transition-all flex items-center justify-center gap-2 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60 disabled:cursor-wait",
                                    itemOutOfStock
                                      ? "bg-red-500/15 hover:bg-emerald-500/15 text-red-300 hover:text-emerald-300 border-red-500/40 hover:border-emerald-500/40"
                                      : "bg-white/10 hover:bg-amber-500/15 text-white/85 hover:text-amber-300 border-white/15 hover:border-amber-500/40"
                                  )}
                                >
                                  {isTogglingStock ? (
                                    <>
                                      <Loader2 size={14} className="animate-spin shrink-0" />
                                      <span>Updating...</span>
                                    </>
                                  ) : itemOutOfStock ? (
                                    <>
                                      <Ban size={14} className="shrink-0" />
                                      <span>Out of Stock · Restock</span>
                                    </>
                                  ) : (
                                    <>
                                      <Ban size={14} className="shrink-0" />
                                      <span>Mark Out of Stock</span>
                                    </>
                                  )}
                                </button>
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>

                    {displayedProducts.length === 0 && (
                      !hasLoadedProducts ? (
                        <div className="py-20 bg-white/5 rounded-[2rem] border border-white/10 text-center flex flex-col items-center gap-4">
                          <Loader2 size={40} className="text-primary animate-spin" />
                          <p className="text-white/70 font-bold uppercase tracking-wider text-sm">Loading menu...</p>
                        </div>
                      ) : (
                        <div className="py-20 bg-white/5 rounded-[2rem] border-2 border-dashed border-white/10 text-center flex flex-col items-center gap-4">
                          <ChefHat size={48} className="text-white/20" />
                          <p className="text-white/40 font-bold">
                            {products.length === 0 ? 'Your menu is empty.' : 'No dishes found in this menu page yet.'}
                          </p>
                          {!restaurant?.franchiseId && (
                            <button 
                              onClick={() => {
                                setDefaultProductMenuId(
                                  selectedMenuFilter !== 'all' && selectedMenuFilter !== 'unassigned'
                                    ? selectedMenuFilter
                                    : ''
                                );
                                setIsAddingProduct(true);
                              }}
                              className="text-primary font-black uppercase tracking-widest text-xs flex items-center gap-2 cursor-pointer"
                            >
                              <Plus size={14} />
                              {products.length === 0 ? 'Create your first item' : 'Add an item to this menu page'}
                            </button>
                          )}
                        </div>
                      )
                    )}
                  </>
                );
              })()}
            </motion.div>
          )}

          {activeTab === 'drivers' && (
            <motion.div 
              key="drivers"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
              className="space-y-8 max-w-5xl"
            >
              <div className="bg-white/5 border border-white/10 p-6 sm:p-8 rounded-[2rem] shadow-sm space-y-6">
                <div className="flex flex-wrap items-center justify-between gap-4 border-b border-white/10 pb-6">
                  <div>
                    <h2 className="text-2xl font-black text-white uppercase italic tracking-tight flex items-center gap-3">
                      <Bike className="text-primary" size={28} />
                      In-House Driver Stats & Cash Handovers
                    </h2>
                    <p className="text-xs text-white/50 font-medium mt-1">
                      Since in-house drivers are paid directly by <strong className="text-white">{restaurant?.name}</strong>, use these live delivery counts, distances, fees, and tips to track and pay each driver accurately.
                    </p>
                  </div>

                  {/* Period Filter */}
                  <div className="flex bg-black/40 border border-white/10 p-1 rounded-xl">
                    {[
                      { id: 'today', label: 'Today' },
                      { id: '7d', label: '7 Days' },
                      { id: '30d', label: '30 Days' },
                      { id: 'all', label: 'All Time' }
                    ].map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setDriverStatsPeriod(opt.id as any)}
                        className={cn(
                          "px-3 py-1.5 rounded-lg text-[11px] font-black uppercase tracking-wider transition-all cursor-pointer",
                          driverStatsPeriod === opt.id
                            ? "bg-primary text-white shadow"
                            : "text-white/50 hover:text-white"
                        )}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Overall In-House Driver Performance & Payout Totals */}
                <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
                  <div className="bg-emerald-500/10 border border-emerald-500/20 p-4 rounded-2xl">
                    <div className="text-[10px] font-black uppercase tracking-widest text-emerald-300/80">Completed Trips</div>
                    <div className="text-2xl font-black text-emerald-400 mt-1">{inHouseDriverStats.summary.totalCompleted}</div>
                    <div className="text-[10px] text-white/40 mt-0.5">Today: {inHouseDriverStats.summary.totalTodayCompleted}</div>
                  </div>
                  <div className="bg-blue-500/10 border border-blue-500/20 p-4 rounded-2xl">
                    <div className="text-[10px] font-black uppercase tracking-widest text-blue-300/80">Active Now</div>
                    <div className="text-2xl font-black text-blue-300 mt-1">{inHouseDriverStats.summary.totalActive}</div>
                    <div className="text-[10px] text-white/40 mt-0.5">Preparing / En Route</div>
                  </div>
                  <div className="bg-white/5 border border-white/10 p-4 rounded-2xl">
                    <div className="text-[10px] font-black uppercase tracking-widest text-white/40">Delivery Fees</div>
                    <div className="text-xl font-black text-white mt-1">{formatCurrency(inHouseDriverStats.summary.totalDeliveryFees)}</div>
                    <div className="text-[10px] text-white/40 mt-0.5">Completed Trips</div>
                  </div>
                  <div className="bg-white/5 border border-white/10 p-4 rounded-2xl">
                    <div className="text-[10px] font-black uppercase tracking-widest text-white/40">Customer Tips</div>
                    <div className="text-xl font-black text-pink-300 mt-1">{formatCurrency(inHouseDriverStats.summary.totalTips)}</div>
                    <div className="text-[10px] text-white/40 mt-0.5">100% to Driver</div>
                  </div>
                  <div className="bg-amber-500/10 border border-amber-500/25 p-4 rounded-2xl">
                    <div className="text-[10px] font-black uppercase tracking-widest text-amber-300/80">Payout (Fees + Tips)</div>
                    <div className="text-xl font-black text-amber-300 mt-1">{formatCurrency(inHouseDriverStats.summary.totalPayoutDue)}</div>
                    <div className="text-[10px] text-white/40 mt-0.5">Direct Spot Payout</div>
                  </div>
                  <div className="bg-white/5 border border-white/10 p-4 rounded-2xl">
                    <div className="text-[10px] font-black uppercase tracking-widest text-white/40">Distance Driven</div>
                    <div className="text-xl font-black text-white mt-1">{inHouseDriverStats.summary.totalDistanceKm.toFixed(1)} km</div>
                    <div className="text-[10px] text-white/40 mt-0.5">
                      {inHouseDriverStats.summary.totalPendingCod > 0
                        ? `COD Pending: ${formatCurrency(inHouseDriverStats.summary.totalPendingCod)}`
                        : 'OSM Verified'}
                    </div>
                  </div>
                </div>

                {/* Form to Assign New Driver */}
                <form onSubmit={handleAssignInHouseDriver} className="bg-white/5 border border-white/10 p-6 rounded-2xl space-y-4">
                  <h3 className="text-sm font-black text-white uppercase tracking-wider flex items-center gap-2">
                    <UserPlus size={16} className="text-primary" />
                    Assign New In-House Driver
                  </h3>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-[10px] font-black uppercase text-white/40 tracking-widest mb-1">Driver Email *</label>
                      <input 
                        type="email"
                        required
                        placeholder="driver@example.com"
                        value={inHouseDriverEmail}
                        onChange={e => setInHouseDriverEmail(e.target.value)}
                        className="w-full bg-white/5 border border-white/10 rounded-xl px-4 py-2.5 text-xs text-white placeholder-white/20 focus:outline-none focus:border-primary font-medium"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-black uppercase text-white/40 tracking-widest mb-1">Driver Name (Optional)</label>
                      <input 
                        type="text"
                        placeholder="e.g. Sipho Ndlovu"
                        value={inHouseDriverName}
                        onChange={e => setInHouseDriverName(e.target.value)}
                        className="w-full bg-white/5 border border-white/10 rounded-xl px-4 py-2.5 text-xs text-white placeholder-white/20 focus:outline-none focus:border-primary font-medium"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-[10px] font-black uppercase text-white/40 tracking-widest mb-1">Vehicle Type</label>
                      <select
                        value={inHouseDriverVehicle}
                        onChange={e => setInHouseDriverVehicle(e.target.value as any)}
                        className="w-full bg-stone-900 border border-white/10 rounded-xl px-4 py-2.5 text-xs text-white focus:outline-none focus:border-primary font-bold cursor-pointer"
                      >
                        <option value="bicycle">🚲 Bicycle</option>
                        <option value="scooter">🛵 Scooter</option>
                        <option value="motorbike">🏍️ Motorbike</option>
                        <option value="car">🚗 Car</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-[10px] font-black uppercase text-white/40 tracking-widest mb-1">Access Code</label>
                      <div className="flex gap-2">
                        <input 
                          type="text"
                          required
                          value={inHouseDriverCode}
                          onChange={e => setInHouseDriverCode(e.target.value)}
                          className="w-full bg-white/5 border border-white/10 rounded-xl px-4 py-2.5 text-xs text-amber-300 font-mono font-bold focus:outline-none focus:border-primary"
                        />
                        <button
                          type="button"
                          onClick={() => setInHouseDriverCode(Math.floor(100000 + Math.random() * 900000).toString())}
                          className="px-3 py-2 bg-white/10 hover:bg-white/15 text-white/70 text-[10px] font-bold rounded-xl shrink-0"
                          title="Generate new code"
                        >
                          Generate
                        </button>
                      </div>
                    </div>
                  </div>

                  {assignDriverMessage && (
                    <div className={cn(
                      "p-3 rounded-xl text-xs font-bold border flex items-center gap-2",
                      assignDriverMessage.type === 'success'
                        ? "bg-emerald-500/10 border-emerald-500/20 text-emerald-400"
                        : "bg-red-500/10 border-red-500/20 text-red-400"
                    )}>
                      <Info size={14} />
                      <span>{assignDriverMessage.text}</span>
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={isAssigningDriver}
                    className="w-full py-3 bg-primary hover:bg-opacity-90 text-white font-black text-xs uppercase tracking-wider rounded-xl transition-all flex items-center justify-center gap-2 cursor-pointer shadow-lg shadow-primary/20"
                  >
                    {isAssigningDriver ? <Loader2 size={16} className="animate-spin" /> : <UserPlus size={16} />}
                    Assign Driver & Issue Access Code
                  </button>
                </form>

                {/* Assigned In-House Drivers Leaderboard & Per-Driver Stats */}
                <div className="space-y-4 pt-4 border-t border-white/10">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-sm font-black text-white uppercase tracking-wider flex items-center gap-2">
                      <Award size={16} className="text-emerald-400" />
                      In-House Driver Performance & Payout Breakdown ({inHouseDriverStats.inHouseDriversOnly.length})
                    </h3>
                    <span className="text-[10px] text-white/40 font-mono">
                      Sorted by completed deliveries ({driverStatsPeriod === 'all' ? 'All Time' : driverStatsPeriod === 'today' ? 'Today' : driverStatsPeriod === '7d' ? 'Last 7 Days' : 'Last 30 Days'})
                    </span>
                  </div>

                  {inHouseDriverStats.inHouseDriversOnly.length === 0 ? (
                    <div className="p-6 bg-white/5 border border-dashed border-white/10 rounded-2xl text-center">
                      <Bike size={28} className="mx-auto text-white/20 mb-2" />
                      <p className="text-xs text-white/40 font-bold">No in-house drivers assigned yet.</p>
                      <p className="text-[10px] text-white/30">Assign drivers above so they can deliver orders for your spot and track their completed deliveries here.</p>
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 gap-4">
                      {inHouseDriverStats.inHouseDriversOnly.map((stat) => {
                        const isExpanded = expandedDriverStatsKey === stat.canonicalKey;
                        const driverCode = stat.registeredDriver?.accessCode;
                        const driverEmailForActions = stat.registeredDriver?.email || stat.email || '';

                        return (
                          <div 
                            key={stat.canonicalKey}
                            className="bg-white/5 border border-white/10 p-5 rounded-2xl space-y-4"
                          >
                            {/* Driver Header Row */}
                            <div className="flex flex-wrap items-center justify-between gap-4">
                              <div className="space-y-1">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="font-black text-white text-base">{stat.name}</span>
                                  <span className="px-2 py-0.5 bg-amber-500/20 border border-amber-500/30 text-amber-300 rounded text-[9px] font-black uppercase">
                                    {stat.vehicleType === 'bicycle' && '🚲 Bicycle'}
                                    {stat.vehicleType === 'scooter' && '🛵 Scooter'}
                                    {stat.vehicleType === 'motorbike' && '🏍️ Motorbike'}
                                    {stat.vehicleType === 'car' && '🚗 Car'}
                                  </span>
                                  {stat.isOnline ? (
                                    <span className={cn(
                                      "px-2 py-0.5 rounded text-[9px] font-black uppercase border flex items-center gap-1",
                                      stat.isBusy
                                        ? "bg-blue-500/20 border-blue-500/30 text-blue-300"
                                        : "bg-emerald-500/20 border-emerald-500/30 text-emerald-300"
                                    )}>
                                      <span className="w-1.5 h-1.5 rounded-full bg-current animate-pulse" />
                                      {stat.isBusy ? 'On Delivery' : 'Online & Ready'}
                                      {stat.distanceFromStoreKm !== null ? ` • ${stat.distanceFromStoreKm.toFixed(1)} km` : ''}
                                    </span>
                                  ) : (
                                    <span className="px-2 py-0.5 bg-white/5 border border-white/10 text-white/40 rounded text-[9px] font-bold uppercase">
                                      Offline
                                    </span>
                                  )}
                                  {stat.pendingCodCash > 0 && (
                                    <span className="px-2 py-0.5 bg-rose-500/15 border border-rose-500/30 text-rose-300 rounded text-[9px] font-black uppercase">
                                      💵 COD Cash Held: {formatCurrency(stat.pendingCodCash)}
                                    </span>
                                  )}
                                </div>
                                <div className="flex flex-wrap items-center gap-3 text-xs text-white/60 font-mono">
                                  {stat.email && <span>{stat.email}</span>}
                                  {stat.phone && <a href={`tel:${stat.phone}`} className="text-primary hover:underline">📞 {stat.phone}</a>}
                                </div>
                              </div>

                              <div className="flex items-center gap-3">
                                {driverCode && (
                                  <div className="bg-black/40 border border-white/10 px-3 py-1.5 rounded-xl flex items-center gap-2">
                                    <Key size={12} className="text-amber-400" />
                                    <span className="text-xs font-mono font-black text-amber-300">{driverCode}</span>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        navigator.clipboard?.writeText(driverCode);
                                        setCopiedDriverCodeEmail(driverEmailForActions || stat.canonicalKey);
                                        setTimeout(() => setCopiedDriverCodeEmail(null), 2000);
                                      }}
                                      className="p-1 text-white/40 hover:text-white flex items-center gap-1"
                                      title="Copy access code"
                                    >
                                      {copiedDriverCodeEmail === (driverEmailForActions || stat.canonicalKey) ? (
                                        <Check size={12} className="text-emerald-400" />
                                      ) : (
                                        <Copy size={12} />
                                      )}
                                    </button>
                                  </div>
                                )}

                                {stat.registeredDriver && (
                                  <button
                                    type="button"
                                    onClick={() => handleRevokeInHouseDriver(stat.registeredDriver!.email)}
                                    className="p-2 text-white/40 hover:text-red-400 rounded-lg hover:bg-red-500/10 transition-colors"
                                    title="Revoke access"
                                  >
                                    <Trash2 size={16} />
                                  </button>
                                )}
                              </div>
                            </div>

                            {/* Driver Stat Metrics Grid */}
                            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
                              <div className="bg-emerald-500/10 border border-emerald-500/20 rounded-xl p-3">
                                <div className="text-[9px] font-black uppercase tracking-wider text-emerald-300/80">Completed</div>
                                <div className="text-xl font-black text-emerald-400">{stat.completedCount}</div>
                                <div className="text-[9px] text-white/40">
                                  Today: {stat.todayCompletedCount} • All: {stat.allTimeCompletedCount}
                                </div>
                              </div>
                              <div className="bg-black/30 border border-white/10 rounded-xl p-3">
                                <div className="text-[9px] font-black uppercase tracking-wider text-white/40">Active Orders</div>
                                <div className="text-xl font-black text-blue-300">{stat.activeCount}</div>
                                <div className="text-[9px] text-white/40">Cancelled: {stat.cancelledCount}</div>
                              </div>
                              <div className="bg-black/30 border border-white/10 rounded-xl p-3">
                                <div className="text-[9px] font-black uppercase tracking-wider text-white/40">Delivery Fees</div>
                                <div className="text-base font-black text-white">{formatCurrency(stat.deliveryFeesEarned)}</div>
                                <div className="text-[9px] text-white/40">From completed</div>
                              </div>
                              <div className="bg-black/30 border border-white/10 rounded-xl p-3">
                                <div className="text-[9px] font-black uppercase tracking-wider text-white/40">Tips Earned</div>
                                <div className="text-base font-black text-pink-300">{formatCurrency(stat.tipsEarned)}</div>
                                <div className="text-[9px] text-white/40">85% Driver Tip (15% Platform)</div>
                              </div>
                              <div className="bg-amber-500/10 border border-amber-500/25 rounded-xl p-3">
                                <div className="text-[9px] font-black uppercase tracking-wider text-amber-300/80">Payout Due</div>
                                <div className="text-base font-black text-amber-300">{formatCurrency(stat.totalPayoutDue)}</div>
                                <div className="text-[9px] text-white/40">Fees + Tips</div>
                              </div>
                              <div className="bg-black/30 border border-white/10 rounded-xl p-3">
                                <div className="text-[9px] font-black uppercase tracking-wider text-white/40">Distance</div>
                                <div className="text-base font-black text-white">{stat.totalDistanceKm.toFixed(1)} km</div>
                                <div className="text-[9px] text-white/40">
                                  Avg: {stat.completedCount > 0 ? (stat.totalDistanceKm / stat.completedCount).toFixed(1) : '0.0'} km/trip
                                </div>
                              </div>
                            </div>

                            {/* Expandable Completed Deliveries Log */}
                            {stat.completedOrders.length > 0 && (
                              <div className="pt-1">
                                <button
                                  type="button"
                                  onClick={() => setExpandedDriverStatsKey(isExpanded ? null : stat.canonicalKey)}
                                  className="text-[11px] font-black uppercase tracking-wider text-primary hover:underline flex items-center gap-1.5 cursor-pointer"
                                >
                                  {isExpanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                                  {isExpanded ? 'Hide' : 'View'} Completed Deliveries Log ({stat.completedOrders.length})
                                </button>

                                {isExpanded && (
                                  <div className="mt-3 space-y-2 max-h-72 overflow-y-auto pr-1">
                                    {stat.completedOrders.map((ord) => {
                                      const completedAtDate = parseOrderDate(ord.deliveredAt || ord.createdAt);
                                      const isCodOrder = ord.paymentMethod === 'cod' || ord.isCod;
                                      const feeVal = Number(ord.deliveryFee || 0);
                                      const grossTipVal = Number(ord.tipAmount || 0);
                                      const tipVal = calculateDriverTipShare(grossTipVal);
                                      return (
                                        <div
                                          key={ord.id}
                                          className="bg-black/35 border border-white/10 rounded-xl px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs"
                                        >
                                          <div className="space-y-0.5">
                                            <div className="flex flex-wrap items-center gap-2">
                                              <span className="font-mono font-black text-white">#{ord.id.slice(-6).toUpperCase()}</span>
                                              <span className="font-bold text-white/85">{ord.customerName}</span>
                                              <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 text-[9px] font-black uppercase">
                                                ✓ Delivered
                                              </span>
                                              {isCodOrder && (
                                                <span className={cn(
                                                  "px-1.5 py-0.5 rounded text-[9px] font-black uppercase border",
                                                  ord.cashHandedOver
                                                    ? "bg-emerald-500/15 border-emerald-500/30 text-emerald-300"
                                                    : "bg-amber-500/15 border-amber-500/30 text-amber-300"
                                                )}>
                                                  {ord.cashHandedOver ? '💵 COD Settled' : '💵 COD Pending'}
                                                </span>
                                              )}
                                            </div>
                                            <div className="text-[10px] text-white/40">
                                              {completedAtDate.getTime() !== 0
                                                ? completedAtDate.toLocaleString('en-ZA', { dateStyle: 'medium', timeStyle: 'short' })
                                                : 'Completed'}
                                              {typeof ord.osmDistance === 'number' ? ` • ${ord.osmDistance.toFixed(1)} km` : ''}
                                              {` • Order Total: ${formatCurrency(ord.totalAmount || 0)}`}
                                            </div>
                                          </div>
                                          <div className="text-right font-mono">
                                            <div className="text-xs font-black text-amber-300">
                                              {formatCurrency(feeVal + tipVal)} payout
                                            </div>
                                            <div className="text-[10px] text-white/45">
                                              Fee {formatCurrency(feeVal)}{tipVal > 0 ? ` + Tip ${formatCurrency(tipVal)} (85%)` : ''}
                                            </div>
                                          </div>
                                        </div>
                                      );
                                    })}
                                  </div>
                                )}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Assigned Drivers & COD Cash Handover Confirmation List */}
                <div className="space-y-4 pt-6 border-t border-white/10">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-sm font-black text-white uppercase tracking-wider flex items-center gap-2">
                      <Truck size={16} className="text-primary" />
                      Assigned Drivers & Delivery Confirmations
                    </h3>
                    <span className="text-[10px] text-white/40 font-mono">
                      Includes Platform Fleet & In-House Drivers
                    </span>
                  </div>

                  {inHouseDriverStats.deliveryConfirmationDrivers.length === 0 ? (
                    <div className="p-6 bg-white/5 border border-dashed border-white/10 rounded-2xl text-center">
                      <Truck size={28} className="mx-auto text-white/20 mb-2" />
                      <p className="text-xs text-white/40 font-bold">No active driver deliveries recorded yet.</p>
                      <p className="text-[10px] text-white/30">When drivers are assigned to your orders, their completed counts and cash handover confirmations will appear here.</p>
                    </div>
                  ) : (
                    <div className="space-y-4">
                      {inHouseDriverStats.deliveryConfirmationDrivers.map((driver) => (
                        <div key={driver.canonicalKey} className="bg-white/5 border border-white/10 p-5 rounded-2xl space-y-4">
                          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 pb-3">
                            <div>
                              <div className="flex flex-wrap items-center gap-2">
                                <Truck size={16} className="text-primary" />
                                <span className="font-bold text-white text-sm">{driver.name}</span>
                                <span className={cn(
                                  "px-2 py-0.5 rounded text-[9px] font-black uppercase border",
                                  driver.driverType === 'in_house'
                                    ? "bg-amber-500/20 border-amber-500/30 text-amber-300"
                                    : "bg-blue-500/20 border-blue-500/30 text-blue-300"
                                )}>
                                  {driver.driverType === 'in_house' ? 'In-House Driver' : 'Platform Fleet Driver'}
                                </span>
                              </div>
                              <div className="flex flex-wrap items-center gap-3 text-xs text-white/60 mt-1">
                                {driver.phone && (
                                  <span>📞 <a href={`tel:${driver.phone}`} className="hover:underline text-primary">{driver.phone}</a></span>
                                )}
                                {driver.email && <span>✉️ {driver.email}</span>}
                              </div>
                            </div>
                            <div className="flex flex-wrap items-center gap-4 text-right">
                              <div>
                                <span className="text-[10px] text-white/40 block font-mono">Completed</span>
                                <span className="text-xs font-black text-emerald-400 font-mono">
                                  {driver.allTimeCompletedCount} completed
                                </span>
                              </div>
                              <div>
                                <span className="text-[10px] text-white/40 block font-mono">Active</span>
                                <span className="text-xs font-black text-blue-300 font-mono">
                                  {driver.activeCount} active
                                </span>
                              </div>
                              <div>
                                <span className="text-[10px] text-white/40 block font-mono">Total Assigned</span>
                                <span className="text-xs font-black text-amber-300 font-mono">
                                  {driver.allAssignedOrders.length} order(s)
                                </span>
                              </div>
                            </div>
                          </div>

                          {/* Driver Deliveries List */}
                          <div className="space-y-2">
                            <span className="text-[10px] font-black uppercase text-white/40 tracking-widest block">Deliveries & Cash Handover Confirmations</span>
                            <div className="grid grid-cols-1 gap-2">
                              {driver.allAssignedOrders.map((del) => {
                                const isCodOrder = del.paymentMethod === 'cod' || del.isCod;
                                const isDelivered = del.status === 'delivered';
                                return (
                                  <div key={del.id} className="bg-black/30 border border-white/5 p-3.5 rounded-xl flex flex-wrap items-center justify-between gap-3">
                                    <div className="space-y-0.5">
                                      <div className="flex flex-wrap items-center gap-2">
                                        <span className="text-xs font-black text-white font-mono">#{del.id.slice(-6).toUpperCase()}</span>
                                        <span className="text-xs text-white/80 font-bold">{del.customerName}</span>
                                        <span className={cn(
                                          "px-2 py-0.5 rounded text-[9px] font-black uppercase border",
                                          isDelivered
                                            ? "bg-emerald-500/20 border-emerald-500/30 text-emerald-300"
                                            : del.status === 'cancelled'
                                              ? "bg-red-500/20 border-red-500/30 text-red-300"
                                              : "bg-blue-500/20 border-blue-500/30 text-blue-300"
                                        )}>
                                          {del.status.replace(/_/g, ' ')}
                                        </span>
                                        {isCodOrder ? (
                                          <span className="px-2 py-0.5 bg-emerald-500/20 border border-emerald-500/30 text-emerald-300 text-[9px] font-black uppercase rounded">
                                            💵 Cash on Delivery
                                          </span>
                                        ) : (
                                          <span className="px-2 py-0.5 bg-blue-500/20 border border-blue-500/30 text-blue-300 text-[9px] font-black uppercase rounded">
                                            💳 Online Card
                                          </span>
                                        )}
                                      </div>
                                      <div className="text-[10px] text-white/40">
                                        Total: <strong className="text-white">R{(del.totalAmount || 0).toFixed(2)}</strong>
                                        {typeof del.deliveryFee === 'number' ? ` • Fee: R${del.deliveryFee.toFixed(2)}` : ''}
                                        {typeof del.tipAmount === 'number' && del.tipAmount > 0 ? ` • Driver Tip (85%): R${calculateDriverTipShare(del.tipAmount).toFixed(2)}` : ''}
                                        {` • Items: ${del.items.map(i => i.name).join(', ')}`}
                                      </div>
                                    </div>

                                    {/* Cash Handover Confirmation Indicator */}
                                    {isCodOrder && (
                                      <div className="flex items-center gap-3">
                                        <div className="text-right">
                                          <span className="text-[9px] text-white/40 block">Handover PIN</span>
                                          <span className="text-xs font-mono font-black text-amber-300 bg-amber-500/20 border border-amber-500/30 px-2 py-0.5 rounded">
                                            {del.codHandoverPin || '----'}
                                          </span>
                                        </div>
                                        <div>
                                          {del.cashHandedOver ? (
                                            <span className="px-3 py-1 bg-emerald-500/20 border border-emerald-500/40 text-emerald-300 text-xs font-black uppercase rounded-lg flex items-center gap-1.5">
                                              <CheckCircle size={14} /> Confirmed Handover
                                            </span>
                                          ) : (
                                            <span className="px-3 py-1 bg-amber-500/20 border border-amber-500/40 text-amber-300 text-xs font-black uppercase rounded-lg flex items-center gap-1.5 animate-pulse">
                                              <Clock size={14} /> Awaiting PIN Entry
                                            </span>
                                          )}
                                        </div>
                                      </div>
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </motion.div>
          )}

          {activeTab === 'customers' && (
            <motion.div 
              key="customers"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
              className="space-y-8 max-w-5xl"
            >
              <div className="bg-white/5 border border-white/10 p-8 rounded-[2rem] shadow-sm space-y-6">
                <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 border-b border-white/10 pb-6">
                  <div>
                    <h2 className="text-2xl font-black text-white uppercase italic tracking-tight flex items-center gap-3">
                      <Users className="text-primary" size={28} />
                      Customer Leaderboard & Orders
                    </h2>
                    <p className="text-xs text-white/50 font-medium mt-1">
                      Customers ranked from <strong className="text-white">highest spending to lowest spending</strong> at <strong className="text-white">{restaurant?.name}</strong>. Click any customer to view current & past orders.
                    </p>
                  </div>
                  <div className="relative w-full sm:w-72">
                    <input 
                      type="text"
                      placeholder="Search customers..."
                      value={customerSearchInput}
                      onChange={e => setCustomerSearchInput(e.target.value)}
                      className="w-full bg-black/40 border border-white/10 rounded-xl px-4 py-2 text-xs text-white placeholder-white/30 outline-none focus:border-primary font-medium"
                    />
                  </div>
                </div>

                {/* Customer Ranking Table */}
                {(() => {
                  const customerMap: {
                    [key: string]: {
                      id?: string;
                      name: string;
                      email: string;
                      phone: string;
                      orders: Order[];
                      totalSpent: number;
                    }
                  } = {};

                  orders.forEach(ord => {
                    const key = ord.customerId || ord.customerEmail || ord.customerPhone || 'unknown';
                    if (!customerMap[key]) {
                      customerMap[key] = {
                        id: ord.customerId,
                        name: ord.customerName || 'Customer',
                        email: ord.customerEmail || '',
                        phone: ord.customerPhone || '',
                        orders: [],
                        totalSpent: 0
                      };
                    }
                    customerMap[key].orders.push(ord);
                    if (ord.status !== 'cancelled') {
                      customerMap[key].totalSpent += (ord.totalAmount || 0);
                    }
                  });

                  const sortedRestCustomers = Object.values(customerMap)
                    .filter(c => {
                      const queryStr = customerSearchInput.toLowerCase().trim();
                      if (!queryStr) return true;
                      return (
                        c.name.toLowerCase().includes(queryStr) ||
                        c.email.toLowerCase().includes(queryStr) ||
                        c.phone.toLowerCase().includes(queryStr)
                      );
                    })
                    .sort((a, b) => b.totalSpent - a.totalSpent);

                  if (sortedRestCustomers.length === 0) {
                    return (
                      <div className="p-8 bg-white/5 border border-dashed border-white/10 rounded-2xl text-center space-y-2">
                        <Users size={32} className="mx-auto text-white/20" />
                        <p className="text-xs text-white/40 font-bold">No customer records found matching search.</p>
                      </div>
                    );
                  }

                  return (
                    <div className="space-y-3">
                      <div className="grid grid-cols-1 gap-3">
                        {sortedRestCustomers.map((cust, idx) => {
                          const activeCount = cust.orders.filter(o => ['pending', 'preparing', 'ready_for_collection', 'ready_for_pickup', 'out_for_delivery', 'pending_cash_collection'].includes(o.status)).length;
                          const isTop3 = idx < 3 && cust.totalSpent > 0;

                          return (
                            <div 
                              key={idx}
                              onClick={() => setSelectedCustomerForOrders(cust)}
                              className="bg-white/5 hover:bg-white/10 border border-white/10 hover:border-primary/40 p-4 rounded-2xl flex flex-wrap items-center justify-between gap-4 transition-all cursor-pointer group shadow-sm"
                            >
                              <div className="flex items-center gap-4">
                                <span className={cn(
                                  "w-8 h-8 rounded-full flex items-center justify-center font-mono text-xs font-black shrink-0 border",
                                  idx === 0 && cust.totalSpent > 0 ? "bg-amber-500 text-stone-950 border-amber-400 shadow-md shadow-amber-500/20" :
                                  idx === 1 && cust.totalSpent > 0 ? "bg-stone-300 text-stone-950 border-stone-200" :
                                  idx === 2 && cust.totalSpent > 0 ? "bg-amber-700 text-white border-amber-600" :
                                  "bg-white/5 text-white/50 border-white/10"
                                )}>
                                  #{idx + 1}
                                </span>
                                <div>
                                  <div className="flex items-center gap-2">
                                    <span className="font-extrabold text-white text-sm group-hover:text-primary transition-colors">
                                      {cust.name}
                                    </span>
                                    {isTop3 && (
                                      <span className="px-2 py-0.5 bg-amber-500/20 border border-amber-500/30 text-amber-300 text-[9px] font-black uppercase rounded-full">
                                        Top Customer
                                      </span>
                                    )}
                                  </div>
                                  <div className="flex flex-wrap items-center gap-3 text-xs text-white/50 mt-0.5 font-medium">
                                    {cust.email && <span>✉️ {cust.email}</span>}
                                    {cust.phone && <span>📞 <a href={`tel:${cust.phone}`} className="hover:underline text-primary" onClick={e => e.stopPropagation()}>{cust.phone}</a></span>}
                                  </div>
                                </div>
                              </div>

                              <div className="flex items-center gap-6">
                                <div className="text-right">
                                  <span className="text-[10px] uppercase font-black tracking-widest text-white/40 block">Total Spend</span>
                                  <span className="text-base font-black text-emerald-400 font-mono">
                                    {formatCurrency(cust.totalSpent)}
                                  </span>
                                  <span className="text-[10px] text-white/50 block font-mono">
                                    {cust.orders.length} {cust.orders.length === 1 ? 'order' : 'orders'} ({activeCount} active)
                                  </span>
                                </div>

                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setSelectedCustomerForOrders(cust);
                                  }}
                                  className="px-4 py-2 bg-primary hover:bg-opacity-90 text-stone-950 font-black text-xs uppercase rounded-xl transition-all flex items-center gap-1.5 cursor-pointer shadow-md"
                                >
                                  <Package size={14} /> View Orders ({cust.orders.length})
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  );
                })()}
              </div>

              {/* Customer Order History Modal */}
              {selectedCustomerForOrders && (
                <div className="fixed inset-0 bg-stone-950/80 backdrop-blur-md z-50 flex items-center justify-center p-4 overflow-y-auto animate-in fade-in">
                  <div className="bg-stone-900 border border-white/10 rounded-3xl max-w-3xl w-full shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
                    {/* Modal Header */}
                    <div className="bg-black/50 p-6 border-b border-white/10 flex items-start justify-between">
                      <div className="space-y-1">
                        <div className="flex items-center gap-2">
                          <span className="px-3 py-1 bg-amber-500/20 text-amber-300 border border-amber-500/30 font-black text-[10px] uppercase rounded-full">
                            Customer Profile & Orders
                          </span>
                          <span className="text-xs text-white/40 font-mono">{restaurant?.name}</span>
                        </div>
                        <h3 className="text-2xl font-black text-white italic uppercase tracking-tight">
                          {selectedCustomerForOrders.name}
                        </h3>
                        <div className="flex flex-wrap gap-4 text-xs text-white/60 pt-1 font-medium">
                          {selectedCustomerForOrders.email && <span>✉️ {selectedCustomerForOrders.email}</span>}
                          {selectedCustomerForOrders.phone && <span>📞 {selectedCustomerForOrders.phone}</span>}
                        </div>
                      </div>
                      <button
                        onClick={() => setSelectedCustomerForOrders(null)}
                        className="p-2 bg-white/5 hover:bg-white/10 text-white/60 hover:text-white rounded-xl transition-all cursor-pointer"
                      >
                        <X size={20} />
                      </button>
                    </div>

                    {/* Spend & Order Stats */}
                    {(() => {
                      const custOrders = selectedCustomerForOrders.orders as Order[];
                      const activeOrds = custOrders.filter(o => ['pending', 'preparing', 'ready_for_collection', 'ready_for_pickup', 'out_for_delivery', 'pending_cash_collection'].includes(o.status));
                      const pastOrds = custOrders.filter(o => ['delivered', 'paid', 'cancelled'].includes(o.status));

                      return (
                        <div className="p-6 space-y-6 overflow-y-auto flex-1">
                          <div className="grid grid-cols-3 gap-3 bg-black/40 p-4 rounded-2xl border border-white/10 text-center">
                            <div>
                              <span className="text-[10px] font-black uppercase text-white/40 tracking-wider block">Total Spend</span>
                              <span className="text-lg font-black text-emerald-400 font-mono">{formatCurrency(selectedCustomerForOrders.totalSpent)}</span>
                            </div>
                            <div>
                              <span className="text-[10px] font-black uppercase text-white/40 tracking-wider block">Total Orders</span>
                              <span className="text-lg font-black text-white font-mono">{custOrders.length}</span>
                            </div>
                            <div>
                              <span className="text-[10px] font-black uppercase text-white/40 tracking-wider block">Active Orders</span>
                              <span className="text-lg font-black text-amber-400 font-mono">{activeOrds.length}</span>
                            </div>
                          </div>

                          {/* Active Orders */}
                          <div className="space-y-3">
                            <h4 className="text-xs font-black text-white uppercase tracking-wider flex items-center gap-2 border-b border-white/10 pb-2">
                              <Clock size={16} className="text-amber-400" /> Current Active Orders ({activeOrds.length})
                            </h4>

                            {activeOrds.length === 0 ? (
                              <div className="p-6 bg-white/5 border border-dashed border-white/10 rounded-2xl text-center text-xs text-white/40 italic">
                                No active orders currently in progress.
                              </div>
                            ) : (
                              <div className="space-y-3">
                                {activeOrds.map(ord => (
                                  <div key={ord.id} className="bg-black/30 border border-white/10 p-4 rounded-2xl space-y-3">
                                    <div className="flex items-center justify-between border-b border-white/10 pb-2">
                                      <span className="text-xs font-mono font-black text-primary">#{ord.id.slice(-6).toUpperCase()}</span>
                                      <span className="px-2.5 py-0.5 bg-amber-500/20 border border-amber-500/30 text-amber-300 text-[9px] font-black uppercase rounded-full">
                                        {ord.status.replace(/_/g, ' ')}
                                      </span>
                                    </div>
                                    <div className="text-xs text-white/80 bg-white/5 p-2.5 rounded-xl space-y-1.5">
                                      {ord.items.map((it, idx) => (
                                        <div key={idx} className="space-y-0.5">
                                          <div className="flex justify-between">
                                            <span className="font-semibold">{it.name} (x{it.quantity})</span>
                                            <span className="font-mono text-white/60">{formatCurrency(it.price * it.quantity)}</span>
                                          </div>
                                          {it.optionsText && (
                                            <div className="text-[11px] text-blue-300 pl-2">Options: {it.optionsText}</div>
                                          )}
                                          {Array.isArray(it.selectedAddOns) && it.selectedAddOns.length > 0 && (
                                            <div className="text-[11px] text-amber-300 pl-2">Add-ons: {it.selectedAddOns.join(', ')}</div>
                                          )}
                                          {Array.isArray(it.selectedExtras) && it.selectedExtras.length > 0 && (
                                            <div className="text-[11px] text-emerald-300 pl-2">
                                              Extras: {it.selectedExtras.map(ex => `${ex.quantity && ex.quantity > 1 ? `${ex.quantity}x ` : ''}${ex.name}`).join(', ')}
                                            </div>
                                          )}
                                        </div>
                                      ))}
                                    </div>
                                    <div className="flex justify-between items-center text-xs pt-1">
                                      <span className="text-white/40">Payment: <strong className="text-white font-mono uppercase">{ord.paymentMethod}</strong></span>
                                      <span className="font-black text-emerald-400 font-mono text-sm">R{ord.totalAmount.toFixed(2)}</span>
                                    </div>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>

                          {/* Order History */}
                          <div className="space-y-3 pt-2">
                            <h4 className="text-xs font-black text-white uppercase tracking-wider flex items-center gap-2 border-b border-white/10 pb-2">
                              <CheckCircle size={16} className="text-emerald-400" /> Order History ({pastOrds.length})
                            </h4>

                            {pastOrds.length === 0 ? (
                              <div className="p-6 bg-white/5 border border-dashed border-white/10 rounded-2xl text-center text-xs text-white/40 italic">
                                No past order history recorded.
                              </div>
                            ) : (
                              <div className="space-y-3">
                                {pastOrds.map(ord => (
                                  <div key={ord.id} className="bg-black/30 border border-white/10 p-4 rounded-2xl space-y-3">
                                    <div className="flex items-center justify-between border-b border-white/10 pb-2">
                                      <span className="text-xs font-mono font-black text-white/60">#{ord.id.slice(-6).toUpperCase()}</span>
                                      <span className={cn(
                                        "px-2.5 py-0.5 text-[9px] font-black uppercase rounded-full border",
                                        ord.status === 'delivered' || ord.status === 'paid'
                                          ? "bg-emerald-500/20 border-emerald-500/30 text-emerald-300"
                                          : "bg-red-500/20 border-red-500/30 text-red-300"
                                      )}>
                                        {ord.status}
                                      </span>
                                    </div>
                                    <div className="text-xs text-white/80 bg-white/5 p-2.5 rounded-xl space-y-1.5">
                                      {ord.items.map((it, idx) => (
                                        <div key={idx} className="space-y-0.5">
                                          <div className="flex justify-between">
                                            <span className="font-semibold">{it.name} (x{it.quantity})</span>
                                            <span className="font-mono text-white/60">{formatCurrency(it.price * it.quantity)}</span>
                                          </div>
                                          {it.optionsText && (
                                            <div className="text-[11px] text-blue-300 pl-2">Options: {it.optionsText}</div>
                                          )}
                                          {Array.isArray(it.selectedAddOns) && it.selectedAddOns.length > 0 && (
                                            <div className="text-[11px] text-amber-300 pl-2">Add-ons: {it.selectedAddOns.join(', ')}</div>
                                          )}
                                          {Array.isArray(it.selectedExtras) && it.selectedExtras.length > 0 && (
                                            <div className="text-[11px] text-emerald-300 pl-2">
                                              Extras: {it.selectedExtras.map(ex => `${ex.quantity && ex.quantity > 1 ? `${ex.quantity}x ` : ''}${ex.name}`).join(', ')}
                                            </div>
                                          )}
                                        </div>
                                      ))}
                                    </div>
                                    <div className="flex justify-between items-center text-xs pt-1">
                                      <span className="text-white/40 text-[10px]">
                                        {new Date(ord.createdAt).toLocaleDateString()} {new Date(ord.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                                      </span>
                                      <span className="font-black text-emerald-400 font-mono text-sm">R{ord.totalAmount.toFixed(2)}</span>
                                    </div>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    })()}

                    <div className="bg-black/40 p-4 border-t border-white/10 flex justify-end">
                      <button
                        onClick={() => setSelectedCustomerForOrders(null)}
                        className="px-5 py-2 bg-white/10 hover:bg-white/20 text-white font-bold text-xs uppercase rounded-xl transition-all cursor-pointer"
                      >
                        Close History
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </motion.div>
          )}

          {activeTab === 'promo' && restaurant && (
            <motion.div 
              key="promo"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
            >
              <RestaurantQrPromotions restaurant={restaurant} />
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
                      operatingStatus.isOpen ? "bg-green-500 animate-pulse" : "bg-red-500"
                    )} />
                    <span className="text-[10px] font-black uppercase tracking-widest text-white/50">
                      Currently {operatingStatus.isOpen ? 'Open' : 'Closed'}
                    </span>
                  </div>
                </div>
                
                <div className="space-y-6">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-4 bg-white/5 rounded-2xl border border-white/10">
                    <div className="flex items-center gap-4">
                      <div className={cn(
                        "p-3 rounded-xl transition-colors border shrink-0",
                        operatingStatus.isOpen
                          ? 'bg-green-500/10 border-green-500/20 text-green-400' 
                          : 'bg-red-500/10 border-red-500/20 text-red-500'
                      )}>
                        <Clock size={24} />
                      </div>
                      <div>
                        <div className="text-sm font-black text-white flex items-center gap-2 flex-wrap">
                          <span>Automatic Ordering Status</span>
                          <span className={cn(
                            "px-2 py-0.5 rounded-full text-[9px] font-black uppercase tracking-wider border",
                            operatingStatus.isOpen
                              ? "bg-green-500/15 border-green-500/30 text-green-400"
                              : "bg-red-500/15 border-red-500/30 text-red-400"
                          )}>
                            {operatingStatus.isOpen ? 'Open — Accepting Orders' : 'Closed'}
                          </span>
                        </div>
                        <div className="text-xs text-white/60 mt-1">
                          Today&apos;s Hours: <span className="font-bold text-white/85">{operatingStatus.todayHoursText}</span> • {operatingStatus.nextChangeText}
                        </div>
                        <div className="text-[11px] text-white/40 mt-0.5">
                          Opens and closes automatically based on your Operating Hours schedule below.
                        </div>
                      </div>
                    </div>
                    <span className="px-3.5 py-2 rounded-xl bg-white/5 border border-white/10 text-[10px] font-black uppercase tracking-widest text-white/60 shrink-0 self-start sm:self-center">
                      Schedule Controlled
                    </span>
                  </div>

                  {/* Transport Rental Service Monthly Payment Gateway */}
                  {assignedContractor && rentalPaymentDueDetails && (
                    <div className="pt-6 border-t border-white/10 space-y-4">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div className="flex items-center gap-3">
                          <div className={cn(
                            "p-3 rounded-xl border",
                            currentMonthRentalPayment
                              ? "bg-emerald-500/15 border-emerald-500/30 text-emerald-400"
                              : "bg-cyan-500/15 border-cyan-500/30 text-cyan-300"
                          )}>
                            <Bike size={22} />
                          </div>
                          <div>
                            <h3 className="text-base font-black text-white uppercase tracking-tight flex items-center gap-2 flex-wrap">
                              Transport Rental Payment Gateway
                              {currentMonthRentalPayment ? (
                                <span className="px-2 py-0.5 bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 text-[9px] font-black uppercase rounded-full">
                                  Paid ({currentRentalBillingMonthLabel})
                                </span>
                              ) : (
                                <span className="px-2 py-0.5 bg-amber-500/20 text-amber-300 border border-amber-500/30 text-[9px] font-black uppercase rounded-full">
                                  Due This Month
                                </span>
                              )}
                            </h3>
                            <p className="text-xs text-white/55">
                              Renting from <strong className="text-white">{assignedContractor.name}</strong> · Billed once per month via Paystack Subaccount
                            </p>
                          </div>
                        </div>
                      </div>

                      {rentalPayMessage && (
                        <div className={cn(
                          "p-3.5 rounded-xl text-xs font-bold border flex items-center justify-between",
                          rentalPayMessage.type === 'success'
                            ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-300"
                            : "bg-red-500/10 border-red-500/30 text-red-300"
                        )}>
                          <span>{rentalPayMessage.text}</span>
                          <button type="button" onClick={() => setRentalPayMessage(null)} className="text-white/40 hover:text-white cursor-pointer">✕</button>
                        </div>
                      )}

                      <div className="bg-black/30 border border-white/10 rounded-2xl p-5 space-y-4">
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                          <div>
                            <div className="text-[10px] font-black uppercase tracking-widest text-white/40">Contractor</div>
                            <div className="font-bold text-white mt-0.5">{assignedContractor.name}</div>
                          </div>
                          <div>
                            <div className="text-[10px] font-black uppercase tracking-widest text-white/40">Transport</div>
                            <div className="font-bold text-white capitalize mt-0.5">
                              {rentalPaymentDueDetails.vehicleType === 'scooter' ? '🛵 Scooter' : '🚲 Bicycle'} × {rentalPaymentDueDetails.units}
                            </div>
                          </div>
                          <div>
                            <div className="text-[10px] font-black uppercase tracking-widest text-white/40">Paystack Subaccount</div>
                            <div className="font-mono font-bold text-cyan-300 mt-0.5 truncate">{assignedContractor.paystackSubaccountCode}</div>
                          </div>
                          <div>
                            <div className="text-[10px] font-black uppercase tracking-widest text-white/40">Monthly Rate</div>
                            <div className="font-mono font-black text-amber-300 text-base mt-0.5">
                              {formatCurrency(rentalPaymentDueDetails.totalAmount)}
                            </div>
                          </div>
                        </div>

                        {currentMonthRentalPayment ? (
                          <div className="p-4 rounded-xl bg-emerald-500/10 border border-emerald-500/30 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                            <div className="text-emerald-200 space-y-0.5">
                              <div className="font-black uppercase text-emerald-300 flex items-center gap-1.5">
                                <ShieldCheck size={15} />
                                {currentRentalBillingMonthLabel} Payment Completed
                              </div>
                              <div>
                                Paid {formatCurrency(currentMonthRentalPayment.amount)} on{' '}
                                <strong>{new Date(currentMonthRentalPayment.paidAt).toLocaleDateString('en-ZA')}</strong> · Ref:{' '}
                                <span className="font-mono">{currentMonthRentalPayment.paystackReference}</span>
                              </div>
                            </div>
                            <span className="px-3 py-1 rounded-lg bg-emerald-500/20 text-emerald-300 text-[10px] font-black uppercase shrink-0 self-start sm:self-center">
                              Settled for Month
                            </span>
                          </div>
                        ) : (
                          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2 border-t border-white/10">
                            <div className="text-[11px] text-white/60">
                              <span className="font-bold text-white">Billing Cycle:</span> Paid once per month ({rentalPaymentDueDetails.units} × {formatCurrency(rentalPaymentDueDetails.unitPrice)}). Funds go directly to {assignedContractor.name}&apos;s Paystack subaccount.
                            </div>
                            <button
                              type="button"
                              onClick={handlePayTransportRental}
                              disabled={isPayingRental}
                              className="px-5 py-3 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-stone-950 font-black text-xs uppercase tracking-wider flex items-center justify-center gap-2 transition-all shadow-lg cursor-pointer disabled:opacity-50 shrink-0"
                            >
                              {isPayingRental ? <Loader2 size={15} className="animate-spin" /> : <CreditCard size={15} />}
                              {isPayingRental ? 'Opening Paystack...' : `Pay ${formatCurrency(rentalPaymentDueDetails.totalAmount)} via Paystack`}
                            </button>
                          </div>
                        )}

                        {rentalPayments.length > 0 && (
                          <div className="pt-3 border-t border-white/10 space-y-2">
                            <div className="text-[10px] font-black uppercase tracking-widest text-white/40 flex items-center gap-1.5">
                              <Calendar size={12} /> Monthly Payment History ({rentalPayments.length})
                            </div>
                            <div className="space-y-1.5 max-h-36 overflow-y-auto pr-1">
                              {rentalPayments.map((rp) => (
                                <div key={rp.id} className="flex items-center justify-between text-[11px] bg-white/5 px-3 py-2 rounded-lg border border-white/5">
                                  <div>
                                    <span className="font-bold text-white">{rp.billingMonthLabel || rp.billingMonth}</span>
                                    <span className="text-white/45 ml-2 font-mono">{rp.paystackReference}</span>
                                  </div>
                                  <span className="font-mono font-black text-emerald-300">{formatCurrency(rp.amount)}</span>
                                </div>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>
                    </div>
                  )}

                  {/* Cash on Delivery (COD) Payment Settings Panel */}
                  <div className="pt-6 border-t border-white/10 space-y-6">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-3">
                        <div className={cn(
                          "p-3 rounded-xl border transition-all",
                          codEnabled ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-400" : "bg-white/5 border-white/10 text-white/40"
                        )}>
                          <Banknote size={22} />
                        </div>
                        <div>
                          <h3 className="text-base font-black text-white uppercase tracking-tight flex items-center gap-2">
                            Cash on Delivery (COD)
                            {codEnabled && (
                              <span className="px-2 py-0.5 bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 text-[9px] font-black uppercase rounded-full">
                                Active
                              </span>
                            )}
                          </h3>
                          <p className="text-xs text-white/50">Allow customers to pay cash upon delivery. Platform fees accrue as debt repaid automatically from future card orders.</p>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleToggleCod(!codEnabled)}
                        disabled={isSavingCodSettings}
                        className={cn(
                          "px-5 py-2 rounded-xl text-xs font-black uppercase tracking-wider transition-all border shrink-0 cursor-pointer",
                          codEnabled
                            ? "bg-emerald-500/15 border-emerald-500/40 text-emerald-300 hover:bg-emerald-500/25"
                            : "bg-white/5 border-white/15 text-white/60 hover:text-white hover:bg-white/10"
                        )}
                      >
                        {codEnabled ? 'COD Enabled' : 'Enable COD'}
                      </button>
                    </div>

                    {codMessage && (
                      <div className={cn(
                        "p-3.5 rounded-xl text-xs font-bold border flex items-center justify-between",
                        codMessage.type === 'success' ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-400" : "bg-red-500/10 border-red-500/30 text-red-400"
                      )}>
                        <span>{codMessage.text}</span>
                        <button onClick={() => setCodMessage(null)} className="text-white/40 hover:text-white">✕</button>
                      </div>
                    )}

                    {codEnabled && (
                      <div className="bg-white/5 border border-white/10 p-5 rounded-2xl space-y-5 animate-in fade-in">
                        {/* COD Rule Option */}
                        <div>
                          <label className="text-[10px] font-black uppercase tracking-widest text-white/40 block mb-2">
                            Allowed COD Customer Rule
                          </label>
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                            <button
                              type="button"
                              onClick={() => handleSaveCodMode('all')}
                              className={cn(
                                "p-3.5 rounded-xl border text-left transition-all cursor-pointer",
                                codMode === 'all'
                                  ? "bg-primary/20 border-primary text-white font-bold"
                                  : "bg-white/5 border-white/10 text-white/60 hover:border-white/20"
                              )}
                            >
                              <div className="flex items-center justify-between">
                                <span className="text-xs font-black uppercase">All Customers</span>
                                {codMode === 'all' && <span className="text-primary font-black">✓</span>}
                              </div>
                              <p className="text-[10px] text-white/40 mt-1 font-normal">Allow any customer ordering from your restaurant to select Cash on Delivery.</p>
                            </button>

                            <button
                              type="button"
                              onClick={() => handleSaveCodMode('selected')}
                              className={cn(
                                "p-3.5 rounded-xl border text-left transition-all cursor-pointer",
                                codMode === 'selected'
                                  ? "bg-primary/20 border-primary text-white font-bold"
                                  : "bg-white/5 border-white/10 text-white/60 hover:border-white/20"
                              )}
                            >
                              <div className="flex items-center justify-between">
                                <span className="text-xs font-black uppercase">Selected Customers Only</span>
                                {codMode === 'selected' && <span className="text-primary font-black">✓</span>}
                              </div>
                              <p className="text-[10px] text-white/40 mt-1 font-normal">Restrict COD payment option to trusted customer emails added below.</p>
                            </button>
                          </div>
                        </div>

                        {/* Allowed Email Management */}
                        {codMode === 'selected' && (
                          <div className="space-y-4 pt-3 border-t border-white/5">
                            <div className="flex justify-between items-center">
                              <span className="text-xs font-bold text-white flex items-center gap-1.5">
                                <Users size={14} className="text-primary" /> Allowed Customer Emails ({allowedCodEmails.length})
                              </span>
                            </div>

                            <form onSubmit={handleAddAllowedCodEmail} className="flex gap-2">
                              <input
                                type="email"
                                value={newCodEmailInput}
                                onChange={e => setNewCodEmailInput(e.target.value)}
                                placeholder="Enter customer email (e.g. customer@gmail.com)"
                                className="flex-1 bg-black/40 border border-white/10 rounded-xl px-4 py-2 text-xs text-white placeholder:text-white/30 outline-none focus:border-primary"
                              />
                              <button
                                type="submit"
                                disabled={isSavingCodSettings}
                                className="px-4 py-2 bg-primary text-stone-950 font-black text-xs uppercase rounded-xl hover:opacity-90 transition-all cursor-pointer"
                              >
                                Add Email
                              </button>
                            </form>

                            {allowedCodEmails.length === 0 ? (
                              <p className="text-[11px] text-amber-400 italic">No emails added yet. Add customer emails above to allow them to pay with Cash on Delivery.</p>
                            ) : (
                              <div className="flex flex-wrap gap-2 max-h-40 overflow-y-auto p-1">
                                {allowedCodEmails.map((email) => (
                                  <div key={email} className="bg-black/50 border border-white/10 px-3 py-1.5 rounded-xl flex items-center gap-2 text-xs font-mono text-white/80">
                                    <span>{email}</span>
                                    <button
                                      type="button"
                                      onClick={() => handleRemoveAllowedCodEmail(email)}
                                      className="text-white/40 hover:text-red-400 font-bold transition-colors cursor-pointer"
                                      title="Remove customer email"
                                    >
                                      ✕
                                    </button>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        )}

                        {/* Pending COD Platform Debt Overview */}
                        {restaurant?.pendingCodDebt !== undefined && restaurant.pendingCodDebt > 0 && (
                          <div className="p-4 bg-amber-500/10 border border-amber-500/20 rounded-2xl flex items-center justify-between gap-4">
                            <div>
                              <div className="text-xs font-black uppercase text-amber-300">Accrued Platform COD Debt</div>
                              <p className="text-[10px] text-white/50 mt-0.5">Platform commission & service fees for Cash on Delivery orders. Auto-deducted from upcoming card payment order payouts.</p>
                            </div>
                            <span className="text-base font-black text-amber-300 font-mono shrink-0">
                              R {restaurant.pendingCodDebt.toFixed(2)}
                            </span>
                          </div>
                        )}
                      </div>
                    )}
                  </div>

                  {/* In-House Drivers & Informal Spot Logistics Settings */}
                  {!restaurant?.isFranchise && restaurant?.spotType !== 'franchise_or_independent' && (
                    <div className="pt-6 border-t border-white/10 space-y-4">
                      <div className="flex items-center gap-2">
                        {isInformalSpot ? <span className="text-xl">🥪</span> : <Bike className="text-primary" size={20} />}
                        <h3 className="text-lg font-black text-white">
                          {isInformalSpot ? "Informal Spot / Kota Spot Status" : "In-House Drivers Logistics & Delivery Fee"}
                        </h3>
                      </div>

                      {!isInformalSpot && !restaurant?.hasInHouseDrivers ? (
                        <div className="p-4 bg-white/5 border border-white/10 rounded-2xl flex items-center justify-between gap-4">
                          <div>
                            <div className="text-sm font-bold text-white">Standard Outlet (Platform Couriers)</div>
                            <div className="text-xs text-white/40">Platform couriers handle deliveries for this outlet. Administrators can toggle In-House Drivers mode in Restaurants Management.</div>
                          </div>
                          <span className="px-3 py-1 bg-white/10 text-white/60 rounded-xl text-[10px] font-black uppercase tracking-wider shrink-0">
                            Standard
                          </span>
                        </div>
                      ) : (
                        <div className="space-y-4">
                          <div className={cn(
                            "p-4 border rounded-2xl flex items-center justify-between gap-4",
                            isInformalSpot ? "bg-amber-500/10 border-amber-500/20" : "bg-blue-500/10 border-blue-500/20"
                          )}>
                            <div>
                              <div className={cn("text-sm font-bold", isInformalSpot ? "text-amber-300" : "text-blue-300")}>
                                {isInformalSpot ? "Active Informal Kota Spot (Admin Approved)" : "Active In-House Drivers Logistics"}
                              </div>
                              <div className="text-xs text-white/50">
                                Your kitchen operates with its own in-house drivers and custom delivery pricing (commission tier: 7% - 9%; 5% platform fee applies at checkout on delivery fees over R10).
                              </div>
                            </div>
                            <span className={cn(
                              "px-3 py-1 font-black rounded-xl text-[10px] uppercase tracking-wider shrink-0",
                              isInformalSpot ? "bg-amber-500 text-stone-950" : "bg-blue-600 text-white"
                            )}>
                              {isInformalSpot ? "Kota Spot" : "In-House Drivers"}
                            </span>
                          </div>

                          <div className="bg-white/5 border border-white/10 p-5 rounded-2xl space-y-5">
                            <div>
                              <label className="block text-[10px] font-black uppercase text-white/60 tracking-widest mb-2">
                                Delivery Fee Pricing Model — Direct to Restaurant Account
                              </label>
                              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                                <button
                                  type="button"
                                  onClick={() => setInHouseDeliveryFeeMode('fixed')}
                                  className={cn(
                                    "p-3.5 rounded-xl border text-left transition-all cursor-pointer",
                                    inHouseDeliveryFeeMode === 'fixed'
                                      ? "bg-amber-500/20 border-amber-400 text-white shadow-md"
                                      : "bg-black/30 border-white/10 text-white/60 hover:border-white/25"
                                  )}
                                >
                                  <div className="text-xs font-black uppercase tracking-wider text-amber-300">Fixed Delivery Fee</div>
                                  <div className="text-[11px] text-white/60 mt-0.5">Flat fee charged for all deliveries regardless of distance.</div>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setInHouseDeliveryFeeMode('formula')}
                                  className={cn(
                                    "p-3.5 rounded-xl border text-left transition-all cursor-pointer",
                                    inHouseDeliveryFeeMode === 'formula'
                                      ? "bg-blue-500/20 border-blue-400 text-white shadow-md"
                                      : "bg-black/30 border-white/10 text-white/60 hover:border-white/25"
                                  )}
                                >
                                  <div className="text-xs font-black uppercase tracking-wider text-blue-300">Dynamic Distance Formula (OSM)</div>
                                  <div className="text-[11px] text-white/60 mt-0.5">Same formula as Owner Portal: Base fee (≤3km) + per km rate.</div>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setInHouseDeliveryFeeMode('bicycle_vehicle')}
                                  className={cn(
                                    "p-3.5 rounded-xl border text-left transition-all cursor-pointer",
                                    inHouseDeliveryFeeMode === 'bicycle_vehicle'
                                      ? "bg-emerald-500/20 border-emerald-400 text-white shadow-md"
                                      : "bg-black/30 border-white/10 text-white/60 hover:border-white/25"
                                  )}
                                >
                                  <div className="text-xs font-black uppercase tracking-wider text-emerald-300">🚲 Bicycle + 🚗 Vehicle Pricing</div>
                                  <div className="text-[11px] text-white/60 mt-0.5">Fixed bicycle fee for ≤3km (no fuel) + vehicle OSM calculation for &gt;3km.</div>
                                </button>
                              </div>
                            </div>

                            {inHouseDeliveryFeeMode === 'fixed' ? (
                              <div>
                                <label className="block text-[10px] font-black uppercase text-amber-300 tracking-widest mb-1">
                                  Fixed In-House Delivery Fee (Rands)
                                </label>
                                <div className="relative">
                                  <span className="absolute left-4 top-2.5 text-xs text-white/40 font-bold">R</span>
                                  <input 
                                    type="number"
                                    min="0"
                                    step="1"
                                    value={customDeliveryFee}
                                    onChange={e => setCustomDeliveryFee(e.target.value)}
                                    className="w-full bg-white/5 border border-white/10 rounded-xl pl-8 pr-4 py-2 text-xs text-white font-bold focus:outline-none focus:border-primary"
                                    placeholder="20"
                                  />
                                </div>
                                <p className="text-[10px] text-white/40 mt-1">Pays your in-house drivers (delivery fees over R10 incur a 5% platform fee collected at checkout).</p>
                              </div>
                            ) : inHouseDeliveryFeeMode === 'bicycle_vehicle' ? (
                              <div className="space-y-4 p-4 rounded-xl bg-black/30 border border-emerald-500/25">
                                <div className="flex items-center justify-between flex-wrap gap-2">
                                  <div className="flex items-center gap-2 text-emerald-300 text-xs font-black uppercase tracking-wider">
                                    <Bike size={15} />
                                    <span>Bicycle (≤ 3km) &amp; Motorized Vehicle (&gt; 3km) Pricing</span>
                                  </div>
                                  <span className="text-[10px] text-white/50">Bicycles use no fuel for ≤3km trips</span>
                                </div>

                                {/* Bicycle Delivery Fee Input */}
                                <div className="p-3.5 rounded-xl bg-emerald-500/10 border border-emerald-500/25">
                                  <label className="block text-[10px] font-black uppercase text-emerald-300 tracking-widest mb-1">
                                    🚲 Bicycle Delivery Fee (R) — Fixed Price for Distance ≤ 3km
                                  </label>
                                  <div className="relative max-w-xs">
                                    <span className="absolute left-3.5 top-2 text-xs text-white/40 font-bold">R</span>
                                    <input
                                      type="number"
                                      min="0"
                                      step="0.5"
                                      value={inHouseBicycleFee}
                                      onChange={e => setInHouseBicycleFee(e.target.value)}
                                      className="w-full bg-black/40 border border-emerald-500/30 rounded-xl pl-8 pr-3.5 py-2 text-xs text-white font-bold focus:outline-none focus:border-emerald-400"
                                      placeholder="e.g. 10"
                                    />
                                  </div>
                                  <p className="text-[10px] text-white/55 mt-1">
                                    Charged when delivery distance is ≤ 3km (handled by bicycles with zero fuel cost).
                                  </p>
                                </div>

                                {/* Vehicle Pricing Fields (> 3km) */}
                                <div className="space-y-2">
                                  <div className="flex items-center gap-2 text-blue-300 text-[11px] font-black uppercase tracking-wider">
                                    <Truck size={14} />
                                    <span>Vehicle Delivery Calculation (Cars &amp; Scooters for Distance &gt; 3km)</span>
                                  </div>
                                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                                    <div>
                                      <label className="block text-[10px] font-black uppercase text-white/60 tracking-widest mb-1">
                                        OSM Base Fee (R)
                                      </label>
                                      <input 
                                        type="number"
                                        min="0"
                                        step="0.5"
                                        value={inHouseBaseFee}
                                        onChange={e => setInHouseBaseFee(e.target.value)}
                                        className="w-full bg-white/5 border border-white/10 rounded-xl px-3.5 py-2 text-xs text-white font-bold focus:outline-none focus:border-blue-400"
                                        placeholder="e.g. 15"
                                      />
                                      <p className="text-[10px] text-white/40 mt-1">Vehicle base fee used for cars/scooters (&gt; 3km).</p>
                                    </div>
                                    <div>
                                      <label className="block text-[10px] font-black uppercase text-white/60 tracking-widest mb-1">
                                        Per KM Rate (R/km)
                                      </label>
                                      <input 
                                        type="number"
                                        min="0"
                                        step="0.5"
                                        value={inHousePerKmRate}
                                        onChange={e => setInHousePerKmRate(e.target.value)}
                                        className="w-full bg-white/5 border border-white/10 rounded-xl px-3.5 py-2 text-xs text-white font-bold focus:outline-none focus:border-blue-400"
                                        placeholder="e.g. 6"
                                      />
                                      <p className="text-[10px] text-white/40 mt-1">Formula: Base Fee + ((Distance - 3) * Rate/KM) for distance &gt; 3km.</p>
                                    </div>
                                    <div>
                                      <label className="block text-[10px] font-black uppercase text-white/60 tracking-widest mb-1">
                                        Standard Fallback Flat Fee (R)
                                      </label>
                                      <input 
                                        type="number"
                                        min="0"
                                        step="1"
                                        value={inHouseFallbackFee}
                                        onChange={e => setInHouseFallbackFee(e.target.value)}
                                        className="w-full bg-white/5 border border-white/10 rounded-xl px-3.5 py-2 text-xs text-white font-bold focus:outline-none focus:border-blue-400"
                                        placeholder="e.g. 20"
                                      />
                                      <p className="text-[10px] text-white/40 mt-1">Fallback when route distances cannot be loaded.</p>
                                    </div>
                                  </div>
                                </div>

                                <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/20 text-[11px] text-emerald-100 flex flex-wrap gap-4 font-mono">
                                  <span>≤ 3 km (🚲 Bicycle): <strong className="text-emerald-300">R{(Number(inHouseBicycleFee) || 0).toFixed(2)}</strong></span>
                                  <span>4 km (🚗/🛵 Vehicle): <strong className="text-white">R{((Number(inHouseBaseFee) || 0) + (1 * (Number(inHousePerKmRate) || 0))).toFixed(2)}</strong></span>
                                  <span>6 km (🚗/🛵 Vehicle): <strong className="text-white">R{((Number(inHouseBaseFee) || 0) + (3 * (Number(inHousePerKmRate) || 0))).toFixed(2)}</strong></span>
                                </div>
                              </div>
                            ) : (
                              <div className="space-y-4 p-4 rounded-xl bg-black/30 border border-blue-500/25">
                                <div className="flex items-center gap-2 text-blue-300 text-xs font-black uppercase tracking-wider">
                                  <Truck size={15} />
                                  <span>Delivery &amp; Logistical Pricing Configuration (OSM Engine)</span>
                                </div>
                                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                                  <div>
                                    <label className="block text-[10px] font-black uppercase text-white/60 tracking-widest mb-1">
                                      OSM Base Fee (R)
                                    </label>
                                    <input 
                                      type="number"
                                      min="0"
                                      step="0.5"
                                      value={inHouseBaseFee}
                                      onChange={e => setInHouseBaseFee(e.target.value)}
                                      className="w-full bg-white/5 border border-white/10 rounded-xl px-3.5 py-2 text-xs text-white font-bold focus:outline-none focus:border-blue-400"
                                      placeholder="e.g. 15"
                                    />
                                    <p className="text-[10px] text-white/40 mt-1">Charged for any distance ≤ 3km.</p>
                                  </div>
                                  <div>
                                    <label className="block text-[10px] font-black uppercase text-white/60 tracking-widest mb-1">
                                      Per KM Rate (R/km)
                                    </label>
                                    <input 
                                      type="number"
                                      min="0"
                                      step="0.5"
                                      value={inHousePerKmRate}
                                      onChange={e => setInHousePerKmRate(e.target.value)}
                                      className="w-full bg-white/5 border border-white/10 rounded-xl px-3.5 py-2 text-xs text-white font-bold focus:outline-none focus:border-blue-400"
                                      placeholder="e.g. 6"
                                    />
                                    <p className="text-[10px] text-white/40 mt-1">Formula: Base Fee + ((Distance - 3) * Rate/KM) for distance &gt; 3km.</p>
                                  </div>
                                  <div>
                                    <label className="block text-[10px] font-black uppercase text-white/60 tracking-widest mb-1">
                                      Standard Fallback Flat Fee (R)
                                    </label>
                                    <input 
                                      type="number"
                                      min="0"
                                      step="1"
                                      value={inHouseFallbackFee}
                                      onChange={e => setInHouseFallbackFee(e.target.value)}
                                      className="w-full bg-white/5 border border-white/10 rounded-xl px-3.5 py-2 text-xs text-white font-bold focus:outline-none focus:border-blue-400"
                                      placeholder="e.g. 20"
                                    />
                                    <p className="text-[10px] text-white/40 mt-1">Fallback when route distances cannot be loaded.</p>
                                  </div>
                                </div>
                                <div className="p-3 rounded-xl bg-blue-500/10 border border-blue-500/20 text-[11px] text-blue-200 flex flex-wrap gap-4 font-mono">
                                  <span>≤ 3 km: <strong className="text-white">R{(Number(inHouseBaseFee) || 0).toFixed(2)}</strong></span>
                                  <span>4 km: <strong className="text-white">R{((Number(inHouseBaseFee) || 0) + (1 * (Number(inHousePerKmRate) || 0))).toFixed(2)}</strong></span>
                                  <span>6 km: <strong className="text-white">R{((Number(inHouseBaseFee) || 0) + (3 * (Number(inHousePerKmRate) || 0))).toFixed(2)}</strong></span>
                                </div>
                              </div>
                            )}

                            {spotSettingsMessage && (
                              <div className={cn(
                                "p-3 rounded-xl text-xs font-bold border flex items-center gap-2",
                                spotSettingsMessage.type === 'success'
                                  ? "bg-emerald-500/10 border-emerald-500/20 text-emerald-400"
                                  : "bg-red-500/10 border-red-500/20 text-red-400"
                              )}>
                                <Info size={14} />
                                <span>{spotSettingsMessage.text}</span>
                              </div>
                            )}

                            <button
                              type="button"
                              onClick={handleSaveSpotSettings}
                              disabled={isSavingSpotSettings}
                              className="w-full py-2.5 bg-amber-500 hover:bg-amber-400 text-stone-950 font-black text-xs uppercase tracking-wider rounded-xl transition-all flex items-center justify-center gap-2 cursor-pointer shadow-lg shadow-amber-500/20"
                            >
                              {isSavingSpotSettings ? <Loader2 size={16} className="animate-spin" /> : <CheckCircle size={16} />}
                              Save Delivery Fee Settings
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Operating Hours Section */}
                  <div className="pt-6 border-t border-white/10">
                    <div className="flex items-center gap-2 mb-4">
                      <Clock size={18} className="text-primary" />
                      <h3 className="text-lg font-black text-white">Operating Hours</h3>
                    </div>
                    <p className="text-xs text-white/40 mb-6 uppercase tracking-wider font-bold">Set your daily opening and closing times. Your store automatically opens and closes for customer orders strictly according to this schedule.</p>
                    
                    <OperatingScheduleEditor 
                      schedule={restaurant?.operatingSchedule} 
                      onSave={async (newSchedule) => {
                        if (!restaurant) return;
                        try {
                          const computedOpen = isRestaurantOpen({ ...restaurant, operatingSchedule: newSchedule });
                          await updateDoc(doc(db, 'restaurants', restaurant.id), { 
                            operatingSchedule: newSchedule,
                            isOpen: computedOpen,
                            manualStatus: deleteField()
                          });
                          const { manualStatus: _removed, ...restWithoutManual } = restaurant;
                          setRestaurant({
                            ...restWithoutManual,
                            operatingSchedule: newSchedule,
                            isOpen: computedOpen
                          });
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
                        <h3 className="text-lg font-black text-white">Commission &amp; Gateway Configuration</h3>
                      </div>
                      <p className="text-xs text-white/40 uppercase tracking-wider font-bold">
                        Unified 7.0% - 9.0% Commission Rate added on top of your original menu price and paid to the platform at checkout (never to your subaccount). Customer service fee is R2.70 on orders under R50 and R3.00 on orders R50+. {restaurant?.hasInHouseDrivers || isInformalSpot ? 'In-house delivery fees over R10 carry a 5% platform fee collected at checkout. ' : ''}Paystack card processing fees are 100% absorbed by The Crave platform (0% deducted from restaurants).
                      </p>

                      {currentCommissionRate < 7 && (
                        <div className="p-4 bg-purple-500/15 border border-purple-500/30 rounded-2xl flex items-center justify-between gap-3 flex-wrap">
                          <div>
                            <div className="text-xs font-black text-purple-300 uppercase tracking-wider">
                              Owner-Approved Special Rate Active: {currentCommissionRate}%
                            </div>
                            <p className="text-[10px] text-white/70 mt-0.5">
                              Set exclusively in the Platform Owner Portal (minimum floor 5%). Changing your rate here restores the standard 7% - 9% range.
                            </p>
                          </div>
                          <span className="px-2.5 py-1 rounded-full bg-purple-500 text-white text-[9px] font-black uppercase tracking-wider shrink-0">
                            Owner Special
                          </span>
                        </div>
                      )}

                      {/* Unified Tier Allowance Summary Cards (7% - 9%) */}
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                        <div className={cn(
                          "p-3 rounded-xl border text-center transition-all",
                          currentCommissionRate >= 9 ? "bg-primary/20 border-primary text-white" : "bg-white/5 border-white/10 text-white/50"
                        )}>
                          <div className="text-xs font-black uppercase">9% Gold Tier</div>
                          <div className="text-sm font-extrabold text-emerald-400 mt-0.5">10 Free Ads / mo</div>
                          <div className="text-[9px] font-bold text-amber-300 mt-0.5">Highest Visibility &amp; Banners</div>
                          {currentCommissionRate >= 9 && (
                            <span className="inline-block mt-1 bg-primary text-white text-[8px] font-black uppercase px-2 py-0.5 rounded-full">Current Tier</span>
                          )}
                        </div>
                        <div className={cn(
                          "p-3 rounded-xl border text-center transition-all",
                          currentCommissionRate >= 8 && currentCommissionRate < 9 ? "bg-primary/20 border-primary text-white" : "bg-white/5 border-white/10 text-white/50"
                        )}>
                          <div className="text-xs font-black uppercase">8% Silver Tier</div>
                          <div className="text-sm font-extrabold text-emerald-400 mt-0.5">4 Free Ads / mo</div>
                          <div className="text-[9px] font-bold text-slate-300 mt-0.5">Enhanced Visibility &amp; Banners</div>
                          {currentCommissionRate >= 8 && currentCommissionRate < 9 && (
                            <span className="inline-block mt-1 bg-primary text-white text-[8px] font-black uppercase px-2 py-0.5 rounded-full">Current Tier</span>
                          )}
                        </div>
                        <div className={cn(
                          "p-3 rounded-xl border text-center transition-all",
                          currentCommissionRate < 8 ? "bg-primary/20 border-primary text-white" : "bg-white/5 border-white/10 text-white/50"
                        )}>
                          <div className="text-xs font-black uppercase">
                            {currentCommissionRate < 7 ? `${currentCommissionRate}% Owner Special` : '7% Basic Tier'}
                          </div>
                          <div className="text-sm font-extrabold text-emerald-400 mt-0.5">2 Free Ads / mo</div>
                          <div className="text-[9px] font-bold text-amber-200 mt-0.5">Standard Visibility &amp; Banners</div>
                          {currentCommissionRate < 8 && (
                            <span className="inline-block mt-1 bg-primary text-white text-[8px] font-black uppercase px-2 py-0.5 rounded-full">Current Tier</span>
                          )}
                        </div>
                      </div>

                      <div className="flex flex-col md:flex-row items-start md:items-center gap-4 bg-white/5 p-4 rounded-xl border border-white/10">
                        <div className="flex-1">
                          <label className="block text-[9px] font-black uppercase text-white/40 tracking-widest mb-1.5">
                            Commission Rate (%) — Restaurant Range: 7% - 9% (Rates under 7% down to 5% require Owner Portal approval)
                          </label>
                          <div className="flex items-center gap-2">
                            <input 
                              type="number"
                              min="7"
                              max="9"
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
                            <div className="text-[10px] font-black text-red-400 uppercase tracking-wider">Outstanding Penalty Debt</div>
                            <div className="text-sm font-black text-red-300 font-mono mt-0.5">R {(restaurant.penaltyDebt ?? 0).toFixed(2)}</div>
                            <div className="text-[8px] text-white/40 mt-0.5 mb-2 leading-tight">Outstanding platform settlement adjustment balance.</div>
                            <button
                              onClick={handleSettlePenalty}
                              className="px-3 py-1 bg-red-600 hover:bg-red-700 text-white text-[9px] font-black uppercase rounded-lg transition-all cursor-pointer shadow-sm"
                            >
                              Settle Penalty
                            </button>
                          </div>
                        )}
                        {restaurant?.pendingRefundDebt !== undefined && restaurant.pendingRefundDebt > 0 && (
                          <div className="text-right bg-indigo-500/10 p-3.5 rounded-xl border border-indigo-500/20 max-w-[210px] flex flex-col items-end">
                            <div className="text-[10px] font-black text-indigo-300 uppercase tracking-wider">Pending Customer Refund Recovery</div>
                            <div className="text-sm font-black text-indigo-200 font-mono mt-0.5">R {(restaurant.pendingRefundDebt ?? 0).toFixed(2)}</div>
                            <div className="text-[8px] text-white/50 mt-0.5 leading-tight">Automatically deducted from your upcoming online payouts via Paystack split.</div>
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Background 5-Minute Batching Window Toggle Section */}
                    <div className="pt-6 border-t border-white/10 space-y-3">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-4 bg-white/5 border border-white/10 rounded-2xl">
                        <div className="space-y-1">
                          <div className="flex items-center gap-2">
                            <Layers size={18} className="text-primary" />
                            <h4 className="text-sm font-black text-white uppercase tracking-wider">
                              Background 5-Minute Batching Window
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
                              ? "Automatic 5-minute background batching is turned OFF (ideal for slow-cooking items like steaks). Manual portal batching remains available."
                              : "Orders within a 5-minute window automatically batch silently in the background (hidden from customers, zero customer discounts) to optimize driver dispatch."}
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
                              appToast('Failed to update background batching setting: ' + err.message);
                            }
                          }}
                          className={cn(
                            "px-4 py-2.5 rounded-xl text-xs font-black uppercase tracking-wider transition-all cursor-pointer border shrink-0",
                            restaurant?.isBatchingDisabled
                              ? "bg-emerald-500 hover:bg-emerald-600 text-black border-emerald-400"
                              : "bg-red-500/20 hover:bg-red-500/30 text-red-300 border-red-500/30"
                          )}
                        >
                          {restaurant?.isBatchingDisabled ? "Enable Background Batching" : "Turn OFF Background Batching"}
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
                        Upload custom promotional ad banners for your restaurant. Approved banners will appear to customers within {(restaurant?.visibilityPerimeter ?? 6) >= 99999 ? 'global visibility' : `${restaurant?.visibilityPerimeter ?? 6}km`}.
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
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3.5">
                          <div className="flex items-center gap-2 min-w-0 flex-1">
                            <input 
                              type="file"
                              ref={adFileInputRef}
                              onChange={handleAdImageUpload}
                              accept="image/*"
                              className="hidden"
                            />
                            <p className="text-[10px] text-white/40 font-medium leading-relaxed">
                              * Max file size: 20MB. Image will be automatically resized for perfect business-presentable quality and fast loading.
                            </p>
                          </div>

                          {/* Delete Banner Button placed directly by the Max File Size function */}
                          <div className="flex items-center gap-2 shrink-0">
                            <button
                              type="button"
                              onClick={() => {
                                if (adImages.length === 0) return;
                                setAdToDelete(adImages[0]);
                              }}
                              disabled={adImages.length === 0 || isDeletingAd}
                              className={cn(
                                "px-3.5 py-2 rounded-xl text-xs font-black uppercase tracking-wider transition-all flex items-center gap-1.5 cursor-pointer shadow-md select-none",
                                adImages.length > 0
                                  ? "bg-red-500/20 hover:bg-red-600 text-red-300 hover:text-white border border-red-500/40 active:scale-95 shadow-red-500/10"
                                  : "bg-white/5 text-white/30 border border-white/10 cursor-not-allowed opacity-50"
                              )}
                              title={adImages.length > 0 ? "Delete uploaded promotional ad banner" : "No active ad banners to delete"}
                            >
                              {isDeletingAd ? (
                                <Loader2 size={13} className="animate-spin text-red-400" />
                              ) : (
                                <Trash2 size={13} />
                              )}
                              <span>
                                {adImages.length > 1 ? `Delete Banner (${adImages.length})` : 'Delete Banner'}
                              </span>
                            </button>
                          </div>
                        </div>

                        {/* In-app Ad Banner Delete Confirmation Modal */}
                        <AnimatePresence>
                          {adToDelete && (
                            <motion.div
                              initial={{ opacity: 0 }}
                              animate={{ opacity: 1 }}
                              exit={{ opacity: 0 }}
                              className="fixed inset-0 z-50 bg-black/85 backdrop-blur-md flex items-center justify-center p-3 sm:p-4 overflow-y-auto"
                              onClick={() => !isDeletingAd && setAdToDelete(null)}
                            >
                              <motion.div
                                initial={{ scale: 0.95, y: 20 }}
                                animate={{ scale: 1, y: 0 }}
                                exit={{ scale: 0.95, y: 20 }}
                                className="bg-[#111111] border border-red-500/30 rounded-3xl max-w-md w-full my-auto flex flex-col shadow-2xl relative overflow-hidden"
                                onClick={(e) => e.stopPropagation()}
                              >
                                <div className="flex items-center justify-between p-5 border-b border-white/10 shrink-0 bg-[#111111]">
                                  <div className="flex items-center gap-2.5">
                                    <div className="w-9 h-9 rounded-xl bg-red-500/20 text-red-400 border border-red-500/30 flex items-center justify-center">
                                      <Trash2 size={18} />
                                    </div>
                                    <div>
                                      <h3 className="text-base font-black text-white uppercase italic tracking-wider">
                                        Delete Ad Banner
                                      </h3>
                                      <p className="text-[10px] text-white/50 uppercase tracking-wider font-bold">
                                        Confirm promotional banner removal
                                      </p>
                                    </div>
                                  </div>
                                  <button
                                    type="button"
                                    onClick={() => setAdToDelete(null)}
                                    disabled={isDeletingAd}
                                    className="p-1.5 hover:bg-white/10 text-white/60 hover:text-white rounded-xl transition-all cursor-pointer"
                                  >
                                    <X size={18} />
                                  </button>
                                </div>

                                <div className="p-5 space-y-4">
                                  {adImages.length > 1 && (
                                    <div className="space-y-1.5">
                                      <label className="text-[10px] font-black uppercase text-white/50 tracking-wider">
                                        Select Banner to Delete:
                                      </label>
                                      <div className="max-h-36 overflow-y-auto space-y-1.5 pr-1 custom-scrollbar">
                                        {adImages.map((ad, idx) => (
                                          <button
                                            key={ad.id}
                                            type="button"
                                            onClick={() => setAdToDelete(ad)}
                                            className={cn(
                                              "w-full p-2 rounded-xl border flex items-center gap-3 text-left transition-all cursor-pointer",
                                              adToDelete?.id === ad.id
                                                ? "bg-red-500/20 border-red-500/60 text-white"
                                                : "bg-white/5 border-white/10 text-white/70 hover:bg-white/10"
                                            )}
                                          >
                                            <div className="w-12 h-8 rounded-lg overflow-hidden bg-black/60 shrink-0 border border-white/10">
                                              <img src={ad.imageUrl} alt="" className="w-full h-full object-cover" />
                                            </div>
                                            <div className="min-w-0 flex-1 text-xs">
                                              <span className="font-bold truncate block">Banner #{idx + 1}</span>
                                              <span className="text-[10px] text-white/40 block truncate">
                                                {ad.createdAt ? new Date(ad.createdAt).toLocaleDateString() : ''} • {ad.status || 'Active'}
                                              </span>
                                            </div>
                                          </button>
                                        ))}
                                      </div>
                                    </div>
                                  )}

                                  {adToDelete?.imageUrl && (
                                    <div className="aspect-[16/9] w-full rounded-2xl overflow-hidden bg-black/60 border border-white/10 relative">
                                      <img
                                        src={adToDelete.imageUrl}
                                        alt="Ad Banner to Delete"
                                        className="w-full h-full object-cover"
                                        referrerPolicy="no-referrer"
                                      />
                                      {adToDelete.status && (
                                        <div className="absolute top-2 left-2">
                                          <span className={cn(
                                            "px-2 py-0.5 text-[9px] font-black uppercase rounded-full",
                                            adToDelete.status === 'approved' ? "bg-green-500 text-white" :
                                            adToDelete.status === 'pending' ? "bg-amber-500 text-black" : "bg-red-500 text-white"
                                          )}>
                                            {adToDelete.status}
                                          </span>
                                        </div>
                                      )}
                                    </div>
                                  )}

                                  <div className="p-3 bg-red-500/10 border border-red-500/20 rounded-xl text-xs text-red-200 leading-relaxed font-medium">
                                    ⚠️ Are you sure you want to delete this promotional banner? It will immediately be removed from the store and from customer devices.
                                  </div>
                                </div>

                                <div className="p-4 border-t border-white/10 bg-[#141414] flex gap-2.5">
                                  <button
                                    type="button"
                                    onClick={() => setAdToDelete(null)}
                                    disabled={isDeletingAd}
                                    className="flex-1 py-2.5 border border-white/10 hover:bg-white/5 text-white text-xs font-black uppercase rounded-xl transition-all cursor-pointer"
                                  >
                                    Cancel
                                  </button>

                                  {adImages.length > 1 && (
                                    <button
                                      type="button"
                                      onClick={handleDeleteAllAds}
                                      disabled={isDeletingAd}
                                      className="px-3 py-2.5 bg-red-500/20 hover:bg-red-500/30 border border-red-500/40 text-red-300 hover:text-white text-xs font-black uppercase rounded-xl transition-all cursor-pointer"
                                      title="Delete all active ad banners"
                                    >
                                      Delete All ({adImages.length})
                                    </button>
                                  )}

                                  <button
                                    type="button"
                                    onClick={() => handleConfirmDeleteAd(adToDelete.id)}
                                    disabled={isDeletingAd}
                                    className="flex-1 py-2.5 bg-red-600 hover:bg-red-500 text-white text-xs font-black uppercase rounded-xl transition-all flex items-center justify-center gap-2 cursor-pointer shadow-lg shadow-red-600/30 disabled:opacity-50"
                                  >
                                    {isDeletingAd ? (
                                      <>
                                        <Loader2 size={14} className="animate-spin" />
                                        <span>Deleting...</span>
                                      </>
                                    ) : (
                                      <>
                                        <Trash2 size={14} />
                                        <span>Delete Banner</span>
                                      </>
                                    )}
                                  </button>
                                </div>
                              </motion.div>
                            </motion.div>
                          )}
                        </AnimatePresence>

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
                              className="fixed inset-0 z-50 bg-black/85 backdrop-blur-md flex items-center justify-center p-3 sm:p-4 overflow-y-auto"
                            >
                              <motion.div
                                initial={{ scale: 0.95, y: 20 }}
                                animate={{ scale: 1, y: 0 }}
                                exit={{ scale: 0.95, y: 20 }}
                                className="bg-[#111111] border border-white/10 rounded-3xl max-w-md w-full my-auto flex flex-col max-h-[92vh] sm:max-h-[90vh] shadow-2xl relative overflow-hidden"
                              >
                                {/* Sticky Header */}
                                <div className="flex items-center justify-between p-5 sm:p-6 border-b border-white/10 shrink-0 bg-[#111111] z-10">
                                  <div>
                                    <h3 className="text-base sm:text-lg font-black text-white uppercase italic tracking-wider">Ad Promotion Checkout</h3>
                                    <p className="text-[10px] text-white/50 uppercase tracking-wider font-bold mt-0.5">Review banner & submit for approval</p>
                                  </div>
                                  <button
                                    onClick={() => setPendingAdData(null)}
                                    disabled={isPaying}
                                    className="p-1.5 hover:bg-white/10 text-white/60 hover:text-white rounded-xl transition-all cursor-pointer"
                                    aria-label="Close modal"
                                  >
                                    <X size={18} />
                                  </button>
                                </div>

                                {/* Scrollable Body */}
                                <div className="p-5 sm:p-6 overflow-y-auto space-y-4 flex-1 min-h-0 overscroll-contain">
                                  <div className="aspect-[16/9] w-full rounded-2xl overflow-hidden bg-black/50 border border-white/10 relative shrink-0">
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

                                  {/* Custom Lock Screen Notification Message Input Box */}
                                  <div className="space-y-1.5 bg-white/5 p-3.5 rounded-2xl border border-white/10">
                                    <label className="block text-xs font-bold text-white/90 flex items-center justify-between">
                                      <span className="flex items-center gap-1.5 text-amber-400">
                                        <Bell size={13} />
                                        Lock Screen Push Notification Message
                                      </span>
                                      <span className="text-[10px] text-white/40 normal-case font-normal">(Popup on customer phones)</span>
                                    </label>
                                    <textarea
                                      value={pendingAdData.message || ''}
                                      onChange={(e) => setPendingAdData({ ...pendingAdData, message: e.target.value })}
                                      placeholder="e.g. 🔥 Special 20% OFF all Burgers today! Tap to order now."
                                      rows={2}
                                      className="w-full bg-black/60 border border-white/15 rounded-xl p-3 text-xs text-white placeholder:text-white/30 focus:outline-none focus:border-primary transition-all resize-none font-medium leading-relaxed"
                                    />
                                    <p className="text-[10px] text-white/40">
                                      This custom message will pop up as a lock screen notification on customer devices. Clicking it opens your menu directly!
                                    </p>
                                  </div>

                                  {/* Lock Screen Notification Live Preview Box */}
                                  <div className="bg-stone-900/90 border border-white/10 rounded-2xl p-3.5 space-y-2 shadow-inner">
                                    <div className="flex items-center justify-between text-[10px] text-white/50 font-mono">
                                      <span className="flex items-center gap-1 text-primary font-bold">
                                        <Bell size={11} />
                                        Lock Screen Phone Notification Preview
                                      </span>
                                      <span>NOW</span>
                                    </div>
                                    <div className="flex items-start gap-3 bg-black/50 p-2.5 rounded-xl border border-white/10">
                                      <div className="w-9 h-9 rounded-xl bg-primary/20 border border-primary/30 flex items-center justify-center shrink-0 overflow-hidden">
                                        {restaurant.imageUrl ? (
                                          <img src={restaurant.imageUrl} alt="" className="w-full h-full object-cover" />
                                        ) : (
                                          <Bell className="text-primary" size={16} />
                                        )}
                                      </div>
                                      <div className="min-w-0 flex-1">
                                        <div className="flex items-center justify-between">
                                          <h5 className="text-xs font-black text-white truncate">{restaurant.name}</h5>
                                          <span className="text-[8px] bg-emerald-500/20 text-emerald-300 font-bold px-1.5 py-0.5 rounded uppercase">CRAVE DEAL</span>
                                        </div>
                                        <p className="text-[11px] text-white/90 font-medium leading-tight mt-0.5 line-clamp-2">
                                          {pendingAdData.message || `🔥 Special offer from ${restaurant.name}! Tap to open menu.`}
                                        </p>
                                        <div className="text-[9px] text-primary font-bold mt-1 flex items-center gap-1">
                                          <span>Tap opens restaurant menu</span>
                                          <span>➔</span>
                                        </div>
                                      </div>
                                    </div>
                                  </div>

                                  <div className="space-y-2.5 bg-white/5 p-3.5 rounded-2xl border border-white/10">
                                    <div className="flex items-center justify-between text-xs py-1.5 border-b border-white/5">
                                      <span className="text-white/40">Promo Rate Type</span>
                                      <span className="text-white font-bold">{pendingAdData.periodText}</span>
                                    </div>
                                    <div className="flex items-center justify-between text-xs py-1.5 border-b border-white/5">
                                      <span className="text-white/40">Amount Due</span>
                                      <span className="text-green-400 font-black text-sm">
                                        {freeOutletAdsRemaining > 0 ? (
                                          `🎁 FREE (${freeOutletAdsRemaining} Free Left)`
                                        ) : (
                                          `R ${(pendingAdData.price ?? 0).toFixed(2)}`
                                        )}
                                      </span>
                                    </div>
                                    <div className="flex items-center justify-between text-xs py-1.5 border-b border-white/5">
                                      <span className="text-white/40">Schedule Starts</span>
                                      <span className="text-white font-mono font-bold">
                                        {pendingAdData.activeFrom.toLocaleString([], { dateStyle: 'short', timeStyle: 'short' })}
                                      </span>
                                    </div>
                                    <div className="flex items-center justify-between text-xs py-1.5">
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

                                {/* Sticky Footer with Submit & Cancel Buttons */}
                                <div className="p-4 sm:p-5 border-t border-white/10 bg-[#141414] shrink-0 flex gap-3 z-10">
                                  <button
                                    type="button"
                                    disabled={isPaying}
                                    onClick={() => setPendingAdData(null)}
                                    className="flex-1 py-3 border border-white/10 hover:bg-white/5 active:bg-white/10 text-white text-xs font-black uppercase rounded-xl transition-all cursor-pointer"
                                  >
                                    Cancel
                                  </button>
                                  <button
                                    type="button"
                                    disabled={isPaying}
                                    onClick={handleSubmitAdBanner}
                                    className="flex-1 py-3 text-white text-xs font-black uppercase rounded-xl transition-all flex items-center justify-center gap-2 cursor-pointer shadow-lg bg-emerald-600 hover:bg-emerald-500 active:bg-emerald-700 disabled:opacity-50"
                                  >
                                    {isPaying ? (
                                      <>
                                        <Loader2 size={14} className="animate-spin" />
                                        Submitting to Admin...
                                      </>
                                    ) : (
                                      <>
                                        <Sparkles size={14} />
                                        Submit for Admin Approval
                                      </>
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
                                <div className="p-3 bg-black/40 border-t border-white/5 space-y-1">
                                  <div className="flex items-center gap-1 text-[10px] text-amber-400 font-bold">
                                    <Bell size={10} />
                                    <span>Lock Screen Notification Message:</span>
                                  </div>
                                  <p className="text-[11px] text-white/90 font-medium line-clamp-2 italic">
                                    "{ad.message || 'No notification message provided'}"
                                  </p>
                                </div>
                                <div className="p-3 flex items-center justify-between gap-2 mt-auto border-t border-white/5 bg-black/20">
                                  <span className="text-[9px] text-white/40 font-mono">
                                    {ad.createdAt ? new Date(ad.createdAt).toLocaleDateString() : ''}
                                  </span>
                                  <button
                                    onClick={() => handleDeleteAdImage(ad)}
                                    className="p-1.5 bg-red-500/10 hover:bg-red-500 text-red-400 hover:text-white rounded-lg transition-all cursor-pointer"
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
          {activeTab === 'emergency' && (
            <motion.div
              key="emergency"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
              className="space-y-6"
            >
              {(() => {
                const isLockActive = Boolean(restaurant?.weatherEmergencyLockOrders);
                const isCarsOnlyActive = Boolean(restaurant?.weatherEmergencyCarsOnly);
                const isDelayWarnActive = Boolean(restaurant?.weatherEmergencyDelayWarning);
                const anyEmergencyActive = isLockActive || isCarsOnlyActive || isDelayWarnActive;
                const activeReason = resolveEmergencyReason(restaurant);
                const activeReasonLabel = getEmergencyReasonLabel(activeReason);

                const reasonOptions: Array<{
                  id: EmergencyReason;
                  label: string;
                  hint: string;
                  icon: React.ReactNode;
                }> = [
                  {
                    id: 'weather',
                    label: 'Bad Weather',
                    hint: 'Heavy rain, storms, or unsafe road conditions',
                    icon: <CloudRain size={16} />,
                  },
                  {
                    id: 'high_volume',
                    label: 'High Order Volume',
                    hint: 'Busy kitchen or peak demand causing queues',
                    icon: <Zap size={16} />,
                  },
                  {
                    id: 'both',
                    label: 'Weather & High Volume',
                    hint: 'Both severe weather and high order load apply',
                    icon: <TriangleAlert size={16} />,
                  },
                ];

                return (
                  <div className="bg-white/5 border border-white/10 rounded-[2rem] p-6 sm:p-8 shadow-sm space-y-8">
                    {/* Header */}
                    <div className="flex flex-wrap items-start justify-between gap-4 border-b border-white/10 pb-6">
                      <div className="flex items-start gap-4">
                        <div
                          className={cn(
                            "w-12 h-12 rounded-2xl flex items-center justify-center border shrink-0",
                            anyEmergencyActive
                              ? "bg-amber-500/20 border-amber-400/40 text-amber-300"
                              : "bg-white/10 border-white/15 text-amber-300"
                          )}
                        >
                          <TriangleAlert size={22} />
                        </div>
                        <div>
                          <div className="flex items-center gap-2.5 flex-wrap">
                            <h2 className="text-lg sm:text-xl font-black uppercase tracking-tight text-white">
                              Emergency Action Panel
                            </h2>
                            <span
                              className={cn(
                                "px-3 py-1 rounded-full text-[10px] font-black uppercase tracking-widest border",
                                anyEmergencyActive
                                  ? "bg-amber-500/20 border-amber-400/40 text-amber-300"
                                  : "bg-emerald-500/15 border-emerald-500/30 text-emerald-300"
                              )}
                            >
                              {anyEmergencyActive ? `Active • ${activeReasonLabel}` : 'Normal Operations'}
                            </span>
                          </div>
                          <p className="text-xs text-white/60 font-medium mt-1 leading-relaxed">
                            Instant operational overrides during bad weather or high order volume without changing your daily schedule.
                          </p>
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() => setActiveTab('orders')}
                        className="px-4 py-2.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-white/80 hover:text-white text-xs font-bold flex items-center gap-2 transition-all whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <ArrowLeft size={14} />
                        Back to Orders
                      </button>
                    </div>

                    {/* Emergency Reason Picker */}
                    <div className="space-y-3">
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <div>
                          <h3 className="text-xs font-black uppercase tracking-widest text-white/80">
                            1. Select Active Reason
                          </h3>
                          <p className="text-[11px] text-white/50 mt-0.5">
                            Controls the reason shown to customers in pop-up warnings, restaurant cards, locks, and live tracking.
                          </p>
                        </div>
                        {weatherToggleBusy === 'weatherEmergencyReason' && (
                          <span className="inline-flex items-center gap-1.5 text-[11px] text-amber-300 font-bold">
                            <Loader2 size={13} className="animate-spin" />
                            Updating reason...
                          </span>
                        )}
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                        {reasonOptions.map((opt) => {
                          const isSelected = activeReason === opt.id;
                          return (
                            <button
                              key={opt.id}
                              type="button"
                              disabled={Boolean(weatherToggleBusy)}
                              onClick={() => handleSetEmergencyReason(opt.id)}
                              className={cn(
                                "p-4 rounded-2xl border text-left transition-all flex items-start gap-3 cursor-pointer disabled:opacity-60 min-h-[76px]",
                                isSelected
                                  ? "bg-amber-500/15 border-amber-400/60 text-white shadow-sm"
                                  : "bg-black/35 border-white/10 text-white/75 hover:border-white/25 hover:bg-black/45"
                              )}
                            >
                              <span
                                className={cn(
                                  "w-9 h-9 rounded-xl flex items-center justify-center shrink-0 border",
                                  isSelected
                                    ? "bg-amber-400 text-stone-950 border-amber-300"
                                    : "bg-white/10 text-white/60 border-white/10"
                                )}
                              >
                                {opt.icon}
                              </span>
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center justify-between gap-2">
                                  <span className="text-xs font-black uppercase tracking-wide text-white">
                                    {opt.label}
                                  </span>
                                  {isSelected && (
                                    <CheckCircle size={15} className="text-amber-300 shrink-0" />
                                  )}
                                </div>
                                <p className="text-[11px] text-white/55 leading-snug mt-1">
                                  {opt.hint}
                                </p>
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {/* Emergency Control Toggles */}
                    <div className="space-y-3">
                      <div>
                        <h3 className="text-xs font-black uppercase tracking-widest text-white/80">
                          2. Emergency Overrides
                        </h3>
                        <p className="text-[11px] text-white/50 mt-0.5">
                          Toggle any control immediately. Updates apply live across menus, checkout, and driver dispatch.
                        </p>
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                        {/* 1. Temporary Lock Orders */}
                        <button
                          type="button"
                          disabled={weatherToggleBusy === 'weatherEmergencyLockOrders'}
                          onClick={() => handleToggleWeatherAction('weatherEmergencyLockOrders')}
                          className={cn(
                            "p-5 rounded-2xl border text-left transition-all flex flex-col justify-between gap-4 cursor-pointer disabled:opacity-60 min-h-[144px]",
                            isLockActive
                              ? "bg-red-500/20 border-red-400/60"
                              : "bg-black/35 border-white/10 hover:border-white/25 hover:bg-black/45"
                          )}
                        >
                          <div className="flex items-center justify-between gap-2 w-full">
                            <span
                              className={cn(
                                "w-9 h-9 rounded-xl flex items-center justify-center shrink-0 border",
                                isLockActive
                                  ? "bg-red-500 text-white border-red-400"
                                  : "bg-white/10 text-red-300 border-white/10"
                              )}
                            >
                              {weatherToggleBusy === 'weatherEmergencyLockOrders' ? (
                                <Loader2 size={16} className="animate-spin" />
                              ) : (
                                <Lock size={16} />
                              )}
                            </span>
                            <span
                              className={cn(
                                "px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-widest border whitespace-nowrap shrink-0",
                                isLockActive
                                  ? "bg-red-500 text-white border-red-400"
                                  : "bg-white/10 text-white/50 border-white/10"
                              )}
                            >
                              {isLockActive ? 'Locked ON' : 'OFF'}
                            </span>
                          </div>
                          <div>
                            <div className="text-sm font-black uppercase tracking-wide text-white">
                              Temporary Lock Orders
                            </div>
                            <p className="text-xs text-white/65 leading-relaxed mt-1">
                              Temporarily locks the &quot;+ Add to Selection&quot; button while keeping menus viewable.
                            </p>
                          </div>
                        </button>

                        {/* 2. Only Cars Delivery & Vehicle Prices */}
                        <button
                          type="button"
                          disabled={weatherToggleBusy === 'weatherEmergencyCarsOnly'}
                          onClick={() => handleToggleWeatherAction('weatherEmergencyCarsOnly')}
                          className={cn(
                            "p-5 rounded-2xl border text-left transition-all flex flex-col justify-between gap-4 cursor-pointer disabled:opacity-60 min-h-[144px]",
                            isCarsOnlyActive
                              ? "bg-sky-500/20 border-sky-400/60"
                              : "bg-black/35 border-white/10 hover:border-white/25 hover:bg-black/45"
                          )}
                        >
                          <div className="flex items-center justify-between gap-2 w-full">
                            <span
                              className={cn(
                                "w-9 h-9 rounded-xl flex items-center justify-center shrink-0 border",
                                isCarsOnlyActive
                                  ? "bg-sky-500 text-stone-950 border-sky-300"
                                  : "bg-white/10 text-sky-300 border-white/10"
                              )}
                            >
                              {weatherToggleBusy === 'weatherEmergencyCarsOnly' ? (
                                <Loader2 size={16} className="animate-spin" />
                              ) : (
                                <Car size={16} />
                              )}
                            </span>
                            <span
                              className={cn(
                                "px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-widest border whitespace-nowrap shrink-0",
                                isCarsOnlyActive
                                  ? "bg-sky-400 text-stone-950 border-sky-300"
                                  : "bg-white/10 text-white/50 border-white/10"
                              )}
                            >
                              {isCarsOnlyActive ? 'Cars Only ON' : 'OFF'}
                            </span>
                          </div>
                          <div>
                            <div className="text-sm font-black uppercase tracking-wide text-white">
                              Only Cars Delivery &amp; Prices
                            </div>
                            <p className="text-xs text-white/65 leading-relaxed mt-1">
                              Dispatches cars only and charges Cars &amp; Scooters pricing regardless of the &lt;3km rule.
                            </p>
                          </div>
                        </button>

                        {/* 3. Warn Delayed Deliveries */}
                        <button
                          type="button"
                          disabled={weatherToggleBusy === 'weatherEmergencyDelayWarning'}
                          onClick={() => handleToggleWeatherAction('weatherEmergencyDelayWarning')}
                          className={cn(
                            "p-5 rounded-2xl border text-left transition-all flex flex-col justify-between gap-4 cursor-pointer disabled:opacity-60 min-h-[144px]",
                            isDelayWarnActive
                              ? "bg-amber-500/20 border-amber-400/60"
                              : "bg-black/35 border-white/10 hover:border-white/25 hover:bg-black/45"
                          )}
                        >
                          <div className="flex items-center justify-between gap-2 w-full">
                            <span
                              className={cn(
                                "w-9 h-9 rounded-xl flex items-center justify-center shrink-0 border",
                                isDelayWarnActive
                                  ? "bg-amber-500 text-stone-950 border-amber-300"
                                  : "bg-white/10 text-amber-300 border-white/10"
                              )}
                            >
                              {weatherToggleBusy === 'weatherEmergencyDelayWarning' ? (
                                <Loader2 size={16} className="animate-spin" />
                              ) : (
                                <TriangleAlert size={16} />
                              )}
                            </span>
                            <span
                              className={cn(
                                "px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-widest border whitespace-nowrap shrink-0",
                                isDelayWarnActive
                                  ? "bg-amber-400 text-stone-950 border-amber-300"
                                  : "bg-white/10 text-white/50 border-white/10"
                              )}
                            >
                              {isDelayWarnActive ? 'Warning ON' : 'OFF'}
                            </span>
                          </div>
                          <div>
                            <div className="text-sm font-black uppercase tracking-wide text-white">
                              Warn Delayed Deliveries
                            </div>
                            <p className="text-xs text-white/65 leading-relaxed mt-1">
                              Notifies all active &amp; new customers that arrivals will be delayed, this due to weather or high volume of orders
                            </p>
                          </div>
                        </button>
                      </div>
                    </div>

                    {/* Customer Notification Behavior Note */}
                    <div className="flex items-start gap-3 p-4 rounded-2xl bg-black/30 border border-white/10 text-xs text-white/70">
                      <Bell size={16} className="text-amber-300 shrink-0 mt-0.5" />
                      <p className="leading-relaxed">
                        When <strong className="text-white">Warn Delayed Deliveries</strong> is active, customers opening your restaurant immediately see a pop-up warning before adding any items, while active orders and checkout show the <strong className="text-amber-300">{activeReasonLabel}</strong> delay notice.
                      </p>
                    </div>
                  </div>
                );
              })()}
            </motion.div>
          )}
        </AnimatePresence>
      </main>
      </div>

      {/* Menu Page Editor Modal */}
      <AnimatePresence>
        {(isAddingMenu || editingMenu) && (
          <MenuEditorModal
            initialData={editingMenu || undefined}
            onSave={handleSaveMenu}
            onCancel={() => {
              setEditingMenu(null);
              setIsAddingMenu(false);
            }}
          />
        )}
      </AnimatePresence>

      {/* Product Editor Modal */}
      <AnimatePresence>
        {(isAddingProduct || editingProduct) && (
          <ProductEditor 
            initialData={editingProduct || undefined}
            menus={activeMenus}
            defaultMenuId={defaultProductMenuId}
            commissionPercentage={currentCommissionRate}
            onSave={handleSaveProduct}
            onCancel={() => {
              setEditingProduct(null);
              setIsAddingProduct(false);
              setDefaultProductMenuId('');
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
          <PopUpExtraEditor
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

      {/* Custom Preparation Time Modal */}
      <AnimatePresence>
        {prepModalOrder && (
          <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-md flex items-center justify-center p-4">
            <motion.form
              onSubmit={handleConfirmPrepTime}
              initial={{ opacity: 0, scale: 0.96 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.96 }}
              className="bg-[#141414] border border-white/15 rounded-3xl p-6 max-w-md w-full space-y-5 shadow-2xl"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="w-11 h-11 rounded-2xl bg-primary/15 border border-primary/30 text-primary flex items-center justify-center shrink-0">
                    <Clock size={20} />
                  </div>
                  <div>
                    <h3 className="text-base font-black text-white uppercase tracking-tight">
                      Estimated Preparation Time
                    </h3>
                    <p className="text-xs text-white/60 font-mono">
                      Order #{prepModalOrder.id.slice(-6).toUpperCase()} • {prepModalOrder.customerName}
                    </p>
                  </div>
                </div>
                {prepModalOrder.status === 'preparing' && (
                  <button
                    type="button"
                    onClick={() => {
                      if (prepModalOrder.assignmentStatus === 'awaiting_prep_time') {
                        setDeferredPrepOrderIds(prev => prev.includes(prepModalOrder.id) ? prev : [...prev, prepModalOrder.id]);
                      }
                      setPrepModalOrder(null);
                    }}
                    className="p-2 rounded-xl text-white/50 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
                    aria-label="Close preparation time modal"
                  >
                    <X size={18} />
                  </button>
                )}
              </div>

              <div className="bg-white/[0.03] border border-white/10 rounded-2xl p-3 space-y-1 max-h-36 overflow-y-auto">
                <span className="text-[10px] font-black uppercase tracking-wider text-white/50 block">
                  Order Items ({prepModalOrder.items.length})
                </span>
                {prepModalOrder.items.map((item, idx) => (
                  <div key={idx} className="text-xs text-white/85 font-medium flex justify-between gap-2">
                    <span className="truncate">{item.quantity}x {item.name}</span>
                  </div>
                ))}
              </div>

              <div className="space-y-2">
                <label htmlFor="custom-prep-minutes-input" className="block text-xs font-bold text-white/80">
                  Kitchen preparation time (minutes)
                </label>
                <input
                  id="custom-prep-minutes-input"
                  type="number"
                  min={1}
                  max={180}
                  step={1}
                  autoFocus
                  required
                  placeholder="Enter minutes (e.g. 18)"
                  value={prepMinutesInput}
                  onChange={(e) => {
                    setPrepMinutesInput(e.target.value);
                    if (prepTimeError) setPrepTimeError(null);
                  }}
                  className="w-full min-h-[48px] px-4 py-3 rounded-2xl bg-black/50 border border-white/15 focus:border-primary focus:outline-none text-white font-mono tabular-nums text-lg font-bold"
                />
                <p className="text-[11px] text-white/55 leading-relaxed">
                  {isPickupOrderRecord(prepModalOrder)
                    ? 'The customer will see a live countdown until pick up is ready.'
                    : 'Driver requests are timed to reach the restaurant roughly 5 minutes before food is ready, and any same-route orders ready within 5 minutes will be offered for batching.'}
                </p>
                {prepTimeError && (
                  <p className="text-xs font-semibold text-red-400">{prepTimeError}</p>
                )}
              </div>

              <div className="flex items-center justify-end gap-2.5 pt-1">
                <button
                  type="button"
                  disabled={isSavingPrepTime}
                  onClick={() => {
                    if (prepModalOrder.status === 'preparing' && prepModalOrder.assignmentStatus === 'awaiting_prep_time') {
                      setDeferredPrepOrderIds(prev => prev.includes(prepModalOrder.id) ? prev : [...prev, prepModalOrder.id]);
                    }
                    setPrepModalOrder(null);
                  }}
                  className="min-h-[44px] px-4 py-2.5 rounded-xl bg-white/10 hover:bg-white/15 text-white text-xs font-bold uppercase tracking-wider whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {prepModalOrder.status === 'preparing' ? 'Later' : 'Cancel'}
                </button>
                <button
                  type="submit"
                  disabled={isSavingPrepTime}
                  className="min-h-[44px] px-5 py-2.5 rounded-xl bg-primary hover:opacity-95 disabled:opacity-60 text-white text-xs font-black uppercase tracking-wider flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {isSavingPrepTime ? <Loader2 size={14} className="animate-spin" /> : <CheckCircle size={14} />}
                  {isSavingPrepTime ? 'Saving...' : 'Confirm & Schedule'}
                </button>
              </div>
            </motion.form>
          </div>
        )}
      </AnimatePresence>

      {/* Smart Batch Match Approval Pop-Up Modal */}
      <AnimatePresence>
        {batchProposalModal && (
          <div className="fixed inset-0 z-50 bg-black/85 backdrop-blur-md flex items-center justify-center p-4">
            <motion.div
              initial={{ opacity: 0, scale: 0.96 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.96 }}
              className="bg-[#141414] border border-white/15 rounded-3xl p-6 max-w-2xl w-full max-h-[90vh] flex flex-col gap-5 shadow-2xl"
            >
              <div className="flex items-start justify-between gap-3 shrink-0">
                <div className="flex items-center gap-3">
                  <div className="w-11 h-11 rounded-2xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-400 flex items-center justify-center shrink-0">
                    <Layers size={20} />
                  </div>
                  <div>
                    <h3 className="text-base font-black text-white uppercase tracking-tight">
                      Smart Batch Match Found ({batchProposalModal.evaluation.orderedOrders.length} Orders)
                    </h3>
                    <p className="text-xs text-white/65">
                      Same direction, under 2.5 km detour, and ready within 5 minutes. Check bag space below before approving.
                    </p>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2.5 shrink-0">
                <div className="bg-white/[0.04] border border-white/10 rounded-xl px-3 py-2">
                  <span className="text-[10px] font-bold uppercase text-white/50 block">Route Cone</span>
                  <span className="text-sm font-mono tabular-nums font-bold text-white">
                    {Math.round(batchProposalModal.evaluation.maxBearingSpreadDeg)}° / 45°
                  </span>
                </div>
                <div className="bg-white/[0.04] border border-white/10 rounded-xl px-3 py-2">
                  <span className="text-[10px] font-bold uppercase text-white/50 block">Extra Detour</span>
                  <span className="text-sm font-mono tabular-nums font-bold text-emerald-300">
                    +{batchProposalModal.evaluation.detourKm.toFixed(2)} km
                  </span>
                </div>
                <div className="bg-white/[0.04] border border-white/10 rounded-xl px-3 py-2">
                  <span className="text-[10px] font-bold uppercase text-white/50 block">Ready Gap</span>
                  <span className="text-sm font-mono tabular-nums font-bold text-amber-300">
                    {batchProposalModal.evaluation.readyGapMinutes.toFixed(1)} min
                  </span>
                </div>
              </div>

              <div className="overflow-y-auto space-y-3 pr-1">
                {batchProposalModal.evaluation.orderedOrders.map((ord, idx) => {
                  const isAnchor = ord.id === batchProposalModal.anchorOrder.id;
                  const restLoc = ord.pickupLocation && isValidCoordinates(ord.pickupLocation.lat, ord.pickupLocation.lng)
                    ? ord.pickupLocation
                    : { lat: Number(restaurant?.lat || ord.location?.lat || 0), lng: Number(restaurant?.lng || ord.location?.lng || 0) };
                  const kmOut = isValidCoordinates(restLoc.lat, restLoc.lng) && isValidCoordinates(ord.location?.lat, ord.location?.lng)
                    ? getHaversineDistance(restLoc, ord.location).toFixed(1)
                    : null;

                  return (
                    <div key={ord.id} className="bg-white/[0.03] border border-white/10 rounded-2xl p-4 space-y-3">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="space-y-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="px-2 py-0.5 rounded bg-white/10 text-white font-mono text-[10px] font-bold uppercase">
                              Stop {idx + 1}
                            </span>
                            <span className="font-mono text-xs font-bold text-white">
                              #{ord.id.slice(-6).toUpperCase()}
                            </span>
                            {isAnchor && (
                              <span className="px-2 py-0.5 rounded bg-primary/20 border border-primary/30 text-primary text-[10px] font-bold uppercase">
                                New Order
                              </span>
                            )}
                            {ord.estimatedReadyAt && (
                              <span className="text-[11px] font-mono tabular-nums text-amber-300">
                                Ready ~{new Date(ord.estimatedReadyAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                              </span>
                            )}
                          </div>
                          <p className="text-xs font-semibold text-white/90 truncate">
                            {ord.customerName} — {ord.location?.address || 'Address on map'}
                            {kmOut ? ` (${kmOut} km)` : ''}
                          </p>
                        </div>

                        {!isAnchor && (
                          <button
                            type="button"
                            disabled={isApplyingBatchProposal}
                            onClick={() => void handleRemoveCandidateFromProposal(ord.id)}
                            className="min-h-[36px] px-3 py-1.5 rounded-xl bg-red-500/10 hover:bg-red-500/20 border border-red-500/25 text-red-300 text-[11px] font-bold flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
                          >
                            <X size={13} />
                            Remove
                          </button>
                        )}
                      </div>

                      <div className="bg-black/35 border border-white/10 rounded-xl p-3 space-y-1.5">
                        <span className="text-[10px] font-black uppercase tracking-wider text-white/50 block">
                          Items in Order (Bag Capacity Check)
                        </span>
                        {ord.items.map((item, iIdx) => (
                          <div key={iIdx} className="text-xs text-white/90">
                            <span className="font-bold">{item.quantity}x {item.name}</span>
                            {item.optionsText && (
                              <span className="text-white/60 ml-1.5">({item.optionsText})</span>
                            )}
                            {Array.isArray(item.selectedAddOns) && item.selectedAddOns.length > 0 && (
                              <span className="text-amber-300/90 ml-1.5">• {item.selectedAddOns.join(', ')}</span>
                            )}
                            {Array.isArray(item.selectedExtras) && item.selectedExtras.length > 0 && (
                              <span className="text-emerald-300/90 ml-1.5">
                                • +{item.selectedExtras.map(ex => `${ex.quantity && ex.quantity > 1 ? `${ex.quantity}x ` : ''}${ex.name}`).join(', ')}
                              </span>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="flex flex-wrap items-center justify-end gap-3 pt-2 border-t border-white/10 shrink-0">
                <button
                  type="button"
                  disabled={isApplyingBatchProposal}
                  onClick={() => void handleRejectSmartBatchProposal()}
                  className="min-h-[44px] px-4 py-2.5 rounded-xl bg-white/10 hover:bg-white/15 text-white text-xs font-bold uppercase tracking-wider whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Reject &amp; Keep Separate
                </button>
                <button
                  type="button"
                  disabled={isApplyingBatchProposal}
                  onClick={() => void handleApproveSmartBatchProposal()}
                  className="min-h-[44px] px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white text-xs font-black uppercase tracking-wider flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {isApplyingBatchProposal ? <Loader2 size={14} className="animate-spin" /> : <CheckCircle size={14} />}
                  {isApplyingBatchProposal ? 'Approving...' : 'Approve Batch'}
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* In-App Delete Confirmation Modal (works in iframes & mobile WebViews without native confirm()) */}
      <AnimatePresence>
        {pendingDeleteTarget && (
          <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-md flex items-center justify-center p-4">
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="bg-[#141414] border border-red-500/30 rounded-3xl p-6 max-w-md w-full space-y-5 shadow-2xl"
            >
              <div className="flex items-center gap-3">
                <div className="p-3 rounded-2xl bg-red-500/15 border border-red-500/30 text-red-400 shrink-0">
                  <Trash2 size={20} />
                </div>
                <div>
                  <h3 className="text-lg font-black text-white uppercase tracking-tight">
                    Delete {pendingDeleteTarget.type === 'product' ? 'Menu Item' : pendingDeleteTarget.type === 'menu' ? 'Menu Page' : pendingDeleteTarget.type === 'addon' ? 'Add-On Group' : pendingDeleteTarget.type === 'popup_extra' ? 'Pop-Up Extra' : 'Extra Group'}
                  </h3>
                  <p className="text-xs text-white/60 font-bold truncate max-w-[260px]">
                    {pendingDeleteTarget.name}
                  </p>
                </div>
              </div>

              <p className="text-xs text-white/75 leading-relaxed">
                {pendingDeleteTarget.description}
              </p>

              <div className="flex items-center justify-end gap-3 pt-2">
                <button
                  type="button"
                  disabled={isDeletingMenuTarget}
                  onClick={() => setPendingDeleteTarget(null)}
                  className="px-4 py-2.5 rounded-xl bg-white/10 hover:bg-white/15 text-white text-xs font-bold uppercase tracking-wider transition-colors cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={isDeletingMenuTarget}
                  onClick={handleConfirmPendingMenuDelete}
                  className="px-5 py-2.5 rounded-xl bg-red-600 hover:bg-red-700 disabled:opacity-60 text-white text-xs font-black uppercase tracking-wider transition-colors flex items-center gap-2 cursor-pointer"
                >
                  {isDeletingMenuTarget ? <Loader2 size={14} className="animate-spin" /> : <Trash2 size={14} />}
                  {isDeletingMenuTarget ? 'Deleting...' : 'Delete'}
                </button>
              </div>
            </motion.div>
          </div>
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
                            isRestaurantOpen(rest) ? 'bg-green-500/20 text-green-400 border border-green-500/30' : 'bg-red-500/20 text-red-400 border border-red-500/30'
                          }`}>
                            {isRestaurantOpen(rest) ? 'Open' : 'Closed'}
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

      {/* Order Client Messaging Modal */}
      <AnimatePresence>
        {activeChatOrder && (
          <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-md flex items-center justify-center p-4">
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 16 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 16 }}
              className="bg-[#121212] border border-white/15 rounded-[2rem] w-full max-w-lg max-h-[88vh] flex flex-col overflow-hidden shadow-2xl text-white"
            >
              <div className="p-5 sm:p-6 border-b border-white/10 bg-white/5 flex items-start justify-between gap-3 shrink-0">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[10px] font-black uppercase tracking-widest px-2.5 py-0.5 rounded-full bg-indigo-500/20 text-indigo-300 border border-indigo-400/30">
                      Order #{activeChatOrder.id.slice(-6).toUpperCase()}
                    </span>
                    <span className={cn(
                      "text-[10px] font-black uppercase tracking-widest px-2.5 py-0.5 rounded-full border",
                      isPickupOrderRecord(activeChatOrder)
                        ? "bg-emerald-500/20 text-emerald-300 border-emerald-400/40"
                        : "bg-blue-500/20 text-blue-300 border-blue-400/40"
                    )}>
                      {isPickupOrderRecord(activeChatOrder) ? '🛍️ Pick Up' : '🚚 Delivery'}
                    </span>
                  </div>
                  <h3 className="text-lg font-black uppercase italic tracking-tight mt-1.5">
                    Message {activeChatOrder.customerName || 'Client'}
                  </h3>
                  <p className="text-[11px] text-white/50 mt-0.5">
                    Clients can only reply after you send them a message regarding this order.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setChatOrderId(null);
                    setOrderChatFeedback(null);
                  }}
                  className="p-2 hover:bg-white/10 rounded-full text-white/60 hover:text-white transition-colors cursor-pointer"
                >
                  <X size={20} />
                </button>
              </div>

              {/* Conversation Thread */}
              <div className="flex-1 overflow-y-auto p-5 space-y-3 bg-[#0b0b0b]">
                {orderChatMessages.length === 0 ? (
                  <div className="text-center py-10 px-4 border border-dashed border-white/10 rounded-2xl bg-white/[0.02]">
                    <MessageSquare size={28} className="text-indigo-400/60 mx-auto mb-2" />
                    <p className="text-xs font-bold text-white/70">No messages sent on this order yet.</p>
                    <p className="text-[11px] text-white/40 mt-1">
                      Send an update below. Once sent, the customer will receive a notification and a Reply button on their order tracker.
                    </p>
                  </div>
                ) : (
                  orderChatMessages.map((msg) => {
                    const isRestaurant = msg.senderRole === 'restaurant';
                    return (
                      <div
                        key={msg.id}
                        className={cn(
                          "flex flex-col max-w-[85%]",
                          isRestaurant ? "ml-auto items-end" : "mr-auto items-start"
                        )}
                      >
                        <span className="text-[10px] font-bold text-white/45 mb-1 px-1">
                          {isRestaurant ? `${msg.senderName || 'You'} (Restaurant)` : `${msg.senderName || activeChatOrder.customerName || 'Client'} (Reply)`}
                        </span>
                        <div
                          className={cn(
                            "px-4 py-2.5 rounded-2xl text-xs leading-relaxed font-medium break-words",
                            isRestaurant
                              ? "bg-indigo-600 text-white rounded-br-sm"
                              : "bg-white/10 text-white border border-white/15 rounded-bl-sm"
                          )}
                        >
                          {msg.text}
                        </div>
                        <span className="text-[9px] text-white/35 mt-1 px-1">
                          {new Date(msg.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                        </span>
                      </div>
                    );
                  })
                )}
                <div ref={orderChatEndRef} />
              </div>

              {/* Quick Update Templates + Send Form */}
              <div className="p-4 sm:p-5 border-t border-white/10 bg-[#141414] space-y-3 shrink-0">
                <div className="flex flex-wrap gap-1.5">
                  {[
                    "We're freshly preparing your order now.",
                    "An item is out of stock — which substitute would you prefer?",
                    isPickupOrderRecord(activeChatOrder)
                      ? "Your order is ready for pick up at our counter!"
                      : "Your order is packed and awaiting driver pick up."
                  ].map((template) => (
                    <button
                      key={template}
                      type="button"
                      disabled={isSendingOrderMessage}
                      onClick={() => handleSendOrderChatMessage(undefined, template)}
                      className="text-[10px] font-bold px-2.5 py-1.5 rounded-xl bg-white/5 hover:bg-indigo-500/20 border border-white/10 hover:border-indigo-400/40 text-white/75 hover:text-white transition-all cursor-pointer disabled:opacity-50 text-left"
                    >
                      {template}
                    </button>
                  ))}
                </div>

                {orderChatFeedback && (
                  <div className={cn(
                    "px-3 py-2 rounded-xl text-[11px] font-bold border",
                    orderChatFeedback.type === 'success'
                      ? "bg-emerald-500/15 border-emerald-500/30 text-emerald-300"
                      : "bg-red-500/15 border-red-500/30 text-red-300"
                  )}>
                    {orderChatFeedback.text}
                  </div>
                )}

                <form onSubmit={(e) => handleSendOrderChatMessage(e)} className="flex items-end gap-2">
                  <textarea
                    value={orderChatInput}
                    onChange={(e) => setOrderChatInput(e.target.value)}
                    placeholder={`Write a message to ${activeChatOrder.customerName || 'the client'} about Order #${activeChatOrder.id.slice(-6).toUpperCase()}...`}
                    rows={2}
                    className="flex-1 bg-[#0a0a0a] border border-white/15 focus:border-indigo-400 rounded-2xl p-3 text-xs text-white placeholder:text-white/35 outline-none resize-none"
                  />
                  <button
                    type="submit"
                    disabled={isSendingOrderMessage || !orderChatInput.trim()}
                    className="px-4 py-3.5 bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white rounded-2xl font-black text-xs uppercase tracking-wider flex items-center gap-1.5 cursor-pointer shrink-0 shadow-lg"
                  >
                    {isSendingOrderMessage ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />}
                    <span>Send</span>
                  </button>
                </form>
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
  const buildMergedSchedule = (incoming?: OperatingSchedule): OperatingSchedule => ({
    monday: { ...DEFAULT_OPERATING_SCHEDULE.monday, ...(incoming?.monday || {}) },
    tuesday: { ...DEFAULT_OPERATING_SCHEDULE.tuesday, ...(incoming?.tuesday || {}) },
    wednesday: { ...DEFAULT_OPERATING_SCHEDULE.wednesday, ...(incoming?.wednesday || {}) },
    thursday: { ...DEFAULT_OPERATING_SCHEDULE.thursday, ...(incoming?.thursday || {}) },
    friday: { ...DEFAULT_OPERATING_SCHEDULE.friday, ...(incoming?.friday || {}) },
    saturday: { ...DEFAULT_OPERATING_SCHEDULE.saturday, ...(incoming?.saturday || {}) },
    sunday: { ...DEFAULT_OPERATING_SCHEDULE.sunday, ...(incoming?.sunday || {}) },
  });

  const [localSchedule, setLocalSchedule] = useState<OperatingSchedule>(() => buildMergedSchedule(schedule));
  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);

  useEffect(() => {
    setLocalSchedule(buildMergedSchedule(schedule));
  }, [schedule]);

  const handleChange = (day: keyof OperatingSchedule, field: keyof OperatingHours, value: any) => {
    setSavedNotice(false);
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
    setSavedNotice(false);
    try {
      await onSave(localSchedule);
      setSavedNotice(true);
      setTimeout(() => setSavedNotice(false), 4000);
    } finally {
      setSaving(false);
    }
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
      {savedNotice && (
        <div className="p-3 bg-emerald-500/15 border border-emerald-500/30 rounded-xl text-xs font-bold text-emerald-300 flex items-center gap-2">
          <CheckCircle size={15} className="shrink-0" />
          <span>Operating hours saved! Store status now updates automatically on this schedule.</span>
        </div>
      )}
      <button 
        onClick={handleSave}
        disabled={saving}
        className="w-full py-4 bg-primary text-white rounded-2xl font-black uppercase tracking-widest hover:opacity-95 transition-all shadow-lg flex items-center justify-center gap-2 cursor-pointer"
      >
        {saving ? <Loader2 className="animate-spin" size={18} /> : 'Save Operating Schedule'}
      </button>
    </div>
  );
}

function ProductEditor({ initialData, menus = [], defaultMenuId = '', commissionPercentage = 7, onSave, onCancel }: { 
  initialData?: FoodProduct; 
  menus?: RestaurantMenu[];
  defaultMenuId?: string;
  commissionPercentage?: number;
  onSave: (data: Partial<FoodProduct>) => Promise<void>; 
  onCancel: () => void;
}) {
  const initialOriginalPrice = typeof initialData?.originalPrice === 'number' && initialData.originalPrice > 0
    ? initialData.originalPrice
    : (initialData?.price || 0);
  const [formData, setFormData] = useState<Partial<FoodProduct>>({
    name: initialData?.name || '',
    description: initialData?.description || '',
    price: calculatePriceWithCommission(initialOriginalPrice, commissionPercentage),
    category: initialData?.category || '',
    menuId: initialData?.menuId || defaultMenuId || '',
    menuName: initialData?.menuName || menus.find(m => m.id === (initialData?.menuId || defaultMenuId))?.name || '',
    imageUrl: initialData?.imageUrl || '',
    isActive: initialData?.isActive ?? true,
    isAdultOnly: initialData?.isAdultOnly ?? false,
    ...initialData,
    originalPrice: initialOriginalPrice,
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

    // Allow selecting files up to 20MB, but target compression to 0.5MB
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
                <label className="block text-[10px] font-black uppercase text-white/40 tracking-widest mb-2">Original Price (R)</label>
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
                  className="w-full p-4 bg-[#0c0c0c] border border-white/10 text-white rounded-2xl focus:border-primary outline-none font-bold"
                />
              </div>
              <div>
                <label className="block text-[10px] font-black uppercase text-white/40 tracking-widest mb-2">Category Tag</label>
                <input 
                  type="text"
                  value={formData.category}
                  onChange={e => setFormData({ ...formData, category: e.target.value })}
                  placeholder="e.g. Mains, Sides"
                  className="w-full p-4 bg-[#0c0c0c] border border-white/10 text-white rounded-2xl focus:border-primary outline-none font-bold"
                />
              </div>
              <div className="col-span-2 bg-white/5 border border-white/10 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-0.5">
                  <div className="text-[10px] font-black uppercase tracking-widest text-white/45">
                    Auto Commission Markup ({commissionPercentage}%)
                  </div>
                  <div className="text-xs text-white/75 font-mono">
                    Original {formatCurrency(originalPriceValue)} + Fee {formatCurrency(commissionFeeAmount)}
                  </div>
                </div>
                <div className="text-right">
                  <div className="text-[9px] font-black uppercase tracking-widest text-emerald-400">
                    Final Menu Price
                  </div>
                  <div className="text-lg font-black text-emerald-300 font-mono">
                    {formatCurrency(computedFinalPrice)}
                  </div>
                </div>
              </div>
              {menus.length > 0 && (
                <div className="col-span-2">
                  <label className="block text-[10px] font-black uppercase text-indigo-300 tracking-widest mb-2">
                    Menu Page (Customer View)
                  </label>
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
                    className="w-full p-4 bg-[#0c0c0c] border border-indigo-500/30 text-white rounded-2xl focus:border-indigo-400 outline-none font-bold"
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

            {/* +18 Age Restricted Product Toggle */}
            <div 
              onClick={() => setFormData(prev => ({ ...prev, isAdultOnly: !prev.isAdultOnly }))}
              className={cn(
                "rounded-3xl p-5 border transition-all cursor-pointer flex items-center justify-between gap-4 select-none",
                formData.isAdultOnly
                  ? "bg-red-500/15 border-red-500/40 shadow-lg shadow-red-500/10"
                  : "bg-white/5 border-white/10 hover:border-white/20"
              )}
            >
              <div className="flex items-center gap-3.5">
                <div className={cn(
                  "w-11 h-11 rounded-2xl flex items-center justify-center font-black text-xs shrink-0 border transition-colors",
                  formData.isAdultOnly
                    ? "bg-red-600 text-white border-red-400"
                    : "bg-white/10 text-white/60 border-white/10"
                )}>
                  +18
                </div>
                <div>
                  <h4 className={cn(
                    "text-xs font-black uppercase tracking-wider",
                    formData.isAdultOnly ? "text-red-400" : "text-white"
                  )}>
                    +18 Restricted Product (Alcohol / Adult-Only)
                  </h4>
                  <p className="text-[10px] text-white/50 mt-0.5 leading-relaxed">
                    Toggle ON if this product contains alcohol or is restricted for minors. Locked automatically under Parental Control.
                  </p>
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={Boolean(formData.isAdultOnly)}
                onClick={(e) => {
                  e.stopPropagation();
                  setFormData(prev => ({ ...prev, isAdultOnly: !prev.isAdultOnly }));
                }}
                className={cn(
                  "relative inline-flex h-7 w-12 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out",
                  formData.isAdultOnly ? "bg-red-600" : "bg-white/20"
                )}
              >
                <span
                  className={cn(
                    "pointer-events-none inline-block h-6 w-6 transform rounded-full bg-white shadow-md ring-0 transition duration-200 ease-in-out",
                    formData.isAdultOnly ? "translate-x-5" : "translate-x-0"
                  )}
                />
              </button>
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
                  {formData.salePrice >= computedFinalPrice ? (
                    <p className="text-[10px] font-bold text-red-400">
                      ⚠️ Sale price must be lower than the final menu price ({formatCurrency(computedFinalPrice)})
                    </p>
                  ) : !formData.saleEndDate ? (
                    <p className="text-[10px] font-bold text-amber-400">
                      ⚠️ Please set a sale end date so the price can automatically revert after the promotion.
                    </p>
                  ) : (
                    <div className="flex items-center justify-between text-xs font-bold text-emerald-400 bg-emerald-500/10 p-3 rounded-xl border border-emerald-500/20">
                      <span className="flex items-center gap-1.5">
                        <Sparkles size={14} />
                        Save {formatCurrency(computedFinalPrice - formData.salePrice)} ({Math.round(((computedFinalPrice - formData.salePrice) / (computedFinalPrice || 1)) * 100)}% OFF)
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
            onClick={() => onSave({
              ...formData,
              originalPrice: originalPriceValue,
              price: computedFinalPrice,
              appliedCommissionPercentage: commissionPercentage,
            })}
            disabled={!formData.name || originalPriceValue <= 0 || isCompressing}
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

const MENU_EMOJI_PRESETS = ['🥪', '🍔', '🍟', '🥗', '🍗', '🍕', '🌮', '🥤', '🍰', '🍛', '🥩', '🍽️'];

function MenuEditorModal({
  initialData,
  onSave,
  onCancel,
}: {
  initialData?: RestaurantMenu;
  onSave: (data: Partial<RestaurantMenu>) => Promise<void>;
  onCancel: () => void;
}) {
  const [name, setName] = useState(initialData?.name || '');
  const [emoji, setEmoji] = useState(initialData?.emoji || '🥪');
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
      setError('Please specify both a start time and a lock time for this menu page.');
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
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm"
    >
      <motion.div
        initial={{ scale: 0.92, y: 16 }}
        animate={{ scale: 1, y: 0 }}
        exit={{ scale: 0.92, y: 16 }}
        className="bg-[#121212] border border-white/10 w-full max-w-lg rounded-[2.5rem] overflow-hidden shadow-2xl text-white"
      >
        <div className="p-7 border-b border-white/10 flex justify-between items-center bg-white/5">
          <div>
            <h2 className="text-xl font-black text-white uppercase italic tracking-tight">
              {initialData ? 'Edit Menu Page' : 'Create Menu Page'}
            </h2>
            <p className="text-[11px] text-white/50 mt-0.5">
              Customers will see this as a selectable menu page (e.g., Kota, Burgers, Fries, Sides).
            </p>
          </div>
          <button onClick={onCancel} className="p-2 hover:bg-white/10 rounded-full transition-colors text-white/60 hover:text-white cursor-pointer">
            <X size={20} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-7 space-y-5 max-h-[75vh] overflow-y-auto">
          {error && (
            <div className="p-3 bg-red-500/15 border border-red-500/20 text-red-400 rounded-2xl flex items-center gap-2 text-xs font-bold">
              <TriangleAlert size={15} />
              {error}
            </div>
          )}

          <div>
            <label className="block text-[10px] font-black uppercase text-white/40 tracking-widest mb-2">
              Menu Page Name
            </label>
            <input
              type="text"
              value={name}
              onChange={e => setName(e.target.value)}
              placeholder="e.g. Kota, Burgers, Fries, Sides"
              className="w-full p-4 bg-[#0c0c0c] border border-white/10 text-white rounded-2xl focus:border-indigo-400 outline-none font-bold"
              required
            />
          </div>

          <div>
            <label className="block text-[10px] font-black uppercase text-white/40 tracking-widest mb-2">
              Menu Icon / Emoji
            </label>
            <div className="flex flex-wrap gap-2 mb-2">
              {MENU_EMOJI_PRESETS.map(preset => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setEmoji(preset)}
                  className={cn(
                    "w-10 h-10 rounded-xl text-lg flex items-center justify-center border transition-all cursor-pointer",
                    emoji === preset
                      ? "bg-indigo-600 border-indigo-400 scale-105 shadow-md"
                      : "bg-white/5 border-white/10 hover:bg-white/10"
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
              placeholder="Or type any emoji"
              className="w-32 p-2.5 bg-[#0c0c0c] border border-white/10 text-white rounded-xl text-center text-sm font-bold outline-none focus:border-indigo-400"
            />
          </div>

          <div>
            <label className="block text-[10px] font-black uppercase text-white/40 tracking-widest mb-2">
              Short Description (Optional)
            </label>
            <textarea
              value={description}
              onChange={e => setDescription(e.target.value)}
              rows={2}
              placeholder="e.g. Loaded township kotas with fresh crispy chips & sauces..."
              className="w-full p-4 bg-[#0c0c0c] border border-white/10 text-white rounded-2xl focus:border-indigo-400 outline-none font-bold resize-none text-xs"
            />
          </div>

          <div>
            <label className="block text-[10px] font-black uppercase text-white/40 tracking-widest mb-2">
              Cover Image (Optional)
            </label>
            <div
              onClick={() => fileInputRef.current?.click()}
              className="group relative h-32 bg-white/5 rounded-2xl overflow-hidden cursor-pointer border-2 border-dashed border-white/10 hover:border-indigo-400 transition-all flex items-center justify-center"
            >
              {imageUrl ? (
                <>
                  <img src={imageUrl} alt="Menu cover" className="w-full h-full object-cover" referrerPolicy="no-referrer" />
                  <div className="absolute inset-0 bg-black/60 opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity gap-3">
                    <span className="text-xs font-bold text-white flex items-center gap-1.5">
                      <Upload size={14} /> Change
                    </span>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setImageUrl('');
                      }}
                      className="px-2.5 py-1 bg-red-600 text-white rounded-lg text-[10px] font-black uppercase"
                    >
                      Remove
                    </button>
                  </div>
                </>
              ) : isCompressing ? (
                <Loader2 className="animate-spin text-indigo-400" size={24} />
              ) : (
                <div className="flex flex-col items-center gap-1 text-white/40">
                  <ImagePlus size={24} />
                  <span className="text-[10px] font-black uppercase tracking-widest">Upload Menu Cover Photo</span>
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

          <div className="bg-indigo-500/10 border border-indigo-500/25 rounded-2xl p-4 space-y-4">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h4 className="text-xs font-black uppercase tracking-wider text-indigo-300 flex items-center gap-1.5">
                  <Calendar size={14} />
                  Unlock on Specific Days
                </h4>
                <p className="text-[10px] text-white/55 mt-0.5">
                  Restrict this menu page to specific days of the week (all day or combined with a time window).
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
                  dayScheduleEnabled ? "bg-indigo-500" : "bg-white/20"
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
              <div className="space-y-3 pt-3 border-t border-indigo-500/20">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <span className="text-[10px] font-black uppercase text-indigo-200 tracking-widest">
                    Unlock Days
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => applyDayPreset([1, 2, 3, 4, 5])}
                      className="px-2 py-1 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-[10px] font-bold text-white/75 hover:text-white transition-colors cursor-pointer"
                    >
                      Weekdays
                    </button>
                    <button
                      type="button"
                      onClick={() => applyDayPreset([6, 0])}
                      className="px-2 py-1 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-[10px] font-bold text-white/75 hover:text-white transition-colors cursor-pointer"
                    >
                      Weekends
                    </button>
                    <button
                      type="button"
                      onClick={() => applyDayPreset([1, 2, 3, 4, 5, 6, 0])}
                      className="px-2 py-1 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-[10px] font-bold text-white/75 hover:text-white transition-colors cursor-pointer"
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
                            ? "bg-indigo-600 border-indigo-400 text-white shadow-sm"
                            : "bg-[#0c0c0c] border-white/10 text-white/50 hover:text-white hover:border-white/25"
                        )}
                      >
                        {day.short}
                      </button>
                    );
                  })}
                </div>

                {availableDays.length === 0 ? (
                  <p className="text-[10px] font-bold text-amber-300">
                    Select at least one day of the week to unlock this menu page.
                  </p>
                ) : (
                  <p className="text-[10px] font-bold text-indigo-200/85">
                    {availabilityEnabled
                      ? `Unlocks on ${formatMenuDaysSummary(availableDays)} from ${availableFrom} until ${availableUntil}.`
                      : `Unlocks all day on ${formatMenuDaysSummary(availableDays)} and stays locked on other days.`}
                  </p>
                )}
              </div>
            )}

            <div className="pt-3 border-t border-indigo-500/20 space-y-3">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <h4 className="text-xs font-black uppercase tracking-wider text-indigo-300 flex items-center gap-1.5">
                    <Clock size={14} />
                    Daily Time Window (Start &amp; Lock Time)
                  </h4>
                  <p className="text-[10px] text-white/55 mt-0.5">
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
                    availabilityEnabled ? "bg-indigo-500" : "bg-white/20"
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
                <div className="grid grid-cols-2 gap-3 pt-2 border-t border-indigo-500/20">
                  <div>
                    <label className="block text-[10px] font-black uppercase text-indigo-200 tracking-widest mb-1.5">
                      Start Time (Opens)
                    </label>
                    <input
                      type="time"
                      value={availableFrom}
                      onChange={e => setAvailableFrom(e.target.value)}
                      className="w-full p-3 bg-[#0c0c0c] border border-indigo-500/30 text-white rounded-xl focus:border-indigo-400 outline-none font-bold text-xs"
                      required
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-black uppercase text-indigo-200 tracking-widest mb-1.5">
                      Lock Time (Closes)
                    </label>
                    <input
                      type="time"
                      value={availableUntil}
                      onChange={e => setAvailableUntil(e.target.value)}
                      className="w-full p-3 bg-[#0c0c0c] border border-indigo-500/30 text-white rounded-xl focus:border-indigo-400 outline-none font-bold text-xs"
                      required
                    />
                  </div>
                  {!dayScheduleEnabled && (
                    <p className="col-span-2 text-[10px] font-bold text-indigo-200/80">
                      Page activates daily at {availableFrom} and locks automatically at {availableUntil}.
                    </p>
                  )}
                </div>
              )}
            </div>
          </div>

          <div className="pt-4 border-t border-white/10 flex gap-3">
            <button
              type="button"
              onClick={onCancel}
              className="flex-1 py-3.5 text-white/60 font-bold hover:bg-white/5 rounded-2xl transition-all cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving || isCompressing || !name.trim()}
              className="flex-[2] py-3.5 bg-indigo-600 hover:bg-indigo-500 text-white rounded-2xl font-black uppercase tracking-widest disabled:opacity-50 transition-all shadow-lg cursor-pointer"
            >
              {saving ? 'Saving...' : (initialData ? 'Update Menu Page' : 'Create Menu Page')}
            </button>
          </div>
        </form>
      </motion.div>
    </motion.div>
  );
}

function PopUpExtraEditor({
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
        initial={{ scale: 0.92, y: 16 }}
        animate={{ scale: 1, y: 0 }}
        exit={{ scale: 0.92, y: 16 }}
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

