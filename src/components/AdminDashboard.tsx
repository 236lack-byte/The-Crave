import React, { useState, useEffect, useRef } from 'react';
import { useLocation } from 'react-router-dom';
import { useAuth, auth, db, handleFirestoreError, OperationType, isSystemOwnerEmail } from '../firebase';
import { onIdTokenChanged } from 'firebase/auth';
import { collection, query, onSnapshot, doc, updateDoc, deleteDoc, deleteField, orderBy, addDoc, setDoc, getDoc, getDocs, where, arrayUnion, limit } from 'firebase/firestore';
import { authFetch } from '../utils/apiClient';
import { appToast, appConfirm } from '../context/DialogContext';
import { Order, UserProfile, UserRole, DriverPayoutMode, FoodProduct, AuthorizedUser, BusinessSettings, BankDetails, SupportTicket, SupportTicketStatus, SupportTicketReply, Restaurant, CancellationAlert, DuplicatePaymentAlert, RestaurantRefundLedgerEntry, CuisineOption, TeamChat, TransportRentalContractor, TransportRentalPayment, TransportRentalVehicleType, MenuExtraGroup, MenuPopUpExtra, DriverHq } from '../types';
import { sendOrderReceipt } from '../services/emailService';
import { formatCurrency, cn, getDistance, toDate, toISODate, isRestaurantOpen, calculateCommissionFeeAmount, calculatePriceWithCommission, getEffectiveCommissionPercentage, getExtraPricingWithTenPercentFee } from '../lib/utils';
import { calculateDriverDue, calculateNetInHouseDeliveryPayout, calculateProgressiveDistanceExtraFee, calculateOrderPaystackFeeSplit, resolveEffectiveDeliveryRates, DeliveryPricingConfig, buildDriverPayoutCycles, getOrderDeliveryTimestampMs, getPayoutCycleForTimestamp, isRealPlatformDeliveredOrder, filterOrdersByPayoutCycle, DriverPayoutCycle } from '../lib/payouts';
import { completeOrderDeliveryWithCodSettlement } from '../utils/codSettlement';
import { Truck, CheckCircle, Clock, MapPin, Phone, Users, Package, Settings, Search, ArrowLeft, ArrowRight, CreditCard, Navigation, User, Plus, Trash2, Edit2, Save, X, ShieldCheck, ShieldAlert, Key, Landmark, Bell, Volume2, MessageCircle, Loader2, Maximize2, ChevronDown, ChevronLeft, ChevronRight, Calendar, RotateCcw, BarChart3, HelpCircle, RefreshCw, Mail, Store, Upload, TriangleAlert, ImagePlus, Utensils, ExternalLink, Check, AlertCircle, Car, Building, FileText, Folder, Crown, Download, Sparkles, Server, Bike, ShoppingBag, LocateFixed, Eye, EyeOff, Gift, Send } from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import logo from '../assets/images/the_crave_logo_1779111721398.png';
import { ADMIN_BUSINESS_PLAN, generatePdfDocument, generateDocxBusinessPlan } from '../utils/documentGenerator';
import { COMPREHENSIVE_MASTER_BUSINESS_PLAN } from '../data/masterEnterprisePlan';
import imageCompression from 'browser-image-compression';
import { calculateOrderServiceFee, getEffectiveVisibilityCommission, getInHouseDriverTierInfo } from '../utils/restaurantUtils';
import { MapContainer, TileLayer, Marker, useMap, Circle, Tooltip as LeafletTooltip, Popup, Polyline } from 'react-leaflet';
import { getMapTileConfig, MAP_STYLE_OPTIONS, setPreferredMapStyle, MapStylePreset } from '../utils/mapConfig';
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip as RechartsTooltip, ResponsiveContainer, Brush, Cell, Legend } from 'recharts';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import ERPBridgePanel from './ERPBridgePanel';
import AccountingDashboard from './AccountingDashboard';
import TeamChatPanel, { emailToSafeKey } from './TeamChatPanel';
import { generateFullSignedContractDocument } from '../utils/seniorAdminContract';
import {
  OWNER_ARCHIVE_EMAIL,
  archiveAllPendingContractsToOwnerDrive,
  archiveDriverContractToOwnerDrive,
  archiveRestaurantContractToOwnerDrive,
  archiveSeniorAdminContractToOwnerDrive,
  authorizeOwnerGoogleDrive,
  buildDriverAgreementFallbackText,
  buildRestaurantContractFallbackText,
  getInMemoryOwnerDriveToken,
  isDriverAgreementPendingDrive,
  isOwnerArchiveAccount,
  isRestaurantContractPendingDrive,
  isSeniorAdminContractPendingDrive,
  subscribeOwnerDriveTokenChange
} from '../utils/ownerContractDriveArchive';
import { useNativeStatusBarPadding } from '../hooks/useNativeStatusBarPadding';
import { compressImage, compressExistingFirestoreImages } from '../utils/imageCompressor';
import { requestAdminPushNotificationPermission, playAdminAlertSound, notifyCustomersInRestaurantRadiusForApprovedBanner, notifyNearbyCustomersForApprovedBanner, dispatchAdminSupportActivityPush } from '../services/adminNotificationService';
import { DEFAULT_ADMIN_DRIVE_FOLDER_ID, DEFAULT_ADMIN_DRIVE_FOLDER_URL, VISIBILITY_PERIMETER_OPTIONS, normalizeVisibilityPerimeterSelectValue } from '../constants';

// Default built-in cuisines representation for matching defaults
const DEFAULT_CUISINES: CuisineOption[] = [
  { id: 'burgers', name: 'Burgers & Grills', emoji: '🍔', keywords: ['burger', 'grill', 'ribs', 'steak', 'meat', 'bbq', 'chicken', 'flame', 't-bone', 'beef', 'patty'] },
  { id: 'pizza', name: 'Pizza & Pasta', emoji: '🍕', keywords: ['pizza', 'pasta', 'italian', 'flatbread', 'cheese', 'mozzarella', 'macaroni'] },
  { id: 'traditional', name: 'Local & Grill', emoji: '🍛', keywords: ['traditional', 'local', 'african', 'shisanyama', 'mogodu', 'stew', 'pap', 'curry', 'chakalaka', 'worst', 'wors'] },
  { id: 'snacks', name: 'Desserts & Sides', emoji: '🍰', keywords: ['snack', 'wings', 'dessert', 'sweet', 'fry', 'chips', 'waffle', 'ice cream', 'cake', 'side', 'extra', 'sauce', 'onion', 'appetizer', 'starter'] },
  { id: 'drinks', name: 'Chilled Drinks', emoji: '🥤', keywords: ['drink', 'beverage', 'soda', 'milkshake', 'juice', 'beer', 'coke', 'fanta', 'water', 'appletiser', 'sprite', 'creme soda'] }
];

// Fix for default marker icons in Leaflet when used with build tools
delete (L.Icon.Default.prototype as any)._getIconUrl;
L.Icon.Default.mergeOptions({
  iconRetinaUrl: 'https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon-2x.png',
  iconUrl: 'https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon.png',
  shadowUrl: 'https://unpkg.com/leaflet@1.9.4/dist/images/marker-shadow.png',
});

// Helper divIcon generators for Admin Driver Tracking Map
const createDriverTrackingMarkerIcon = (driverName: string, speed: number = 0) => {
  const isMoving = speed > 0;
  return L.divIcon({
    className: 'custom-driver-tracking-marker',
    html: `
      <div style="display: flex; flex-direction: column; align-items: center; transform: translate(-50%, -100%); cursor: pointer;">
        <div style="
          background: #0f172a;
          color: #ffffff;
          border: 2px solid ${isMoving ? '#10b981' : '#3b82f6'};
          border-radius: 9999px;
          width: 38px;
          height: 38px;
          display: flex;
          align-items: center;
          justify-content: center;
          box-shadow: 0 4px 14px rgba(0,0,0,0.6);
        ">
          <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
            <rect x="1" y="3" width="15" height="13" rx="2" ry="2"></rect>
            <polygon points="16 8 20 8 23 11 23 16 16 16 16 8"></polygon>
            <circle cx="5.5" cy="18.5" r="2.5"></circle>
            <circle cx="18.5" cy="18.5" r="2.5"></circle>
          </svg>
        </div>
        <div style="
          background: #0f172a;
          color: #ffffff;
          font-size: 10px;
          font-weight: 800;
          font-family: system-ui, sans-serif;
          padding: 2px 8px;
          border-radius: 8px;
          border: 1px solid rgba(255,255,255,0.2);
          white-space: nowrap;
          margin-top: 3px;
          box-shadow: 0 2px 8px rgba(0,0,0,0.5);
        ">
          🚚 ${driverName} ${isMoving ? `(${Math.round(speed * 3.6)} km/h)` : ''}
        </div>
      </div>
    `,
    iconSize: [0, 0],
    iconAnchor: [0, 0],
    popupAnchor: [0, -42]
  });
};

const createRestaurantPickupIcon = (storeName: string) => {
  return L.divIcon({
    className: 'custom-pickup-restaurant-marker',
    html: `
      <div style="display: flex; flex-direction: column; align-items: center; transform: translate(-50%, -100%); cursor: pointer;">
        <div style="
          background: #d97706;
          color: #ffffff;
          border: 2px solid #ffffff;
          border-radius: 9999px;
          width: 36px;
          height: 36px;
          display: flex;
          align-items: center;
          justify-content: center;
          box-shadow: 0 4px 12px rgba(217, 119, 6, 0.6);
        ">
          <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
            <path d="m2 7 4.41-4.41A2 2 0 0 1 7.83 2h8.34a2 2 0 0 1 1.42.59L22 7"></path>
            <path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8"></path>
            <path d="M15 22v-4a2 2 0 0 0-2-2h-2a2 2 0 0 0-2 2v4"></path>
            <path d="M2 7h20"></path>
          </svg>
        </div>
        <div style="
          background: #b45309;
          color: #ffffff;
          font-size: 10px;
          font-weight: 800;
          font-family: system-ui, sans-serif;
          padding: 2px 8px;
          border-radius: 8px;
          white-space: nowrap;
          margin-top: 3px;
          box-shadow: 0 2px 8px rgba(0,0,0,0.5);
          text-transform: uppercase;
        ">
          🏪 Pickup: ${storeName}
        </div>
      </div>
    `,
    iconSize: [0, 0],
    iconAnchor: [0, 0],
    popupAnchor: [0, -40]
  });
};

const createCustomerDropoffIcon = (customerName: string) => {
  return L.divIcon({
    className: 'custom-dropoff-customer-marker',
    html: `
      <div style="display: flex; flex-direction: column; align-items: center; transform: translate(-50%, -100%); cursor: pointer;">
        <div style="
          background: #059669;
          color: #ffffff;
          border: 2px solid #ffffff;
          border-radius: 9999px;
          width: 36px;
          height: 36px;
          display: flex;
          align-items: center;
          justify-content: center;
          box-shadow: 0 4px 12px rgba(5, 150, 105, 0.6);
        ">
          <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
            <path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z"></path>
            <circle cx="12" cy="10" r="3"></circle>
          </svg>
        </div>
        <div style="
          background: #047857;
          color: #ffffff;
          font-size: 10px;
          font-weight: 800;
          font-family: system-ui, sans-serif;
          padding: 2px 8px;
          border-radius: 8px;
          white-space: nowrap;
          margin-top: 3px;
          box-shadow: 0 2px 8px rgba(0,0,0,0.5);
          text-transform: uppercase;
        ">
          🏡 Dropoff: ${customerName}
        </div>
      </div>
    `,
    iconSize: [0, 0],
    iconAnchor: [0, 0],
    popupAnchor: [0, -40]
  });
};

function isValidLatLngPair(pt: [number, number] | null | undefined): pt is [number, number] {
  return Boolean(
    pt &&
      Array.isArray(pt) &&
      typeof pt[0] === 'number' &&
      typeof pt[1] === 'number' &&
      Number.isFinite(pt[0]) &&
      Number.isFinite(pt[1])
  );
}

// Viewport controller that preserves user zoom, pans to live GPS while following,
// pauses auto-follow on manual drag/pan, and exposes imperative re-center & fit actions.
function OwnerMapViewportController({
  center,
  defaultZoom,
  subjectKey,
  isFollowing = true,
  onFollowChange,
  recenterSeq = 0,
  recenterMode = 'follow',
  fitSeq = 0,
  fitPoints = null,
  fitOnInitial = false,
  onZoomChange
}: {
  center: [number, number] | null;
  defaultZoom: number;
  subjectKey: string;
  isFollowing?: boolean;
  onFollowChange?: (following: boolean) => void;
  recenterSeq?: number;
  recenterMode?: 'follow' | 'fit';
  fitSeq?: number;
  fitPoints?: [number, number][] | null;
  fitOnInitial?: boolean;
  onZoomChange?: (zoom: number) => void;
}) {
  const map = useMap();
  const initializedSubjectRef = useRef<string | null>(null);
  const lastCenteredRef = useRef<[number, number] | null>(null);
  const lastRecenterSeqRef = useRef(0);
  const lastFitSeqRef = useRef(0);
  const isFollowingRef = useRef(isFollowing);
  const onFollowChangeRef = useRef(onFollowChange);
  const onZoomChangeRef = useRef(onZoomChange);

  useEffect(() => {
    isFollowingRef.current = isFollowing;
  }, [isFollowing]);

  useEffect(() => {
    onFollowChangeRef.current = onFollowChange;
  }, [onFollowChange]);

  useEffect(() => {
    onZoomChangeRef.current = onZoomChange;
  }, [onZoomChange]);

  useEffect(() => {
    const t1 = window.setTimeout(() => { try { map.invalidateSize({ animate: false }); } catch {} }, 60);
    const t2 = window.setTimeout(() => { try { map.invalidateSize({ animate: false }); } catch {} }, 220);
    const t3 = window.setTimeout(() => { try { map.invalidateSize({ animate: false }); } catch {} }, 450);
    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
      window.clearTimeout(t3);
    };
  }, [map, subjectKey]);

  useEffect(() => {
    const handleDragStart = () => {
      if (isFollowingRef.current) {
        isFollowingRef.current = false;
        onFollowChangeRef.current?.(false);
      }
    };
    const handleZoomEnd = () => {
      try {
        onZoomChangeRef.current?.(Math.round(map.getZoom() * 10) / 10);
      } catch {}
    };

    map.on('dragstart', handleDragStart);
    map.on('zoomend', handleZoomEnd);
    return () => {
      map.off('dragstart', handleDragStart);
      map.off('zoomend', handleZoomEnd);
    };
  }, [map]);

  // Center once per subjectKey, then only pan (preserving current zoom) while following
  useEffect(() => {
    const validFitPts = (fitPoints || []).filter(isValidLatLngPair);

    if (initializedSubjectRef.current !== subjectKey) {
      if (fitOnInitial && validFitPts.length >= 2) {
        const bounds = L.latLngBounds(validFitPts);
        if (bounds.isValid()) {
          initializedSubjectRef.current = subjectKey;
          map.fitBounds(bounds, { padding: [48, 48], maxZoom: Math.max(defaultZoom, 15), animate: false });
          lastCenteredRef.current = isValidLatLngPair(center) ? [center[0], center[1]] : null;
          onZoomChangeRef.current?.(Math.round(map.getZoom() * 10) / 10);
          return;
        }
      }
      if (isValidLatLngPair(center)) {
        initializedSubjectRef.current = subjectKey;
        lastCenteredRef.current = [center[0], center[1]];
        map.setView(center, defaultZoom, { animate: false });
        onZoomChangeRef.current?.(defaultZoom);
      }
      return;
    }

    if (!isFollowing || !isValidLatLngPair(center)) {
      return;
    }

    const prev = lastCenteredRef.current;
    const moved =
      !prev ||
      Math.abs(center[0] - prev[0]) > 0.000005 ||
      Math.abs(center[1] - prev[1]) > 0.000005;

    if (moved) {
      lastCenteredRef.current = [center[0], center[1]];
      map.panTo(center, { animate: true });
    }
  }, [center?.[0], center?.[1], defaultZoom, subjectKey, isFollowing, fitOnInitial, fitPoints, map]);

  // Explicit user Re-center trigger (preserves current zoom on follow mode)
  useEffect(() => {
    if (recenterSeq <= 0 || recenterSeq === lastRecenterSeqRef.current) return;
    lastRecenterSeqRef.current = recenterSeq;

    if (recenterMode === 'fit') {
      const validFitPts = (fitPoints || []).filter(isValidLatLngPair);
      if (validFitPts.length >= 2) {
        const bounds = L.latLngBounds(validFitPts);
        if (bounds.isValid()) {
          map.fitBounds(bounds, { padding: [48, 48], maxZoom: Math.max(defaultZoom, 15), animate: true });
          return;
        }
      }
      const fallback = validFitPts[0] || (isValidLatLngPair(center) ? center : null);
      if (fallback) {
        map.panTo(fallback, { animate: true });
      }
      return;
    }

    if (isValidLatLngPair(center)) {
      isFollowingRef.current = true;
      lastCenteredRef.current = [center[0], center[1]];
      map.panTo(center, { animate: true });
    }
  }, [recenterSeq, recenterMode, center, fitPoints, defaultZoom, map]);

  // Explicit user Fit Route trigger (frames all stops without resetting later unless clicked again)
  useEffect(() => {
    if (fitSeq <= 0 || fitSeq === lastFitSeqRef.current) return;
    lastFitSeqRef.current = fitSeq;

    const validFitPts = (fitPoints || []).filter(isValidLatLngPair);
    if (validFitPts.length === 0) return;

    isFollowingRef.current = false;
    onFollowChangeRef.current?.(false);

    if (validFitPts.length === 1) {
      map.panTo(validFitPts[0], { animate: true });
      return;
    }

    const bounds = L.latLngBounds(validFitPts);
    if (bounds.isValid()) {
      map.fitBounds(bounds, { padding: [48, 48], maxZoom: 16, animate: true });
    }
  }, [fitSeq, fitPoints, map]);

  return null;
}

function MapRecenterControl({
  mode = 'follow',
  isFollowing = true,
  onRecenter,
  onFitRoute,
  showFitRoute = false,
  compact = false
}: {
  mode?: 'follow' | 'fit';
  isFollowing?: boolean;
  onRecenter: () => void;
  onFitRoute?: () => void;
  showFitRoute?: boolean;
  compact?: boolean;
}) {
  const stopMapPropagation = (e: React.SyntheticEvent) => {
    e.stopPropagation();
  };

  return (
    <div
      onMouseDown={stopMapPropagation}
      onTouchStart={stopMapPropagation}
      onDoubleClick={stopMapPropagation}
      onWheel={stopMapPropagation}
      className={cn(
        "absolute z-[1000] flex items-center gap-1 bg-stone-950/90 backdrop-blur-md border border-white/15 rounded-xl p-1 shadow-xl",
        compact ? "top-2.5 right-2.5" : "top-3.5 right-3.5"
      )}
    >
      {showFitRoute && onFitRoute && (
        <button
          type="button"
          onClick={onFitRoute}
          className={cn(
            "whitespace-nowrap shrink-0 flex items-center gap-1.5 rounded-lg font-bold text-white/85 hover:text-white hover:bg-white/10 transition-colors cursor-pointer",
            compact ? "min-h-[32px] px-2.5 text-[11px]" : "min-h-[38px] px-3 text-xs"
          )}
          title="Fit driver and all active stops in view"
        >
          <Maximize2 size={compact ? 12 : 14} />
          <span>Fit Route</span>
        </button>
      )}
      <button
        type="button"
        onClick={onRecenter}
        className={cn(
          "whitespace-nowrap shrink-0 flex items-center gap-1.5 rounded-lg font-bold transition-colors cursor-pointer",
          compact ? "min-h-[32px] px-2.5 text-[11px]" : "min-h-[38px] px-3 text-xs",
          mode === 'follow' && !isFollowing
            ? "bg-primary text-white hover:bg-primary/90 shadow-sm"
            : "text-white hover:bg-white/10"
        )}
        title={
          mode === 'fit'
            ? "Re-center map on all active markers"
            : isFollowing
            ? "Following driver GPS (zoom preserved)"
            : "Resume following driver GPS at your current zoom"
        }
      >
        <LocateFixed
          size={compact ? 13 : 15}
          className={cn(mode === 'follow' && isFollowing ? "text-emerald-400" : "text-white")}
        />
        <span>
          {mode === 'fit'
            ? 'Re-center'
            : isFollowing
            ? compact
              ? 'Following'
              : 'Following · Re-center'
            : 'Re-center'}
        </span>
      </button>
    </div>
  );
}

interface DriverLocation {
  driverId: string;
  driverName: string;
  driverPhone?: string;
  driverEmail?: string;
  vehicleType?: string;
  isInHouseDriver?: boolean;
  inHouseRestaurantId?: string;
  lat: number;
  lng: number;
  heading: number;
  speed: number;
  status: 'online' | 'offline';
  lastUpdated: any;
  lastMovedAtIso?: string;
  lastPingIso?: string;
  lastStuckAlertSentAt?: string;
  lastStuckAlertReason?: string;
  lastStuckOrderIds?: string[];
}

interface PaystackBankOption {
  id: number | string;
  name: string;
  code: string;
  slug?: string;
  active?: boolean;
  enabledForVerification?: boolean;
}

interface PaystackSubaccountMeta {
  paystackSubaccountCode: string;
  paystackSubaccountVerified?: boolean;
  paystackSubaccountActive?: boolean;
  paystackSubaccountSettlementBank?: string;
  paystackSubaccountAccountNumberMask?: string;
  paystackSubaccountAccountName?: string;
  paystackSubaccountCheckedAt?: string;
}

function PaystackSubaccountStatusBadge({
  code,
  isVerified,
  active,
  settlementBank,
  accountNumberMask,
  compact = false
}: {
  code?: string;
  isVerified?: boolean;
  active?: boolean;
  settlementBank?: string;
  accountNumberMask?: string;
  compact?: boolean;
}) {
  const trimmedCode = (code || '').trim();
  if (!trimmedCode) {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[9px] font-bold uppercase bg-stone-100 text-stone-500 border border-stone-200">
        No Subaccount
      </span>
    );
  }

  const isBothVerifiedAndActive = isVerified === true && active === true;
  const isActiveUnverified = active === true && isVerified === false;
  const isInactive = active === false;

  const badgeStyle = isBothVerifiedAndActive
    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
    : isActiveUnverified
      ? 'bg-amber-50 text-amber-800 border-amber-200'
      : isInactive
        ? 'bg-red-50 text-red-700 border-red-200'
        : 'bg-slate-100 text-slate-600 border-slate-200';

  const label = isBothVerifiedAndActive
    ? 'Verified & Active'
    : isActiveUnverified
      ? 'Active · Unverified on Paystack'
      : isInactive
        ? 'Inactive on Paystack'
        : 'Status Not Checked';

  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-full font-black uppercase border',
        compact ? 'px-2 py-0.5 text-[9px]' : 'px-2.5 py-1 text-[10px]',
        badgeStyle
      )}
      title={settlementBank ? `${settlementBank}${accountNumberMask ? ` (${accountNumberMask})` : ''}` : trimmedCode}
    >
      {isBothVerifiedAndActive ? (
        <CheckCircle size={compact ? 10 : 12} />
      ) : isActiveUnverified ? (
        <TriangleAlert size={compact ? 10 : 12} />
      ) : isInactive ? (
        <ShieldAlert size={compact ? 10 : 12} />
      ) : (
        <Landmark size={compact ? 10 : 12} />
      )}
      <span>{label}</span>
    </span>
  );
}

function PaystackSubaccountField({
  label = 'Paystack Subaccount Code',
  value,
  meta,
  defaultBusinessName = '',
  defaultEmail = '',
  defaultPhone = '',
  defaultPercentageCharge = 13,
  entityType,
  entityId,
  entityEmail,
  defaultGatewayMode = 'live',
  required = false,
  onChangeMeta,
}: {
  label?: string;
  value: string;
  meta?: Omit<PaystackSubaccountMeta, 'paystackSubaccountCode'>;
  defaultBusinessName?: string;
  defaultEmail?: string;
  defaultPhone?: string;
  defaultPercentageCharge?: number;
  entityType?: 'restaurant' | 'contractor';
  entityId?: string;
  entityEmail?: string;
  defaultGatewayMode?: 'live' | 'test';
  required?: boolean;
  onChangeMeta: (next: PaystackSubaccountMeta) => void;
}) {
  const { user } = useAuth();
  const [checking, setChecking] = useState(false);
  const [statusFeedback, setStatusFeedback] = useState<{ type: 'success' | 'warning' | 'error'; text: string } | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [gatewayMode, setGatewayMode] = useState<'live' | 'test'>(defaultGatewayMode);
  const [banks, setBanks] = useState<PaystackBankOption[]>([]);
  const [loadingBanks, setLoadingBanks] = useState(false);
  const [banksError, setBanksError] = useState('');

  const [businessName, setBusinessName] = useState(defaultBusinessName);
  const [bankCode, setBankCode] = useState('');
  const [accountNumber, setAccountNumber] = useState('');
  const [percentageCharge, setPercentageCharge] = useState(String(defaultPercentageCharge));
  const [contactEmail, setContactEmail] = useState(defaultEmail);
  const [contactPhone, setContactPhone] = useState(defaultPhone);

  // Bank validation fields (Paystack ZA /bank/validate)
  const [accountHolderName, setAccountHolderName] = useState(defaultBusinessName);
  const [accountType, setAccountType] = useState<'business' | 'personal'>('business');
  const [documentType, setDocumentType] = useState<'businessRegistrationNumber' | 'identityNumber' | 'passportNumber'>('businessRegistrationNumber');
  const [documentNumber, setDocumentNumber] = useState('');
  const [validatingBank, setValidatingBank] = useState(false);
  const [bankValidationResult, setBankValidationResult] = useState<{ verified: boolean; message: string } | null>(null);

  const [creatingSubaccount, setCreatingSubaccount] = useState(false);
  const [createError, setCreateError] = useState('');

  const loadSouthAfricanBanks = async (modeToUse: 'live' | 'test') => {
    if (!user) return;
    setLoadingBanks(true);
    setBanksError('');
    try {
      const token = await user.getIdToken();
      const res = await fetch(`/api/paystack/banks?mode=${modeToUse}`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data.status !== 'success' || !Array.isArray(data.banks)) {
        throw new Error(data.message || 'Could not load South African banks from Paystack.');
      }
      setBanks(data.banks);
      if (data.banks.length > 0 && !bankCode) {
        setBankCode(data.banks[0].code);
      }
    } catch (err: any) {
      setBanksError(err?.message || 'Failed to fetch banks from Paystack.');
    } finally {
      setLoadingBanks(false);
    }
  };

  const openModal = () => {
    setBusinessName(defaultBusinessName || '');
    setAccountHolderName(defaultBusinessName || '');
    setContactEmail(defaultEmail || '');
    setContactPhone(defaultPhone || '');
    setPercentageCharge(String(defaultPercentageCharge));
    setAccountType('business');
    setDocumentType('businessRegistrationNumber');
    setAccountNumber('');
    setDocumentNumber('');
    setBankValidationResult(null);
    setCreateError('');
    setGatewayMode(defaultGatewayMode);
    setModalOpen(true);
    loadSouthAfricanBanks(defaultGatewayMode);
  };

  const handleVerifyExistingCode = async () => {
    const code = value.trim();
    if (!code) {
      setStatusFeedback({ type: 'error', text: 'Enter a Paystack Subaccount Code (ACCT_...) first.' });
      return;
    }
    if (!user) {
      setStatusFeedback({ type: 'error', text: 'Sign in required to check Paystack status.' });
      return;
    }

    setChecking(true);
    setStatusFeedback(null);
    try {
      const token = await user.getIdToken();
      const params = new URLSearchParams({ mode: defaultGatewayMode });
      if (entityType) params.set('entityType', entityType);
      if (entityId) params.set('entityId', entityId);
      if (entityEmail) params.set('entityEmail', entityEmail);

      const res = await fetch(`/api/paystack/subaccount/${encodeURIComponent(code)}?${params.toString()}`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data.status !== 'success') {
        throw new Error(data.message || 'Could not verify subaccount on Paystack.');
      }

      onChangeMeta({
        paystackSubaccountCode: data.subaccountCode || code,
        paystackSubaccountVerified: Boolean(data.isVerified),
        paystackSubaccountActive: Boolean(data.active),
        paystackSubaccountSettlementBank: data.settlementBank || '',
        paystackSubaccountAccountNumberMask: data.accountNumberMask || '',
        paystackSubaccountAccountName: data.businessName || '',
        paystackSubaccountCheckedAt: data.checkedAt || new Date().toISOString()
      });

      if (data.isVerified && data.active) {
        setStatusFeedback({
          type: 'success',
          text: `Verified & Active on Paystack (${data.gatewayMode?.toUpperCase() || 'LIVE'}) — ${data.settlementBank || 'Bank'} ${data.accountNumberMask || ''}`.trim()
        });
      } else if (data.active && !data.isVerified) {
        setStatusFeedback({
          type: 'warning',
          text: `Subaccount is Active on Paystack, but bank verification is still PENDING/UNVERIFIED (${data.settlementBank || 'Bank'} ${data.accountNumberMask || ''}).`
        });
      } else {
        setStatusFeedback({
          type: 'error',
          text: `Subaccount is currently INACTIVE on Paystack (Verified: ${data.isVerified ? 'Yes' : 'No'}).`
        });
      }
    } catch (err: any) {
      setStatusFeedback({ type: 'error', text: err?.message || 'Verification failed.' });
    } finally {
      setChecking(false);
    }
  };

  const handleValidateSouthAfricanBank = async () => {
    if (!user) return;
    setValidatingBank(true);
    setBankValidationResult(null);
    setCreateError('');
    try {
      const token = await user.getIdToken();
      const res = await fetch('/api/paystack/validate-bank', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({
          bank_code: bankCode,
          account_number: accountNumber,
          account_name: accountHolderName,
          account_type: accountType,
          document_type: documentType,
          document_number: documentNumber,
          mode: gatewayMode
        })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data.status !== 'success') {
        setBankValidationResult({
          verified: false,
          message: data.message || 'Paystack could not confirm this bank account automatically.'
        });
      } else {
        setBankValidationResult({
          verified: Boolean(data.verified),
          message: data.verificationMessage || (data.verified ? 'Bank account confirmed with Paystack.' : 'Bank details did not match.')
        });
      }
    } catch (err: any) {
      setBankValidationResult({
        verified: false,
        message: err?.message || 'Bank validation request failed.'
      });
    } finally {
      setValidatingBank(false);
    }
  };

  const handleCreateSubaccount = async () => {
    if (!user) return;
    setCreateError('');
    if (!businessName.trim()) {
      setCreateError('Business name is required.');
      return;
    }
    if (!bankCode) {
      setCreateError('Please select a South African bank.');
      return;
    }
    if (!/^\d{6,20}$/.test(accountNumber.replace(/\s+/g, ''))) {
      setCreateError('Enter a valid 6–20 digit bank account number.');
      return;
    }

    setCreatingSubaccount(true);
    try {
      const token = await user.getIdToken();
      const res = await fetch('/api/paystack/subaccount', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({
          business_name: businessName.trim(),
          bank_code: bankCode,
          account_number: accountNumber.replace(/\s+/g, ''),
          percentage_charge: Number(percentageCharge || 0),
          primary_contact_email: contactEmail.trim() || undefined,
          primary_contact_phone: contactPhone.trim() || undefined,
          entityType,
          entityId,
          entityEmail: entityEmail || contactEmail.trim() || undefined,
          mode: gatewayMode
        })
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok || data.status !== 'success') {
        throw new Error(data.message || 'Failed to create subaccount on Paystack.');
      }

      onChangeMeta({
        paystackSubaccountCode: data.subaccountCode,
        paystackSubaccountVerified: Boolean(data.isVerified),
        paystackSubaccountActive: Boolean(data.active),
        paystackSubaccountSettlementBank: data.settlementBank || '',
        paystackSubaccountAccountNumberMask: data.accountNumberMask || '',
        paystackSubaccountAccountName: data.businessName || businessName.trim(),
        paystackSubaccountCheckedAt: data.checkedAt || new Date().toISOString()
      });

      setStatusFeedback({
        type: data.isVerified && data.active ? 'success' : 'warning',
        text: data.isVerified && data.active
          ? `Created ${data.subaccountCode} — Verified & Active on Paystack (${data.settlementBank} ${data.accountNumberMask}).`
          : `Created ${data.subaccountCode} (Active: ${data.active ? 'Yes' : 'No'}, Verified: ${data.isVerified ? 'Yes' : 'Pending Paystack check'}).`
      });
      setModalOpen(false);
    } catch (err: any) {
      setCreateError(err?.message || 'Failed to create subaccount on Paystack.');
    } finally {
      setCreatingSubaccount(false);
    }
  };

  const selectedBank = banks.find(b => b.code === bankCode);

  return (
    <div className="space-y-1.5">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
        <label className="block text-[10px] font-bold text-text-dim uppercase">
          {label} {required ? '*' : ''}
        </label>
        <PaystackSubaccountStatusBadge
          code={value}
          isVerified={meta?.paystackSubaccountVerified}
          active={meta?.paystackSubaccountActive}
          settlementBank={meta?.paystackSubaccountSettlementBank}
          accountNumberMask={meta?.paystackSubaccountAccountNumberMask}
          compact
        />
      </div>

      <div className="flex flex-wrap gap-2">
        <input
          type="text"
          value={value}
          onChange={e => {
            setStatusFeedback(null);
            onChangeMeta({
              paystackSubaccountCode: e.target.value,
              paystackSubaccountVerified: undefined,
              paystackSubaccountActive: undefined
            });
          }}
          placeholder="e.g. ACCT_xxxxxxxxx"
          required={required}
          className="flex-1 min-w-[160px] px-3 py-2 rounded-lg border border-border-custom bg-white text-xs font-mono font-bold focus:ring-2 focus:ring-primary/20 outline-none"
        />
        <button
          type="button"
          onClick={handleVerifyExistingCode}
          disabled={checking || !value.trim()}
          className="px-3 py-2 rounded-lg border border-stone-200 bg-white hover:bg-stone-50 text-stone-700 text-[11px] font-bold flex items-center gap-1.5 transition-all cursor-pointer disabled:opacity-40"
          title="Check if this bank account is Verified & Active on Paystack"
        >
          {checking ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />}
          Check Status
        </button>
        <button
          type="button"
          onClick={openModal}
          className="px-3 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold flex items-center gap-1.5 shadow-sm transition-all cursor-pointer"
        >
          <Plus size={13} />
          Create on Paystack
        </button>
      </div>

      {meta?.paystackSubaccountSettlementBank && (
        <div className="text-[10px] text-stone-600 font-medium flex flex-wrap items-center gap-2">
          <span>Bank: <strong>{meta.paystackSubaccountSettlementBank}</strong></span>
          {meta.paystackSubaccountAccountNumberMask && (
            <span className="font-mono">Acct: <strong>{meta.paystackSubaccountAccountNumberMask}</strong></span>
          )}
          {meta.paystackSubaccountCheckedAt && (
            <span className="text-stone-400">Checked {new Date(meta.paystackSubaccountCheckedAt).toLocaleString()}</span>
          )}
        </div>
      )}

      {statusFeedback && (
        <div className={cn(
          'p-2.5 rounded-xl border text-[11px] font-bold flex items-start gap-2',
          statusFeedback.type === 'success'
            ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
            : statusFeedback.type === 'warning'
              ? 'bg-amber-50 border-amber-200 text-amber-800'
              : 'bg-red-50 border-red-200 text-red-700'
        )}>
          {statusFeedback.type === 'success' ? (
            <CheckCircle size={14} className="shrink-0 mt-0.5" />
          ) : (
            <TriangleAlert size={14} className="shrink-0 mt-0.5" />
          )}
          <span>{statusFeedback.text}</span>
        </div>
      )}

      {modalOpen && (
        <div className="fixed inset-0 z-[3300] flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm overflow-y-auto">
          <div className="bg-white rounded-3xl p-6 sm:p-7 max-w-lg w-full shadow-2xl border border-stone-200 space-y-4 my-6">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-2xl bg-emerald-50 text-emerald-600 border border-emerald-100 flex items-center justify-center shrink-0">
                  <Landmark size={20} />
                </div>
                <div>
                  <h3 className="text-base font-extrabold text-text-main">Create & Verify Paystack Subaccount</h3>
                  <p className="text-[11px] text-text-dim">Creates the South African settlement subaccount directly on Paystack</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="p-2 hover:bg-stone-100 rounded-xl text-stone-400 hover:text-stone-700 cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            <div className="flex items-center justify-between bg-stone-50 border border-stone-200 rounded-xl px-3.5 py-2">
              <span className="text-[11px] font-bold text-stone-600 uppercase">Paystack Environment</span>
              <div className="flex gap-1">
                {(['live', 'test'] as const).map(m => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => {
                      setGatewayMode(m);
                      setBanks([]);
                      setBankCode('');
                      loadSouthAfricanBanks(m);
                    }}
                    className={cn(
                      'px-2.5 py-1 rounded-lg text-[10px] font-black uppercase cursor-pointer transition-all',
                      gatewayMode === m
                        ? (m === 'live' ? 'bg-emerald-600 text-white' : 'bg-amber-500 text-stone-950')
                        : 'bg-white text-stone-500 border border-stone-200'
                    )}
                  >
                    {m}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-3">
              <div>
                <label className="block text-[10px] font-bold text-text-dim uppercase mb-1">
                  Business / Trading Name *
                </label>
                <input
                  type="text"
                  value={businessName}
                  onChange={e => setBusinessName(e.target.value)}
                  placeholder="e.g. Mama's Kitchen"
                  className="w-full px-3 py-2 rounded-xl border border-stone-200 text-xs font-bold outline-none focus:ring-2 focus:ring-primary/20"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[10px] font-bold text-text-dim uppercase mb-1">South African Bank *</label>
                  <select
                    value={bankCode}
                    onChange={e => {
                      setBankCode(e.target.value);
                      setBankValidationResult(null);
                    }}
                    disabled={loadingBanks}
                    className="w-full px-3 py-2 rounded-xl border border-stone-200 bg-white text-xs font-bold outline-none focus:ring-2 focus:ring-primary/20"
                  >
                    {loadingBanks ? (
                      <option value="">Loading banks...</option>
                    ) : banks.length === 0 ? (
                      <option value="">No banks loaded</option>
                    ) : (
                      banks.map(b => (
                        <option key={`${b.code}-${b.name}`} value={b.code}>
                          {b.name}{b.enabledForVerification ? ' ✓' : ''}
                        </option>
                      ))
                    )}
                  </select>
                  {banksError && <p className="text-[10px] text-red-600 font-bold mt-1">{banksError}</p>}
                  {selectedBank && (
                    <p className="text-[9px] text-stone-500 mt-0.5">
                      {selectedBank.enabledForVerification
                        ? '✓ Bank supports automated Paystack account validation'
                        : 'Bank created directly; Paystack verifies settlement on backend'}
                    </p>
                  )}
                </div>

                <div>
                  <label className="block text-[10px] font-bold text-text-dim uppercase mb-1">Bank Account Number *</label>
                  <input
                    type="text"
                    value={accountNumber}
                    onChange={e => {
                      setAccountNumber(e.target.value.replace(/[^\d\s]/g, ''));
                      setBankValidationResult(null);
                    }}
                    placeholder="e.g. 62812345678"
                    className="w-full px-3 py-2 rounded-xl border border-stone-200 text-xs font-mono font-bold outline-none focus:ring-2 focus:ring-primary/20"
                  />
                </div>
              </div>

              {/* Optional South African Bank Validation Section */}
              <div className="bg-blue-50/60 border border-blue-200 rounded-2xl p-3.5 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] font-black uppercase text-blue-900 tracking-wide">
                    Validate Bank Account Ownership (Paystack ZA)
                  </span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[9px] font-bold text-blue-900/70 uppercase mb-0.5">Account Holder Legal Name</label>
                    <input
                      type="text"
                      value={accountHolderName}
                      onChange={e => setAccountHolderName(e.target.value)}
                      placeholder="Registered bank account name"
                      className="w-full px-2.5 py-1.5 rounded-lg border border-blue-200 bg-white text-xs outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-[9px] font-bold text-blue-900/70 uppercase mb-0.5">Account Type</label>
                    <select
                      value={accountType}
                      onChange={e => {
                        const t = e.target.value === 'personal' ? 'personal' : 'business';
                        setAccountType(t);
                        setDocumentType(t === 'personal' ? 'identityNumber' : 'businessRegistrationNumber');
                      }}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-blue-200 bg-white text-xs font-bold outline-none"
                    >
                      <option value="business">Business Account</option>
                      <option value="personal">Personal Account</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[9px] font-bold text-blue-900/70 uppercase mb-0.5">Verification Document</label>
                    <select
                      value={documentType}
                      onChange={e => setDocumentType(e.target.value as any)}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-blue-200 bg-white text-xs font-bold outline-none"
                    >
                      <option value="businessRegistrationNumber">CIPC / Business Reg No</option>
                      <option value="identityNumber">SA ID Number</option>
                      <option value="passportNumber">Passport Number</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[9px] font-bold text-blue-900/70 uppercase mb-0.5">ID / Reg Number</label>
                    <input
                      type="text"
                      value={documentNumber}
                      onChange={e => setDocumentNumber(e.target.value)}
                      placeholder="e.g. 2023/123456/07 or ID"
                      className="w-full px-2.5 py-1.5 rounded-lg border border-blue-200 bg-white text-xs font-mono outline-none"
                    />
                  </div>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <button
                    type="button"
                    onClick={handleValidateSouthAfricanBank}
                    disabled={validatingBank || !bankCode || !accountNumber.trim() || !accountHolderName.trim() || !documentNumber.trim()}
                    className="px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-[10px] font-black uppercase flex items-center gap-1.5 cursor-pointer disabled:opacity-45"
                  >
                    {validatingBank ? <Loader2 size={12} className="animate-spin" /> : <ShieldCheck size={12} />}
                    Verify Bank Details First
                  </button>
                  <span className="text-[9px] text-blue-800/80">Confirms account holder &amp; document before creation</span>
                </div>
                {bankValidationResult && (
                  <div className={cn(
                    'p-2 rounded-lg border text-[11px] font-bold flex items-start gap-1.5',
                    bankValidationResult.verified
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                      : 'bg-amber-50 border-amber-200 text-amber-800'
                  )}>
                    {bankValidationResult.verified ? <CheckCircle size={13} className="shrink-0 mt-0.5" /> : <TriangleAlert size={13} className="shrink-0 mt-0.5" />}
                    <span>{bankValidationResult.message}</span>
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-[10px] font-bold text-text-dim uppercase mb-1">
                    Platform Share (%)
                  </label>
                  <input
                    type="number"
                    min="0"
                    max="100"
                    step="0.1"
                    value={percentageCharge}
                    onChange={e => setPercentageCharge(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-stone-200 text-xs font-bold outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold text-text-dim uppercase mb-1">Contact Email</label>
                  <input
                    type="email"
                    value={contactEmail}
                    onChange={e => setContactEmail(e.target.value)}
                    placeholder="owner@store.co.za"
                    className="w-full px-3 py-2 rounded-xl border border-stone-200 text-xs outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold text-text-dim uppercase mb-1">Contact Phone</label>
                  <input
                    type="text"
                    value={contactPhone}
                    onChange={e => setContactPhone(e.target.value)}
                    placeholder="082 000 0000"
                    className="w-full px-3 py-2 rounded-xl border border-stone-200 text-xs outline-none"
                  />
                </div>
              </div>

              {createError && (
                <div className="p-3 bg-red-50 border border-red-200 rounded-xl text-xs font-bold text-red-700 flex items-center gap-2">
                  <TriangleAlert size={14} className="shrink-0" />
                  <span>{createError}</span>
                </div>
              )}
            </div>

            <div className="flex gap-3 pt-2">
              <button
                type="button"
                disabled={creatingSubaccount}
                onClick={() => setModalOpen(false)}
                className="flex-1 py-2.5 bg-stone-100 hover:bg-stone-200 text-stone-700 rounded-xl text-xs font-bold cursor-pointer disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={creatingSubaccount || !bankCode || !accountNumber.trim() || !businessName.trim()}
                onClick={handleCreateSubaccount}
                className="flex-1 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold flex items-center justify-center gap-2 shadow-sm cursor-pointer disabled:opacity-50"
              >
                {creatingSubaccount ? <Loader2 size={14} className="animate-spin" /> : <CheckCircle size={14} />}
                {creatingSubaccount ? 'Creating on Paystack...' : 'Create Subaccount'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default function AdminDashboard() {
  const { user, profile, isOwner, isAdminSenior, isAdminJunior, isAccountant } = useAuth();
  const location = useLocation();
  const { isNativeWrapper, isIOS, isAndroid, paddingPx } = useNativeStatusBarPadding();
  const [recentOrders, setRecentOrders] = useState<Order[]>([]);
  const [activeLiveOrders, setActiveLiveOrders] = useState<Order[]>([]);
  const [olderOrders, setOlderOrders] = useState<Order[]>([]);
  const [hasLoadedOlderOrders, setHasLoadedOlderOrders] = useState(false);
  const [loadingOlderOrders, setLoadingOlderOrders] = useState(false);
  const thirtyDaysCutoffRef = React.useRef<string>(
    new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString()
  );
  const orders = React.useMemo(() => {
    const map = new Map<string, Order>();
    olderOrders.forEach(o => map.set(o.id, o));
    recentOrders.forEach(o => map.set(o.id, o));
    activeLiveOrders.forEach(o => map.set(o.id, o));
    return Array.from(map.values()).sort((a, b) => {
      const ta = new Date((a.createdAt as any) || 0).getTime() || 0;
      const tb = new Date((b.createdAt as any) || 0).getTime() || 0;
      return tb - ta;
    });
  }, [recentOrders, activeLiveOrders, olderOrders]);
  const handleLoadOlderOrders = async () => {
    if (loadingOlderOrders) return;
    setLoadingOlderOrders(true);
    try {
      const snap = await getDocs(
        query(
          collection(db, 'orders'),
          where('createdAt', '<', thirtyDaysCutoffRef.current),
          orderBy('createdAt', 'desc'),
          limit(600)
        )
      );
      setOlderOrders(snap.docs.map(d => ({ id: d.id, ...d.data() } as Order)));
      setHasLoadedOlderOrders(true);
    } catch (err) {
      console.warn('Could not load older archive orders:', err);
    } finally {
      setLoadingOlderOrders(false);
    }
  };
  const [customers, setCustomers] = useState<UserProfile[]>([]);
  const [driverLocations, setDriverLocations] = useState<DriverLocation[]>([]);
  const [cancellationAlerts, setCancellationAlerts] = useState<CancellationAlert[]>([]);
  const [duplicatePaymentAlerts, setDuplicatePaymentAlerts] = useState<DuplicatePaymentAlert[]>([]);
  const [refundLedgerEntries, setRefundLedgerEntries] = useState<RestaurantRefundLedgerEntry[]>([]);
  const [products, setProducts] = useState<FoodProduct[]>([]);
  const [restaurants, setRestaurants] = useState<Restaurant[]>([]);
  const [authorizedUsers, setAuthorizedUsers] = useState<AuthorizedUser[]>([]);
  const [authorizedUsersLoaded, setAuthorizedUsersLoaded] = useState(false);
  const [driverHqs, setDriverHqs] = useState<DriverHq[]>([]);
  const [inHouseDriversRoster, setInHouseDriversRoster] = useState<any[]>([]);
  const [supportTickets, setSupportTickets] = useState<SupportTicket[]>([]);
  const [businessSettings, setBusinessSettings] = useState<BusinessSettings | null>(null);
  const [paymentSecrets, setPaymentSecrets] = useState<{ paystackLiveSecretKey?: string; paystackTestSecretKey?: string }>({});
  const [adminIdToken, setAdminIdToken] = useState<string>('');
  const [adImages, setAdImages] = useState<any[]>([]);
  const [partnerApplications, setPartnerApplications] = useState<any[]>([]);
  const [teamChats, setTeamChats] = useState<TeamChat[]>([]);
  const [deepLinkChatId, setDeepLinkChatId] = useState<string | null>(null);
  const [previewDocModal, setPreviewDocModal] = useState<{
    isOpen: boolean;
    title: string;
    applicantName: string;
    type: string;
    url: string;
    fileId?: string;
    originalName?: string;
  } | null>(null);
  const [syncingAppId, setSyncingAppId] = useState<string | null>(null);
  const [signedSeniorContracts, setSignedSeniorContracts] = useState<any[]>([]);
  const [driverAgreements, setDriverAgreements] = useState<any[]>([]);
  const [selectedContractModalDoc, setSelectedContractModalDoc] = useState<any | null>(null);
  const [resyncingContractUid, setResyncingContractUid] = useState<string | null>(null);
  const [hasOwnerDriveToken, setHasOwnerDriveToken] = useState<boolean>(() => Boolean(getInMemoryOwnerDriveToken()));
  const [isArchivingAllContracts, setIsArchivingAllContracts] = useState(false);
  const [archivingContractKey, setArchivingContractKey] = useState<string | null>(null);
  const [driveArchiveFeedback, setDriveArchiveFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [transportContractors, setTransportContractors] = useState<TransportRentalContractor[]>([]);
  const [transportRentalPayments, setTransportRentalPayments] = useState<TransportRentalPayment[]>([]);
  const [isAddingContractor, setIsAddingContractor] = useState(false);
  const [editingContractor, setEditingContractor] = useState<TransportRentalContractor | null>(null);
  const [contractorForm, setContractorForm] = useState<{
    name: string;
    contactName: string;
    email: string;
    phone: string;
    transportType: 'bicycle' | 'scooter' | 'both';
    paystackSubaccountCode: string;
    paystackSubaccountVerified?: boolean;
    paystackSubaccountActive?: boolean;
    paystackSubaccountSettlementBank?: string;
    paystackSubaccountAccountNumberMask?: string;
    paystackSubaccountAccountName?: string;
    paystackSubaccountCheckedAt?: string;
    monthlyRateBicycle: string;
    monthlyRateScooter: string;
    isActive: boolean;
  }>({
    name: '',
    contactName: '',
    email: '',
    phone: '',
    transportType: 'bicycle',
    paystackSubaccountCode: '',
    monthlyRateBicycle: '200',
    monthlyRateScooter: '200',
    isActive: true
  });
  const [isSavingContractor, setIsSavingContractor] = useState(false);
  const [contractorFeedback, setContractorFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [verifyingSubaccountKey, setVerifyingSubaccountKey] = useState<string | null>(null);
  const [prefillContractorIdForTeam, setPrefillContractorIdForTeam] = useState<string>('');
  const [editingTeamMember, setEditingTeamMember] = useState<AuthorizedUser | null>(null);
  const [teamAssignSuccess, setTeamAssignSuccess] = useState<{
    email: string;
    role: string;
    accessCode: string;
    entityName?: string;
    driverPayoutMode?: DriverPayoutMode;
    paystackSubaccountCode?: string;
    isDriverHq?: boolean;
    driverHqName?: string;
  } | null>(null);
  const [activeTab, setActiveTab] = useState<'orders' | 'customers' | 'drivers' | 'settings' | 'menu' | 'team' | 'bank' | 'support' | 'restaurants' | 'pabbly' | 'cuisines' | 'ad_approvals' | 'partner_applications' | 'drive_backup' | 'business_plan' | 'erp_bridge' | 'accounting' | 'team_chat' | 'transport_rentals'>('orders');
  const [selectedPlanView, setSelectedPlanView] = useState<'master' | 'executive'>('master');
  const [isGeneratingDoc, setIsGeneratingDoc] = useState(false);
  const [ordersTab, setOrdersTab] = useState<'active' | 'history'>('active');
  const [filterPostalCode, setFilterPostalCode] = useState<string>('All');
  const [expandedOrderId, setExpandedOrderId] = useState<string | null>(null);
  const [deleteProfileId, setDeleteProfileId] = useState<string | null>(null);
  const [deleteRestaurantId, setDeleteRestaurantId] = useState<string | null>(null);
  const [deleteAuthEmail, setDeleteAuthEmail] = useState<string | null>(null);
  const [selectedCustomerForOrders, setSelectedCustomerForOrders] = useState<UserProfile | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [summaryPeriod, setSummaryPeriod] = useState<'daily' | 'weekly' | 'monthly' | 'yearly' | 'specific' | 'range'>('monthly');
  const [specificDate, setSpecificDate] = useState<string>(new Date().toISOString().split('T')[0]);
  const [dateRange, setDateRange] = useState<{ from: string; to: string }>({
    from: new Date(new Date().setDate(new Date().getDate() - 7)).toISOString().split('T')[0],
    to: new Date().toISOString().split('T')[0]
  });
  const [isResettingStats, setIsResettingStats] = useState(false);
  const [loadingAlertId, setLoadingAlertId] = useState<string | null>(null);
  const [refundHistoryTab, setRefundHistoryTab] = useState<'pending' | 'resolved'>('pending');
  const [refundModalState, setRefundModalState] = useState<{
    order: Order;
    cancellationAlertId?: string;
    refundAmount: string;
    restaurantRecoveryAmount: string;
    reason: string;
    error: string;
    submitting: boolean;
    maxRefundable: number;
    estimatedRestaurantShare: number;
    hasSubaccountSplit: boolean;
    recoveryEditedManually: boolean;
  } | null>(null);
  const [refreshingRefundOrderId, setRefreshingRefundOrderId] = useState<string | null>(null);
  const [refundFeedbackBanner, setRefundFeedbackBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [duplicateRefundModal, setDuplicateRefundModal] = useState<{
    alert: DuplicatePaymentAlert;
    actionMode: 'paystack' | 'manual_ledger_only';
    refundAmount: string;
    restaurantRecoveryAmount: string;
    reason: string;
    error: string;
    submitting: boolean;
    maxRefundable: number;
    estimatedRestaurantShare: number;
    recoveryEditedManually: boolean;
  } | null>(null);

  // Driver Payouts State & Reset Logic
  const [expandedDriverId, setExpandedDriverId] = useState<string | null>(null);
  const [focusedDriverId, setFocusedDriverId] = useState<string | null>(null);
  const [resettingDriverId, setResettingDriverId] = useState<string | null>(null);
  const [selectedDriverCycleId, setSelectedDriverCycleId] = useState<string>('current');
  const [driverCycleNowMs, setDriverCycleNowMs] = useState<number>(() => Date.now());

  useEffect(() => {
    if (activeTab !== 'drivers') return;
    setDriverCycleNowMs(Date.now());
    const intervalId = window.setInterval(() => {
      setDriverCycleNowMs(Date.now());
    }, 30000);
    return () => window.clearInterval(intervalId);
  }, [activeTab]);

  // Partner Applications UI State
  const [partnerSearch, setPartnerSearch] = useState('');
  const [partnerTypeFilter, setPartnerTypeFilter] = useState<'all' | 'driver' | 'merchant'>('all');
  const [partnerStatusFilter, setPartnerStatusFilter] = useState<'all' | 'pending' | 'approved' | 'rejected'>('all');
  const [expandedPartnerId, setExpandedPartnerId] = useState<string | null>(null);
  const [actionProgressId, setActionProgressId] = useState<string | null>(null);

  // Ref to track known pending ad banner IDs for real-time alert triggers
  const previousPendingAdIdsRef = useRef<Set<string>>(new Set());

  // Initialize Admin Notification permissions and sync URL tab/chatId deep-links
  useEffect(() => {
    requestAdminPushNotificationPermission().catch(() => {});
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const tabParam = params.get('tab');
    const chatIdParam = params.get('chatId');
    const orderIdParam = params.get('orderId');
    const driverIdParam = params.get('driverId');
    if (tabParam === 'ad_approvals' || tabParam === 'banners') {
      setActiveTab('ad_approvals');
    } else if (tabParam === 'team_chat') {
      setActiveTab('team_chat');
      if (chatIdParam) {
        setDeepLinkChatId(chatIdParam);
      }
    } else if (tabParam === 'support') {
      setActiveTab('support');
    } else if (tabParam === 'drivers') {
      setActiveTab('drivers');
      if (driverIdParam) {
        setFocusedDriverId(driverIdParam);
        setExpandedDriverId(driverIdParam);
        setDriverSearchQuery('');
      }
    } else if (tabParam === 'orders') {
      setActiveTab('orders');
      if (orderIdParam) {
        setExpandedOrderId(orderIdParam);
        const matched = orders.find((o) => o.id === orderIdParam);
        if (matched && ['delivered', 'cancelled'].includes(String(matched.status || '').toLowerCase())) {
          setOrdersTab('history');
        } else {
          setOrdersTab('active');
        }
      }
    } else if (tabParam === 'accounting' && (isAdminSenior || isAccountant)) {
      setActiveTab('accounting');
    }
  }, [location.search, isAdminSenior, isAccountant, orders]);

  useEffect(() => {
    if (activeTab !== 'drivers' || !focusedDriverId) return;
    const timer = window.setTimeout(() => {
      const target =
        document.getElementById(`admin-driver-card-${focusedDriverId}`) ||
        document.getElementById('admin-focused-driver-banner');
      if (target) {
        target.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    }, 180);
    return () => window.clearTimeout(timer);
  }, [activeTab, focusedDriverId]);

  // Keep pure accountant role scoped to Team Chat and Accounting & Google Sheets
  useEffect(() => {
    if (!isAdminJunior && isAccountant && activeTab !== 'team_chat' && activeTab !== 'accounting') {
      setActiveTab('accounting');
    }
  }, [isAdminJunior, isAccountant, activeTab]);

  const handleResetDriverPayout = async (driverId: string, driverName: string, cycle?: DriverPayoutCycle) => {
    const scopeText = cycle ? ` for "${cycle.label}"` : '';
    const confirmed = await appConfirm({
      title: 'Reset Driver Payouts',
      message: `Are you sure you want to reset payouts to R0 for ${driverName}${scopeText}? This will mark their unpaid completed deliveries${scopeText} as paid.`,
      destructive: true,
    });
    if (!confirmed) {
      return;
    }

    try {
      setResettingDriverId(driverId);

      // Find all unpaid orders for this driver that are delivered within the selected payout cycle
      const scopedOrders = cycle ? filterOrdersByPayoutCycle(orders, cycle) : orders;
      const unpaidOrders = scopedOrders.filter(
        o => o.driverId === driverId && o.status === 'delivered' && (o as any).payoutStatus !== 'paid'
      );

      if (unpaidOrders.length === 0) {
        appToast(`No unpaid orders to reset${scopeText}.`);
        setResettingDriverId(null);
        return;
      }

      // Update in Firestore
      const updatePromises = unpaidOrders.map(order => 
        updateDoc(doc(db, 'orders', order.id), {
          payoutStatus: 'paid',
          payoutPaidAt: new Date().toISOString()
        })
      );

      await Promise.all(updatePromises);
      appToast(`Successfully paid and reset compensation for ${driverName}${scopeText}!`);
    } catch (error) {
      console.error('Error resetting driver payouts:', error);
      appToast('Failed to reset driver payouts. Please try again.');
    } finally {
      setResettingDriverId(null);
    }
  };

  // Cuisine Editing State
  const [isAddingCuisine, setIsAddingCuisine] = useState(false);
  const [editingCuisine, setEditingCuisine] = useState<CuisineOption | null>(null);
  const [isSavingCuisine, setIsSavingCuisine] = useState(false);
  const [cuisineForm, setCuisineForm] = useState({ name: '', emoji: '', keywordsText: '' });
  const [cuisineIdToDelete, setCuisineIdToDelete] = useState<string | null>(null);
  const [isResetConfirming, setIsResetConfirming] = useState(false);

  // Menu Editing State
  const [editingProduct, setEditingProduct] = useState<Partial<FoodProduct> | null>(null);
  const [isAddingProduct, setIsAddingProduct] = useState(false);
  const [editingRestaurant, setEditingRestaurant] = useState<Partial<Restaurant> | null>(null);
  const [isAddingRestaurant, setIsAddingRestaurant] = useState(false);
  const [isAddingFranchise, setIsAddingFranchise] = useState(false);
  const [isAddingInformalSpot, setIsAddingInformalSpot] = useState(false);
  const [addingOutletForFranchiseId, setAddingOutletForFranchiseId] = useState<string | null>(null);
  const [editingOutlet, setEditingOutlet] = useState<Partial<Restaurant> | null>(null);
  const [isAddingTeamMember, setIsAddingTeamMember] = useState(false);
  const [successAccessCode, setSuccessAccessCode] = useState<{ email: string; code: string; restaurantName: string } | null>(null);
  const [fullscreenMap, setFullscreenMap] = useState<'driver' | 'postal' | 'tracking' | null>(null);
  const [selectedMapStyle, setSelectedMapStyle] = useState<MapStylePreset>(() => getMapTileConfig().stylePreset);
  const [activeDriverId, setActiveDriverId] = useState<string | null>(null);
  const [fullscreenMapFollowing, setFullscreenMapFollowing] = useState(true);
  const [fullscreenRecenterSeq, setFullscreenRecenterSeq] = useState(0);
  const [fullscreenFitSeq, setFullscreenFitSeq] = useState(0);
  const [customerSearch, setCustomerSearch] = useState('');
  const [orderSearch, setOrderSearch] = useState('');
  const [driverSearchQuery, setDriverSearchQuery] = useState('');
  const [inlineMapDriverId, setInlineMapDriverId] = useState<string | null>(null);
  const [inlineMapFollowing, setInlineMapFollowing] = useState(true);
  const [inlineRecenterSeq, setInlineRecenterSeq] = useState(0);
  const [inlineFitSeq, setInlineFitSeq] = useState(0);
  const [isMounted, setIsMounted] = useState(false);

  useEffect(() => {
    setFullscreenMapFollowing(true);
    setFullscreenRecenterSeq(0);
    setFullscreenFitSeq(0);
  }, [fullscreenMap, activeDriverId]);

  useEffect(() => {
    setInlineMapFollowing(true);
    setInlineRecenterSeq(0);
    setInlineFitSeq(0);
  }, [inlineMapDriverId]);

  useEffect(() => {
    setIsMounted(true);
    const syncToken = () => setHasOwnerDriveToken(Boolean(getInMemoryOwnerDriveToken()));
    syncToken();
    return subscribeOwnerDriveTokenChange(syncToken);
  }, []);

  useEffect(() => {
    const cutoffIso = thirtyDaysCutoffRef.current;
    const qRecentOrders = query(
      collection(db, 'orders'),
      where('createdAt', '>=', cutoffIso),
      orderBy('createdAt', 'desc')
    );
    const unsubRecentOrders = onSnapshot(qRecentOrders, 
      (snapshot) => {
        setRecentOrders(snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as Order)));
      },
      (error) => handleFirestoreError(error, OperationType.LIST, 'orders')
    );

    const qActiveOrders = query(
      collection(db, 'orders'),
      where('status', 'in', ['pending', 'paid', 'confirmed', 'preparing', 'cooking', 'ready', 'ready_for_collection', 'ready_for_pickup', 'out_for_delivery'])
    );
    const unsubActiveOrders = onSnapshot(qActiveOrders,
      (snapshot) => {
        setActiveLiveOrders(snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as Order)));
      },
      (error) => console.warn('Active orders listener notice:', error)
    );

    const qUsers = query(collection(db, 'users'));
    const unsubUsers = onSnapshot(qUsers, 
      (snapshot) => {
        const userList = snapshot.docs.map(doc => ({ uid: doc.id, id: doc.id, ...doc.data() } as UserProfile));
        setCustomers(userList);
      },
      (error) => handleFirestoreError(error, OperationType.LIST, 'users')
    );

    const qLocations = query(collection(db, 'driver_locations'));
    const unsubLocations = onSnapshot(qLocations, 
      (snapshot) => {
        setDriverLocations(snapshot.docs.map(doc => ({ driverId: doc.id, id: doc.id, ...doc.data() } as unknown as DriverLocation)));
      },
      (error) => handleFirestoreError(error, OperationType.LIST, 'driver_locations')
    );

    const qProducts = query(collection(db, 'products'));
    const unsubProducts = onSnapshot(qProducts, 
      (snapshot) => {
        const list = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as FoodProduct));
        setProducts(list.sort((a, b) => (a.order ?? 0) - (b.order ?? 0)));
      },
      (error) => handleFirestoreError(error, OperationType.LIST, 'products')
    );

    const qRestaurants = query(collection(db, 'restaurants'));
    const unsubRestaurants = onSnapshot(qRestaurants, 
      (snapshot) => {
        const list = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as Restaurant));
        // Sort by name primarily, then by creation date if available
        setRestaurants(list.sort((a, b) => {
          const nameA = (a.name || '').toLowerCase();
          const nameB = (b.name || '').toLowerCase();
          if (nameA < nameB) return -1;
          if (nameA > nameB) return 1;
          return new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime();
        }));
      },
      (error) => handleFirestoreError(error, OperationType.LIST, 'restaurants')
    );

    const qAuth = query(collection(db, 'authorized_users'));
    const unsubAuth = onSnapshot(qAuth, 
      (snapshot) => {
        setAuthorizedUsers(snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as unknown as AuthorizedUser)));
        setAuthorizedUsersLoaded(true);
      },
      (error) => {
        setAuthorizedUsersLoaded(true);
        handleFirestoreError(error, OperationType.LIST, 'authorized_users');
      }
    );

    const settingsPath = 'settings/business';
    const unsubSettings = onSnapshot(doc(db, settingsPath), 
      (snapshot) => {
        if (snapshot.exists()) {
          const sData = snapshot.data() as BusinessSettings;
          setBusinessSettings({
            ...sData,
            adminDriveFolderId: sData.adminDriveFolderId || DEFAULT_ADMIN_DRIVE_FOLDER_ID,
            adminDriveFolderUrl: sData.adminDriveFolderUrl || DEFAULT_ADMIN_DRIVE_FOLDER_URL,
          });
        } else {
          setBusinessSettings({
            adminDriveFolderId: DEFAULT_ADMIN_DRIVE_FOLDER_ID,
            adminDriveFolderUrl: DEFAULT_ADMIN_DRIVE_FOLDER_URL,
          } as any);
        }
      },
      (error) => handleFirestoreError(error, OperationType.GET, settingsPath)
    );

    const unsubPaymentSecrets = onSnapshot(
      doc(db, 'settings', 'payment_secrets'),
      (snapshot) => {
        if (snapshot.exists()) {
          const pData = snapshot.data() || {};
          setPaymentSecrets({
            paystackLiveSecretKey: String(pData.paystackLiveSecretKey || ''),
            paystackTestSecretKey: String(pData.paystackTestSecretKey || '')
          });
        }
      },
      () => {}
    );

    const qTickets = query(collection(db, 'support_tickets'), orderBy('createdAt', 'desc'));
    const unsubTickets = onSnapshot(qTickets,
      (snapshot) => {
        setSupportTickets(snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as SupportTicket)));
      },
      (error) => handleFirestoreError(error, OperationType.LIST, 'support_tickets')
    );

    const qAlerts = query(collection(db, 'cancellation_alerts'), orderBy('createdAt', 'desc'));
    const unsubAlerts = onSnapshot(qAlerts,
      (snapshot) => {
        setCancellationAlerts(snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as CancellationAlert)));
      },
      (error) => handleFirestoreError(error, OperationType.LIST, 'cancellation_alerts')
    );

    const qDupAlerts = query(collection(db, 'duplicate_payment_alerts'), orderBy('createdAt', 'desc'));
    const unsubDupAlerts = onSnapshot(qDupAlerts,
      (snapshot) => {
        setDuplicatePaymentAlerts(snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as DuplicatePaymentAlert)));
      },
      (error) => console.warn('Duplicate payment alerts listener notice:', error)
    );

    const qRefundLedger = query(collection(db, 'restaurant_refund_ledger'), orderBy('createdAt', 'desc'));
    const unsubRefundLedger = onSnapshot(qRefundLedger,
      (snapshot) => {
        setRefundLedgerEntries(snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as RestaurantRefundLedgerEntry)));
      },
      (error) => console.warn('Restaurant refund ledger listener notice:', error)
    );

    const qAdImages = query(collection(db, 'ad_images'), orderBy('createdAt', 'desc'));
    const unsubAdImages = onSnapshot(qAdImages,
      (snapshot) => {
        const allAds = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
        setAdImages(allAds);

        // Real-time detection of new pending promotional ad banners for admins
        const currentPendingAds = allAds.filter((ad: any) => ad.status === 'pending');
        const newPendingAds = currentPendingAds.filter((ad: any) => !previousPendingAdIdsRef.current.has(ad.id));

        if (previousPendingAdIdsRef.current.size > 0 && newPendingAds.length > 0) {
          // Play sound chime alert
          playAdminAlertSound();

          // Fire local browser notification if granted
          newPendingAds.forEach((ad: any) => {
            if (typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'granted') {
              try {
                const notif = new Notification('📢 NEW AD BANNER APPROVAL REQUIRED!', {
                  body: `Restaurant "${ad.restaurantName || 'A merchant'}" uploaded a promotional ad banner. Tap to review & approve.`,
                  icon: ad.imageUrl || logo,
                  tag: `pending_ad_${ad.id}`,
                  requireInteraction: true
                });
                notif.onclick = () => {
                  window.focus();
                  setActiveTab('ad_approvals');
                  notif.close();
                };
              } catch (e) {
                console.warn('Browser notification error:', e);
              }
            }
          });
        }

        previousPendingAdIdsRef.current = new Set(currentPendingAds.map((ad: any) => ad.id));
      },
      (error) => handleFirestoreError(error, OperationType.LIST, 'ad_images')
    );

    const qApplications = query(collection(db, 'partner_applications'));
    const unsubApplications = onSnapshot(qApplications,
      (snapshot) => {
        setPartnerApplications(snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() })));
      },
      (error) => handleFirestoreError(error, OperationType.LIST, 'partner_applications')
    );

    const qSignedContracts = query(collection(db, 'signedSeniorAdminContracts'));
    const unsubSignedContracts = onSnapshot(qSignedContracts,
      (snapshot) => {
        setSignedSeniorContracts(snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() })));
      },
      (error) => handleFirestoreError(error, OperationType.LIST, 'signedSeniorAdminContracts')
    );

    const qDriverAgreements = query(collection(db, 'driver_agreements'));
    const unsubDriverAgreements = onSnapshot(qDriverAgreements,
      (snapshot) => {
        setDriverAgreements(snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() })));
      },
      (error) => handleFirestoreError(error, OperationType.LIST, 'driver_agreements')
    );

    const qTeamChats = query(collection(db, 'team_chats'));
    const unsubTeamChats = onSnapshot(qTeamChats,
      (snapshot) => {
        setTeamChats(snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as TeamChat)));
      },
      (error) => handleFirestoreError(error, OperationType.LIST, 'team_chats')
    );

    const qContractors = query(collection(db, 'transport_contractors'), orderBy('createdAt', 'desc'));
    const unsubContractors = onSnapshot(qContractors,
      (snapshot) => {
        setTransportContractors(snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as TransportRentalContractor)));
      },
      (error) => handleFirestoreError(error, OperationType.LIST, 'transport_contractors')
    );

    const qRentalPayments = query(collection(db, 'transport_rental_payments'), orderBy('paidAt', 'desc'));
    const unsubRentalPayments = onSnapshot(qRentalPayments,
      (snapshot) => {
        setTransportRentalPayments(snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as TransportRentalPayment)));
      },
      (error) => handleFirestoreError(error, OperationType.LIST, 'transport_rental_payments')
    );

    const qDriverHqs = query(collection(db, 'driver_hqs'));
    const unsubDriverHqs = onSnapshot(qDriverHqs,
      (snapshot) => {
        setDriverHqs(snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as DriverHq)));
      },
      (error) => console.warn('Driver HQs listener notice:', error)
    );

    const qInHouseDrivers = query(collection(db, 'in_house_drivers'));
    const unsubInHouseDrivers = onSnapshot(qInHouseDrivers,
      (snapshot) => {
        setInHouseDriversRoster(snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() })));
      },
      (error) => console.warn('In-house drivers listener notice:', error)
    );

    return () => {
      unsubRecentOrders();
      unsubActiveOrders();
      unsubUsers();
      unsubLocations();
      unsubAlerts();
      unsubDupAlerts();
      unsubRefundLedger();
      unsubProducts();
      unsubRestaurants();
      unsubAuth();
      unsubSettings();
      unsubPaymentSecrets();
      unsubTickets();
      unsubAdImages();
      unsubApplications();
      unsubSignedContracts();
      unsubDriverAgreements();
      unsubTeamChats();
      unsubContractors();
      unsubRentalPayments();
      unsubDriverHqs();
      unsubInHouseDrivers();
    };
  }, []);

  const handleUpdatePartnerStatus = async (appId: string, status: 'approved' | 'rejected') => {
    try {
      setActionProgressId(appId);
      await updateDoc(doc(db, 'partner_applications', appId), { status });
    } catch (err) {
      console.error('Error updating status:', err);
      appToast('Failed to update application status.');
    } finally {
      setActionProgressId(null);
    }
  };

  const handleDeletePartnerApp = async (appId: string, name: string) => {
    const confirmed = await appConfirm({
      title: 'Delete Application Record',
      message: `Are you sure you want to permanently delete the application record for ${name}?`,
      destructive: true,
    });
    if (!confirmed) {
      return;
    }
    try {
      setActionProgressId(appId);
      await deleteDoc(doc(db, 'partner_applications', appId));
    } catch (err) {
      console.error('Error deleting application:', err);
      appToast('Failed to delete application.');
    } finally {
      setActionProgressId(null);
    }
  };

  const handleSyncApplicationToMasterDrive = async (app: any) => {
    if (!isOwnerArchiveAccount(user?.email)) {
      appToast(`Only ${OWNER_ARCHIVE_EMAIL} can authorize syncing files into the owner Google Drive.`);
      return;
    }
    setSyncingAppId(app.id);
    try {
      let token = getInMemoryOwnerDriveToken();
      if (!token) {
        const authRes = await authorizeOwnerGoogleDrive();
        token = authRes.token;
        if (!token) {
          appToast(authRes.error || `Please authorize ${OWNER_ARCHIVE_EMAIL} to save files to Google Drive.`);
          return;
        }
      }

      const masterFolderId = businessSettings?.adminDriveFolderId || DEFAULT_ADMIN_DRIVE_FOLDER_ID;
      const cleanCandidateName = (app.name || 'Applicant').trim();
      const typeLabel = app.type === 'driver' ? 'Driver' : app.type === 'franchise' ? 'Franchise' : 'Merchant';
      const subfolderName = `[${typeLabel}] ${cleanCandidateName}`;

      // 1. Create subfolder inside Master Folder in Admin's Google Drive
      const createRes = await fetch('https://www.googleapis.com/drive/v3/files?fields=id,name,webViewLink', {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${token}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          name: subfolderName,
          mimeType: 'application/vnd.google-apps.folder',
          parents: [masterFolderId]
        })
      });

      if (!createRes.ok) {
        const errTxt = await createRes.text();
        throw new Error(`Could not create folder in Master Google Drive: ${errTxt}`);
      }

      const subfolderData = await createRes.json();
      const subfolderId = subfolderData.id;
      const subfolderUrl = subfolderData.webViewLink || `https://drive.google.com/drive/folders/${subfolderId}`;

      const adminDocs: Record<string, any> = {};

      const PARTNER_DOC_LABELS: Record<string, string> = {
        license: "Driver License",
        prdp: "PrDP Permit",
        background: "Background Check (HURU)",
        licenseDisc: "Vehicle License Disc",
        banking: "Bank Confirmation",
        insurance: "Vehicle Insurance",
        sars: "SARS Tax Document",
        coa: "Certificate of Acceptability",
        registration: "Business Registration",
        ownerId: "Owner Identity Document",
        safetyPermit: "Health and Safety Permit",
        liquorLicense: "Liquor License",
        bankAccount: "Bank Account Proof",
        taxClearance: "SARS Tax Clearance",
        franchiseAgreement: "Franchise Agreement",
        applicationSummary: "Application Summary Dossier"
      };

      // 2. For each document in app.documents, copy it into subfolder
      if (app.documents) {
        for (const [key, docInfo] of Object.entries(app.documents)) {
          const isString = typeof docInfo === 'string';
          const docUrl = isString ? (docInfo as string) : ((docInfo as any)?.url || (docInfo as any)?.webViewLink || '');
          const docLabel = PARTNER_DOC_LABELS[key] || (!isString && (docInfo as any)?.label ? (docInfo as any).label : key.replace(/([A-Z])/g, ' $1').trim());
          const docName = (!isString && (docInfo as any)?.name) ? (docInfo as any).name : `${cleanCandidateName} - ${docLabel}.pdf`;
          const fileIdMatch = docUrl.match(/\/file\/d\/([a-zA-Z0-9_-]+)/) || docUrl.match(/id=([a-zA-Z0-9_-]+)/);
          const sourceFileId = (!isString && (docInfo as any)?.id) ? (docInfo as any).id : (fileIdMatch ? fileIdMatch[1] : null);

          if (sourceFileId && !docUrl.startsWith('/api') && !docUrl.startsWith('data:')) {
            try {
              const copyRes = await fetch(`https://www.googleapis.com/drive/v3/files/${sourceFileId}/copy?fields=id,name,webViewLink`, {
                method: 'POST',
                headers: {
                  'Authorization': `Bearer ${token}`,
                  'Content-Type': 'application/json'
                },
                body: JSON.stringify({
                  name: docName,
                  parents: [subfolderId]
                })
              });

              if (copyRes.ok) {
                const copyData = await copyRes.json();
                adminDocs[key] = {
                  id: copyData.id,
                  url: copyData.webViewLink || `https://drive.google.com/file/d/${copyData.id}/view`,
                  name: docName,
                  label: docLabel
                };
              }
            } catch (copyErr) {
              console.warn(`Could not copy file ${docName}:`, copyErr);
            }
          } else {
            // Direct upload from stored fileBase64, dataUrl, or server URL to Google Drive subfolder
            try {
              let base64Payload = (docInfo as any)?.fileBase64 || '';
              let mimeType = (docInfo as any)?.mimeType || 'application/octet-stream';

              if (!base64Payload && docUrl) {
                try {
                  const fileFetch = docUrl.startsWith('/api/') ? await authFetch(docUrl) : await fetch(docUrl);
                  if (fileFetch.ok) {
                    const blob = await fileFetch.blob();
                    mimeType = blob.type || mimeType;
                    const arrayBuf = await blob.arrayBuffer();
                    const bytes = new Uint8Array(arrayBuf);
                    let binary = '';
                    for (let i = 0; i < bytes.byteLength; i++) {
                      binary += String.fromCharCode(bytes[i]);
                    }
                    base64Payload = btoa(binary);
                  }
                } catch (fetchErr) {
                  console.warn(`Could not fetch file payload for ${docName}:`, fetchErr);
                }
              }

              if (base64Payload) {
                const rawData = base64Payload.replace(/^data:[^;]+;base64,/, '');
                const boundary = 'c_r_a_v_e_d_r_i_v_e_u_p_l_o_a_d';
                const delimiter = "\r\n--" + boundary + "\r\n";
                const closeDelim = "\r\n--" + boundary + "--";

                const metadata = {
                  name: docName,
                  parents: [subfolderId]
                };

                const multipartBody =
                  delimiter +
                  'Content-Type: application/json; charset=UTF-8\r\n\r\n' +
                  JSON.stringify(metadata) +
                  delimiter +
                  `Content-Type: ${mimeType}\r\n` +
                  'Content-Transfer-Encoding: base64\r\n\r\n' +
                  rawData +
                  closeDelim;

                const uploadRes = await fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,webViewLink', {
                  method: 'POST',
                  headers: {
                    'Authorization': `Bearer ${token}`,
                    'Content-Type': `multipart/related; boundary=${boundary}`
                  },
                  body: multipartBody
                });

                if (uploadRes.ok) {
                  const upData = await uploadRes.json();
                  adminDocs[key] = {
                    id: upData.id,
                    url: upData.webViewLink || `https://drive.google.com/file/d/${upData.id}/view`,
                    name: docName,
                    label: docLabel
                  };
                }
              }
            } catch (upErr) {
              console.warn(`Could not upload ${docName} to Google Drive subfolder:`, upErr);
            }
          }
        }
      }

      // 3. Update Firestore partner_applications
      await updateDoc(doc(db, 'partner_applications', app.id), {
        adminBackupFolderId: subfolderId,
        adminBackupFolderUrl: subfolderUrl,
        adminDocuments: Object.keys(adminDocs).length > 0 ? adminDocs : (app.adminDocuments || null),
        masterFolderId: masterFolderId,
        masterFolderUrl: DEFAULT_ADMIN_DRIVE_FOLDER_URL,
        updatedAt: new Date().toISOString()
      });

      appToast(`✅ Successfully created folder "${subfolderName}" and archived supporting documents into your Master Google Drive!`);
    } catch (err: any) {
      console.error('Sync error:', err);
      appToast('Google Drive Sync Note: ' + (err?.message || 'Failed to sync documents'));
    } finally {
      setSyncingAppId(null);
    }
  };

  // Stats display
  const handleConfirmDelivery = async (orderId: string) => {
    try {
      await completeOrderDeliveryWithCodSettlement(db, orderId);
    } catch (error) {
      console.error('Error confirming delivery:', error);
    }
  };

  const handleRoleChange = async (uid: string, newRole: string) => {
    try {
      await updateDoc(doc(db, 'users', uid), { role: newRole });
    } catch (error) {
      console.error('Error updating role:', error);
    }
  };

  const handleToggleUnpaid = async (uid: string, currentStatus: boolean) => {
    try {
      await updateDoc(doc(db, 'users', uid), { isUnpaid: !currentStatus });
    } catch (error) {
      console.error('Error toggling unpaid status:', error);
    }
  };

  const handleDeleteProfile = async () => {
    if (!deleteProfileId) return;
    setIsDeleting(true);
    try {
      await deleteDoc(doc(db, 'users', deleteProfileId));
      setDeleteProfileId(null);
    } catch (error) {
      console.error('Error deleting profile:', error);
      handleFirestoreError(error, OperationType.DELETE, `users/${deleteProfileId}`);
    } finally {
      setIsDeleting(false);
    }
  };

  const recalculateRestaurantProductPrices = async (restaurantId: string, newRate: number): Promise<number> => {
    if (!restaurantId || !Number.isFinite(newRate) || newRate < 0) return 0;
    const [prodSnap, extrasSnap, popUpSnap] = await Promise.all([
      getDocs(query(collection(db, 'products'), where('restaurantId', '==', restaurantId))),
      getDocs(query(collection(db, 'menu_extras'), where('restaurantId', '==', restaurantId))),
      getDocs(query(collection(db, 'menu_pop_up_extras'), where('restaurantId', '==', restaurantId))),
    ]);

    let updatedCount = 0;

    if (!prodSnap.empty) {
      await Promise.all(
        prodSnap.docs.map(async (pDoc) => {
          const pData = pDoc.data() as FoodProduct;
          const baseOriginal = typeof pData.originalPrice === 'number' && pData.originalPrice > 0
            ? pData.originalPrice
            : Number(pData.price || 0);
          if (baseOriginal > 0) {
            await updateDoc(pDoc.ref, {
              originalPrice: baseOriginal,
              price: calculatePriceWithCommission(baseOriginal, newRate),
              appliedCommissionPercentage: newRate,
              updatedAt: new Date().toISOString(),
            });
            updatedCount++;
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
                updatedCount++;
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
            updatedCount++;
          }
        })
      );
    }

    return updatedCount;
  };

  const handleSaveProduct = async (product: Partial<FoodProduct>) => {
    try {
      const targetRest = restaurants.find(r => r.id === product.restaurantId);
      const activeRate = getEffectiveCommissionPercentage(targetRest);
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
      };
      const cleanProduct = Object.fromEntries(
        Object.entries(normalizedProduct).filter(([_, v]) => v !== undefined)
      );
      if (product.id) {
        await setDoc(doc(db, 'products', product.id), { ...cleanProduct, id: product.id }, { merge: true });
      } else {
        delete cleanProduct.id;
        const docRef = await addDoc(collection(db, 'products'), {
          ...cleanProduct,
          order: products.length
        });
        await updateDoc(docRef, { id: docRef.id });
      }
      setEditingProduct(null);
      setIsAddingProduct(false);
    } catch (error) {
      console.error('Error saving product:', error);
      appToast('Failed to save product.');
    }
  };

  const handleDeleteProduct = async (productId: string) => {
    if (!(await appConfirm('Are you sure you want to delete this product?'))) return;
    try {
      await deleteDoc(doc(db, 'products', productId));
    } catch (error) {
      console.error('Error deleting product:', error);
      appToast('Failed to delete product.');
    }
  };

  const handleSaveRestaurant = async (restaurant: Partial<Restaurant>) => {
    try {
      const targetId = (restaurant.id && restaurant.id.trim() !== '') ? restaurant.id : editingRestaurant?.id;
      
      // Deep sanitize all undefined values
      const cleanRestaurant: any = {};
      for (const [key, value] of Object.entries(restaurant)) {
        if (value !== undefined && value !== null) {
          if (typeof value === 'string' && key === 'id' && value.trim() === '') {
            continue;
          }
          cleanRestaurant[key] = value;
        }
      }

      if (targetId) {
        cleanRestaurant.id = targetId;
        await setDoc(doc(db, 'restaurants', targetId), cleanRestaurant, { merge: true });
        if (cleanRestaurant.commissionPercentage !== undefined) {
          await recalculateRestaurantProductPrices(targetId, Number(cleanRestaurant.commissionPercentage));
        }
        
        // If this is a Franchise HQ, propagate shared fields to child outlets
        if (restaurant.isFranchise && !restaurant.franchiseId) {
          const qChild = query(collection(db, 'restaurants'), where('franchiseId', '==', targetId));
          const childSnapshot = await getDocs(qChild);
          const updatePromises = childSnapshot.docs.map(async (docSnapshot) => {
            await updateDoc(docSnapshot.ref, {
              name: restaurant.name || '',
              imageUrl: restaurant.imageUrl || '',
              category: restaurant.category || '',
              description: restaurant.description || ''
            });
          });
          await Promise.all(updatePromises);
        }
      } else {
        delete cleanRestaurant.id;
        const docRef = await addDoc(collection(db, 'restaurants'), {
          ...cleanRestaurant,
          createdAt: new Date().toISOString()
        });
        await updateDoc(docRef, { id: docRef.id });
      }
      setEditingRestaurant(null);
      setIsAddingRestaurant(false);
      setIsAddingFranchise(false);
      setIsAddingInformalSpot(false);
      void triggerAdminPushRouteBackfill();
    } catch (error) {
      console.error('Error saving restaurant:', error);
      handleFirestoreError(error, OperationType.WRITE, 'restaurants');
    }
  };

  const handleSaveFranchiseOutlet = async (
    outletData: Partial<Restaurant>,
    assignedEmail: string,
    accessCode: string
  ) => {
    try {
      const parentFranchise = restaurants.find(r => r.id === addingOutletForFranchiseId || r.id === outletData.franchiseId);
      if (!parentFranchise) throw new Error("Parent Franchise not found.");

      const normalizedAssignedEmail = assignedEmail.trim().toLowerCase();
      const qProfile = query(collection(db, 'users'), where('email', '==', normalizedAssignedEmail));
      const profileSnapshot = await getDocs(qProfile);

      // Use form-provided location or fallback to user profile location
      let lat = typeof outletData.lat === 'number' ? outletData.lat : 0;
      let lng = typeof outletData.lng === 'number' ? outletData.lng : 0;
      let address = outletData.address || '';

      if (!lat && !lng && !address) {
        if (!profileSnapshot.empty) {
          const profileData = profileSnapshot.docs[0].data() as UserProfile;
          if (profileData.location) {
            lat = profileData.location.lat || 0;
            lng = profileData.location.lng || 0;
            address = profileData.location.address || '';
          }
        }
      }

      let outletId = (outletData.id && outletData.id.trim() !== '') ? outletData.id : editingOutlet?.id;
      const finalOutlet: Partial<Restaurant> = {
        ...outletData,
        name: parentFranchise.name,
        imageUrl: parentFranchise.imageUrl || '',
        category: parentFranchise.category || '',
        description: parentFranchise.description || '',
        isFranchise: true,
        franchiseId: parentFranchise.id,
        isOpen: outletData.isOpen ?? true,
        ...(normalizedAssignedEmail ? { assignedEmail: normalizedAssignedEmail } : {}),
      };

      if (lat || lng || address) {
        finalOutlet.lat = lat;
        finalOutlet.lng = lng;
        finalOutlet.address = address;
      }

      const cleanOutlet: any = {};
      for (const [key, value] of Object.entries(finalOutlet)) {
        if (value !== undefined && value !== null) {
          if (typeof value === 'string' && key === 'id' && value.trim() === '') {
            continue;
          }
          cleanOutlet[key] = value;
        }
      }

      if (outletId) {
        cleanOutlet.id = outletId;
        await setDoc(doc(db, 'restaurants', outletId), cleanOutlet, { merge: true });
        if (cleanOutlet.commissionPercentage !== undefined) {
          await recalculateRestaurantProductPrices(outletId, Number(cleanOutlet.commissionPercentage));
        }
      } else {
        delete cleanOutlet.id;
        const docRef = await addDoc(collection(db, 'restaurants'), {
          ...cleanOutlet,
          rating: 0,
          ratingCount: 0,
          totalRatings: 0,
          createdAt: new Date().toISOString()
        });
        outletId = docRef.id;
        await updateDoc(docRef, { id: outletId });
      }

      // Register / update authorized user
      const authedUser: AuthorizedUser = {
        email: normalizedAssignedEmail,
        role: 'restaurant',
        accessCode: accessCode,
        restaurantId: outletId
      };
      await setDoc(doc(db, 'authorized_users', normalizedAssignedEmail), authedUser, { merge: true });

      // Also update profile role if profile exists
      if (!profileSnapshot.empty) {
        const userDocRef = profileSnapshot.docs[0].ref;
        await updateDoc(userDocRef, {
          role: 'restaurant',
          restaurantId: outletId
        });
      }

      setSuccessAccessCode({
        email: assignedEmail,
        code: accessCode,
        restaurantName: `${parentFranchise.name} Outlet`
      });

      setAddingOutletForFranchiseId(null);
      setEditingOutlet(null);
      void triggerAdminPushRouteBackfill();
    } catch (err: any) {
      console.error("Failed to save franchise outlet:", err);
      appToast("Failed to save franchise outlet: " + err.message);
    }
  };

  const handleDeleteRestaurant = async () => {
    if (!deleteRestaurantId) return;
    setIsDeleting(true);
    try {
      // 1. Delete associated products first
      const q = query(collection(db, 'products'), where('restaurantId', '==', deleteRestaurantId));
      const productSnapshot = await getDocs(q);
      const deleteProductPromises = productSnapshot.docs.map(d => deleteDoc(d.ref));
      await Promise.all(deleteProductPromises);

      // 1b. Delete associated promotional ad banners
      const qAds = query(collection(db, 'ad_images'), where('restaurantId', '==', deleteRestaurantId));
      const adSnapshot = await getDocs(qAds);
      const deleteAdPromises = adSnapshot.docs.map(d => deleteDoc(d.ref));
      await Promise.all(deleteAdPromises);

      // 1c. If this was a franchise HQ, delete all child outlets and their products
      const childQ = query(collection(db, 'restaurants'), where('franchiseId', '==', deleteRestaurantId));
      const childSnapshot = await getDocs(childQ);
      for (const childDoc of childSnapshot.docs) {
        const childProdQ = query(collection(db, 'products'), where('restaurantId', '==', childDoc.id));
        const childProdSnap = await getDocs(childProdQ);
        await Promise.all(childProdSnap.docs.map(d => deleteDoc(d.ref)));
        await deleteDoc(childDoc.ref);
      }

      // 2. Clear restaurant links in authorized users and user profiles
      const authQ = query(collection(db, 'authorized_users'), where('restaurantId', '==', deleteRestaurantId));
      const authSnapshot = await getDocs(authQ);
      const updateAuthPromises = authSnapshot.docs.map(d => updateDoc(d.ref, { restaurantId: '' }));
      
      const userQ = query(collection(db, 'users'), where('restaurantId', '==', deleteRestaurantId));
      const userSnapshot = await getDocs(userQ);
      const updateUserPromises = userSnapshot.docs.map(d => updateDoc(d.ref, { restaurantId: null }));
      
      await Promise.all([...updateAuthPromises, ...updateUserPromises]);

      // 3. Delete the restaurant itself
      await deleteDoc(doc(db, 'restaurants', deleteRestaurantId));
      
      setDeleteRestaurantId(null);
    } catch (error) {
      console.error('Error deleting restaurant:', error);
      handleFirestoreError(error, OperationType.DELETE, `restaurants/${deleteRestaurantId}`);
    } finally {
      setIsDeleting(false);
    }
  };

  const calculateOrderRestaurantEarnings = (order: Order, restaurant?: Restaurant): number => {
    const productSubtotal = (order.items || []).reduce((sum, item) => sum + ((item.price || 0) * (item.quantity || 0)), 0);
    const hasTrackedOriginal =
      (order.items || []).length > 0 &&
      order.items.every(item => typeof item.originalPrice === 'number' && item.originalPrice > 0);
    const originalSubtotal = hasTrackedOriginal
      ? order.items.reduce((sum, item) => sum + ((item.originalPrice || 0) * (item.quantity || 0)), 0)
      : 0;
    const baseRate = getEffectiveCommissionPercentage(restaurant);
    const commRate = order.appliedCommissionPercentage !== undefined ? order.appliedCommissionPercentage : baseRate;
    const commFraction = commRate / 100;
    const isOnline = order.paymentMethod === 'online';
    const paystackShare = isOnline ? calculateOrderPaystackFeeSplit(order).restaurantShare : 0;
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
    const inHouseDeliveryShare = order.deliveryFee > 0 && order.driverType === 'in_house'
      ? calculateNetInHouseDeliveryPayout(order.deliveryFee)
      : 0;
    return Math.max(0, Math.round((restaurantShare + inHouseDeliveryShare) * 100) / 100);
  };

  const openPaystackRefundModal = (order: Order, cancellationAlertId?: string) => {
    const restaurant = restaurants.find(r => r.id === order.restaurantId);
    const maxRefundable = Math.max(0, Math.round((Number(order.totalAmount) || 0) * 100) / 100);
    const hasSubaccountSplit = Boolean(
      (order.paystackSubaccountCode || '').trim() ||
      (restaurant?.paystackSubaccountCode || '').trim()
    );
    const estimatedRestaurantShare = hasSubaccountSplit
      ? Math.min(maxRefundable, calculateOrderRestaurantEarnings(order, restaurant))
      : 0;

    setRefundFeedbackBanner(null);
    setRefundModalState({
      order,
      cancellationAlertId,
      refundAmount: maxRefundable.toFixed(2),
      restaurantRecoveryAmount: estimatedRestaurantShare.toFixed(2),
      reason: cancellationAlertId ? `Cancelled order refund (#${order.id.slice(-6).toUpperCase()})` : `Order refund (#${order.id.slice(-6).toUpperCase()})`,
      error: '',
      submitting: false,
      maxRefundable,
      estimatedRestaurantShare,
      hasSubaccountSplit,
      recoveryEditedManually: false,
    });
  };

  const handleSubmitPaystackRefund = async () => {
    if (!refundModalState) return;
    const parsedRefund = Math.round(Number(refundModalState.refundAmount) * 100) / 100;
    const parsedRecovery = Math.round(Number(refundModalState.restaurantRecoveryAmount || 0) * 100) / 100;

    if (!Number.isFinite(parsedRefund) || parsedRefund <= 0 || parsedRefund > refundModalState.maxRefundable + 0.01) {
      setRefundModalState(prev => prev ? {
        ...prev,
        error: `Refund amount must be between R0.01 and R${refundModalState.maxRefundable.toFixed(2)}.`
      } : null);
      return;
    }

    if (!Number.isFinite(parsedRecovery) || parsedRecovery < 0 || parsedRecovery > parsedRefund + 0.01) {
      setRefundModalState(prev => prev ? {
        ...prev,
        error: `Restaurant recovery must be between R0.00 and R${parsedRefund.toFixed(2)}.`
      } : null);
      return;
    }

    setRefundModalState(prev => prev ? { ...prev, submitting: true, error: '' } : null);
    try {
      const idToken = user ? await user.getIdToken() : '';
      if (!idToken) {
        throw new Error('Admin session expired. Please sign in again.');
      }

      const res = await fetch('/api/paystack/refund', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`
        },
        body: JSON.stringify({
          orderId: refundModalState.order.id,
          cancellationAlertId: refundModalState.cancellationAlertId || '',
          amount: parsedRefund,
          restaurantRecoveryAmount: parsedRecovery,
          customerNote: refundModalState.reason.trim()
        })
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok || data.status !== 'success') {
        throw new Error(data.message || 'Paystack refund failed.');
      }

      const resolvedFromAlert = Boolean(refundModalState.cancellationAlertId);
      setRefundModalState(null);
      setRefundFeedbackBanner({
        type: 'success',
        text: `Refund of ${formatCurrency(data.refundAmount ?? parsedRefund)} initiated via Paystack (${data.refundStatus || 'pending'}). Paystack emails the customer automatically${parsedRecovery > 0 ? ` and ${formatCurrency(parsedRecovery)} was added to the restaurant's automatic payout recovery balance` : ''}.`
      });
      if (resolvedFromAlert) {
        setRefundHistoryTab('resolved');
      }
    } catch (err: any) {
      setRefundModalState(prev => prev ? {
        ...prev,
        submitting: false,
        error: err?.message || 'Failed to initiate Paystack refund.'
      } : null);
    }
  };

  const openDuplicateRefundModal = (
    dupAlert: DuplicatePaymentAlert,
    actionMode: 'paystack' | 'manual_ledger_only' = 'paystack'
  ) => {
    const maxRefundable = Math.max(0, Math.round((Number(dupAlert.extraAmount) || 0) * 100) / 100);
    const matchingOrder = orders.find(o => o.id === dupAlert.activeOrderId);
    const restaurant = restaurants.find(r => r.id === dupAlert.restaurantId);
    const hasSubaccount = Boolean(
      dupAlert.hasSubaccountSplit ||
      (dupAlert.paystackSubaccountCode || '').trim() ||
      (restaurant?.paystackSubaccountCode || '').trim()
    );
    let estShare = Number(dupAlert.estimatedRestaurantSubaccountShare || 0);
    if (hasSubaccount && estShare <= 0 && matchingOrder) {
      estShare = Math.min(maxRefundable, calculateOrderRestaurantEarnings(matchingOrder, restaurant));
    }
    estShare = Math.max(0, Math.min(maxRefundable, Math.round(estShare * 100) / 100));

    setRefundFeedbackBanner(null);
    setDuplicateRefundModal({
      alert: dupAlert,
      actionMode,
      refundAmount: maxRefundable.toFixed(2),
      restaurantRecoveryAmount: estShare.toFixed(2),
      reason: `Duplicate charge refund (${dupAlert.extraPaystackReference}) — kept Order #${dupAlert.activeOrderId.slice(-6).toUpperCase()} active`,
      error: '',
      submitting: false,
      maxRefundable,
      estimatedRestaurantShare: estShare,
      recoveryEditedManually: false,
    });
  };

  const handleSubmitDuplicateRefund = async () => {
    if (!duplicateRefundModal) return;
    const parsedRefund = Math.round(Number(duplicateRefundModal.refundAmount) * 100) / 100;
    const parsedRecovery = Math.round(Number(duplicateRefundModal.restaurantRecoveryAmount || 0) * 100) / 100;

    if (!Number.isFinite(parsedRefund) || parsedRefund <= 0 || parsedRefund > duplicateRefundModal.maxRefundable + 0.01) {
      setDuplicateRefundModal(prev => prev ? {
        ...prev,
        error: `Refund amount must be between R0.01 and R${duplicateRefundModal.maxRefundable.toFixed(2)}.`
      } : null);
      return;
    }

    if (!Number.isFinite(parsedRecovery) || parsedRecovery < 0 || parsedRecovery > parsedRefund + 0.01) {
      setDuplicateRefundModal(prev => prev ? {
        ...prev,
        error: `Restaurant ledger recovery must be between R0.00 and R${parsedRefund.toFixed(2)}.`
      } : null);
      return;
    }

    setDuplicateRefundModal(prev => prev ? { ...prev, submitting: true, error: '' } : null);
    try {
      const idToken = user ? await user.getIdToken() : '';
      if (!idToken) {
        throw new Error('Admin session expired. Please sign in again.');
      }

      const res = await fetch('/api/paystack/refund-duplicate', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`
        },
        body: JSON.stringify({
          alertId: duplicateRefundModal.alert.id,
          actionMode: duplicateRefundModal.actionMode,
          amount: parsedRefund,
          restaurantRecoveryAmount: parsedRecovery,
          customerNote: duplicateRefundModal.reason.trim()
        })
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok || data.status !== 'success') {
        throw new Error(data.message || 'Duplicate refund failed.');
      }

      const refUsed = duplicateRefundModal.alert.extraPaystackReference;
      const wasManual = duplicateRefundModal.actionMode === 'manual_ledger_only';
      setDuplicateRefundModal(null);
      setRefundFeedbackBanner({
        type: 'success',
        text: `${wasManual ? 'Manual refund recorded' : `Duplicate refund of ${formatCurrency(data.refundAmount ?? parsedRefund)} submitted to Paystack (${data.refundStatus || 'pending'})`} for Ref ${refUsed}. Active order was NOT touched${parsedRecovery > 0 ? `, and ${formatCurrency(parsedRecovery)} was added to ${duplicateRefundModal.alert.restaurantName}'s automatic payout recovery ledger` : ''}.`
      });
      setRefundHistoryTab('resolved');
    } catch (err: any) {
      setDuplicateRefundModal(prev => prev ? {
        ...prev,
        submitting: false,
        error: err?.message || 'Failed to process duplicate refund.'
      } : null);
    }
  };

  const handleRefreshPaystackRefundStatus = async (order: Order) => {
    if (!order.refundPaystackId) return;
    setRefreshingRefundOrderId(order.id);
    setRefundFeedbackBanner(null);
    try {
      const idToken = user ? await user.getIdToken() : '';
      if (!idToken) {
        throw new Error('Admin session expired. Please sign in again.');
      }
      const isTest = Boolean(
        order.isTestOrder ||
        order.isTestPayment ||
        order.paymentMode === 'test' ||
        order.paystackGatewayMode === 'test' ||
        order.paystackDomain === 'test' ||
        String(order.paystackPublicKey || '').trim().startsWith('pk_test_')
      );
      const res = await fetch(
        `/api/paystack/refund/${encodeURIComponent(String(order.refundPaystackId))}?orderId=${encodeURIComponent(order.id)}&mode=${isTest ? 'test' : 'live'}`,
        {
          headers: { Authorization: `Bearer ${idToken}` }
        }
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data.status !== 'success') {
        throw new Error(data.message || 'Could not refresh refund status.');
      }
      setRefundFeedbackBanner({
        type: 'success',
        text: `Order #${order.id.slice(-6).toUpperCase()} Paystack refund status: ${(data.refundStatus || 'unknown').toUpperCase()}.`
      });
    } catch (err: any) {
      setRefundFeedbackBanner({
        type: 'error',
        text: err?.message || 'Failed to check Paystack refund status.'
      });
    } finally {
      setRefreshingRefundOrderId(null);
    }
  };

  const handleVerifySubaccountStatus = async (
    code: string,
    entityType: 'restaurant' | 'contractor',
    entityId: string,
    entityEmail?: string
  ) => {
    const trimmed = (code || '').trim();
    if (!trimmed || !user) return;
    const lockKey = `${entityType}_${entityId}`;
    setVerifyingSubaccountKey(lockKey);
    try {
      const idToken = await user.getIdToken();
      const mode = businessSettings?.paymentMode === 'test' ? 'test' : 'live';
      const params = new URLSearchParams({ mode, entityType, entityId });
      if (entityEmail) params.set('entityEmail', entityEmail);
      const res = await fetch(`/api/paystack/subaccount/${encodeURIComponent(trimmed)}?${params.toString()}`, {
        headers: { Authorization: `Bearer ${idToken}` }
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data.status !== 'success') {
        throw new Error(data.message || 'Could not verify subaccount on Paystack.');
      }

      const patch = {
        paystackSubaccountCode: data.subaccountCode || trimmed,
        paystackSubaccountVerified: Boolean(data.isVerified),
        paystackSubaccountActive: Boolean(data.active),
        paystackSubaccountSettlementBank: data.settlementBank || '',
        paystackSubaccountAccountNumberMask: data.accountNumberMask || '',
        paystackSubaccountAccountName: data.businessName || '',
        paystackSubaccountCheckedAt: data.checkedAt || new Date().toISOString()
      };

      if (entityType === 'restaurant') {
        setRestaurants(prev => prev.map(r => r.id === entityId ? { ...r, ...patch } : r));
      } else if (entityType === 'contractor') {
        setTransportContractors(prev => prev.map(c => c.id === entityId ? { ...c, ...patch } : c));
      }
    } catch (err: any) {
      if (entityType === 'contractor') {
        setContractorFeedback({ type: 'error', text: err?.message || 'Failed to verify subaccount on Paystack.' });
      } else {
        appToast(err?.message || 'Failed to verify subaccount on Paystack.');
      }
    } finally {
      setVerifyingSubaccountKey(null);
    }
  };

  const handleSaveContractor = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!contractorForm.name.trim()) {
      setContractorFeedback({ type: 'error', text: 'Contractor / Company Name is required.' });
      return;
    }
    if (!contractorForm.paystackSubaccountCode.trim()) {
      setContractorFeedback({ type: 'error', text: 'Paystack Subaccount Code (ACCT_...) is required so restaurants can pay directly.' });
      return;
    }
    const bikePrice = Number(contractorForm.monthlyRateBicycle || 200);
    const scooterPrice = Number(contractorForm.monthlyRateScooter || 200);
    if (isNaN(bikePrice) || bikePrice < 0 || isNaN(scooterPrice) || scooterPrice < 0) {
      setContractorFeedback({ type: 'error', text: 'Please enter valid monthly prices (default R200).' });
      return;
    }

    setIsSavingContractor(true);
    setContractorFeedback(null);
    const nowIso = new Date().toISOString();

    const subaccountMetaFields = {
      ...(contractorForm.paystackSubaccountVerified !== undefined ? { paystackSubaccountVerified: contractorForm.paystackSubaccountVerified } : {}),
      ...(contractorForm.paystackSubaccountActive !== undefined ? { paystackSubaccountActive: contractorForm.paystackSubaccountActive } : {}),
      ...(contractorForm.paystackSubaccountSettlementBank ? { paystackSubaccountSettlementBank: contractorForm.paystackSubaccountSettlementBank } : {}),
      ...(contractorForm.paystackSubaccountAccountNumberMask ? { paystackSubaccountAccountNumberMask: contractorForm.paystackSubaccountAccountNumberMask } : {}),
      ...(contractorForm.paystackSubaccountAccountName ? { paystackSubaccountAccountName: contractorForm.paystackSubaccountAccountName } : {}),
      ...(contractorForm.paystackSubaccountCheckedAt ? { paystackSubaccountCheckedAt: contractorForm.paystackSubaccountCheckedAt } : {}),
    };

    try {
      if (editingContractor) {
        await updateDoc(doc(db, 'transport_contractors', editingContractor.id), {
          name: contractorForm.name.trim(),
          contactName: contractorForm.contactName.trim(),
          email: contractorForm.email.trim().toLowerCase(),
          phone: contractorForm.phone.trim(),
          transportType: contractorForm.transportType,
          paystackSubaccountCode: contractorForm.paystackSubaccountCode.trim(),
          ...subaccountMetaFields,
          monthlyRateBicycle: bikePrice,
          monthlyRateScooter: scooterPrice,
          isActive: contractorForm.isActive,
          updatedAt: nowIso
        });
        // Keep restaurant display name synced if linked
        const linkedRests = restaurants.filter(r => r.transportContractorId === editingContractor.id);
        await Promise.all(
          linkedRests.map(r =>
            updateDoc(doc(db, 'restaurants', r.id), {
              transportContractorName: contractorForm.name.trim()
            })
          )
        );
        setContractorFeedback({ type: 'success', text: `Updated rental contractor "${contractorForm.name.trim()}" cleanly.` });
      } else {
        const contractorId = 'trc_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6);
        const newContractor: TransportRentalContractor = {
          id: contractorId,
          name: contractorForm.name.trim(),
          contactName: contractorForm.contactName.trim(),
          email: contractorForm.email.trim().toLowerCase(),
          phone: contractorForm.phone.trim(),
          transportType: contractorForm.transportType,
          paystackSubaccountCode: contractorForm.paystackSubaccountCode.trim(),
          ...subaccountMetaFields,
          monthlyRateBicycle: bikePrice,
          monthlyRateScooter: scooterPrice,
          isActive: contractorForm.isActive,
          createdAt: nowIso,
          updatedAt: nowIso
        };
        await setDoc(doc(db, 'transport_contractors', contractorId), newContractor);
        setContractorFeedback({
          type: 'success',
          text: `Added "${newContractor.name}". You can now select them on restaurants in Restaurants Management and assign their portal email in Team Management.`
        });
      }

      setEditingContractor(null);
      setIsAddingContractor(false);
      setContractorForm({
        name: '',
        contactName: '',
        email: '',
        phone: '',
        transportType: 'bicycle',
        paystackSubaccountCode: '',
        monthlyRateBicycle: '200',
        monthlyRateScooter: '200',
        isActive: true
      });
    } catch (error: any) {
      console.error('Error saving transport rental contractor:', error);
      setContractorFeedback({ type: 'error', text: error?.message || 'Failed to save contractor.' });
    } finally {
      setIsSavingContractor(false);
    }
  };

  const handleDeleteContractor = async (contractor: TransportRentalContractor) => {
    try {
      const linkedRests = restaurants.filter(r => r.transportContractorId === contractor.id);
      await Promise.all(
        linkedRests.map(r =>
          updateDoc(doc(db, 'restaurants', r.id), {
            transportContractorId: '',
            transportContractorName: ''
          })
        )
      );
      await deleteDoc(doc(db, 'transport_contractors', contractor.id));
      setContractorFeedback({ type: 'success', text: `Removed contractor "${contractor.name}".` });
    } catch (error: any) {
      console.error('Error removing contractor:', error);
      setContractorFeedback({ type: 'error', text: error?.message || 'Failed to remove contractor.' });
    }
  };

  const handleAddAuthorizedUser = async (member: AuthorizedUser) => {
    try {
      const cleanEmail = member.email.trim().toLowerCase();
      const isDriverRole = member.role === 'driver';
      const driverPayoutMode: DriverPayoutMode = 'thursday_erp_csv';
      const isDriverHq = isDriverRole && Boolean(member.isDriverHq);
      const generatedHqId = `hq_${cleanEmail.replace(/[^a-z0-9]/g, '_')}`;
      const resolvedHqId = isDriverHq
        ? ((member.driverHqId || '').trim() || generatedHqId)
        : (isDriverRole && member.driverHqId && member.driverHqId !== generatedHqId ? member.driverHqId : undefined);
      const resolvedHqName = isDriverHq
        ? ((member.driverHqName || '').trim() || cleanEmail.split('@')[0])
        : (resolvedHqId ? member.driverHqName : undefined);
      const resolvedHqEmail = isDriverHq
        ? cleanEmail
        : (resolvedHqId ? member.driverHqEmail : undefined);

      const payload: AuthorizedUser = {
        email: cleanEmail,
        role: member.role,
        accessCode: member.accessCode.trim(),
        ...(member.restaurantId ? { restaurantId: member.restaurantId } : {}),
        ...(member.contractorId ? { contractorId: member.contractorId } : {}),
        ...(isDriverRole ? { driverPayoutMode, isDriverHq } : {}),
        ...(resolvedHqId ? { driverHqId: resolvedHqId } : {}),
        ...(resolvedHqName ? { driverHqName: resolvedHqName } : {}),
        ...(resolvedHqEmail ? { driverHqEmail: resolvedHqEmail } : {})
      };

      const authRef = doc(db, 'authorized_users', cleanEmail);
      const existingAuthSnap = await getDoc(authRef).catch(() => null);
      const existingAuthVerified = Boolean(existingAuthSnap?.exists() && existingAuthSnap.data()?.accessCodeVerified);

      await setDoc(authRef, {
        ...payload,
        ...(existingAuthVerified ? { accessCodeVerified: true } : {})
      }, { merge: true });

      if (isDriverHq && resolvedHqId) {
        const hqRef = doc(db, 'driver_hqs', resolvedHqId);
        const existingHq = await getDoc(hqRef);
        await setDoc(hqRef, {
          id: resolvedHqId,
          name: resolvedHqName || 'Transport HQ',
          adminEmail: cleanEmail,
          isActive: true,
          updatedAt: new Date().toISOString(),
          ...(existingHq.exists() ? {} : { createdAt: new Date().toISOString() })
        }, { merge: true });
      }
      
      // Query the users collection to see if a user has signed in with this email already.
      // If we find them, update their profile with the assigned role, restaurantId / contractorId,
      // and Thursday ERP / CSV driver payout configuration immediately.
      const q = query(collection(db, 'users'), where('email', '==', cleanEmail));
      const userSnapshot = await getDocs(q);
      
      const updatePromises = userSnapshot.docs.map(async (docSnapshot) => {
        const profileData = docSnapshot.data() as UserProfile;
        const keepVerified = Boolean(profileData.accessCodeVerified || existingAuthVerified);
        
        const userUpdate: Record<string, any> = {
          role: payload.role as UserRole,
          ...(keepVerified ? { accessCodeVerified: true } : {}),
          restaurantId: payload.restaurantId || null,
          contractorId: payload.contractorId || null,
          driverPayoutMode: isDriverRole ? driverPayoutMode : null,
          isDriverHq: isDriverHq,
          driverHqId: resolvedHqId || null,
          driverHqName: resolvedHqName || null,
          driverHqEmail: resolvedHqEmail || null,
          paystackSubaccountCode: null,
          paystackSubaccountVerified: null,
          paystackSubaccountActive: null,
          paystackSubaccountSettlementBank: null,
          paystackSubaccountAccountNumberMask: null,
          paystackSubaccountAccountName: null,
          paystackSubaccountCheckedAt: null
        };

        await updateDoc(docSnapshot.ref, userUpdate);

        if (isDriverHq && resolvedHqId) {
          await setDoc(doc(db, 'driver_hqs', resolvedHqId), {
            adminUid: docSnapshot.id,
            adminEmail: cleanEmail,
            updatedAt: new Date().toISOString()
          }, { merge: true });
        }
        
        // If they have an address on file and we linked them to a restaurant, copy it directly to the restaurant!
        if (payload.restaurantId && profileData.location?.address) {
          try {
            await updateDoc(doc(db, 'restaurants', payload.restaurantId), {
              address: profileData.location.address,
              lat: profileData.location.lat || 0,
              lng: profileData.location.lng || 0
            });
            console.log(`Synced restaurant ${payload.restaurantId} address with profile of ${cleanEmail}: ${profileData.location.address}`);
          } catch (rErr) {
            console.error('Failed to copy profile location to restaurant doc:', rErr);
          }
        }
      });
      await Promise.all(updatePromises);

      if (payload.restaurantId && cleanEmail) {
        const targetRest = restaurants.find((r) => r.id === payload.restaurantId);
        const existingPrimaryEmail = String(
          targetRest?.assignedEmail || targetRest?.ownerEmail || targetRest?.email || ''
        ).trim().toLowerCase();
        if (!existingPrimaryEmail || payload.role === 'restaurant') {
          try {
            await setDoc(
              doc(db, 'restaurants', payload.restaurantId),
              {
                assignedEmail: cleanEmail,
                updatedAt: new Date().toISOString()
              },
              { merge: true }
            );
          } catch (restEmailErr) {
            console.warn('Could not sync assignedEmail onto restaurant doc:', restEmailErr);
          }
        }
      }

      const linkedEntityName =
        payload.role === 'rental_contractor' && payload.contractorId
          ? transportContractors.find(c => c.id === payload.contractorId)?.name
          : payload.restaurantId
            ? restaurants.find(r => r.id === payload.restaurantId)?.name
            : isDriverHq
              ? resolvedHqName
              : undefined;

      setTeamAssignSuccess({
        email: cleanEmail,
        role: payload.role,
        accessCode: payload.accessCode,
        entityName: linkedEntityName,
        driverPayoutMode: isDriverRole ? driverPayoutMode : undefined,
        isDriverHq,
        driverHqName: resolvedHqName
      });
      setPrefillContractorIdForTeam('');
      setEditingTeamMember(null);
      setIsAddingTeamMember(false);
      void triggerAdminPushRouteBackfill();
    } catch (error: any) {
      console.error('Error adding authorized user:', error);
      setContractorFeedback({ type: 'error', text: error?.message || 'Failed to add authorized user.' });
    }
  };

  const handleDeleteAuthorizedUser = async () => {
    if (!deleteAuthEmail) return;
    if (isSystemOwnerEmail(deleteAuthEmail) && !isOwner) {
      appToast('Cannot remove the primary owner.');
      setDeleteAuthEmail(null);
      return;
    }
    setIsDeleting(true);
    const cleanEmail = deleteAuthEmail.trim().toLowerCase();
    try {
      await deleteDoc(doc(db, 'authorized_users', deleteAuthEmail));
      if (cleanEmail !== deleteAuthEmail) {
        await deleteDoc(doc(db, 'authorized_users', cleanEmail)).catch(() => {});
      }

      // Downgrade linked user profile(s) so deleted drivers/members are removed from Owner Portal > Drivers too
      const userDocsByEmail = new Map<string, any>();
      try {
        const snapLower = await getDocs(query(collection(db, 'users'), where('email', '==', cleanEmail)));
        snapLower.docs.forEach((d) => userDocsByEmail.set(d.id, d));
        if (cleanEmail !== deleteAuthEmail) {
          const snapRaw = await getDocs(query(collection(db, 'users'), where('email', '==', deleteAuthEmail)));
          snapRaw.docs.forEach((d) => userDocsByEmail.set(d.id, d));
        }
      } catch (qErr) {
        console.warn('User lookup on team deletion notice:', qErr);
      }

      await Promise.all(
        Array.from(userDocsByEmail.values()).map(async (uDoc: any) => {
          const uData = uDoc.data() as UserProfile;
          if (!isSystemOwnerEmail(uData.email)) {
            await updateDoc(uDoc.ref, {
              role: 'customer',
              accessCodeVerified: false,
              restaurantId: null,
              contractorId: null,
              driverPayoutMode: null,
              isDriverHq: false,
              driverHqId: null,
              driverHqName: null,
              driverHqEmail: null,
              driverHqSuspended: false
            }).catch(() => {});
          }
          await deleteDoc(doc(db, 'driver_locations', uDoc.id)).catch(() => {});
        })
      );

      // Remove from HQ driver roster if registered there
      try {
        const hqRosterSnap = await getDocs(query(collection(db, 'driver_hq_drivers'), where('email', '==', cleanEmail)));
        await Promise.all(hqRosterSnap.docs.map((d) => deleteDoc(d.ref).catch(() => {})));
      } catch {}

      setDeleteAuthEmail(null);
    } catch (error) {
      console.error('Error deleting authorized user:', error);
      handleFirestoreError(error, OperationType.DELETE, `authorized_users/${deleteAuthEmail}`);
    } finally {
      setIsDeleting(false);
    }
  };

  useEffect(() => {
    const unsubToken = onIdTokenChanged(auth, async (u) => {
      if (!u) {
        setAdminIdToken('');
        return;
      }
      try {
        const tok = await u.getIdToken();
        setAdminIdToken(tok);
      } catch {
        setAdminIdToken('');
      }
    });
    return () => unsubToken();
  }, []);

  const pushRouteBackfillUidRef = useRef<string>('');

  const triggerAdminPushRouteBackfill = async (tokenOverride?: string) => {
    if (!isOwner && !isAdminSenior && !isAdminJunior) return;
    const tok = tokenOverride || adminIdToken || (await auth.currentUser?.getIdToken().catch(() => '')) || '';
    if (!tok) return;
    try {
      await fetch('/api/admin/backfill-push-routes', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Firebase-Auth': tok,
          'Authorization': `Bearer ${tok}`
        }
      });
    } catch {}
  };

  useEffect(() => {
    const uid = user?.uid || '';
    if (!uid || !adminIdToken) return;
    if (!isOwner && !isAdminSenior && !isAdminJunior) return;
    if (pushRouteBackfillUidRef.current === uid) return;
    pushRouteBackfillUidRef.current = uid;
    void triggerAdminPushRouteBackfill(adminIdToken);
  }, [user?.uid, adminIdToken, isOwner, isAdminSenior, isAdminJunior]);

  const withAdminAuthToken = (rawUrl?: string) => {
    if (!rawUrl || !rawUrl.startsWith('/api/') || !adminIdToken) return rawUrl || '';
    const sep = rawUrl.includes('?') ? '&' : '?';
    return `${rawUrl}${sep}token=${encodeURIComponent(adminIdToken)}`;
  };

  const buildSanitizedBusinessPayload = (raw: any) => {
    const {
      paystackLiveSecretKey: _topLive,
      paystackTestSecretKey: _topTest,
      paystackSecretKey: _topLegacy,
      ...restTop
    } = raw || {};
    if (restTop.bankDetails && typeof restTop.bankDetails === 'object') {
      const {
        paystackLiveSecretKey: _bLive,
        paystackTestSecretKey: _bTest,
        paystackSecretKey: _bLegacy,
        ...restBank
      } = restTop.bankDetails;
      restTop.bankDetails = {
        ...restBank,
        paystackLiveSecretKey: deleteField(),
        paystackTestSecretKey: deleteField(),
        paystackSecretKey: deleteField(),
      };
    }
    return {
      ...restTop,
      paystackLiveSecretKey: deleteField(),
      paystackTestSecretKey: deleteField(),
      paystackSecretKey: deleteField(),
    };
  };

  const handleSaveSettings = async (settings: BusinessSettings) => {
    try {
      const rawBank: any = (settings as any)?.bankDetails || {};
      const hasSecretInput =
        'paystackLiveSecretKey' in rawBank ||
        'paystackTestSecretKey' in rawBank ||
        'paystackLiveSecretKey' in (settings as any) ||
        'paystackTestSecretKey' in (settings as any);

      if (hasSecretInput) {
        const liveSecret = String(rawBank.paystackLiveSecretKey ?? (settings as any).paystackLiveSecretKey ?? '').trim();
        const testSecret = String(rawBank.paystackTestSecretKey ?? (settings as any).paystackTestSecretKey ?? '').trim();
        await setDoc(
          doc(db, 'settings', 'payment_secrets'),
          {
            paystackLiveSecretKey: liveSecret,
            paystackTestSecretKey: testSecret,
            updatedAt: new Date().toISOString(),
          },
          { merge: true }
        );
      }

      const sanitizedSettings = buildSanitizedBusinessPayload(settings);
      await setDoc(doc(db, 'settings', 'business'), sanitizedSettings, { merge: true });
      appToast('Settings saved successfully!');
    } catch (error) {
      console.error('Error saving settings:', error);
      appToast('Failed to save settings.');
    }
  };

  const handleResetStat = async (statKey: string) => {
    if (!isAdminSenior) return;
    const labels: Record<string, string> = {
      totalRevenue: 'Total Gross Revenue',
      deliveryFees: 'Delivery Revenue',
      foodRevenue: 'Net Food Sales',
      deliveredCount: 'Delivery Score'
    };
    
    let periodLabel = "this Year's";
    if (summaryPeriod === 'monthly') periodLabel = "this Month's";
    if (summaryPeriod === 'weekly') periodLabel = "this Week's";
    if (summaryPeriod === 'daily') periodLabel = "Today's";
    
    if (!(await appConfirm(`Are you sure you want to clear ${periodLabel} ${labels[statKey] || statKey}? This will reset the value to zero starting from now. This does not delete order history.`))) return;
    
    setIsResettingStats(true);
    try {
      const resetTime = new Date().toISOString();
      const now = new Date();
      const businessRef = doc(db, 'settings', 'business');
      
      const resetPath = summaryPeriod === 'monthly' ? 'monthlyResets' : 'yearlyResets';
      const periodKey = summaryPeriod === 'monthly' 
        ? `${now.getFullYear()}-${(now.getMonth() + 1).toString().padStart(2, '0')}`
        : now.getFullYear().toString();

      const currentResets = (businessSettings as any)?.[resetPath] || {};
      const periodResets = currentResets[periodKey] || {};

      await setDoc(businessRef, {
        [resetPath]: {
          ...currentResets,
          [periodKey]: {
            ...periodResets,
            [statKey]: resetTime
          }
        },
        updatedAt: new Date().toISOString()
      }, { merge: true });

      appToast(`${labels[statKey] || statKey} reset successfully!`);
    } catch (error) {
      console.error('Error resetting stat:', error);
      appToast('Failed to reset stat. Please check your connection.');
    } finally {
      setIsResettingStats(false);
    }
  };

  const handlePurgeAllFinancialData = async () => {
    if (!isAdminSenior) return;
    
    const periodLabel = summaryPeriod === 'monthly' ? "this Month's" : "this Year's";
    if (!(await appConfirm(`CAUTION: Are you sure you want to PURGE ALL financial metrics for ${periodLabel}? This will reset all revenue and volume counters to zero starting from now. This is a display reset and does not delete order history.`))) return;
    
    setIsResettingStats(true);
    try {
      const resetTime = new Date().toISOString();
      const now = new Date();
      const businessRef = doc(db, 'settings', 'business');
      
      const resetPath = summaryPeriod === 'monthly' ? 'monthlyResets' : 'yearlyResets';
      const periodKey = summaryPeriod === 'monthly' 
        ? `${now.getFullYear()}-${(now.getMonth() + 1).toString().padStart(2, '0')}`
        : now.getFullYear().toString();

      const currentResets = (businessSettings as any)?.[resetPath] || {};
      const periodResets = currentResets[periodKey] || {};

      await setDoc(businessRef, {
        [resetPath]: {
          ...currentResets,
          [periodKey]: {
            ...periodResets,
            totalRevenue: resetTime,
            deliveryFees: resetTime,
            foodRevenue: resetTime,
            deliveredCount: resetTime
          }
        },
        updatedAt: new Date().toISOString()
      }, { merge: true });

      appToast(`All financial metrics for ${periodLabel} have been reset successfully.`);
    } catch (error) {
      console.error('Error purging financial data:', error);
      appToast('Failed to reset financial metrics.');
    } finally {
      setIsResettingStats(false);
    }
  };

  const handleMasterPurge = async () => {
    if (!isOwner) return;
    const confirm1 = await appConfirm({
      title: 'Permanent Order History Purge',
      message: "CRITICAL ACTION: This will PERMANENTLY DELETE ALL ORDER HISTORY. This cannot be undone. Are you sure?",
      destructive: true,
    });
    if (!confirm1) return;
    const confirm2 = await appConfirm({
      title: 'Final Confirmation Required',
      message: "ARE YOU ABSOLUTELY SURE? All database transaction records and financial history will be erased.",
      destructive: true,
    });
    if (!confirm2) return;

    setIsResettingStats(true);
    try {
      // Delete all documents in orders collection
      const q = query(collection(db, 'orders'));
      const snapshot = await getDocs(q);
      const deletePromises = snapshot.docs.map(doc => deleteDoc(doc.ref));
      await Promise.all(deletePromises);

      // Reset business settings stats
      const businessRef = doc(db, 'settings', 'business');
      await setDoc(businessRef, {
        monthlyResets: {},
        yearlyResets: {},
        updatedAt: new Date().toISOString()
      }, { merge: true });

      appToast("System purged successfully. All order history has been removed.");
    } catch (error) {
      console.error("Purge failed:", error);
      appToast("Failed to complete system purge. Please try again.");
    } finally {
      setIsResettingStats(false);
    }
  };

  const [isCompressingDbImages, setIsCompressingDbImages] = useState(false);
  const [compressionStatusMsg, setCompressionStatusMsg] = useState<string | null>(null);

  const handleCompressAllDbImages = async () => {
    setIsCompressingDbImages(true);
    setCompressionStatusMsg("Scanning database collections for uncompressed images...");
    try {
      const result = await compressExistingFirestoreImages(db, (status) => {
        setCompressionStatusMsg(status);
      });
      if (result.success) {
        appToast(`🎉 Database Images Optimized!\n\nCompressed ${result.count} image(s) and saved ~${result.savedKB} KB of storage.\nYour app will now load much faster!`);
        setCompressionStatusMsg(`Done! Optimized ${result.count} image(s) (~${result.savedKB} KB saved).`);
      } else {
        appToast(`Finished image compression with partial updates (${result.count} images optimized).`);
      }
    } catch (err: any) {
      console.error('Failed to compress database images:', err);
      appToast(`Error compressing images: ${err.message || 'Unknown error'}`);
    } finally {
      setIsCompressingDbImages(false);
    }
  };

  const postalCodes = ['All', ...new Set(customers.map(c => c.location?.postalCode).filter(Boolean))];
  const filteredOrders = orders.filter(o => {
    const matchesPostal = filterPostalCode === 'All' || o.location?.postalCode === filterPostalCode;
    const matchesSearch = orderSearch === '' || 
      (o.id && o.id.toLowerCase().includes(orderSearch.toLowerCase())) || 
      (o.customerName && o.customerName.toLowerCase().includes(orderSearch.toLowerCase())) ||
      (o.customerPhone && o.customerPhone.includes(orderSearch));
    return matchesPostal && matchesSearch;
  });

  const deliveryPerimeters = React.useMemo(() => {
    const result: { postalCode: string, center: [number, number], radius: number, count: number }[] = [];
    const codes = [...new Set(customers.map(c => c.location?.postalCode).filter(Boolean))] as string[];
    
    codes.forEach(code => {
      const areaCustomers = customers.filter(c => c.location?.postalCode === code);
      if (areaCustomers.length > 0) {
        // Simple average for center
        const avgLat = areaCustomers.reduce((sum, c) => sum + (c.location?.lat || 0), 0) / areaCustomers.length;
        const avgLng = areaCustomers.reduce((sum, c) => sum + (c.location?.lng || 0), 0) / areaCustomers.length;
        
        // Find max distance from center to include all customers in the circle
        let maxDist = 0;
        areaCustomers.forEach(c => {
          if (c.location?.lat && c.location?.lng) {
            const d = getDistance(avgLat, avgLng, c.location.lat, c.location.lng);
            if (d > maxDist) maxDist = d;
          }
        });
        
        result.push({
          postalCode: code,
          center: [avgLat, avgLng],
          radius: Math.max(maxDist * 1000, 1000), // meters, minimum 1km for visibility
          count: areaCustomers.length
        });
      }
    });
    return result;
  }, [customers]);

  const trackedPoints = React.useMemo(() => {
    const points: { lat: number, lng: number, name: string, type: 'order' | 'unpaid', details: string }[] = [];
    
    // Unpaid customers
    customers.forEach(c => {
      if (c.isUnpaid && c.location?.lat) {
        points.push({
          lat: c.location.lat,
          lng: c.location.lng,
          name: `${c.firstName} ${c.lastName}`,
          type: 'unpaid',
          details: 'Flagged: Unpaid Balance'
        });
      }
    });

    // Active orders (not delivered or cancelled)
    orders.forEach(o => {
      if (o.status !== 'delivered' && o.status !== 'cancelled' && o.location?.lat) {
        // Avoid duplicate if same user is unpaid
        if (!points.find(p => p.lat === o.location.lat && p.lng === o.location.lng)) {
          points.push({
            lat: o.location.lat,
            lng: o.location.lng,
            name: o.customerName,
            type: 'order',
            details: `Active Order: #${o.id.slice(-6).toUpperCase()}`
          });
        }
      }
    });

    return points;
  }, [customers, orders]);

  // Stats calculation
  const stats = React.useMemo(() => {
    const now = new Date();
    const currentMonth = now.getMonth();
    const currentYear = now.getFullYear();
    const monthKey = `${currentYear}-${(currentMonth + 1).toString().padStart(2, '0')}`;
    const yearKey = currentYear.toString();

    const getOrdersForMetric = (statKey: string) => {
      return orders.filter(o => {
        if (!o.createdAt || o.status !== 'delivered') return false;
        if (
          o.isTestOrder ||
          o.isTestPayment ||
          o.paymentMode === 'test' ||
          o.paystackGatewayMode === 'test' ||
          o.paystackDomain === 'test' ||
          o.paystackPublicKey?.trim().startsWith('pk_test_') ||
          o.restaurantName?.trim().toUpperCase() === 'THE CRAVE' ||
          o.restaurantId === 'the_crave' ||
          o.customerEmail?.toLowerCase() === 'appreview@thecrave.co.za'
        ) {
          return false;
        }
        
        const orderDate = toDate(o.createdAt);
        if (!orderDate) return false;

        const orderTime = orderDate.getTime();
        const orderDateStr = orderDate.toISOString().split('T')[0];

        if (summaryPeriod === 'daily') {
          return orderDateStr === now.toISOString().split('T')[0];
        }

        if (summaryPeriod === 'weekly') {
          const startOfWeek = new Date(now);
          startOfWeek.setHours(0, 0, 0, 0);
          startOfWeek.setDate(now.getDate() - now.getDay()); // Sunday
          return orderTime >= startOfWeek.getTime();
        }

        if (summaryPeriod === 'specific') {
          return orderDateStr === specificDate;
        }

        if (summaryPeriod === 'range') {
          return orderDateStr >= dateRange.from && orderDateStr <= dateRange.to;
        }
        
        if (summaryPeriod === 'monthly') {
          const isThisMonth = orderDate.getMonth() === currentMonth && orderDate.getFullYear() === currentYear;
          if (!isThisMonth) return false;
          
          const resetTimeStr = businessSettings?.monthlyResets?.[monthKey]?.[statKey];
          if (resetTimeStr && orderTime <= new Date(resetTimeStr).getTime()) return false;
          return true;
        } else if (summaryPeriod === 'yearly') {
          const isThisYear = orderDate.getFullYear() === currentYear;
          if (!isThisYear) return false;

          const yearlyResetTimeStr = businessSettings?.yearlyResets?.[yearKey]?.[statKey];
          if (yearlyResetTimeStr && orderTime <= new Date(yearlyResetTimeStr).getTime()) return false;

          const oMonthKey = `${orderDate.getFullYear()}-${(orderDate.getMonth() + 1).toString().padStart(2, '0')}`;
          const monthlyResetTimeStr = businessSettings?.monthlyResets?.[oMonthKey]?.[statKey];
          if (monthlyResetTimeStr && orderTime <= new Date(monthlyResetTimeStr).getTime()) return false;

          return true;
        }
        return true;
      });
    };

    const ordersForTotal = getOrdersForMetric('totalRevenue');
    const ordersForDelivery = getOrdersForMetric('deliveryFees');
    const ordersForFood = getOrdersForMetric('foodRevenue');
    const ordersForCount = getOrdersForMetric('deliveredCount');

    const totalRevenue = ordersForTotal.reduce((sum, o) => sum + (o.totalAmount || 0), 0);
    const deliveryFees = ordersForDelivery.reduce((sum, o) => sum + (o.deliveryFee || 0), 0);
    const foodNetRevenue = ordersForFood.reduce((sum, o) => {
      const foodTotal = o.items?.reduce((iSum, i) => iSum + (i.price * i.quantity), 0) || 0;
      return sum + foodTotal;
    }, 0);

    return {
      totalRevenue,
      deliveryFees,
      foodNetRevenue,
      deliveredCount: ordersForCount.length,
      pendingCount: orders.filter(o => !['delivered', 'cancelled'].includes(o.status)).length,
      customerCount: customers.length,
      unpaidCount: customers.filter(c => c.isUnpaid).length
    };
  }, [orders, customers, summaryPeriod, businessSettings, specificDate, dateRange]);

  const historicalData: any[] = [];

  return (
    <div 
      id="admin-dashboard-root"
      className="relative min-h-screen bg-[#0a0a0a] text-white owner-portal-dark overflow-x-hidden overflow-y-auto touch-pan-y admin-dashboard-root admin-body-container"
      style={{
        paddingTop: 'var(--admin-top-padding, 0px)',
      }}
    >
      <div className="relative pb-20 overflow-y-auto">
        {/* Ambient background decoration */}
        <div 
          className="absolute inset-0 bg-cover bg-center bg-no-repeat opacity-20 pointer-events-none"
          style={{ backgroundImage: `url('https://images.unsplash.com/photo-1555396273-367ea4eb4db5?auto=format&fit=crop&q=80&w=2074')` }}
        />
        <div className="absolute inset-0 bg-gradient-to-b from-black/75 via-stone-950/85 to-black/95 pointer-events-none" />
        
        <div className="relative z-10 max-w-7xl mx-auto px-4 py-8">
      <AnimatePresence>
        {fullscreenMap && (
          <motion.div
            key={`fullscreen-map-modal-${fullscreenMap}`}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[2000] bg-black/90 backdrop-blur-xl flex flex-col"
          >
            <div className="p-6 flex justify-between items-center shrink-0">
              <div>
                <h2 className="text-2xl font-black text-white tracking-tight flex items-center gap-3">
                  {fullscreenMap === 'driver' ? (
                    <>
                      <Truck className="text-primary" />
                      Live Driver Tracking: {driverLocations.find(d => d.driverId === activeDriverId)?.driverName}
                    </>
                  ) : fullscreenMap === 'tracking' ? (
                    <>
                      <Navigation className="text-primary" />
                      Precision Order &amp; Alert Tracking
                    </>
                  ) : (
                    <>
                      <MapPin className="text-primary" />
                      Delivery Perimeters Overview
                    </>
                  )}
                </h2>
                <p className="text-white/50 text-xs font-bold uppercase tracking-widest mt-1">
                  {fullscreenMap === 'driver'
                    ? 'Real-time GPS Monitoring · Zoom stays locked until Re-center'
                    : fullscreenMap === 'tracking'
                    ? 'Active Orders & Flagged Locations'
                    : 'Geographical Customer Distribution'}
                </p>
              </div>
              <div className="flex items-center gap-3">
                {/* Map Theme / Style Preset Selector */}
                <div className="flex bg-white/10 p-1 rounded-2xl border border-white/10">
                  {MAP_STYLE_OPTIONS.map(opt => (
                    <button
                      key={opt.id}
                      onClick={() => {
                        setSelectedMapStyle(opt.id);
                        setPreferredMapStyle(opt.id);
                      }}
                      className={cn(
                        "px-3 py-1.5 rounded-xl text-[10px] font-black uppercase tracking-wider transition-all cursor-pointer",
                        selectedMapStyle === opt.id
                          ? "bg-primary text-white shadow-md shadow-primary/20"
                          : "text-white/60 hover:text-white hover:bg-white/5"
                      )}
                      title={opt.description}
                    >
                      {opt.name}
                    </button>
                  ))}
                </div>

                <button 
                  onClick={() => setFullscreenMap(null)}
                  className="bg-white/10 hover:bg-white/20 text-white px-4 py-2 rounded-2xl transition-all active:scale-95 border border-white/10 flex items-center gap-2 font-bold text-xs"
                >
                  <X size={18} />
                  <span>Close</span>
                </button>
              </div>
            </div>

            <div className="flex-1 m-6 mt-0 rounded-3xl overflow-hidden border border-white/10 relative shadow-2xl z-0">
              {isMounted ? (
                fullscreenMap === 'driver' ? (
                  (() => {
                    const loc = driverLocations.find(d => d.driverId === activeDriverId);
                    if (!loc || typeof loc.lat !== 'number' || isNaN(loc.lat) || typeof loc.lng !== 'number' || isNaN(loc.lng)) {
                      return (
                        <div className="flex flex-col items-center justify-center h-full gap-4 text-white">
                          <Navigation className="animate-pulse" size={48} />
                          <div className="text-xl font-bold">Waiting for Driver GPS...</div>
                          <p className="text-white/50 text-sm">The driver is online but hasn't broadcasted coordinates yet.</p>
                        </div>
                      );
                    }

                    const driverActiveOrders = orders.filter(o => 
                      (o.driverId === loc.driverId || (o.driverName && loc.driverName && o.driverName.toLowerCase() === loc.driverName.toLowerCase())) &&
                      o.status !== 'delivered' && o.status !== 'cancelled'
                    );

                    const driverFitPoints: [number, number][] = [[loc.lat, loc.lng]];
                    driverActiveOrders.forEach(ord => {
                      const rest = restaurants.find(r =>
                        r.id === ord.restaurantId ||
                        (r.name && ord.restaurantName && r.name.toLowerCase() === ord.restaurantName.toLowerCase())
                      );
                      if (rest && typeof rest.lat === 'number' && typeof rest.lng === 'number' && !isNaN(rest.lat) && !isNaN(rest.lng)) {
                        driverFitPoints.push([rest.lat, rest.lng]);
                      }
                      if (ord.location && typeof ord.location.lat === 'number' && typeof ord.location.lng === 'number' && !isNaN(ord.location.lat) && !isNaN(ord.location.lng)) {
                        driverFitPoints.push([ord.location.lat, ord.location.lng]);
                      }
                    });

                    return (
                      <div className="relative h-full w-full">
                        <MapRecenterControl
                          mode="follow"
                          isFollowing={fullscreenMapFollowing}
                          showFitRoute={driverFitPoints.length > 1}
                          onRecenter={() => {
                            setFullscreenMapFollowing(true);
                            setFullscreenRecenterSeq(s => s + 1);
                          }}
                          onFitRoute={() => {
                            setFullscreenMapFollowing(false);
                            setFullscreenFitSeq(s => s + 1);
                          }}
                        />

                        <MapContainer 
                          center={[loc.lat, loc.lng]} 
                          zoom={14}
                          scrollWheelZoom={true}
                          touchZoom={true}
                          style={{ height: '100%', width: '100%' }}
                        >
                          <TileLayer 
                            url={getMapTileConfig(selectedMapStyle).url}
                            attribution={getMapTileConfig(selectedMapStyle).attribution}
                            maxZoom={19}
                          />
                          <OwnerMapViewportController
                            center={[loc.lat, loc.lng]}
                            defaultZoom={14}
                            subjectKey={`fullscreen-driver-${loc.driverId}`}
                            isFollowing={fullscreenMapFollowing}
                            onFollowChange={setFullscreenMapFollowing}
                            recenterSeq={fullscreenRecenterSeq}
                            recenterMode="follow"
                            fitSeq={fullscreenFitSeq}
                            fitPoints={driverFitPoints}
                          />

                          {/* Driver Location Marker */}
                          <Marker position={[loc.lat, loc.lng]} icon={createDriverTrackingMarkerIcon(loc.driverName, loc.speed)}>
                            <Popup>
                              <div className="p-2.5 font-sans text-stone-900 min-w-[170px]">
                                <div className="text-xs font-black uppercase text-stone-950 flex items-center gap-1.5">
                                  <span>🚚</span> {loc.driverName}
                                </div>
                                <div className="text-[10px] text-stone-500 font-bold uppercase mt-1">
                                  Status: <span className={loc.status === 'online' ? 'text-emerald-600 font-extrabold' : 'text-stone-400'}>{loc.status}</span>
                                </div>
                                {loc.speed > 0 && (
                                  <div className="text-[10px] text-stone-600 font-bold">
                                    Speed: {Math.round(loc.speed * 3.6)} km/h
                                  </div>
                                )}
                                <div className="text-[10px] text-stone-500 mt-2 pt-2 border-t border-stone-200">
                                  Active Deliveries: <span className="font-extrabold text-stone-900">{driverActiveOrders.length}</span>
                                </div>
                              </div>
                            </Popup>
                          </Marker>

                          {/* Pins and Polylines for Active Assigned Orders */}
                          {driverActiveOrders.map((ord, ordIdx) => {
                            const rest = restaurants.find(r => 
                              r.id === ord.restaurantId || 
                              (r.name && ord.restaurantName && r.name.toLowerCase() === ord.restaurantName.toLowerCase())
                            );
                            const hasRestPos = rest && typeof rest.lat === 'number' && typeof rest.lng === 'number' && !isNaN(rest.lat) && !isNaN(rest.lng);
                            const hasDropoffPos = ord.location && typeof ord.location.lat === 'number' && typeof ord.location.lng === 'number' && !isNaN(ord.location.lat) && !isNaN(ord.location.lng);
                            const safeOrdKey = ord.id ? `driver-map-ord-${ord.id}` : `driver-map-ord-${ordIdx}`;

                            return (
                              <React.Fragment key={safeOrdKey}>
                                {/* Pickup Restaurant Pin */}
                                {hasRestPos && (
                                  <React.Fragment key={`pickup-${safeOrdKey}`}>
                                    <Marker 
                                      key={`pickup-marker-${safeOrdKey}`}
                                      position={[rest!.lat!, rest!.lng!]} 
                                      icon={createRestaurantPickupIcon(rest!.name || ord.restaurantName || 'Restaurant')}
                                    >
                                      <Popup>
                                        <div className="p-2.5 font-sans text-stone-900 min-w-[190px]">
                                          <div className="text-[10px] font-black text-amber-600 uppercase tracking-wider mb-0.5">STORE PICKUP</div>
                                          <div className="text-xs font-extrabold text-stone-950 mb-1">{rest!.name || ord.restaurantName}</div>
                                          <div className="text-[10px] text-stone-500 mb-2">{rest!.address || 'Pickup Store'}</div>
                                          <div className="bg-amber-50 p-2 rounded-xl border border-amber-200 text-[10px] font-semibold text-amber-900">
                                            <div>Order #{ord.id.slice(-6).toUpperCase()}</div>
                                            <div>Customer: <span className="font-bold">{ord.customerName}</span></div>
                                            <div className="mt-1 font-mono text-[9px] text-amber-700 uppercase font-bold">Status: {ord.status.replace(/_/g, ' ')}</div>
                                          </div>
                                        </div>
                                      </Popup>
                                    </Marker>

                                    <Polyline 
                                      key={`pickup-poly-${safeOrdKey}`}
                                      positions={[[loc.lat, loc.lng], [rest!.lat!, rest!.lng!]]}
                                      color="#d97706"
                                      dashArray="6, 8"
                                      weight={3.5}
                                      opacity={0.85}
                                    />
                                  </React.Fragment>
                                )}

                                {/* Customer Dropoff Pin */}
                                {hasDropoffPos && (
                                  <React.Fragment key={`dropoff-${safeOrdKey}`}>
                                    <Marker 
                                      key={`dropoff-marker-${safeOrdKey}`}
                                      position={[ord.location.lat, ord.location.lng]} 
                                      icon={createCustomerDropoffIcon(ord.customerName || 'Customer')}
                                    >
                                      <Popup>
                                        <div className="p-2.5 font-sans text-stone-900 min-w-[190px]">
                                          <div className="text-[10px] font-black text-emerald-600 uppercase tracking-wider mb-0.5">CUSTOMER DROPOFF</div>
                                          <div className="text-xs font-extrabold text-stone-950 mb-1">{ord.customerName}</div>
                                          <div className="text-[10px] text-stone-500 mb-2">{ord.deliveryAddress || ord.location.address || 'Delivery Address'}</div>
                                          <div className="bg-emerald-50 p-2 rounded-xl border border-emerald-200 text-[10px] font-semibold text-emerald-900">
                                            <div>Order #{ord.id.slice(-6).toUpperCase()} • {formatCurrency(ord.totalAmount)}</div>
                                            {ord.customerPhone && <div>Phone: {ord.customerPhone}</div>}
                                            <div className="mt-1 font-mono text-[9px] text-emerald-700 uppercase font-bold">Status: {ord.status.replace(/_/g, ' ')}</div>
                                          </div>
                                        </div>
                                      </Popup>
                                    </Marker>

                                    <Polyline 
                                      key={`dropoff-poly-${safeOrdKey}`}
                                      positions={[
                                        hasRestPos ? [rest!.lat!, rest!.lng!] : [loc.lat, loc.lng],
                                        [ord.location.lat, ord.location.lng]
                                      ]}
                                      color="#059669"
                                      dashArray="6, 8"
                                      weight={3.5}
                                      opacity={0.85}
                                    />
                                  </React.Fragment>
                                )}
                              </React.Fragment>
                            );
                          })}

                          {/* Overlay Legend Badge */}
                          <div className="absolute bottom-4 left-4 z-[1000] bg-stone-950/90 text-white p-3 rounded-2xl border border-white/10 shadow-2xl text-[10px] font-bold flex flex-col gap-1.5 backdrop-blur-md min-w-[150px]">
                            <div className="text-[9px] uppercase tracking-wider text-amber-400 font-black border-b border-white/10 pb-1">Tracking Pins</div>
                            <div className="flex items-center gap-2">
                              <span className="w-2.5 h-2.5 rounded-full bg-blue-500 border border-white shadow-sm" />
                              <span>🚚 Driver Location</span>
                            </div>
                            <div className="flex items-center gap-2">
                              <span className="w-2.5 h-2.5 rounded-full bg-amber-500 border border-white shadow-sm" />
                              <span>🏪 Store Pickup</span>
                            </div>
                            <div className="flex items-center gap-2">
                              <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 border border-white shadow-sm" />
                              <span>🏡 Customer Drop-off</span>
                            </div>
                          </div>
                        </MapContainer>
                      </div>
                    );
                  })()
                ) : fullscreenMap === 'postal' ? (
                  (() => {
                    const postalCenter: [number, number] = deliveryPerimeters[0]?.center || [-26.2041, 28.0473];
                    const postalPoints: [number, number][] = deliveryPerimeters.map(area => area.center);
                    return (
                      <div className="relative h-full w-full">
                        <MapRecenterControl
                          mode="fit"
                          onRecenter={() => setFullscreenRecenterSeq(s => s + 1)}
                        />
                        <MapContainer 
                          center={postalCenter} 
                          zoom={12}
                          scrollWheelZoom={true}
                          touchZoom={true}
                          style={{ height: '100%', width: '100%' }}
                        >
                          <TileLayer 
                            url={getMapTileConfig(selectedMapStyle).url}
                            attribution={getMapTileConfig(selectedMapStyle).attribution}
                            maxZoom={19}
                          />
                          <OwnerMapViewportController
                            center={postalCenter}
                            defaultZoom={12}
                            subjectKey="fullscreen-postal"
                            isFollowing={false}
                            recenterSeq={fullscreenRecenterSeq}
                            recenterMode="fit"
                            fitPoints={postalPoints}
                            fitOnInitial={postalPoints.length > 1}
                          />
                          {deliveryPerimeters.map(area => (
                            <Circle
                              key={area.postalCode}
                              center={area.center}
                              radius={area.radius}
                              pathOptions={{
                                color: '#005f73',
                                fillColor: '#005f73',
                                fillOpacity: 0.2,
                                weight: 3
                              }}
                            >
                              <LeafletTooltip sticky direction="top">
                                <div className="p-3 font-sans">
                                  <div className="font-black text-primary uppercase text-sm mb-1">Postal Code: {area.postalCode}</div>
                                  <div className="text-xs text-stone-500 font-bold">{area.count} Active Customers in this Area</div>
                                </div>
                              </LeafletTooltip>
                              <Popup>
                                <div className="p-2 font-sans text-center">
                                  <div className="text-[10px] font-bold text-stone-400 uppercase tracking-widest mb-1">Area Identifier</div>
                                  <div className="text-lg font-black text-primary leading-tight">Postal Code: {area.postalCode}</div>
                                  <div className="text-xs text-stone-600 mt-1 font-medium">{area.count} total customers</div>
                                </div>
                              </Popup>
                            </Circle>
                          ))}
                        </MapContainer>
                      </div>
                    );
                  })()
                ) : fullscreenMap === 'tracking' ? (
                  (() => {
                    const trackingCenter: [number, number] = trackedPoints[0]
                      ? [trackedPoints[0].lat, trackedPoints[0].lng]
                      : [-26.2041, 28.0473];
                    const trackingPts: [number, number][] = trackedPoints.map(pt => [pt.lat, pt.lng]);
                    return (
                      <div className="relative h-full w-full">
                        <MapRecenterControl
                          mode="fit"
                          onRecenter={() => setFullscreenRecenterSeq(s => s + 1)}
                        />
                        <MapContainer 
                          center={trackingCenter} 
                          zoom={12}
                          scrollWheelZoom={true}
                          touchZoom={true}
                          style={{ height: '100%', width: '100%' }}
                        >
                          <TileLayer 
                            url={getMapTileConfig(selectedMapStyle).url}
                            attribution={getMapTileConfig(selectedMapStyle).attribution}
                            maxZoom={19}
                          />
                          <OwnerMapViewportController
                            center={trackingCenter}
                            defaultZoom={12}
                            subjectKey="fullscreen-tracking"
                            isFollowing={false}
                            recenterSeq={fullscreenRecenterSeq}
                            recenterMode="fit"
                            fitPoints={trackingPts}
                            fitOnInitial={trackingPts.length > 1}
                          />
                          {trackedPoints.map((point, idx) => (
                            <Marker key={idx} position={[point.lat, point.lng]}>
                              <Popup>
                                <div className="p-3 font-sans text-center">
                                  <div className={`text-[10px] font-bold uppercase tracking-widest mb-1 ${point.type === 'unpaid' ? 'text-red-500' : 'text-primary'}`}>
                                    {point.type === 'unpaid' ? 'Security Alert: Flagged Unpaid' : 'Precision Tracking: Active Order'}
                                  </div>
                                  <div className="text-lg font-black text-primary leading-tight">{point.name}</div>
                                  <div className="text-sm text-stone-600 mt-1 font-medium italic">{point.details}</div>
                                  <div className="mt-3 flex flex-col gap-2">
                                     <a 
                                       href={`https://www.openstreetmap.org/?mlat=${point.lat}&mlon=${point.lng}`}
                                       target="_blank"
                                       rel="noopener noreferrer"
                                       className="btn-primary py-2 text-xs flex justify-center gap-2"
                                     >
                                       <Navigation size={14} /> Navigate to Location
                                     </a>
                                  </div>
                                </div>
                              </Popup>
                            </Marker>
                          ))}
                        </MapContainer>
                      </div>
                    );
                  })()
                ) : null
              ) : (
                <div className="flex flex-col items-center justify-center h-full gap-2 text-white/50">
                  <Loader2 className="animate-spin text-white" size={32} />
                  <span className="text-xs font-bold uppercase tracking-widest">Loading Map Engine...</span>
                </div>
              )}
            </div>
          </motion.div>
        )}

      </AnimatePresence>

      <div 
        id="admin-dashboard-header-wrapper"
        className="flex flex-col md:flex-row justify-between items-start md:items-center mb-10 gap-4 admin-dashboard-header-wrapper admin-header-wrapper"
      >
        <div>
          <h1 className="text-3xl font-black text-white uppercase italic tracking-tight">Owner Portal</h1>
          <p className="text-white/40 text-xs font-bold uppercase tracking-wider mt-1">Manage your food delivery business operations</p>
        </div>
        <div className="w-full max-w-full flex overflow-x-auto bg-white/5 border border-white/10 p-1.5 rounded-xl whitespace-nowrap gap-1.5 overflow-y-hidden touch-pan-x scrollbar-thin scrollbar-thumb-white/20 scrollbar-track-transparent shrink-0">
          {isAdminJunior && (
            <>
              <button 
                onClick={() => setActiveTab('orders')}
                className={`shrink-0 whitespace-nowrap px-4 py-2 rounded-lg font-bold text-xs sm:text-sm transition-all flex items-center justify-center gap-1.5 ${activeTab === 'orders' ? 'bg-primary text-white shadow-md' : 'text-white/60 hover:text-white hover:bg-white/5'}`}
              >
                🏠 Dashboard
              </button>
              <button 
                onClick={() => setActiveTab('customers')}
                className={`shrink-0 whitespace-nowrap px-4 py-2 rounded-lg font-bold text-xs sm:text-sm transition-all flex items-center justify-center gap-1.5 ${activeTab === 'customers' ? 'bg-primary text-white shadow-md' : 'text-white/60 hover:text-white hover:bg-white/5'}`}
              >
                👥 Customers
              </button>
              <button 
                onClick={() => setActiveTab('drivers')}
                className={`shrink-0 whitespace-nowrap px-4 py-2 rounded-lg font-bold text-xs sm:text-sm transition-all flex items-center justify-center gap-1.5 ${activeTab === 'drivers' ? 'bg-primary text-white shadow-md' : 'text-white/60 hover:text-white hover:bg-white/5'}`}
              >
                🛵 Drivers
              </button>
              <button 
                onClick={() => setActiveTab('support')}
                className={`shrink-0 whitespace-nowrap px-4 py-2 rounded-lg font-bold text-xs sm:text-sm transition-all flex items-center justify-center gap-1.5 ${activeTab === 'support' ? 'bg-primary text-white shadow-md' : 'text-white/60 hover:text-white hover:bg-white/5'}`}
              >
                💬 Support
                {(supportTickets.filter(t => t.status === 'open').length > 0 || cancellationAlerts.filter(a => a.status === 'pending').length > 0 || duplicatePaymentAlerts.filter(d => d.status === 'refund_requested').length > 0 || adImages.filter(ad => ad.status === 'rejected' && ad.refundStatus !== 'resolved').length > 0) && (
                  <span className="ml-1.5 bg-red-500 text-white text-[10px] px-1.5 py-0.5 rounded-full font-extrabold">
                    {supportTickets.filter(t => t.status === 'open').length + cancellationAlerts.filter(a => a.status === 'pending').length + duplicatePaymentAlerts.filter(d => d.status === 'refund_requested').length + adImages.filter(ad => ad.status === 'rejected' && ad.refundStatus !== 'resolved').length}
                  </span>
                )}
              </button>
              <button 
                onClick={() => setActiveTab('partner_applications')}
                className={`shrink-0 whitespace-nowrap px-4 py-2 rounded-lg font-bold text-xs sm:text-sm transition-all flex items-center justify-center gap-1.5 ${activeTab === 'partner_applications' ? 'bg-primary text-white shadow-md' : 'text-white/60 hover:text-white hover:bg-white/5'}`}
              >
                🤝 Partners
                {partnerApplications.filter(app => app.status === 'pending').length > 0 && (
                  <span className="ml-1.5 bg-red-500 text-white text-[10px] px-1.5 py-0.5 rounded-full font-extrabold">
                    {partnerApplications.filter(app => app.status === 'pending').length}
                  </span>
                )}
              </button>
              <button 
                onClick={() => setActiveTab('ad_approvals')}
                className={`shrink-0 whitespace-nowrap px-4 py-2 rounded-lg font-bold text-xs sm:text-sm transition-all flex items-center justify-center gap-1.5 ${activeTab === 'ad_approvals' ? 'bg-amber-500 text-stone-950 font-black shadow-md' : 'text-white/60 hover:text-white hover:bg-white/5'}`}
              >
                🖼️ Ad Banners
                {adImages.filter(ad => ad.status === 'pending').length > 0 && (
                  <span className="ml-1.5 bg-amber-400 text-stone-950 text-[10px] px-1.5 py-0.5 rounded-full font-black animate-pulse">
                    {adImages.filter(ad => ad.status === 'pending').length}
                  </span>
                )}
              </button>
              <button 
                onClick={() => setActiveTab('business_plan')}
                className={`shrink-0 whitespace-nowrap px-4 py-2 rounded-lg font-bold text-xs sm:text-sm transition-all flex items-center justify-center gap-1.5 ${activeTab === 'business_plan' ? 'bg-primary text-white shadow-md' : 'text-white/60 hover:text-white hover:bg-white/5'}`}
              >
                📜 Business Plan & Model
              </button>
            </>
          )}
          {(isAdminJunior || isAccountant || isOwner) && (() => {
            const callerEmail = (user?.email || profile?.email || '').trim().toLowerCase();
            const callerSafeKey = callerEmail ? emailToSafeKey(callerEmail) : '';
            const unreadTeamCount = callerSafeKey
              ? teamChats.reduce((sum, c) => sum + (c.unreadBy?.[callerSafeKey] || 0), 0)
              : 0;
            return (
              <button
                onClick={() => setActiveTab('team_chat')}
                className={`shrink-0 whitespace-nowrap px-4 py-2 rounded-lg font-bold text-xs sm:text-sm transition-all flex items-center justify-center gap-1.5 ${activeTab === 'team_chat' ? 'bg-[#00a884] text-[#111b21] shadow-md font-black' : 'text-white/60 hover:text-white hover:bg-white/5'}`}
              >
                <MessageCircle size={15} />
                Team Chat
                {unreadTeamCount > 0 && (
                  <span className="ml-1 bg-[#00a884] text-[#111b21] text-[10px] px-1.5 py-0.5 rounded-full font-black">
                    {unreadTeamCount}
                  </span>
                )}
              </button>
            );
          })()}
          {isOwner && (
            <button 
              onClick={() => setActiveTab('erp_bridge')}
              className={`shrink-0 whitespace-nowrap px-4 py-2 rounded-lg font-bold text-xs sm:text-sm transition-all flex items-center justify-center gap-1.5 ${activeTab === 'erp_bridge' ? 'bg-primary text-white shadow-md' : 'text-white/60 hover:text-white hover:bg-white/5'}`}
            >
              <Server size={15} />
              ERP Bridge
            </button>
          )}
          {(isAdminSenior || isAccountant) && (
            <button 
              onClick={() => setActiveTab('accounting')}
              className={`shrink-0 whitespace-nowrap px-4 py-2 rounded-lg font-bold text-xs sm:text-sm transition-all flex items-center justify-center gap-1.5 ${activeTab === 'accounting' ? 'bg-emerald-500 text-stone-950 shadow-md font-black' : 'text-white/60 hover:text-white hover:bg-white/5'}`}
            >
              <Landmark size={15} />
              Accounting & Google Sheets
            </button>
          )}
          {isAdminSenior && (
            <button 
              onClick={() => setActiveTab('settings')}
              className={`shrink-0 whitespace-nowrap px-4 py-2 rounded-lg font-bold text-xs sm:text-sm transition-all flex items-center justify-center gap-1.5 ${activeTab === 'settings' || activeTab === 'menu' || activeTab === 'team' || activeTab === 'cuisines' || activeTab === 'restaurants' || activeTab === 'bank' || activeTab === 'pabbly' || activeTab === 'drive_backup' || activeTab === 'transport_rentals' ? 'bg-primary text-white shadow-md' : 'text-white/60 hover:text-white hover:bg-white/5'}`}
            >
              ⚙️ Settings
            </button>
          )}
          {isAdminJunior && (
            <button 
              onClick={() => window.location.href = '/calculator'}
              className="shrink-0 whitespace-nowrap px-4 py-2 rounded-lg font-bold text-xs sm:text-sm transition-all flex items-center justify-center gap-1.5 text-white/60 hover:text-white hover:bg-white/5"
            >
              🧮 Calculator
            </button>
          )}
        </div>
      </div>

      {/* Sticky Pending Ad Banner Approval Alert for Admins */}
      {adImages.filter(ad => ad.status === 'pending').length > 0 && (
        <motion.div
          initial={{ opacity: 0, y: -10 }}
          animate={{ opacity: 1, y: 0 }}
          className="mb-8 p-4 bg-gradient-to-r from-amber-500 via-orange-500 to-amber-600 rounded-2xl text-white shadow-xl flex flex-col sm:flex-row items-center justify-between gap-4 border border-amber-300/30"
        >
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-white/20 flex items-center justify-center shrink-0 animate-bounce">
              <Bell size={20} className="text-white" />
            </div>
            <div>
              <h4 className="font-black text-sm uppercase tracking-wider text-white flex items-center gap-2">
                <span>📢 {adImages.filter(ad => ad.status === 'pending').length} Promotional Ad Banner{adImages.filter(ad => ad.status === 'pending').length > 1 ? 's' : ''} Pending Approval</span>
                <span className="px-2 py-0.5 text-[10px] bg-white text-amber-800 rounded-full font-black uppercase shadow-sm">Approval Needed</span>
              </h4>
              <p className="text-xs text-white/90 font-medium mt-0.5">
                A restaurant has uploaded a promotional ad banner. Review and approve it so it can go live to nearby customers.
              </p>
            </div>
          </div>
          <button
            onClick={() => setActiveTab('ad_approvals')}
            className="px-5 py-2.5 bg-white text-stone-900 hover:bg-stone-100 rounded-xl font-extrabold text-xs uppercase tracking-wider shadow-md shrink-0 transition-all active:scale-95 flex items-center gap-2 cursor-pointer"
          >
            <span>Review & Approve Banners</span>
            <ArrowRight size={14} />
          </button>
        </motion.div>
      )}

      {activeTab === 'orders' && (
        <div className="space-y-6">
          {/* Operational Stats Dashboard */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="bg-white/5 p-4 rounded-2xl border border-white/10 flex items-center justify-between">
              <div>
                <div className="text-[9px] font-bold text-white/40 uppercase tracking-wider mb-0.5">Customer Base</div>
                <div className="text-lg font-black text-white">{stats.customerCount}</div>
              </div>
              <Users size={20} className="text-white/20" />
            </div>

            <div className="bg-white/5 p-4 rounded-2xl border border-white/10 flex items-center justify-between">
              <div>
                <div className="text-[9px] font-bold text-white/40 uppercase tracking-wider mb-0.5">Pending Orders</div>
                <div className="text-lg font-black text-primary">{stats.pendingCount}</div>
              </div>
              <Clock size={20} className="text-white/20" />
            </div>

            <div className="bg-white/5 p-4 rounded-2xl border border-white/10 flex items-center justify-between">
              <div>
                <div className="text-[9px] font-bold text-white/40 uppercase tracking-wider mb-0.5">Unpaid Accounts</div>
                <div className="text-lg font-black text-red-500">{stats.unpaidCount}</div>
              </div>
              <ShieldCheck size={20} className="text-white/20" />
            </div>
          </div>

          {/* Financial Performance Section */}
          <div className="bg-white/5 rounded-[2rem] p-6 border border-white/10">
            <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 mb-6">
              <div>
                <div className="flex items-center gap-3">
                  <h3 className="text-lg font-bold text-white flex items-center gap-2">
                    <BarChart3 size={20} className="text-primary" />
                    Financial Performance
                  </h3>
                  {isAdminSenior && (summaryPeriod === 'monthly' || summaryPeriod === 'yearly') && (
                    <button 
                      onClick={handlePurgeAllFinancialData}
                      disabled={isResettingStats}
                      className="px-3 py-1 bg-red-500/15 text-red-400 border border-red-500/20 rounded-lg text-[10px] font-bold hover:bg-red-500/25 transition-colors flex items-center gap-1.5"
                    >
                      <Trash2 size={12} />
                      {isResettingStats ? 'Purging...' : 'Purge All Data'}
                    </button>
                  )}
                </div>
                <p className="text-xs text-white/40">Summary of earnings across different revenue streams</p>
              </div>
              <div className="flex flex-wrap bg-white/5 border border-white/10 p-1 rounded-xl gap-1">
                <button 
                  onClick={() => setSummaryPeriod('daily')}
                  className={`px-3 py-1.5 rounded-lg text-[10px] font-bold transition-all ${summaryPeriod === 'daily' ? 'bg-primary text-white' : 'text-white/60 hover:text-white'}`}
                >
                  Daily
                </button>
                <button 
                  onClick={() => setSummaryPeriod('weekly')}
                  className={`px-3 py-1.5 rounded-lg text-[10px] font-bold transition-all ${summaryPeriod === 'weekly' ? 'bg-primary text-white' : 'text-white/60 hover:text-white'}`}
                >
                  Weekly
                </button>
                <button 
                  onClick={() => setSummaryPeriod('monthly')}
                  className={`px-3 py-1.5 rounded-lg text-[10px] font-bold transition-all ${summaryPeriod === 'monthly' ? 'bg-primary text-white' : 'text-white/60 hover:text-white'}`}
                >
                  Monthly
                </button>
                <button 
                  onClick={() => setSummaryPeriod('yearly')}
                  className={`px-3 py-1.5 rounded-lg text-[10px] font-bold transition-all ${summaryPeriod === 'yearly' ? 'bg-primary text-white' : 'text-white/60 hover:text-white'}`}
                >
                  Yearly
                </button>
                <button 
                  onClick={() => setSummaryPeriod('specific')}
                  className={`px-3 py-1.5 rounded-lg text-[10px] font-bold transition-all ${summaryPeriod === 'specific' ? 'bg-primary text-white' : 'text-white/60 hover:text-white'}`}
                >
                  Specific
                </button>
                <button 
                  onClick={() => setSummaryPeriod('range')}
                  className={`px-3 py-1.5 rounded-lg text-[10px] font-bold transition-all ${summaryPeriod === 'range' ? 'bg-primary text-white' : 'text-white/60 hover:text-white'}`}
                >
                  Range
                </button>
              </div>
            </div>

            {(summaryPeriod === 'specific' || summaryPeriod === 'range') && (
              <div className="mb-6 p-4 bg-white/5 rounded-2xl border border-white/10 flex flex-wrap items-center gap-4">
                {summaryPeriod === 'specific' ? (
                  <div className="flex flex-col gap-1">
                    <label className="text-[10px] font-bold text-white/40 uppercase">Select Date</label>
                    <input 
                      type="date" 
                      value={specificDate}
                      onChange={(e) => setSpecificDate(e.target.value)}
                      className="px-3 py-1.5 rounded-lg bg-[#0c0c0c] border border-white/10 text-white text-xs font-bold focus:outline-none focus:border-primary"
                    />
                  </div>
                ) : (
                  <>
                    <div className="flex flex-col gap-1">
                      <label className="text-[10px] font-bold text-white/40 uppercase">From Date</label>
                      <input 
                        type="date" 
                        value={dateRange.from}
                        onChange={(e) => setDateRange(prev => ({ ...prev, from: e.target.value }))}
                        className="px-3 py-1.5 rounded-lg bg-[#0c0c0c] border border-white/10 text-white text-xs font-bold focus:outline-none focus:border-primary"
                      />
                    </div>
                    <div className="flex flex-col gap-1">
                      <label className="text-[10px] font-bold text-white/40 uppercase">To Date</label>
                      <input 
                        type="date" 
                        value={dateRange.to}
                        onChange={(e) => setDateRange(prev => ({ ...prev, to: e.target.value }))}
                        className="px-3 py-1.5 rounded-lg bg-[#0c0c0c] border border-white/10 text-white text-xs font-bold focus:outline-none focus:border-primary"
                      />
                    </div>
                  </>
                )}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
              <div className="p-4 rounded-2xl bg-white/5 border border-white/10 relative group text-white">
                <div className="text-[9px] font-bold text-white/40 uppercase tracking-widest mb-1">Delivery Revenue</div>
                <div className="text-xl font-black text-white">{formatCurrency(stats.deliveryFees)}</div>
                {(summaryPeriod === 'monthly' || summaryPeriod === 'yearly') && (
                  <button 
                    onClick={() => handleResetStat('deliveryFees')}
                    className="absolute top-2 right-2 p-1 text-white/25 hover:text-primary opacity-0 group-hover:opacity-100 transition-opacity"
                    title="Reset Counter"
                  >
                    <RotateCcw size={12} />
                  </button>
                )}
              </div>

              <div className="p-4 rounded-2xl bg-white/5 border border-white/10 relative group text-white">
                <div className="text-[9px] font-bold text-white/40 uppercase tracking-widest mb-1">Food Sales</div>
                <div className="text-xl font-black text-white">{formatCurrency(stats.foodNetRevenue)}</div>
                {(summaryPeriod === 'monthly' || summaryPeriod === 'yearly') && (
                  <button 
                    onClick={() => handleResetStat('foodRevenue')}
                    className="absolute top-2 right-2 p-1 text-white/25 hover:text-primary opacity-0 group-hover:opacity-100 transition-opacity"
                    title="Reset Counter"
                  >
                    <RotateCcw size={12} />
                  </button>
                )}
              </div>



              <div className="p-4 rounded-2xl bg-white/5 border border-white/10 relative group text-white">
                <div className="text-[9px] font-bold text-white/40 uppercase tracking-widest mb-1">Delivery Score</div>
                <div className="text-xl font-black text-white">{stats.deliveredCount}</div>
                {(summaryPeriod === 'monthly' || summaryPeriod === 'yearly') && (
                  <button 
                    onClick={() => handleResetStat('deliveredCount')}
                    className="absolute top-2 right-2 p-1 text-white/25 hover:text-primary opacity-0 group-hover:opacity-100 transition-opacity"
                    title="Reset Counter"
                  >
                    <RotateCcw size={12} />
                  </button>
                )}
              </div>

              <div className="p-4 rounded-2xl bg-primary/5 border border-primary/10 relative group sm:col-span-2 lg:col-span-2">
                <div className="text-[9px] font-bold text-primary/60 uppercase tracking-widest mb-1">Total Gross Revenue</div>
                <div className="text-xl font-black text-primary">{formatCurrency(stats.totalRevenue)}</div>
                {(summaryPeriod === 'monthly' || summaryPeriod === 'yearly') && (
                  <button 
                    onClick={() => handleResetStat('totalRevenue')}
                    className="absolute top-2 right-2 p-1 text-primary/30 hover:text-primary opacity-0 group-hover:opacity-100 transition-opacity"
                    title="Reset Counter"
                  >
                    <RotateCcw size={12} />
                  </button>
                )}
              </div>
            </div>
          </div>



          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2 space-y-6">
            <section id="owner-orders-section" className="card">
              <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center mb-6 gap-4">
                <div className="flex items-center gap-4">
                  <h2 className="text-lg font-bold text-text-main">Orders Management</h2>
                  <div className="flex bg-stone-100 p-1 rounded-xl">
                    <button 
                      onClick={() => setOrdersTab('active')}
                      className={`px-4 py-1.5 rounded-lg text-xs font-bold transition-all ${ordersTab === 'active' ? 'bg-white text-primary shadow-sm' : 'text-text-dim hover:text-text-main'}`}
                    >
                      Active
                    </button>
                    <button 
                      onClick={() => setOrdersTab('history')}
                      className={`px-4 py-1.5 rounded-lg text-xs font-bold transition-all ${ordersTab === 'history' ? 'bg-white text-primary shadow-sm' : 'text-text-dim hover:text-text-main'}`}
                    >
                      History
                    </button>
                  </div>
                  {!hasLoadedOlderOrders ? (
                    <button
                      type="button"
                      onClick={handleLoadOlderOrders}
                      disabled={loadingOlderOrders}
                      className="px-3 py-1.5 rounded-lg text-xs font-bold bg-stone-100 hover:bg-stone-200 text-stone-700 border border-stone-200 transition-all whitespace-nowrap shrink-0 flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                      title="Load orders older than 30 days on demand"
                    >
                      {loadingOlderOrders ? <Loader2 size={12} className="animate-spin" /> : <Clock size={12} />}
                      {loadingOlderOrders ? 'Loading Archive...' : 'Load Older (>30d)'}
                    </button>
                  ) : (
                    <span className="text-[11px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2.5 py-1 rounded-lg whitespace-nowrap shrink-0">
                      Archive Loaded ({olderOrders.length})
                    </span>
                  )}
                </div>
                <div className="flex flex-col sm:flex-row items-center gap-4 w-full sm:w-auto">
                  <div className="relative w-full sm:w-64">
                    <input 
                      type="text"
                      placeholder="Search Order ID or Name..."
                      value={orderSearch}
                      onChange={(e) => setOrderSearch(e.target.value)}
                      className="w-full bg-bg-light border border-stone-200 px-9 py-2 rounded-xl text-xs font-bold focus:outline-none focus:ring-2 focus:ring-primary/10 transition-all"
                    />
                    <div className="absolute left-3 top-1/2 -translate-y-1/2 text-text-dim">
                      <Search size={14} />
                    </div>
                  </div>
                  <div className="flex items-center gap-2 overflow-x-auto w-full sm:w-auto pb-2 sm:pb-0">
                    {postalCodes.map(pc => (
                    <button
                      key={pc}
                      onClick={() => setFilterPostalCode(pc)}
                      className={`px-3 py-1 rounded-full text-[11px] font-bold uppercase transition-all ${
                        filterPostalCode === pc ? 'bg-secondary text-white' : 'bg-bg-light text-text-dim hover:bg-border-custom'
                      }`}
                    >
                      {pc}
                    </button>
                  ))}
                </div>
              </div>
            </div>

              <div className="overflow-x-auto">
                <table className="w-full border-collapse">
                  <thead>
                    <tr className="border-b-2 border-bg-light">
                      <th className="text-left py-3 px-2 text-[11px] uppercase text-text-dim font-bold">Customer</th>
                      <th className="text-left py-3 px-2 text-[11px] uppercase text-text-dim font-bold">Postal Code</th>
                      <th className="text-left py-3 px-2 text-[11px] uppercase text-text-dim font-bold">Items</th>
                      <th className="text-left py-3 px-2 text-[11px] uppercase text-text-dim font-bold">Total</th>
                      <th className="text-left py-3 px-2 text-[11px] uppercase text-text-dim font-bold">Status</th>
                      <th className="text-left py-3 px-2 text-[11px] uppercase text-text-dim font-bold">Action</th>
                    </tr>
                  </thead>
                  <AnimatePresence>
                    {filteredOrders.filter(o => {
                      const isHistory = o.status === 'delivered' || o.status === 'cancelled';
                      if (ordersTab === 'active') return !isHistory;
                      
                      // History tab logic
                      if (!isHistory) return false;
                      
                      // Apply date filtering to history
                      const orderDateStr = toISODate(o.createdAt);
                      if (!orderDateStr) return false;

                      const orderDate = toDate(o.createdAt)!;

                      if (summaryPeriod === 'specific') {
                        return orderDateStr === specificDate;
                      }
                      if (summaryPeriod === 'range') {
                        return orderDateStr >= dateRange.from && orderDateStr <= dateRange.to;
                      }
                      if (summaryPeriod === 'monthly') {
                        const now = new Date();
                        return orderDate.getMonth() === now.getMonth() && orderDate.getFullYear() === now.getFullYear();
                      }
                      if (summaryPeriod === 'yearly') {
                        const now = new Date();
                        return orderDate.getFullYear() === now.getFullYear();
                      }
                      return true;
                    }).map((order, orderIdx) => (
                      <tbody key={order.id ? `order-tb-${order.id}` : `order-tb-${orderIdx}`}>
                          <motion.tr
                            layout
                            initial={{ opacity: 0 }}
                            animate={{ opacity: 1 }}
                            exit={{ opacity: 0 }}
                            onClick={() => setExpandedOrderId(expandedOrderId === order.id ? null : order.id)}
                            className={`border-b border-bg-light hover:bg-bg-light/50 transition-colors cursor-pointer ${expandedOrderId === order.id ? 'bg-bg-light/80' : ''}`}
                          >
                            <td className="py-4 px-2">
                              <div className="flex items-center gap-2">
                                <div className="font-bold text-sm">{order.customerName}</div>
                                {(order as any).receiptSent && (
                                  <div className="text-[8px] bg-green-100 text-green-700 px-1 py-0.5 rounded-md font-black uppercase tracking-tighter flex items-center gap-0.5">
                                    <Mail size={8} /> Receipt Sent
                                  </div>
                                )}
                              </div>
                              <div className="text-[10px] text-text-dim flex items-center gap-1">
                                <span className="font-mono opacity-50">#{order.id.slice(-6).toUpperCase()}</span>
                                <span className="opacity-20">•</span>
                                {order.customerPhone}
                              </div>
                            </td>
                            <td className="py-4 px-2 text-sm">{order.location.postalCode}</td>
                            <td className="py-4 px-2 text-sm">
                              {order.items.map(i => `${i.name} (x${i.quantity})`).join(', ')}
                            </td>
                            <td className="py-4 px-2 font-bold text-sm">{formatCurrency(order.totalAmount)}</td>
                            <td className="py-4 px-2">
                              <div className="flex flex-col items-start gap-1">
                                <span className={`badge ${
                                  order.status === 'delivered' ? 'bg-green-100 text-green-700' :
                                  order.status === 'cancelled' ? 'bg-red-100 text-red-700' :
                                  order.status === 'ready_for_collection' ? 'bg-blue-100 text-blue-700' :
                                  order.status === 'out_for_delivery' ? 'bg-amber-100 text-amber-700' :
                                  order.status === 'preparing' ? 'bg-purple-100 text-purple-700' : 'badge-paid'
                                }`}>
                                  {order.status === 'delivered' ? 'DELIVERED' :
                                   order.status === 'cancelled' ? 'CANCELLED' :
                                   order.status === 'ready_for_collection' ? 'READY' :
                                   order.status === 'out_for_delivery' ? 'ON WAY' :
                                   order.status === 'preparing' ? 'PREPARING' : 'PAID'}
                                </span>
                                {order.refundStatus && (
                                  <span className="text-[9px] font-black uppercase px-1.5 py-0.5 rounded bg-indigo-100 text-indigo-700 border border-indigo-200">
                                    REFUND: {order.refundStatus}
                                  </span>
                                )}
                              </div>
                            </td>
                            <td className="py-4 px-2">
                              <button
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleConfirmDelivery(order.id);
                                }}
                                className="btn-secondary text-[10px] py-1 px-3"
                              >
                                Confirm
                              </button>
                            </td>
                          </motion.tr>
                          <AnimatePresence>
                            {expandedOrderId === order.id && (
                              <motion.tr
                                key={`expanded-row-${order.id || orderIdx}`}
                                initial={{ opacity: 0, height: 0 }}
                                animate={{ opacity: 1, height: 'auto' }}
                                exit={{ opacity: 0, height: 0 }}
                                className="bg-bg-light/30 overflow-hidden"
                              >
                                <td colSpan={6} className="p-0">
                                  <div className="p-6 grid grid-cols-1 md:grid-cols-2 gap-8 border-b border-bg-light">
                                    <div className="space-y-4">
                                      <div>
                                        <h4 className="text-[10px] font-bold uppercase tracking-widest text-text-dim mb-2">Delivery Details</h4>
                                        <div className="flex items-start gap-3">
                                          <MapPin size={16} className="text-primary mt-1" />
                                          <div className="text-sm">
                                            <div className="font-bold text-text-main">{order.location.address}</div>
                                            <div className="text-text-dim">{order.location.postalCode}</div>
                                          </div>
                                        </div>
                                      </div>
                                      <div>
                                        <h4 className="text-[10px] font-bold uppercase tracking-widest text-text-dim mb-2">Customer Contact</h4>
                                        <div className="flex items-center gap-3">
                                          <Phone size={16} className="text-primary" />
                                          <div className="text-sm font-bold text-text-main">{order.customerPhone}</div>
                                        </div>
                                      </div>
                                    </div>
                                    <div className="space-y-4">
                                      <div>
                                        <h4 className="text-[10px] font-bold uppercase tracking-widest text-text-dim mb-2">Items Ordered</h4>
                                        <div className="space-y-2">
                                          {order.items.map((item, idx) => (
                                            <div key={`${order.id || 'order'}-item-${item.id || item.name || idx}`} className="flex justify-between items-center bg-white p-3 rounded-lg border border-border-custom">
                                              <div className="flex items-center gap-3">
                                                <div className="w-8 h-8 bg-bg-light rounded-full flex items-center justify-center text-primary">
                                                  <Package size={14} />
                                                </div>
                                                <div className="text-sm">
                                                  <div className="font-bold">{item.name}</div>
                                                  <div className="text-[10px] text-text-dim uppercase font-bold">
                                                    Quantity: {item.quantity}
                                                  </div>
                                                </div>
                                              </div>
                                              <div className="text-sm font-bold">{formatCurrency(item.price * item.quantity)}</div>
                                            </div>
                                          ))}
                                          {order.deliveryFee > 0 && (
                                            <div className="flex justify-between items-center bg-secondary/5 p-3 rounded-lg border border-secondary/20">
                                              <div className="flex items-center gap-3">
                                                <div className="w-8 h-8 bg-white rounded-full flex items-center justify-center text-secondary">
                                                  <Truck size={14} />
                                                </div>
                                                <div className="text-sm">
                                                  <div className="font-bold">Delivery Fee</div>
                                                  <div className="text-[10px] text-secondary font-bold uppercase tracking-tighter">Standard Rate</div>
                                                </div>
                                              </div>
                                              <div className="text-sm font-bold text-secondary">
                                                {formatCurrency(order.deliveryFee)}
                                              </div>
                                            </div>
                                          )}
                                          {(order.serviceFee !== undefined || order.createdAt > "2026-07") && (
                                            <div className="flex justify-between items-center bg-primary/5 p-3 rounded-lg border border-primary/20">
                                              <div className="flex items-center gap-3">
                                                <div className="w-8 h-8 bg-white rounded-full flex items-center justify-center text-primary">
                                                  <ShieldCheck size={14} />
                                                </div>
                                                <div className="text-sm">
                                                  <div className="font-bold">Service Fee</div>
                                                  <div className="text-[10px] text-primary font-bold uppercase tracking-tighter">Platform Fee</div>
                                                </div>
                                              </div>
                                              <div className="text-sm font-bold text-primary">
                                                {formatCurrency(order.serviceFee !== undefined ? order.serviceFee : calculateOrderServiceFee(Number(order.totalAmount || 0)))}
                                              </div>
                                            </div>
                                          )}
                                          {order.smallOrderFee !== undefined && order.smallOrderFee > 0 && (
                                            <div className="flex justify-between items-center bg-amber-500/5 p-3 rounded-lg border border-amber-500/20">
                                              <div className="flex items-center gap-3">
                                                <div className="w-8 h-8 bg-white rounded-full flex items-center justify-center text-amber-500">
                                                  <TriangleAlert size={14} />
                                                </div>
                                                <div className="text-sm">
                                                  <div className="font-bold text-amber-700">Small Order Fee</div>
                                                  <div className="text-[10px] text-amber-500 font-bold uppercase tracking-tighter">Under R100 charge</div>
                                                </div>
                                              </div>
                                              <div className="text-sm font-bold text-amber-600">
                                                {formatCurrency(order.smallOrderFee)}
                                              </div>
                                            </div>
                                          )}
                                        </div>
                                      </div>
                                      <div className="pt-4 border-t border-border-custom flex justify-between items-center">
                                        <div className="flex flex-col">
                                          <span className="text-sm font-bold text-text-main">Total Amount</span>
                                        </div>
                                        <span className="text-xl font-extrabold text-primary">{formatCurrency(order.totalAmount)}</span>
                                      </div>
                                      {order.paymentMethod === 'online' && order.paystackReference && (
                                        <div className="pt-3 border-t border-border-custom flex flex-wrap items-center justify-between gap-2">
                                          {order.refundStatus ? (
                                            <div className="w-full bg-indigo-50 border border-indigo-200 rounded-xl p-3 flex flex-wrap items-center justify-between gap-2">
                                              <div className="text-xs">
                                                <div className="font-black text-indigo-900 uppercase tracking-wide flex items-center gap-1.5">
                                                  <RotateCcw size={13} />
                                                  Paystack Refund: {order.refundStatus.toUpperCase()} ({formatCurrency(order.refundAmount ?? order.totalAmount)})
                                                </div>
                                                <div className="text-[11px] text-indigo-700 mt-0.5">
                                                  {order.refundPaystackId ? `ID: ${order.refundPaystackId}` : `Ref: ${order.paystackReference}`}
                                                  {typeof order.refundRestaurantDebtCharged === 'number' && order.refundRestaurantDebtCharged > 0
                                                    ? ` • Restaurant recovery queued: ${formatCurrency(order.refundRestaurantDebtCharged)}`
                                                    : ''}
                                                </div>
                                              </div>
                                              {order.refundPaystackId && order.refundStatus !== 'processed' && (
                                                <button
                                                  type="button"
                                                  disabled={refreshingRefundOrderId === order.id}
                                                  onClick={(e) => {
                                                    e.stopPropagation();
                                                    handleRefreshPaystackRefundStatus(order);
                                                  }}
                                                  className="px-3 py-1.5 bg-white hover:bg-indigo-100 text-indigo-800 border border-indigo-300 rounded-lg text-[10px] font-black uppercase flex items-center gap-1 cursor-pointer disabled:opacity-50"
                                                >
                                                  {refreshingRefundOrderId === order.id ? <Loader2 size={12} className="animate-spin" /> : <RefreshCw size={12} />}
                                                  Check Status
                                                </button>
                                              )}
                                            </div>
                                          ) : (
                                            <div className="w-full flex items-center justify-between gap-2">
                                              <span className="text-[11px] text-text-dim font-mono">Paystack Ref: {order.paystackReference}</span>
                                              <button
                                                type="button"
                                                onClick={(e) => {
                                                  e.stopPropagation();
                                                  openPaystackRefundModal(order);
                                                }}
                                                className="px-3.5 py-2 bg-red-600 hover:bg-red-700 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 shadow-sm transition-all cursor-pointer"
                                              >
                                                <RotateCcw size={13} />
                                                Refund via Paystack
                                              </button>
                                            </div>
                                          )}
                                        </div>
                                      )}
                                    </div>
                                  </div>
                                </td>
                              </motion.tr>
                            )}
                          </AnimatePresence>
                      </tbody>
                    ))}
                  </AnimatePresence>
                </table>
              </div>
            </section>
          </div>

          <div className="space-y-6">
            <section id="owner-drivers-section" className="card">
              <div className="flex items-center justify-between mb-3">
                <div className="flex items-center gap-2">
                  <Truck className="text-primary" size={18} />
                  <h2 className="text-lg font-bold text-text-main">Driver Tracking</h2>
                </div>
                <div className="flex items-center gap-1.5">
                  <span className="text-[10px] font-black px-2.5 py-1 bg-green-500/10 text-green-600 rounded-full flex items-center gap-1 border border-green-500/20">
                    <span className="w-1.5 h-1.5 bg-green-500 rounded-full animate-pulse" />
                    {driverLocations.filter(d => d.status === 'online').length} Online
                  </span>
                </div>
              </div>

              {/* Search Bar to Filter Driver Names */}
              <div className="relative mb-3">
                <Search className="absolute left-3 top-2.5 text-text-dim" size={14} />
                <input 
                  type="text"
                  placeholder="Search driver name..."
                  value={driverSearchQuery}
                  onChange={(e) => setDriverSearchQuery(e.target.value)}
                  className="w-full pl-9 pr-8 py-2 text-xs bg-bg-light border border-border-custom rounded-xl font-medium focus:outline-none focus:ring-2 focus:ring-primary/20"
                />
                {driverSearchQuery && (
                  <button 
                    onClick={() => setDriverSearchQuery('')}
                    className="absolute right-3 top-2.5 text-text-dim hover:text-text-main"
                  >
                    <X size={12} />
                  </button>
                )}
              </div>

              {/* Compressed Driver List */}
              <div className="space-y-2 max-h-[440px] overflow-y-auto pr-1">
                {(() => {
                  const filtered = driverLocations.filter(loc => 
                    !driverSearchQuery || (loc.driverName && loc.driverName.toLowerCase().includes(driverSearchQuery.toLowerCase()))
                  );

                  if (filtered.length === 0) {
                    return (
                      <div className="py-6 text-center bg-bg-light rounded-xl border border-dashed border-border-custom">
                        <Navigation size={20} className="mx-auto text-text-dim mb-1 opacity-20" />
                        <p className="text-[11px] text-text-dim font-bold uppercase">
                          {driverLocations.length === 0 ? 'No drivers online' : 'No matching drivers found'}
                        </p>
                      </div>
                    );
                  }

                  return filtered.map((loc, locIdx) => {
                    const activeAssignedOrders = orders.filter(o => 
                      (o.driverId === loc.driverId || (o.driverName && loc.driverName && o.driverName.toLowerCase() === loc.driverName.toLowerCase())) &&
                      o.status !== 'delivered' && o.status !== 'cancelled'
                    );
                    const isInlineExpanded = inlineMapDriverId === loc.driverId;

                    return (
                      <div key={loc.driverId || `driver-loc-${locIdx}`} className="p-3 bg-bg-light rounded-xl border border-border-custom hover:border-primary/30 transition-all">
                        <div className="flex justify-between items-center">
                          <div className="flex items-center gap-2.5">
                            <div className="w-8 h-8 bg-primary/10 text-primary rounded-full flex items-center justify-center font-black">
                              <Truck size={15} />
                            </div>
                            <div>
                              <div className="text-xs font-bold text-text-main flex items-center gap-1.5">
                                {loc.driverName}
                                {activeAssignedOrders.length > 0 && (
                                  <span className="text-[9px] font-extrabold bg-amber-500/10 text-amber-600 px-1.5 py-0.5 rounded-full border border-amber-500/20">
                                    {activeAssignedOrders.length} {activeAssignedOrders.length === 1 ? 'order' : 'orders'}
                                  </span>
                                )}
                              </div>
                              <div className="flex items-center gap-2 text-[10px] text-text-dim font-semibold mt-0.5">
                                <span className={`flex items-center gap-1 ${loc.status === 'online' ? 'text-green-600 font-bold' : 'text-stone-400'}`}>
                                  <span className={`w-1.5 h-1.5 rounded-full ${loc.status === 'online' ? 'bg-green-500 animate-pulse' : 'bg-stone-300'}`} />
                                  {loc.status === 'online' ? (loc.speed > 0 ? `${Math.round(loc.speed * 3.6)} km/h` : 'Online') : 'Offline'}
                                </span>
                              </div>
                            </div>
                          </div>

                          <div className="flex items-center gap-1.5">
                            <button 
                              onClick={() => {
                                setActiveDriverId(loc.driverId);
                                setFullscreenMap('driver');
                              }}
                              className="px-2.5 py-1.5 bg-primary text-white rounded-lg text-[10px] font-bold hover:bg-primary/90 transition-all flex items-center gap-1 shadow-sm"
                              title="Open Fullscreen Driver Tracking Map with Store & Customer Pins"
                            >
                              <Navigation size={12} />
                              <span>Track Map</span>
                            </button>
                            
                            <button
                              onClick={() => setInlineMapDriverId(isInlineExpanded ? null : loc.driverId)}
                              className={`p-1.5 rounded-lg border transition-all ${
                                isInlineExpanded 
                                  ? 'bg-stone-200 border-stone-300 text-stone-800' 
                                  : 'bg-white border-border-custom text-text-dim hover:text-text-main'
                              }`}
                              title={isInlineExpanded ? "Hide Inline Map" : "Expand Inline Map"}
                            >
                              <ChevronDown size={14} className={`transition-transform duration-200 ${isInlineExpanded ? 'rotate-180' : ''}`} />
                            </button>
                          </div>
                        </div>

                        {/* Inline Map preview ONLY when explicitly expanded by user */}
                        {isInlineExpanded && (() => {
                          const inlineFitPoints: [number, number][] =
                            typeof loc.lat === 'number' && typeof loc.lng === 'number' && !isNaN(loc.lat) && !isNaN(loc.lng)
                              ? [[loc.lat, loc.lng]]
                              : [];
                          activeAssignedOrders.forEach(ord => {
                            const rest = restaurants.find(r =>
                              r.id === ord.restaurantId ||
                              (r.name && ord.restaurantName && r.name.toLowerCase() === ord.restaurantName.toLowerCase())
                            );
                            if (rest && typeof rest.lat === 'number' && typeof rest.lng === 'number' && !isNaN(rest.lat) && !isNaN(rest.lng)) {
                              inlineFitPoints.push([rest.lat, rest.lng]);
                            }
                            if (ord.location && typeof ord.location.lat === 'number' && typeof ord.location.lng === 'number' && !isNaN(ord.location.lat) && !isNaN(ord.location.lng)) {
                              inlineFitPoints.push([ord.location.lat, ord.location.lng]);
                            }
                          });

                          return (
                            <div className="mt-3 pt-3 border-t border-border-custom">
                              <div className="h-56 bg-bg-light rounded-xl border border-border-custom relative overflow-hidden z-0">
                                {isMounted && typeof loc.lat === 'number' && typeof loc.lng === 'number' && !isNaN(loc.lat) && !isNaN(loc.lng) ? (
                                  <>
                                    <MapRecenterControl
                                      compact={true}
                                      mode="follow"
                                      isFollowing={inlineMapFollowing}
                                      showFitRoute={inlineFitPoints.length > 1}
                                      onRecenter={() => {
                                        setInlineMapFollowing(true);
                                        setInlineRecenterSeq(s => s + 1);
                                      }}
                                      onFitRoute={() => {
                                        setInlineMapFollowing(false);
                                        setInlineFitSeq(s => s + 1);
                                      }}
                                    />
                                    <MapContainer 
                                      center={[loc.lat, loc.lng]} 
                                      zoom={13}
                                      scrollWheelZoom={true}
                                      touchZoom={true}
                                      style={{ height: '100%', width: '100%' }}
                                      zoomControl={true}
                                    >
                                      <TileLayer 
                                        url={getMapTileConfig(selectedMapStyle).url}
                                        attribution={getMapTileConfig(selectedMapStyle).attribution}
                                        maxZoom={19}
                                      />
                                      <OwnerMapViewportController
                                        center={[loc.lat, loc.lng]}
                                        defaultZoom={13}
                                        subjectKey={`inline-driver-${loc.driverId}`}
                                        isFollowing={inlineMapFollowing}
                                        onFollowChange={setInlineMapFollowing}
                                        recenterSeq={inlineRecenterSeq}
                                        recenterMode="follow"
                                        fitSeq={inlineFitSeq}
                                        fitPoints={inlineFitPoints}
                                      />

                                      {/* Driver Pin */}
                                      <Marker position={[loc.lat, loc.lng]} icon={createDriverTrackingMarkerIcon(loc.driverName, loc.speed)}>
                                        <Popup>
                                          <div className="p-2 font-sans text-stone-900 text-xs">
                                            <div className="font-bold">🚚 {loc.driverName}</div>
                                            <div className="text-[10px] text-stone-500">Active Orders: {activeAssignedOrders.length}</div>
                                          </div>
                                        </Popup>
                                      </Marker>

                                      {/* Store Pickup & Customer Dropoff Pins */}
                                      {activeAssignedOrders.map((ord, ordIdx) => {
                                        const rest = restaurants.find(r => 
                                          r.id === ord.restaurantId || 
                                          (r.name && ord.restaurantName && r.name.toLowerCase() === ord.restaurantName.toLowerCase())
                                        );
                                        const hasRestPos = rest && typeof rest.lat === 'number' && typeof rest.lng === 'number' && !isNaN(rest.lat) && !isNaN(rest.lng);
                                        const hasDropoffPos = ord.location && typeof ord.location.lat === 'number' && typeof ord.location.lng === 'number' && !isNaN(ord.location.lat) && !isNaN(ord.location.lng);
                                        const safeOrdKey = ord.id ? `inline-driver-ord-${ord.id}` : `inline-driver-ord-${ordIdx}`;

                                        return (
                                          <React.Fragment key={safeOrdKey}>
                                            {/* Pickup Pin */}
                                            {hasRestPos && (
                                              <React.Fragment key={`pickup-${safeOrdKey}`}>
                                                <Marker 
                                                  key={`pickup-marker-${safeOrdKey}`}
                                                  position={[rest!.lat!, rest!.lng!]} 
                                                  icon={createRestaurantPickupIcon(rest!.name || ord.restaurantName || 'Restaurant')}
                                                />
                                                <Polyline 
                                                  key={`pickup-poly-${safeOrdKey}`}
                                                  positions={[[loc.lat, loc.lng], [rest!.lat!, rest!.lng!]]}
                                                  color="#d97706"
                                                  dashArray="5, 5"
                                                  weight={2.5}
                                                />
                                              </React.Fragment>
                                            )}

                                            {/* Dropoff Pin */}
                                            {hasDropoffPos && (
                                              <React.Fragment key={`dropoff-${safeOrdKey}`}>
                                                <Marker 
                                                  key={`dropoff-marker-${safeOrdKey}`}
                                                  position={[ord.location.lat, ord.location.lng]} 
                                                  icon={createCustomerDropoffIcon(ord.customerName || 'Customer')}
                                                />
                                                <Polyline 
                                                  key={`dropoff-poly-${safeOrdKey}`}
                                                  positions={[
                                                    hasRestPos ? [rest!.lat!, rest!.lng!] : [loc.lat, loc.lng],
                                                    [ord.location.lat, ord.location.lng]
                                                  ]}
                                                  color="#059669"
                                                  dashArray="5, 5"
                                                  weight={2.5}
                                                />
                                              </React.Fragment>
                                            )}
                                          </React.Fragment>
                                        );
                                      })}
                                    </MapContainer>
                                  </>
                                ) : (
                                  <div className="flex flex-col items-center justify-center h-full gap-2 text-text-dim">
                                    <Navigation size={20} className="opacity-20 animate-pulse" />
                                    <span className="text-[10px] font-bold uppercase">Waiting for Driver Coordinates...</span>
                                  </div>
                                )}
                              </div>
                            </div>
                          );
                        })()}
                      </div>
                    );
                  });
                })()}
              </div>
            </section>

            <section id="owner-postal-section" className="card">
              <div className="flex items-center justify-between mb-4">
                <div>
                  <h2 className="text-lg font-bold text-text-main">Delivery Postal Codes</h2>
                  <p className="text-xs text-text-dim font-medium">Coverage areas and customer distribution</p>
                </div>
                <span className="text-[10px] font-extrabold bg-primary/10 text-primary px-2.5 py-1 rounded-full border border-primary/20">
                  {postalCodes.filter(pc => pc !== 'All').length} Zones
                </span>
              </div>

              {/* Map Action Triggers (Loads Map Tiler ONLY on user interaction) */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-4">
                <button
                  onClick={() => setFullscreenMap('postal')}
                  className="flex items-center justify-between p-3.5 bg-bg-light hover:bg-primary/5 border border-border-custom hover:border-primary/30 rounded-2xl transition-all text-left group cursor-pointer shadow-sm"
                >
                  <div className="flex items-center gap-3">
                    <div className="w-9 h-9 bg-primary/10 text-primary rounded-xl flex items-center justify-center font-black group-hover:bg-primary group-hover:text-white transition-all">
                      <MapPin size={18} />
                    </div>
                    <div>
                      <div className="text-xs font-bold text-text-main group-hover:text-primary transition-colors">
                        Perimeter Map
                      </div>
                      <div className="text-[10px] text-text-dim font-medium">
                        {deliveryPerimeters.length} mapped radii
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-1 text-[10px] font-extrabold text-primary bg-white px-2.5 py-1.5 rounded-xl border border-border-custom group-hover:bg-primary group-hover:text-white transition-all">
                    <span>Open Map</span>
                    <Maximize2 size={12} />
                  </div>
                </button>

                <button
                  onClick={() => setFullscreenMap('tracking')}
                  className="flex items-center justify-between p-3.5 bg-bg-light hover:bg-amber-500/5 border border-border-custom hover:border-amber-500/30 rounded-2xl transition-all text-left group cursor-pointer shadow-sm"
                >
                  <div className="flex items-center gap-3">
                    <div className="w-9 h-9 bg-amber-500/10 text-amber-600 rounded-xl flex items-center justify-center font-black group-hover:bg-amber-500 group-hover:text-white transition-all">
                      <Navigation size={18} />
                    </div>
                    <div>
                      <div className="text-xs font-bold text-text-main group-hover:text-amber-600 transition-colors flex items-center gap-1.5">
                        <span>Precision Tracking</span>
                        <span className="w-1.5 h-1.5 bg-red-500 rounded-full animate-pulse" />
                      </div>
                      <div className="text-[10px] text-text-dim font-medium">
                        {trackedPoints.length} active points
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-1 text-[10px] font-extrabold text-amber-700 bg-white px-2.5 py-1.5 rounded-xl border border-border-custom group-hover:bg-amber-500 group-hover:text-white transition-all">
                    <span>Open Map</span>
                    <Maximize2 size={12} />
                  </div>
                </button>
              </div>

              {/* Compressed Postal Code List */}
              <div className="space-y-1.5 max-h-[300px] overflow-y-auto pr-1 border-t border-border-custom pt-3">
                {postalCodes.filter(pc => pc !== 'All').map(pc => {
                  const count = customers.filter(c => c.location?.postalCode === pc).length;
                  const totalCustomers = customers.length || 1;
                  const pct = Math.round((count / totalCustomers) * 100);

                  return (
                    <div key={pc} className="flex items-center justify-between p-2.5 bg-bg-light rounded-xl border border-border-custom/60 hover:border-border-custom transition-all">
                      <div className="flex items-center gap-2.5">
                        <div className="w-7 h-7 rounded-lg bg-stone-200/60 dark:bg-stone-800 text-stone-700 dark:text-stone-300 flex items-center justify-center text-[10px] font-mono font-black">
                          {String(pc).slice(0, 4)}
                        </div>
                        <div>
                          <div className="text-xs font-bold text-text-main">Postal Code: {pc}</div>
                          <div className="text-[10px] text-text-dim font-medium">{pct}% of total customer base</div>
                        </div>
                      </div>

                      <div className="flex items-center gap-2">
                        <span className="bg-primary/10 text-primary px-3 py-1 rounded-full text-[11px] font-black border border-primary/20">
                          {count} {count === 1 ? 'Customer' : 'Customers'}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>

            <section className="card">
              <h2 className="text-lg font-bold text-text-main mb-4">Current Pricing (ZAR)</h2>
              <div className="bg-primary text-white p-5 rounded-xl space-y-3">
                {products.length > 0 ? (
                  products.slice(0, 5).map((product, pIdx) => (
                    <div key={product.id || `pricing-${pIdx}`} className="flex justify-between text-sm">
                      <span>{product.name}</span>
                      <span className="font-bold">{formatCurrency(product.price)}</span>
                    </div>
                  ))
                ) : (
                  <p className="text-xs opacity-70">No products configured</p>
                )}
              </div>
              <button 
                onClick={() => setActiveTab('settings')}
                className="w-full mt-4 py-2 border border-primary text-primary font-bold text-sm rounded-lg hover:bg-primary hover:text-white transition-all"
              >
                Manage Pricing Menu
              </button>
            </section>
          </div>
        </div>
      </div>
    )}

      {activeTab === 'customers' && (
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row justify-between items-center gap-4 bg-white p-4 rounded-3xl border border-stone-200 shadow-sm">
            <div>
              <h2 className="text-xl font-extrabold text-text-main flex items-center gap-2">
                <Users size={20} className="text-primary" />
                Customer Management & Leaderboard
                <span className="text-xs font-bold bg-bg-light px-2.5 py-0.5 rounded-full text-text-dim ml-2">{customers.length} Total</span>
              </h2>
              <p className="text-xs text-stone-400 mt-0.5">
                Sorted by <strong>highest spending to lowest spending customer</strong>. Click on any customer to view current & historical orders.
              </p>
            </div>
            <div className="relative w-full sm:w-80">
              <input 
                type="text"
                placeholder="Search names, phone, or email..."
                value={customerSearch}
                onChange={(e) => setCustomerSearch(e.target.value)}
                className="w-full bg-bg-light border border-stone-100 px-10 py-2.5 rounded-2xl text-sm font-medium focus:outline-none focus:ring-2 focus:ring-primary/10 transition-all"
              />
              <div className="absolute left-3.5 top-1/2 -translate-y-1/2 text-text-dim">
                <Search size={18} />
              </div>
              {customerSearch && (
                <button 
                  onClick={() => setCustomerSearch('')}
                  className="absolute right-3.5 top-1/2 -translate-y-1/2 text-stone-300 hover:text-text-main transition-colors"
                >
                  <ArrowLeft size={16} />
                </button>
              )}
            </div>
          </div>

          <div className="bg-white rounded-3xl border border-stone-200 overflow-hidden shadow-sm">
            <div className="overflow-x-auto">
              <table className="w-full text-left">
                <thead className="bg-stone-50 border-b border-stone-200">
                  <tr>
                    <th className="px-6 py-4 text-xs font-black text-stone-500 uppercase tracking-wider">Rank & Customer</th>
                    <th className="px-6 py-4 text-xs font-black text-stone-500 uppercase tracking-wider">Total Spend & Orders</th>
                    <th className="px-6 py-4 text-xs font-black text-stone-500 uppercase tracking-wider">Contact</th>
                    <th className="px-6 py-4 text-xs font-black text-stone-500 uppercase tracking-wider">Status</th>
                    <th className="px-6 py-4 text-xs font-black text-stone-500 uppercase tracking-wider">Postal Code</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-100">
                  {(() => {
                    // Compute spend stats per customer
                    const sortedCustomerList = [...customers]
                      .filter(c => {
                        const search = customerSearch.toLowerCase();
                        return (
                          (c.firstName || '').toLowerCase().includes(search) ||
                          (c.lastName || '').toLowerCase().includes(search) ||
                          (c.email || '').toLowerCase().includes(search) ||
                          (c.phone || '').toLowerCase().includes(search)
                        );
                      })
                      .map(c => {
                        const custOrders = orders.filter(o => 
                          (o.customerId && o.customerId === c.uid) ||
                          (c.email && o.customerEmail && o.customerEmail.toLowerCase() === c.email.toLowerCase())
                        );
                        const validOrders = custOrders.filter(o => o.status !== 'cancelled');
                        const totalSpent = validOrders.reduce((sum, o) => sum + (o.totalAmount || 0), 0);
                        return {
                          customer: c,
                          orders: custOrders,
                          validOrders,
                          totalSpent,
                          orderCount: custOrders.length
                        };
                      })
                      .sort((a, b) => b.totalSpent - a.totalSpent);

                    if (sortedCustomerList.length === 0) {
                      return (
                        <tr>
                          <td colSpan={5} className="px-6 py-12 text-center text-stone-400 font-medium">
                            No matching customers found.
                          </td>
                        </tr>
                      );
                    }

                    return sortedCustomerList.map(({ customer, orders: custOrders, totalSpent, orderCount }, index) => {
                      const isTop3 = index < 3 && totalSpent > 0;
                      return (
                        <tr 
                          key={customer.uid || customer.id || customer.email || `customer-row-${index}`} 
                          onClick={() => setSelectedCustomerForOrders(customer)}
                          className="hover:bg-amber-500/5 transition-colors cursor-pointer group"
                        >
                          <td className="px-6 py-4">
                            <div className="flex items-center gap-3">
                              <span className={cn(
                                "w-7 h-7 rounded-full flex items-center justify-center font-mono text-xs font-extrabold shrink-0 border",
                                index === 0 && totalSpent > 0 ? "bg-amber-500 text-stone-950 border-amber-400 shadow-sm" :
                                index === 1 && totalSpent > 0 ? "bg-stone-300 text-stone-900 border-stone-400" :
                                index === 2 && totalSpent > 0 ? "bg-amber-700 text-white border-amber-600" :
                                "bg-stone-100 text-stone-500 border-stone-200"
                              )}>
                                #{index + 1}
                              </span>
                              <div>
                                <div className="font-extrabold text-stone-900 group-hover:text-primary transition-colors flex items-center gap-2">
                                  <span>{customer.firstName} {customer.lastName}</span>
                                  {isTop3 && (
                                    <span className="px-2 py-0.5 bg-amber-100 text-amber-800 text-[9px] font-black uppercase rounded-full border border-amber-200">
                                      VIP Top Spender
                                    </span>
                                  )}
                                </div>
                                <div className="text-xs text-stone-400">{customer.email}</div>
                              </div>
                            </div>
                          </td>
                          <td className="px-6 py-4 font-mono">
                            <div className="font-black text-emerald-600 text-sm">
                              {formatCurrency(totalSpent)}
                            </div>
                            <div className="text-[11px] text-stone-500 font-sans">
                              {orderCount} {orderCount === 1 ? 'order' : 'orders'} placed
                            </div>
                          </td>
                          <td className="px-6 py-4 text-stone-600 font-mono text-xs">{customer.phone || 'N/A'}</td>
                          <td className="px-6 py-4">
                            <div className="flex flex-wrap gap-1.5">
                              {customer.isUnpaid ? (
                                <span className="px-2.5 py-0.5 bg-red-100 text-red-600 border border-red-200 rounded text-[9px] font-black uppercase tracking-tighter animate-pulse">
                                  Unpaid
                                </span>
                              ) : (
                                <span className="px-2.5 py-0.5 bg-emerald-50 text-emerald-700 border border-emerald-200 rounded text-[9px] font-black uppercase tracking-tighter">
                                  Active
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="px-6 py-4">
                            <span className="px-3 py-1 bg-stone-100 rounded-full text-xs font-medium text-stone-600 font-mono">
                              {customer.location?.postalCode || 'N/A'}
                            </span>
                          </td>
                        </tr>
                      );
                    });
                  })()}
                </tbody>
              </table>
            </div>
          </div>

          {/* Customer Orders History Modal */}
          {selectedCustomerForOrders && (
            <div className="fixed inset-0 bg-stone-950/80 backdrop-blur-md z-50 flex items-center justify-center p-4 overflow-y-auto animate-in fade-in">
              <div className="bg-white rounded-3xl max-w-3xl w-full border border-stone-200 shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
                {/* Modal Header */}
                <div className="bg-stone-900 text-white p-6 flex items-start justify-between border-b border-stone-800">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <span className="px-3 py-1 bg-amber-500 text-stone-950 font-black text-xs uppercase rounded-lg">
                        Customer Order History
                      </span>
                      <span className="text-xs text-stone-400 font-mono">UID: {selectedCustomerForOrders.uid.slice(0, 8)}</span>
                    </div>
                    <h3 className="text-2xl font-black text-white">
                      {selectedCustomerForOrders.firstName} {selectedCustomerForOrders.lastName}
                    </h3>
                    <div className="flex flex-wrap gap-4 text-xs text-stone-300 pt-1 font-medium">
                      <span>✉️ {selectedCustomerForOrders.email}</span>
                      <span>📞 {selectedCustomerForOrders.phone || 'N/A'}</span>
                      <span>📍 {selectedCustomerForOrders.location?.address || 'No address saved'}</span>
                    </div>
                  </div>
                  <button 
                    onClick={() => setSelectedCustomerForOrders(null)}
                    className="p-2 bg-stone-800 hover:bg-stone-700 text-stone-400 hover:text-white rounded-xl transition-all cursor-pointer"
                  >
                    <X size={20} />
                  </button>
                </div>

                {/* Lifetime Spending Summary Card */}
                {(() => {
                  const custOrders = orders.filter(o => 
                    (o.customerId && o.customerId === selectedCustomerForOrders.uid) ||
                    (selectedCustomerForOrders.email && o.customerEmail && o.customerEmail.toLowerCase() === selectedCustomerForOrders.email.toLowerCase())
                  );
                  const validOrders = custOrders.filter(o => o.status !== 'cancelled');
                  const totalSpent = validOrders.reduce((sum, o) => sum + (o.totalAmount || 0), 0);
                  const activeOrders = custOrders.filter(o => ['pending', 'preparing', 'ready_for_collection', 'ready_for_pickup', 'out_for_delivery', 'pending_cash_collection'].includes(o.status));
                  const historyOrders = custOrders.filter(o => ['delivered', 'paid', 'cancelled'].includes(o.status));

                  return (
                    <div className="p-6 space-y-6 overflow-y-auto flex-1">
                      <div className="grid grid-cols-3 gap-3 bg-stone-50 p-4 rounded-2xl border border-stone-200 text-center">
                        <div>
                          <span className="text-[10px] font-black uppercase text-stone-400 tracking-wider block">Total Lifetime Spend</span>
                          <span className="text-lg font-black text-emerald-600 font-mono">{formatCurrency(totalSpent)}</span>
                        </div>
                        <div>
                          <span className="text-[10px] font-black uppercase text-stone-400 tracking-wider block">Total Orders</span>
                          <span className="text-lg font-black text-stone-900 font-mono">{custOrders.length}</span>
                        </div>
                        <div>
                          <span className="text-[10px] font-black uppercase text-stone-400 tracking-wider block">Active Orders</span>
                          <span className="text-lg font-black text-amber-600 font-mono">{activeOrders.length}</span>
                        </div>
                      </div>

                      {/* Current / Active Orders Section */}
                      <div className="space-y-3">
                        <h4 className="text-sm font-black text-stone-900 uppercase tracking-wider flex items-center gap-2 border-b border-stone-200 pb-2">
                          <Clock size={16} className="text-amber-500" />
                          Current Active Orders ({activeOrders.length})
                        </h4>

                        {activeOrders.length === 0 ? (
                          <div className="p-6 bg-stone-50 border border-dashed border-stone-200 rounded-2xl text-center text-xs text-stone-400 font-medium">
                            No active orders currently in progress for this customer.
                          </div>
                        ) : (
                          <div className="space-y-3">
                            {activeOrders.map((ord, ordIdx) => (
                              <div key={ord.id ? `active-ord-${ord.id}` : `active-ord-${ordIdx}`} className="bg-stone-50 border border-stone-200 p-4 rounded-2xl space-y-3">
                                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-stone-200 pb-2">
                                  <div>
                                    <span className="text-xs font-mono font-black text-primary">#{ord.id.slice(-6).toUpperCase()}</span>
                                    <span className="text-xs font-black text-stone-900 ml-2">{ord.restaurantName}</span>
                                  </div>
                                  <span className="px-3 py-1 bg-amber-100 text-amber-800 border border-amber-200 text-[10px] font-black uppercase rounded-full animate-pulse">
                                    {ord.status.replace(/_/g, ' ')}
                                  </span>
                                </div>

                                <div className="space-y-1">
                                  <span className="text-[10px] font-black uppercase text-stone-400 tracking-wider block">Items Ordered</span>
                                  <div className="text-xs text-stone-800 font-medium bg-white p-2.5 rounded-xl border border-stone-100">
                                    {ord.items.map((item, i) => (
                                      <div key={`${ord.id || 'active'}-item-${item.id || item.name || i}`} className="flex justify-between py-0.5">
                                        <span>{item.name} (x{item.quantity})</span>
                                        <span className="font-mono text-stone-600">{formatCurrency(item.price * item.quantity)}</span>
                                      </div>
                                    ))}
                                  </div>
                                </div>

                                <div className="flex justify-between items-center text-xs pt-1">
                                  <span className="text-stone-500">Payment: <strong className="text-stone-900 uppercase font-mono">{ord.paymentMethod}</strong></span>
                                  <span className="font-black text-stone-900 text-sm font-mono">Total: {formatCurrency(ord.totalAmount)}</span>
                                </div>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>

                      {/* Order History Section */}
                      <div className="space-y-3 pt-2">
                        <h4 className="text-sm font-black text-stone-900 uppercase tracking-wider flex items-center gap-2 border-b border-stone-200 pb-2">
                          <CheckCircle size={16} className="text-emerald-500" />
                          Order History ({historyOrders.length})
                        </h4>

                        {historyOrders.length === 0 ? (
                          <div className="p-6 bg-stone-50 border border-dashed border-stone-200 rounded-2xl text-center text-xs text-stone-400 font-medium">
                            No past order history records found for this customer.
                          </div>
                        ) : (
                          <div className="space-y-3">
                            {historyOrders.map((ord, ordIdx) => (
                              <div key={ord.id ? `hist-ord-${ord.id}` : `hist-ord-${ordIdx}`} className="bg-stone-50 border border-stone-200 p-4 rounded-2xl space-y-3">
                                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-stone-200 pb-2">
                                  <div>
                                    <span className="text-xs font-mono font-black text-stone-600">#{ord.id.slice(-6).toUpperCase()}</span>
                                    <span className="text-xs font-black text-stone-900 ml-2">{ord.restaurantName}</span>
                                  </div>
                                  <span className={cn(
                                    "px-2.5 py-0.5 text-[10px] font-black uppercase rounded-full border",
                                    ord.status === 'delivered' || ord.status === 'paid' 
                                      ? "bg-emerald-100 text-emerald-800 border-emerald-200" 
                                      : "bg-red-100 text-red-700 border-red-200"
                                  )}>
                                    {ord.status}
                                  </span>
                                </div>

                                <div className="space-y-1">
                                  <div className="text-xs text-stone-800 font-medium bg-white p-2.5 rounded-xl border border-stone-100">
                                    {ord.items.map((item, i) => (
                                      <div key={`${ord.id || 'hist'}-item-${item.id || item.name || i}`} className="flex justify-between py-0.5">
                                        <span>{item.name} (x{item.quantity})</span>
                                        <span className="font-mono text-stone-600">{formatCurrency(item.price * item.quantity)}</span>
                                      </div>
                                    ))}
                                  </div>
                                </div>

                                <div className="flex justify-between items-center text-xs pt-1">
                                  <span className="text-stone-500 text-[11px]">
                                    Ordered: {new Date(ord.createdAt).toLocaleDateString()} {new Date(ord.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                                  </span>
                                  <span className="font-black text-stone-900 text-sm font-mono">Total: {formatCurrency(ord.totalAmount)}</span>
                                </div>

                                {ord.ratingComment && (
                                  <div className="bg-amber-50 border border-amber-200 p-2.5 rounded-xl text-xs text-amber-900 font-medium">
                                    ⭐ Customer Rating ({ord.rating}/5): "{ord.ratingComment}"
                                  </div>
                                )}
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })()}

                {/* Modal Footer */}
                <div className="bg-stone-100 p-4 border-t border-stone-200 flex justify-end">
                  <button
                    onClick={() => setSelectedCustomerForOrders(null)}
                    className="px-6 py-2.5 bg-stone-900 hover:bg-stone-800 text-white font-bold text-xs uppercase rounded-xl transition-all cursor-pointer"
                  >
                    Close Order History
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {['settings', 'menu', 'team', 'cuisines', 'restaurants', 'bank', 'pabbly', 'drive_backup', 'transport_rentals'].includes(activeTab) && !isAdminSenior && (
        <div className="p-12 text-center bg-stone-900 rounded-3xl border border-stone-800 text-white space-y-4 my-6 shadow-2xl">
          <ShieldCheck size={48} className="mx-auto text-amber-500 animate-bounce" />
          <h2 className="text-2xl font-black italic uppercase tracking-wider">Access Restricted</h2>
          <p className="text-stone-400 text-sm max-w-md mx-auto">
            Only accounts with the <strong className="text-amber-400">Admin Senior</strong> role have permission to open and manage Owner Portal Settings.
          </p>
          <button
            onClick={() => setActiveTab('orders')}
            className="px-6 py-2.5 bg-primary hover:bg-primary-dark text-white font-black rounded-xl text-xs uppercase tracking-wider transition-all cursor-pointer shadow-md"
          >
            Return to Dashboard
          </button>
        </div>
      )}

      {activeTab === 'settings' && isAdminSenior && (
        <div className="max-w-2xl bg-white rounded-3xl p-8 border border-stone-200 shadow-sm">
          <h2 className="text-2xl font-bold mb-6">Business Settings</h2>
          <div className="space-y-6">
            <div className="p-6 bg-stone-50 rounded-2xl border border-stone-100">
              <h3 className="font-bold mb-4 flex items-center gap-2">
                <Users size={18} />
                Team Management
              </h3>
              <p className="text-sm text-stone-500 mb-4">Authorize other personnel as Admins or Drivers to access sensitive data.</p>
              <button 
                onClick={() => setActiveTab('team')}
                className="px-4 py-2 bg-white border border-stone-200 rounded-xl text-sm font-bold hover:border-stone-300"
              >
                Manage Team
              </button>
            </div>
            <div className="p-6 bg-stone-50 rounded-2xl border border-stone-100">
              <h3 className="font-bold mb-4 flex items-center gap-2">
                <Store size={18} />
                Restaurants Management
              </h3>
              <p className="text-sm text-stone-500 mb-4">Add, update or remove restaurants from your platform.</p>
              <button 
                onClick={() => setActiveTab('restaurants')}
                className="px-4 py-2 bg-white border border-stone-200 rounded-xl text-sm font-bold hover:border-stone-300"
              >
                Manage Restaurants
              </button>
            </div>
            <div className="p-6 bg-stone-50 rounded-2xl border border-stone-100">
              <h3 className="font-bold mb-4 flex items-center gap-2">
                <Settings size={18} />
                Pricing & Menu
              </h3>
              <p className="text-sm text-stone-500 mb-4">Update food prices and availability for your customers.</p>
              <button 
                onClick={() => setActiveTab('menu')}
                className="px-4 py-2 bg-white border border-stone-200 rounded-xl text-sm font-bold hover:border-stone-300"
              >
                Manage Menu
              </button>
            </div>
            <div className="p-6 bg-stone-50 rounded-2xl border border-stone-100">
              <h3 className="font-bold mb-4 flex items-center gap-2">
                <Utensils size={18} />
                Cuisine Filtering
              </h3>
              <p className="text-sm text-stone-500 mb-4">Add, remove, and configure cuisine category filters for customers.</p>
              <button 
                onClick={() => setActiveTab('cuisines')}
                className="px-4 py-2 bg-white border border-stone-200 rounded-xl text-sm font-bold hover:border-stone-300"
              >
                Manage Cuisines
              </button>
            </div>
            <div className="p-6 bg-stone-50 rounded-2xl border border-stone-100">
              <h3 className="font-bold mb-4 flex items-center gap-2">
                <CreditCard size={18} />
                Bank Details
              </h3>
              <p className="text-sm text-stone-500 mb-4">Configure your Paystack integration and bank account.</p>
              <button 
                onClick={() => setActiveTab('bank')}
                className="px-4 py-2 bg-white border border-stone-200 rounded-xl text-sm font-bold hover:border-stone-300"
              >
                Update Details
              </button>
            </div>
            <div className="p-6 bg-stone-50 rounded-2xl border border-stone-100">
              <h3 className="font-bold mb-4 flex items-center gap-2 text-rose-600">
                <ImagePlus size={18} />
                Promotional Ad Banners
              </h3>
              <p className="text-sm text-stone-500 mb-4">Review and approve or reject promotional ad banners uploaded by restaurants.</p>
              <button 
                onClick={() => setActiveTab('ad_approvals')}
                className="px-4 py-2 bg-white border border-stone-200 rounded-xl text-sm font-bold hover:border-rose-300 text-rose-600 hover:bg-rose-50/50 transition-colors"
              >
                Manage Ads
                {adImages.filter(ad => ad.status === 'pending').length > 0 && (
                  <span className="ml-2 bg-rose-600 text-white text-[10px] px-1.5 py-0.5 rounded-full font-bold">
                    {adImages.filter(ad => ad.status === 'pending').length}
                  </span>
                )}
              </button>
            </div>
            <div className="p-6 bg-stone-50 rounded-2xl border border-stone-100">
              <h3 className="font-bold mb-4 flex items-center gap-2 text-indigo-600">
                <RefreshCw size={18} />
                Pabbly Integration
              </h3>
              <p className="text-sm text-stone-500 mb-4">Automate your business by connecting with Pabbly Connect.</p>
              <button 
                onClick={() => setActiveTab('pabbly')}
                className="px-4 py-2 bg-white border border-stone-200 rounded-xl text-sm font-bold hover:border-stone-300"
              >
                Setup Automation
              </button>
            </div>
            <div className="p-6 bg-stone-50 rounded-2xl border border-stone-100">
              <h3 className="font-bold mb-4 flex items-center gap-2 text-teal-600">
                <Folder size={18} />
                Google Drive Archive Backup
              </h3>
              <p className="text-sm text-stone-500 mb-4">Store copies of all applicant files and signed contracts inside your own Google Drive folder.</p>
              <button 
                onClick={() => setActiveTab('drive_backup')}
                className="px-4 py-2 bg-white border border-stone-200 rounded-xl text-sm font-bold hover:border-stone-300"
              >
                Configure Backup
              </button>
            </div>
            <div className="p-6 bg-amber-50 rounded-2xl border border-amber-200/80">
              <h3 className="font-bold mb-4 flex items-center gap-2 text-amber-700">
                <Server size={18} />
                The Crave ERP Integration Bridge
              </h3>
              <p className="text-sm text-amber-800/80 mb-4">Copy API Key & Secret to connect The Crave ERP and dispatch driver payout invoices for bulk settlement.</p>
              <button 
                onClick={() => setActiveTab('erp_bridge')}
                className="px-4 py-2 bg-amber-500 text-stone-950 font-bold rounded-xl text-sm hover:bg-amber-600 transition-colors shadow-sm"
              >
                Open ERP API Bridge
              </button>
            </div>
            <div className="p-6 bg-cyan-50 rounded-2xl border border-cyan-200/80">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h3 className="font-bold mb-2 flex items-center gap-2 text-cyan-900">
                    <Bike size={18} className="text-cyan-700" />
                    Transport Rental Service
                  </h3>
                  <p className="text-sm text-cyan-900/75 mb-4">
                    Add bicycle or scooter rental contractors with Paystack subaccounts, link payment gateways to restaurants, and monitor monthly payments (default R200/mo).
                  </p>
                </div>
                <span className="px-2.5 py-1 rounded-full bg-cyan-600 text-white text-[10px] font-black uppercase shrink-0">
                  {transportContractors.length} Contractor{transportContractors.length === 1 ? '' : 's'}
                </span>
              </div>
              <button 
                onClick={() => setActiveTab('transport_rentals')}
                className="px-4 py-2 bg-cyan-700 hover:bg-cyan-800 text-white font-bold rounded-xl text-sm transition-colors shadow-sm cursor-pointer"
              >
                Manage Transport Rentals
              </button>
            </div>
            {isOwner && (
              <div className="p-6 bg-amber-50 rounded-2xl border border-amber-200">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div>
                    <h3 className="font-bold flex items-center gap-2 text-amber-900">
                      <Gift size={18} className="text-amber-600" />
                      Zero-Discount &amp; Background Batching Policy
                    </h3>
                    <p className="text-sm text-amber-900/75 mt-1">
                      All customer delivery perks, tier discounts, and batch fee discounts are permanently OFF. The 5-minute batching window runs silently in the background (hidden from customers); batched drivers receive a R20.00 base cap per order while the R5.00 base difference + 5% logistics cut go to the platform.
                    </p>
                  </div>
                  <span className="px-4 py-2 rounded-xl text-xs font-black uppercase tracking-wider bg-amber-500 text-stone-950 border border-amber-600 shrink-0">
                    No Discounts Active
                  </span>
                </div>
              </div>
            )}
            {isOwner && (
              <div className="p-6 bg-red-50 rounded-2xl border border-red-100">
                <h3 className="font-bold mb-4 flex items-center gap-2 text-red-700">
                  <Trash2 size={18} />
                  System Maintenance
                </h3>
                <p className="text-sm text-red-600/80 mb-4 font-medium italic">Warning: This section contains destructive actions. Use with extreme caution.</p>
                <div className="space-y-4">
                  <div className="flex items-center justify-between gap-4 p-4 bg-white rounded-xl border border-amber-200 shadow-sm">
                    <div>
                      <div className="font-bold text-sm text-stone-900 flex items-center gap-1.5">
                        <Sparkles size={16} className="text-amber-500" />
                        Database Image Optimizer
                      </div>
                      <div className="text-[11px] text-stone-600 font-medium mt-0.5">
                        Compress all existing food photos, logos, banners, and documents in Firestore into lightweight WebP format (~50KB) for lightning fast page loads.
                      </div>
                      {compressionStatusMsg && (
                        <div className="mt-2 text-xs font-semibold text-amber-800 bg-amber-50 p-2 rounded-lg border border-amber-200">
                          {compressionStatusMsg}
                        </div>
                      )}
                    </div>
                    <button 
                      onClick={handleCompressAllDbImages}
                      disabled={isCompressingDbImages}
                      className="px-4 py-2.5 bg-amber-500 text-stone-950 rounded-lg text-xs font-bold hover:bg-amber-400 disabled:opacity-50 transition-colors shadow-sm flex items-center gap-2 whitespace-nowrap"
                    >
                      {isCompressingDbImages ? (
                        <>
                          <Loader2 size={14} className="animate-spin" />
                          Compressing...
                        </>
                      ) : (
                        <>
                          <Sparkles size={14} />
                          Compress All Images
                        </>
                      )}
                    </button>
                  </div>

                  <div className="flex items-center justify-between gap-4 p-4 bg-white rounded-xl border border-red-100">
                    <div>
                      <div className="font-bold text-sm text-red-700">Master Data Purge</div>
                      <div className="text-[10px] text-gray-500 font-medium">Delete all order history and reset all financial summaries.</div>
                    </div>
                    <button 
                      onClick={handleMasterPurge}
                      disabled={isResettingStats}
                      className="px-4 py-2 bg-red-600 text-white rounded-lg text-xs font-bold hover:bg-red-700 disabled:opacity-50 transition-colors shadow-sm"
                    >
                      {isResettingStats ? 'Purging...' : 'Purge All Data'}
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {activeTab === 'cuisines' && (
        <div className="space-y-6 text-left">
          <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
            <div>
              <button 
                onClick={() => setActiveTab('settings')}
                className="text-xs text-primary font-bold hover:underline mb-2 block"
              >
                ← Back to Settings
              </button>
              <h2 className="text-2xl font-bold">Cuisine Filtering Options</h2>
              <p className="text-white/40 text-xs font-bold uppercase tracking-wider mt-1">Add, remove, or modify the cuisine category filter buttons on the marketplace.</p>
            </div>
            <button 
              onClick={() => {
                setCuisineForm({ name: '', emoji: '', keywordsText: '' });
                setEditingCuisine(null);
                setIsAddingCuisine(true);
              }}
              className="btn-primary flex items-center gap-2 self-start sm:self-auto"
            >
              <Plus size={18} />
              Add Custom Cuisine
            </button>
          </div>

          {/* Form to Create/Edit Cuisine */}
          {(isAddingCuisine || editingCuisine) && (
            <div className="bg-white text-stone-950 rounded-3xl p-6 border border-stone-200 shadow-md">
              <h3 className="text-base font-black uppercase tracking-wider text-stone-900 mb-4 flex items-center gap-2">
                <Utensils size={18} className="text-primary" />
                {editingCuisine ? 'Edit Cuisine Category' : 'Create New Cuisine Category'}
              </h3>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-5">
                <div>
                  <label className="block text-[10px] font-black text-stone-500 uppercase tracking-widest mb-1">Cuisine Name</label>
                  <input 
                    type="text"
                    value={cuisineForm.name}
                    onChange={(e) => setCuisineForm({ ...cuisineForm, name: e.target.value })}
                    placeholder="e.g. Sushi & Seafood"
                    className="w-full px-4 py-3 rounded-xl border border-stone-200 text-stone-900 bg-stone-50 text-xs font-medium focus:outline-none focus:border-primary/50 focus:ring-1 focus:ring-primary/25 transition-all"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-black text-stone-500 uppercase tracking-widest mb-1">Cuisine Emoji Accent</label>
                  <input 
                    type="text"
                    value={cuisineForm.emoji}
                    onChange={(e) => setCuisineForm({ ...cuisineForm, emoji: e.target.value })}
                    placeholder="e.g. 🍣"
                    className="w-full px-4 py-3 rounded-xl border border-stone-200 text-stone-900 bg-stone-50 text-center text-lg focus:outline-none focus:border-primary/50 focus:ring-1 focus:ring-primary/25 transition-all"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-black text-stone-500 uppercase tracking-widest mb-1">Keywords (Comma separated)</label>
                  <input 
                    type="text"
                    value={cuisineForm.keywordsText}
                    onChange={(e) => setCuisineForm({ ...cuisineForm, keywordsText: e.target.value })}
                    placeholder="e.g. sushi, salmon, prawn, roll, tempura"
                    className="w-full px-4 py-3 rounded-xl border border-stone-200 text-stone-900 bg-stone-50 text-xs font-medium focus:outline-none focus:border-primary/50 focus:ring-1 focus:ring-primary/25 transition-all"
                  />
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button 
                  onClick={async () => {
                    if (!cuisineForm.name.trim()) {
                      appToast('Cuisine name is required.');
                      return;
                    }
                    const generatedId = editingCuisine?.id || cuisineForm.name.toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || `cus-${Date.now()}`;
                    const keywords = cuisineForm.keywordsText ? cuisineForm.keywordsText.split(',')
                      .map(k => k.trim())
                      .filter(Boolean) : [];

                    const list = businessSettings?.cuisines || DEFAULT_CUISINES;
                    const updatedCuisines = [...list];
                    const newCuisine: CuisineOption = {
                      id: generatedId,
                      name: cuisineForm.name.trim(),
                      emoji: cuisineForm.emoji.trim() || '🍽️',
                      keywords: keywords.length > 0 ? keywords : [cuisineForm.name.toLowerCase().trim()]
                    };

                    if (editingCuisine) {
                      const idx = updatedCuisines.findIndex(c => c.id === editingCuisine.id);
                      if (idx > -1) {
                        updatedCuisines[idx] = newCuisine;
                      }
                    } else {
                      if (updatedCuisines.some(c => c.id === generatedId)) {
                        appToast('A cuisine with this name or ID already exists.');
                        return;
                      }
                      updatedCuisines.push(newCuisine);
                    }

                    setIsSavingCuisine(true);
                    try {
                      await setDoc(doc(db, 'settings', 'business'), {
                        ...buildSanitizedBusinessPayload(businessSettings || {}),
                        cuisines: updatedCuisines,
                        updatedAt: new Date().toISOString()
                      }, { merge: true });
                      appToast('Cuisine category saved successfully.');
                      setIsAddingCuisine(false);
                      setEditingCuisine(null);
                    } catch (error) {
                      console.error('Error saving cuisine:', error);
                      appToast('Could not save cuisine. Please try again.');
                    } finally {
                      setIsSavingCuisine(false);
                    }
                  }}
                  disabled={isSavingCuisine}
                  className="px-5 py-2.5 bg-primary text-white hover:bg-opacity-90 font-bold rounded-xl text-xs flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
                >
                  {isSavingCuisine ? (
                    <Loader2 size={13} className="animate-spin" />
                  ) : (
                    <Save size={13} />
                  )}
                  Save Cuisine Options
                </button>
                <button 
                  onClick={() => {
                    setIsAddingCuisine(false);
                    setEditingCuisine(null);
                  }}
                  className="px-5 py-2.5 bg-stone-100 hover:bg-stone-200 text-stone-600 font-bold rounded-xl text-xs transition-colors cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            </div>
          )}

          {/* List current cuisines */}
          <div className="grid grid-cols-1 gap-3">
            {(businessSettings?.cuisines || DEFAULT_CUISINES).map((cuisine, cIdx) => (
              <div key={cuisine.id || `cuisine-${cIdx}`} className="bg-white text-stone-900 px-6 py-4 rounded-3xl border border-stone-200 flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-sm text-left">
                <div className="flex items-center gap-4">
                  <div className="w-12 h-12 bg-primary/10 rounded-2xl flex items-center justify-center text-primary font-bold text-2xl shrink-0">
                    {cuisine.emoji}
                  </div>
                  <div>
                    <h3 className="font-extrabold text-stone-900 text-base">{cuisine.name}</h3>
                    <div className="flex flex-wrap gap-1 mt-1">
                      {cuisine.keywords && cuisine.keywords.length > 0 ? (
                        cuisine.keywords.map((keyword, i) => (
                          <span key={`${cuisine.id || cIdx}-kw-${i}-${keyword}`} className="bg-stone-100 text-stone-600 text-[10px] font-bold px-2.5 py-0.5 rounded-full">
                            {keyword}
                          </span>
                        ))
                      ) : (
                        <span className="text-stone-400 text-xs italic">Matches cuisine name</span>
                      )}
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-2 justify-end">
                  <button 
                    onClick={() => {
                      setEditingCuisine(cuisine);
                      setCuisineForm({
                        name: cuisine.name,
                        emoji: cuisine.emoji,
                        keywordsText: (cuisine.keywords || []).join(', ')
                      });
                      setIsAddingCuisine(false);
                    }}
                    className="p-2.5 hover:bg-stone-100 rounded-xl text-stone-500 hover:text-primary transition-colors flex items-center gap-1.5 text-xs font-bold border border-stone-200 bg-white cursor-pointer"
                  >
                    <Edit2 size={13} /> Edit
                  </button>
                  {cuisineIdToDelete === cuisine.id ? (
                    <div className="flex items-center gap-1.5">
                      <button 
                        disabled={isSavingCuisine}
                        onClick={async () => {
                          setIsSavingCuisine(true);
                          const updatedCuisines = (businessSettings?.cuisines || DEFAULT_CUISINES)
                            .filter(c => c.id !== cuisine.id);

                          try {
                            const dataToSave: any = {
                              cuisines: updatedCuisines,
                              updatedAt: new Date().toISOString()
                            };
                            if (businessSettings) {
                              Object.keys(businessSettings).forEach((key) => {
                                if (businessSettings[key] !== undefined) {
                                  dataToSave[key] = businessSettings[key];
                                }
                              });
                            }
                            await setDoc(doc(db, 'settings', 'business'), buildSanitizedBusinessPayload(dataToSave), { merge: true });
                            setCuisineIdToDelete(null);
                          } catch (error) {
                            console.error('Error removing cuisine:', error);
                            appToast('Could not remove cuisine category.');
                          } finally {
                            setIsSavingCuisine(false);
                          }
                        }}
                        className="p-2 py-1.5 bg-red-600 hover:bg-red-700 text-white rounded-xl text-xs font-black transition-all flex items-center gap-1 cursor-pointer disabled:opacity-50"
                      >
                        <Trash2 size={12} /> Confirm Delete
                      </button>
                      <button 
                        onClick={() => setCuisineIdToDelete(null)}
                        className="p-2 py-1.5 bg-stone-100 hover:bg-stone-200 text-stone-600 rounded-xl text-xs font-bold transition-all cursor-pointer"
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <button 
                      onClick={() => setCuisineIdToDelete(cuisine.id)}
                      className="p-2.5 hover:bg-red-50 rounded-xl text-stone-500 hover:text-red-600 transition-colors flex items-center gap-1.5 text-xs font-bold border border-stone-200 bg-white cursor-pointer"
                    >
                      <Trash2 size={13} /> Delete
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>

          {/* Guidelines info card */}
          <div className="bg-white/5 border border-white/10 rounded-3xl p-6 mt-4">
            <h4 className="font-extrabold text-sm mb-2 text-white flex items-center gap-2 justify-start">
              <HelpCircle size={16} className="text-primary" />
              How do Cuisine categories work?
            </h4>
            <p className="text-xs text-white/50 leading-relaxed mb-4 text-left">
              These filters assist users on the main page. When they click a filter, the system scans the product names, descriptions, categories and kitchen categories based on your comma-separated keywords setup.
            </p>
            {isResetConfirming ? (
              <div className="flex flex-col sm:flex-row sm:items-center gap-3">
                <span className="text-xs text-red-400 font-bold">Are you absolutely sure? This will wipe out all custom cuisines.</span>
                <div className="flex gap-2">
                  <button 
                    onClick={async () => {
                      try {
                        const dataToSave: any = {
                          cuisines: DEFAULT_CUISINES,
                          updatedAt: new Date().toISOString()
                        };
                        if (businessSettings) {
                          Object.keys(businessSettings).forEach((key) => {
                            if (businessSettings[key] !== undefined) {
                              dataToSave[key] = businessSettings[key];
                            }
                          });
                        }
                        await setDoc(doc(db, 'settings', 'business'), buildSanitizedBusinessPayload(dataToSave), { merge: true });
                        setIsResetConfirming(false);
                      } catch (error) {
                        console.error('Error resetting cuisines:', error);
                        appToast('Could not reset cuisines list.');
                      }
                    }}
                    className="px-4 py-2 bg-red-600 hover:bg-red-700 text-white rounded-xl text-xs font-black transition-colors cursor-pointer"
                  >
                    Yes, Reset standard
                  </button>
                  <button 
                    onClick={() => setIsResetConfirming(false)}
                    className="px-4 py-2 bg-white/10 hover:bg-white/15 text-white rounded-xl text-xs font-semibold transition-colors cursor-pointer"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            ) : (
              <button 
                onClick={() => setIsResetConfirming(true)}
                className="px-4 py-2 bg-white/10 hover:bg-white/15 text-white rounded-xl text-xs font-black border border-white/10 transition-colors cursor-pointer"
              >
                Reset to default standard
              </button>
            )}
          </div>
        </div>
      )}

      {activeTab === 'transport_rentals' && isAdminSenior && (() => {
        const currentMonthKey = `${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, '0')}`;
        const currentMonthLabel = new Date().toLocaleDateString('en-ZA', { month: 'long', year: 'numeric' });
        return (
          <div className="space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <button
                  onClick={() => setActiveTab('settings')}
                  className="text-sm text-primary font-bold hover:underline mb-2 block cursor-pointer"
                >
                  ← Back to Settings
                </button>
                <h2 className="text-2xl font-bold flex items-center gap-2">
                  <Bike size={24} className="text-cyan-700" />
                  Transport Rental Service
                </h2>
                <p className="text-xs text-stone-500 mt-1">
                  Register bicycle or scooter rental contractors, configure their Paystack Subaccount numbers, assign them to restaurants in Restaurants Management, and grant contractor portal access via Team Management.
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setEditingContractor(null);
                  setContractorForm({
                    name: '',
                    contactName: '',
                    email: '',
                    phone: '',
                    transportType: 'bicycle',
                    paystackSubaccountCode: '',
                    monthlyRateBicycle: '200',
                    monthlyRateScooter: '200',
                    isActive: true
                  });
                  setIsAddingContractor(true);
                  setContractorFeedback(null);
                }}
                className="btn-primary flex items-center gap-2 shrink-0 cursor-pointer"
              >
                <Plus size={18} />
                Add Rental Contractor
              </button>
            </div>

            {contractorFeedback && (
              <div className={cn(
                "p-4 rounded-2xl border text-xs font-bold flex items-center justify-between",
                contractorFeedback.type === 'success'
                  ? "bg-emerald-50 border-emerald-200 text-emerald-800"
                  : "bg-red-50 border-red-200 text-red-700"
              )}>
                <span>{contractorFeedback.text}</span>
                <button type="button" onClick={() => setContractorFeedback(null)} className="text-stone-400 hover:text-stone-700 cursor-pointer">✕</button>
              </div>
            )}

            {(isAddingContractor || editingContractor) && (
              <form onSubmit={handleSaveContractor} className="card border-2 border-cyan-500/30 bg-cyan-50/40 p-6 rounded-3xl space-y-5">
                <div className="flex items-center justify-between">
                  <h3 className="text-lg font-black text-stone-900 flex items-center gap-2">
                    <Bike size={18} className="text-cyan-700" />
                    {editingContractor ? `Edit Contractor: ${editingContractor.name}` : 'Register Bicycle / Scooter Rental Contractor'}
                  </h3>
                  <button
                    type="button"
                    onClick={() => {
                      setIsAddingContractor(false);
                      setEditingContractor(null);
                    }}
                    className="p-1.5 rounded-lg text-stone-400 hover:text-stone-700 hover:bg-white cursor-pointer"
                  >
                    <X size={18} />
                  </button>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                  <div>
                    <label className="block text-[10px] font-bold text-text-dim uppercase mb-1">Contractor / Fleet Name *</label>
                    <input
                      type="text"
                      value={contractorForm.name}
                      onChange={e => setContractorForm({ ...contractorForm, name: e.target.value })}
                      placeholder="e.g. SwiftCycles Rentals"
                      className="w-full px-3 py-2 rounded-lg border border-border-custom bg-white text-xs font-bold outline-none focus:ring-2 focus:ring-cyan-500/20"
                      required
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold text-text-dim uppercase mb-1">Transport Type *</label>
                    <select
                      value={contractorForm.transportType}
                      onChange={e => setContractorForm({ ...contractorForm, transportType: e.target.value as 'bicycle' | 'scooter' | 'both' })}
                      className="w-full px-3 py-2 rounded-lg border border-border-custom bg-white text-xs font-bold outline-none focus:ring-2 focus:ring-cyan-500/20"
                    >
                      <option value="bicycle">🚲 Bicycles Only</option>
                      <option value="scooter">🛵 Scooters Only</option>
                      <option value="both">🚲 &amp; 🛵 Bicycles &amp; Scooters</option>
                    </select>
                  </div>
                  <div className="md:col-span-2 lg:col-span-2">
                    <PaystackSubaccountField
                      label="Paystack Subaccount Code"
                      value={contractorForm.paystackSubaccountCode}
                      meta={{
                        paystackSubaccountVerified: contractorForm.paystackSubaccountVerified,
                        paystackSubaccountActive: contractorForm.paystackSubaccountActive,
                        paystackSubaccountSettlementBank: contractorForm.paystackSubaccountSettlementBank,
                        paystackSubaccountAccountNumberMask: contractorForm.paystackSubaccountAccountNumberMask,
                        paystackSubaccountAccountName: contractorForm.paystackSubaccountAccountName,
                        paystackSubaccountCheckedAt: contractorForm.paystackSubaccountCheckedAt
                      }}
                      defaultBusinessName={contractorForm.name}
                      defaultEmail={contractorForm.email}
                      defaultPhone={contractorForm.phone}
                      defaultPercentageCharge={0}
                      entityType="contractor"
                      entityId={editingContractor?.id}
                      defaultGatewayMode={businessSettings?.paymentMode === 'test' ? 'test' : 'live'}
                      required
                      onChangeMeta={(meta) => setContractorForm(prev => ({ ...prev, ...meta }))}
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold text-text-dim uppercase mb-1">Bicycle Monthly Fee (Default R200)</label>
                    <input
                      type="number"
                      min="0"
                      step="1"
                      value={contractorForm.monthlyRateBicycle}
                      onChange={e => setContractorForm({ ...contractorForm, monthlyRateBicycle: e.target.value })}
                      className="w-full px-3 py-2 rounded-lg border border-border-custom bg-white text-xs font-mono font-bold outline-none focus:ring-2 focus:ring-cyan-500/20"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold text-text-dim uppercase mb-1">Scooter Monthly Fee (Default R200)</label>
                    <input
                      type="number"
                      min="0"
                      step="1"
                      value={contractorForm.monthlyRateScooter}
                      onChange={e => setContractorForm({ ...contractorForm, monthlyRateScooter: e.target.value })}
                      className="w-full px-3 py-2 rounded-lg border border-border-custom bg-white text-xs font-mono font-bold outline-none focus:ring-2 focus:ring-cyan-500/20"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold text-text-dim uppercase mb-1">Portal Email (Optional)</label>
                    <input
                      type="email"
                      value={contractorForm.email}
                      onChange={e => setContractorForm({ ...contractorForm, email: e.target.value })}
                      placeholder="contractor@gmail.com"
                      className="w-full px-3 py-2 rounded-lg border border-border-custom bg-white text-xs font-bold outline-none focus:ring-2 focus:ring-cyan-500/20"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold text-text-dim uppercase mb-1">Contact Name</label>
                    <input
                      type="text"
                      value={contractorForm.contactName}
                      onChange={e => setContractorForm({ ...contractorForm, contactName: e.target.value })}
                      placeholder="Owner / Manager Name"
                      className="w-full px-3 py-2 rounded-lg border border-border-custom bg-white text-xs font-bold outline-none focus:ring-2 focus:ring-cyan-500/20"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold text-text-dim uppercase mb-1">Phone Number</label>
                    <input
                      type="text"
                      value={contractorForm.phone}
                      onChange={e => setContractorForm({ ...contractorForm, phone: e.target.value })}
                      placeholder="082 000 0000"
                      className="w-full px-3 py-2 rounded-lg border border-border-custom bg-white text-xs font-bold outline-none focus:ring-2 focus:ring-cyan-500/20"
                    />
                  </div>
                  <div className="flex items-end pb-1">
                    <label className="flex items-center gap-2 cursor-pointer text-xs font-bold text-stone-700">
                      <input
                        type="checkbox"
                        checked={contractorForm.isActive}
                        onChange={e => setContractorForm({ ...contractorForm, isActive: e.target.checked })}
                        className="accent-cyan-700"
                      />
                      Active for Restaurant Assignment
                    </label>
                  </div>
                </div>

                <div className="flex justify-end gap-3 pt-2 border-t border-cyan-200/70">
                  <button
                    type="button"
                    onClick={() => {
                      setIsAddingContractor(false);
                      setEditingContractor(null);
                    }}
                    className="px-4 py-2 text-xs font-bold text-stone-500 hover:text-stone-800 cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={isSavingContractor}
                    className="px-6 py-2.5 bg-cyan-700 hover:bg-cyan-800 text-white rounded-xl text-xs font-black uppercase tracking-wider flex items-center gap-2 shadow-sm cursor-pointer disabled:opacity-50"
                  >
                    {isSavingContractor ? <Loader2 size={15} className="animate-spin" /> : <Save size={15} />}
                    {editingContractor ? 'Save Contractor Changes' : 'Save Rental Contractor'}
                  </button>
                </div>
              </form>
            )}

            {transportContractors.length === 0 ? (
              <div className="bg-white rounded-3xl border border-dashed border-stone-200 p-12 text-center space-y-3">
                <Bike size={38} className="mx-auto text-stone-300" />
                <h3 className="text-base font-bold text-stone-800">No Transport Rental Contractors Yet</h3>
                <p className="text-xs text-stone-500 max-w-md mx-auto">
                  Add your first bicycle or scooter rental contractor above with their Paystack Subaccount code so restaurants can rent transport and pay them once per month.
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-4">
                {transportContractors.map((contractor) => {
                  const assignedRests = restaurants.filter(r => r.transportContractorId === contractor.id);
                  const monthPayments = transportRentalPayments.filter(
                    p => p.contractorId === contractor.id && p.billingMonth === currentMonthKey && p.status === 'paid'
                  );
                  const paidRestIds = new Set(monthPayments.map(p => p.restaurantId));
                  const paidCount = assignedRests.filter(r => paidRestIds.has(r.id)).length;
                  const unpaidCount = Math.max(0, assignedRests.length - paidCount);
                  const linkedPortalAuth = authorizedUsers.find(
                    au => au.role === 'rental_contractor' && au.contractorId === contractor.id
                  );

                  return (
                    <div key={contractor.id} className="card bg-white border border-stone-200 p-6 rounded-3xl flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                      <div className="space-y-2 min-w-0">
                        <div className="flex items-center gap-2.5 flex-wrap">
                          <h3 className="text-lg font-extrabold text-stone-900">{contractor.name}</h3>
                          <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider bg-cyan-100 text-cyan-800 border border-cyan-200">
                            {contractor.transportType === 'both'
                              ? '🚲 & 🛵 Bicycle + Scooter'
                              : contractor.transportType === 'scooter'
                              ? '🛵 Scooter Fleet'
                              : '🚲 Bicycle Fleet'}
                          </span>
                          <span className={cn(
                            "px-2 py-0.5 rounded-full text-[10px] font-black uppercase",
                            contractor.isActive ? "bg-emerald-100 text-emerald-700" : "bg-stone-100 text-stone-500"
                          )}>
                            {contractor.isActive ? 'Active' : 'Inactive'}
                          </span>
                        </div>

                        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-stone-600">
                          <span className="font-mono flex items-center gap-2 flex-wrap">
                            <span>Subaccount: <strong className="text-stone-900">{contractor.paystackSubaccountCode}</strong></span>
                            <PaystackSubaccountStatusBadge
                              code={contractor.paystackSubaccountCode}
                              isVerified={contractor.paystackSubaccountVerified}
                              active={contractor.paystackSubaccountActive}
                              settlementBank={contractor.paystackSubaccountSettlementBank}
                              accountNumberMask={contractor.paystackSubaccountAccountNumberMask}
                              compact
                            />
                            <button
                              type="button"
                              disabled={verifyingSubaccountKey === `contractor_${contractor.id}`}
                              onClick={() => handleVerifySubaccountStatus(contractor.paystackSubaccountCode, 'contractor', contractor.id)}
                              className="px-2 py-0.5 rounded border border-stone-200 bg-stone-50 hover:bg-stone-100 text-[10px] font-bold text-stone-700 inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                            >
                              {verifyingSubaccountKey === `contractor_${contractor.id}` ? <Loader2 size={10} className="animate-spin" /> : <RefreshCw size={10} />}
                              Check Paystack
                            </button>
                          </span>
                          <span>
                            Monthly Price:{' '}
                            <strong className="text-cyan-800 font-mono">
                              {contractor.transportType === 'bicycle' && `R${contractor.monthlyRateBicycle ?? 200}/mo`}
                              {contractor.transportType === 'scooter' && `R${contractor.monthlyRateScooter ?? 200}/mo`}
                              {contractor.transportType === 'both' &&
                                `🚲 R${contractor.monthlyRateBicycle ?? 200} · 🛵 R${contractor.monthlyRateScooter ?? 200}/mo`}
                            </strong>
                          </span>
                          <span>Billing: <strong className="text-amber-700">Once / Month</strong></span>
                        </div>

                        <div className="flex flex-wrap items-center gap-3 text-[11px] pt-1">
                          <span className="px-2.5 py-1 rounded-lg bg-stone-100 text-stone-700 font-bold">
                            Assigned Restaurants: {assignedRests.length}
                          </span>
                          <span className="px-2.5 py-1 rounded-lg bg-emerald-50 text-emerald-700 border border-emerald-200 font-bold">
                            Paid ({currentMonthLabel}): {paidCount}
                          </span>
                          <span className="px-2.5 py-1 rounded-lg bg-red-50 text-red-700 border border-red-200 font-bold">
                            Not Paid ({currentMonthLabel}): {unpaidCount}
                          </span>
                          {linkedPortalAuth ? (
                            <span className="px-2.5 py-1 rounded-lg bg-primary/10 text-primary font-bold flex items-center gap-1">
                              <Key size={11} /> Portal: {linkedPortalAuth.email} (Code: <span className="font-mono">{linkedPortalAuth.accessCode}</span>)
                            </span>
                          ) : (
                            <span className="text-amber-700 font-semibold">
                              No portal email assigned yet
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            setPrefillContractorIdForTeam(contractor.id);
                            setIsAddingTeamMember(true);
                            setActiveTab('team');
                          }}
                          className="px-3.5 py-2 rounded-xl bg-stone-900 hover:bg-stone-800 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                        >
                          <Key size={13} />
                          Assign Portal Email
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingContractor(contractor);
                            setIsAddingContractor(false);
                            setContractorForm({
                              name: contractor.name || '',
                              contactName: contractor.contactName || '',
                              email: contractor.email || '',
                              phone: contractor.phone || '',
                              transportType: contractor.transportType || 'bicycle',
                              paystackSubaccountCode: contractor.paystackSubaccountCode || '',
                              paystackSubaccountVerified: contractor.paystackSubaccountVerified,
                              paystackSubaccountActive: contractor.paystackSubaccountActive,
                              paystackSubaccountSettlementBank: contractor.paystackSubaccountSettlementBank,
                              paystackSubaccountAccountNumberMask: contractor.paystackSubaccountAccountNumberMask,
                              paystackSubaccountAccountName: contractor.paystackSubaccountAccountName,
                              paystackSubaccountCheckedAt: contractor.paystackSubaccountCheckedAt,
                              monthlyRateBicycle: String(contractor.monthlyRateBicycle ?? 200),
                              monthlyRateScooter: String(contractor.monthlyRateScooter ?? 200),
                              isActive: contractor.isActive ?? true
                            });
                            setContractorFeedback(null);
                          }}
                          className="p-2 hover:bg-stone-100 rounded-xl text-stone-500 hover:text-primary transition-colors cursor-pointer"
                          title="Edit Contractor"
                        >
                          <Edit2 size={16} />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteContractor(contractor)}
                          className="p-2 hover:bg-red-50 rounded-xl text-stone-400 hover:text-red-600 transition-colors cursor-pointer"
                          title="Remove Contractor"
                        >
                          <Trash2 size={16} />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        );
      })()}

      {activeTab === 'restaurants' && (
        <div className="space-y-6">
          <div className="flex justify-between items-center">
            <div>
              <button 
                onClick={() => setActiveTab('settings')}
                className="text-sm text-primary font-bold hover:underline mb-2 block"
              >
                ← Back to Settings
              </button>
              <h2 className="text-2xl font-bold">Restaurants</h2>
            </div>
            <div className="flex flex-wrap gap-2">
              <button 
                onClick={() => {
                  setIsAddingFranchise(false);
                  setIsAddingInformalSpot(false);
                  setIsAddingRestaurant(true);
                }}
                className="btn-primary flex items-center gap-2 cursor-pointer"
              >
                <Plus size={18} />
                Add Restaurant
              </button>
              <button 
                onClick={() => {
                  setIsAddingRestaurant(false);
                  setIsAddingFranchise(false);
                  setIsAddingInformalSpot(true);
                }}
                className="px-4 py-2 rounded-lg font-bold bg-amber-500 hover:bg-amber-600 text-stone-950 flex items-center gap-2 transition-all cursor-pointer border-0 shadow-sm"
              >
                <Plus size={18} />
                Add Informal Restaurant
              </button>
              <button 
                onClick={() => {
                  setIsAddingRestaurant(false);
                  setIsAddingInformalSpot(false);
                  setIsAddingFranchise(true);
                }}
                className="px-4 py-2 rounded-lg font-semibold bg-[#f58220] hover:opacity-90 text-white flex items-center gap-2 transition-all cursor-pointer border-0"
              >
                <Plus size={18} />
                Add franchise
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4">
            {(isAddingRestaurant || isAddingFranchise || isAddingInformalSpot) && (
              <RestaurantEditor 
                onSave={handleSaveRestaurant} 
                onCancel={() => {
                  setIsAddingRestaurant(false);
                  setIsAddingFranchise(false);
                  setIsAddingInformalSpot(false);
                }} 
                defaultFranchise={isAddingFranchise}
                defaultInformalSpot={isAddingInformalSpot}
                transportContractors={transportContractors}
                defaultGatewayMode={businessSettings?.paymentMode === 'test' ? 'test' : 'live'}
              />
            )}

            {/* MODAL FOR SUCCESSFUL ACCESS CODE */}
            {successAccessCode && (
              <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4 z-50 animate-in fade-in duration-300">
                <div className="bg-white rounded-3xl p-6 max-w-md w-full border border-stone-200 shadow-2xl space-y-4">
                  <div className="w-12 h-12 bg-green-100 rounded-full flex items-center justify-center text-green-600 mx-auto">
                    <ShieldCheck size={24} />
                  </div>
                  <div className="text-center space-y-1">
                    <h3 className="font-extrabold text-lg text-text-main">Restaurant Saved & Assigned!</h3>
                    <p className="text-xs text-text-dim">The restaurant has been successfully saved under the franchise and assigned to the partner email account.</p>
                  </div>
                  <div className="bg-stone-50 p-4 rounded-2xl border border-stone-100 space-y-3">
                    <div>
                      <span className="block text-[9px] font-bold text-stone-400 uppercase">Assigned Partner Email</span>
                      <span className="text-xs font-bold text-text-main font-mono">{successAccessCode.email}</span>
                    </div>
                    <div>
                      <span className="block text-[9px] font-bold text-stone-400 uppercase">Access Code</span>
                      <span className="text-xl font-black text-[#f58220] tracking-widest font-mono">{successAccessCode.code}</span>
                    </div>
                  </div>
                  <div className="flex gap-2">
                    <button
                      onClick={() => {
                        navigator.clipboard.writeText(successAccessCode.code);
                        appToast('Access Code copied to clipboard!');
                      }}
                      className="flex-1 py-2.5 rounded-xl border border-stone-200 hover:bg-stone-50 font-bold text-xs transition-colors"
                    >
                      Copy Code
                    </button>
                    <button
                      onClick={() => setSuccessAccessCode(null)}
                      className="flex-1 py-2.5 rounded-xl bg-primary text-white font-bold text-xs transition-opacity hover:opacity-95"
                    >
                      Done
                    </button>
                  </div>
                </div>
              </div>
            )}

            <div className="space-y-8">
              {/* INLINE EDITORS FOR OUTLETS */}
              {(addingOutletForFranchiseId || editingOutlet) && (
                <FranchiseOutletEditor
                  parentFranchise={restaurants.find(r => r.id === addingOutletForFranchiseId || r.id === editingOutlet?.franchiseId)!}
                  initialData={editingOutlet || undefined}
                  isOwner={isOwner}
                  authorizedUsers={authorizedUsers}
                  transportContractors={transportContractors}
                  onCancel={() => {
                    setAddingOutletForFranchiseId(null);
                    setEditingOutlet(null);
                  }}
                  onSave={handleSaveFranchiseOutlet}
                />
              )}

              {/* INDEPENDENT RESTAURANTS SECTION */}
              <div className="space-y-4">
                <h3 className="text-xs font-extrabold text-stone-400 uppercase tracking-widest flex items-center gap-2 border-b border-stone-250 pb-2">
                  <Store size={14} className="text-primary" />
                  Independent Restaurants ({restaurants.filter(r => !r.isFranchise && !r.franchiseId).length})
                </h3>
                
                <div className="grid grid-cols-1 gap-4">
                  {restaurants.filter(r => !r.isFranchise && !r.franchiseId).map((restaurant, rIdx) => (
                    editingRestaurant?.id === restaurant.id ? (
                      <RestaurantEditor 
                        key={restaurant.id || `rest-edit-${rIdx}`}
                        initialData={restaurant}
                        transportContractors={transportContractors}
                        defaultGatewayMode={businessSettings?.paymentMode === 'test' ? 'test' : 'live'}
                        onSave={handleSaveRestaurant}
                        onCancel={() => setEditingRestaurant(null)}
                      />
                    ) : (
                      <div key={restaurant.id || `rest-card-${rIdx}`} className="card flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
                        <div className="flex items-center gap-4">
                          {restaurant.imageUrl ? (
                            <div className="w-12 h-12 rounded-2xl overflow-hidden border border-stone-100 shadow-sm shrink-0">
                              <img 
                                src={restaurant.imageUrl} 
                                alt={restaurant.name} 
                                className="w-full h-full object-cover"
                                referrerPolicy="no-referrer"
                              />
                            </div>
                          ) : (
                            <div className="w-12 h-12 bg-primary/10 rounded-2xl flex items-center justify-center text-primary font-bold text-lg shrink-0">
                              <Store size={20} />
                            </div>
                          )}
                          <div>
                            <div className="flex items-center gap-2 flex-wrap">
                              <h3 className="font-bold text-text-main">{restaurant.name}</h3>
                              {(restaurant.isInformalSpot || restaurant.spotType === 'kota_spot') && (
                                <span className="px-2 py-0.5 bg-amber-500/20 text-amber-900 border border-amber-500/30 rounded text-[9px] font-black uppercase tracking-wider flex items-center gap-1">
                                  🥪 Kota / Informal Spot
                                </span>
                              )}
                              {!restaurant.isFranchise && !restaurant.franchiseId && !restaurant.isInformalSpot && restaurant.spotType !== 'kota_spot' && restaurant.hasInHouseDrivers && (
                                <span className="px-2 py-0.5 bg-blue-500/20 text-blue-900 border border-blue-500/30 rounded text-[9px] font-black uppercase tracking-wider flex items-center gap-1">
                                  <Bike size={10} className="text-blue-700" />
                                  {restaurant.inHouseDeliveryFeeMode === 'bicycle_vehicle'
                                    ? `In-House Logistics (🚲 R${restaurant.inHouseBicycleDeliveryFee ?? 10} ≤3km | 🚗 R${restaurant.inHouseDeliveryBaseFee ?? 15}+R${restaurant.inHouseDeliveryPerKmRate ?? 6}/km)`
                                    : restaurant.inHouseDeliveryFeeMode === 'formula'
                                      ? `In-House Logistics (R${restaurant.inHouseDeliveryBaseFee ?? 15} + R${restaurant.inHouseDeliveryPerKmRate ?? 6}/km)`
                                      : `In-House Logistics (R${(restaurant.customDeliveryFee ?? 20).toFixed(0)} fee)`}
                                </span>
                              )}
                              {restaurant.transportContractorId && (
                                <span className="px-2 py-0.5 bg-cyan-500/15 text-cyan-900 border border-cyan-500/30 rounded text-[9px] font-black uppercase tracking-wider flex items-center gap-1">
                                  <Bike size={10} className="text-cyan-700" />
                                  Rental Gateway: {restaurant.transportContractorName || transportContractors.find(c => c.id === restaurant.transportContractorId)?.name || 'Contractor'}
                                </span>
                              )}
                            </div>
                            <p className="text-xs text-text-dim line-clamp-1">{restaurant.description}</p>
                          </div>
                        </div>
                        <div className="flex items-center gap-6">
                          <div className="text-right">
                            <div className="text-[10px] font-bold text-text-dim uppercase">Category</div>
                            <div className="text-sm font-bold text-stone-600">{restaurant.category || 'N/A'}</div>
                          </div>
                          <div className="text-right">
                            <div className="text-[10px] font-bold text-text-dim uppercase">Commission</div>
                            {(() => {
                              const effectiveComm = getEffectiveCommissionPercentage(restaurant);
                              const equivVis = getEffectiveVisibilityCommission(restaurant);
                              return effectiveComm < 7 ? (
                                <div>
                                  <div className="text-sm font-black text-purple-700">{effectiveComm}%</div>
                                  <div className="text-[9px] font-bold text-purple-600 whitespace-nowrap">Owner Special • {equivVis}% Vis</div>
                                </div>
                              ) : (
                                <div>
                                  <div className="text-sm font-bold text-stone-700">{effectiveComm}%</div>
                                  <div className="text-[9px] font-bold text-amber-700 whitespace-nowrap">Equiv: {equivVis}% Vis</div>
                                </div>
                              );
                            })()}
                          </div>
                          {/* In-House Drivers Toggle for Independent Restaurants */}
                          <div className="text-right">
                            <div className="text-[10px] font-bold text-text-dim uppercase mb-0.5">In-House Drivers</div>
                            {!restaurant.isFranchise && !restaurant.franchiseId && !restaurant.isInformalSpot && restaurant.spotType !== 'kota_spot' ? (
                              <div className="flex flex-col items-end gap-1">
                                <button
                                  type="button"
                                  onClick={async (e) => {
                                    e.stopPropagation();
                                    const nextVal = !restaurant.hasInHouseDrivers;
                                    const targetComm = getEffectiveCommissionPercentage(restaurant);
                                    const updateData: any = {
                                      hasInHouseDrivers: nextVal,
                                      commissionPercentage: targetComm,
                                    };
                                    if (nextVal && restaurant.customDeliveryFee === undefined) {
                                      updateData.customDeliveryFee = 20;
                                    }
                                    try {
                                      await updateDoc(doc(db, 'restaurants', restaurant.id), updateData);
                                      setRestaurants(prev => prev.map(r => r.id === restaurant.id ? { ...r, ...updateData } : r));
                                      await recalculateRestaurantProductPrices(restaurant.id, targetComm);
                                      } catch (err: any) {
                                        appToast('Failed to update in-house drivers status: ' + err.message);
                                      }
                                    }}
                                    className={cn(
                                      "flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10px] font-black uppercase tracking-wider transition-all border cursor-pointer shadow-sm",
                                      restaurant.hasInHouseDrivers
                                        ? "bg-blue-600 text-white border-blue-700 shadow-blue-500/20 hover:bg-blue-700"
                                        : "bg-stone-100 text-stone-600 border-stone-300 hover:bg-stone-200"
                                    )}
                                    title={restaurant.hasInHouseDrivers 
                                      ? "In-house drivers active: Self-assigned drivers, custom delivery fee (5% platform fee if > R10)" 
                                      : "Click to toggle ON In-House Drivers mode for this independent restaurant"}
                                  >
                                    <Bike size={12} className={restaurant.hasInHouseDrivers ? "text-white" : "text-stone-400"} />
                                    <span>{restaurant.hasInHouseDrivers ? "ON (7%-9%)" : "OFF"}</span>
                                  </button>
                                  {restaurant.hasInHouseDrivers && (
                                    <span className="text-[9px] font-bold text-stone-500">
                                      {restaurant.inHouseDeliveryFeeMode === 'bicycle_vehicle'
                                        ? `🚲 R${restaurant.inHouseBicycleDeliveryFee ?? 10} (≤3km) • 🚗 R${restaurant.inHouseDeliveryBaseFee ?? 15}+R${restaurant.inHouseDeliveryPerKmRate ?? 6}/km`
                                        : restaurant.inHouseDeliveryFeeMode === 'formula'
                                          ? `Formula: R${restaurant.inHouseDeliveryBaseFee ?? 15} + R${restaurant.inHouseDeliveryPerKmRate ?? 6}/km`
                                          : `Fee: R${(restaurant.customDeliveryFee ?? 20).toFixed(0)}`}
                                    </span>
                                  )}
                                </div>
                              ) : (restaurant.isInformalSpot || restaurant.spotType === 'kota_spot') ? (
                                <button
                                  type="button"
                                  onClick={async (e) => {
                                    e.stopPropagation();
                                    const nextVal = !restaurant.hasInHouseDrivers;
                                    const targetComm = getEffectiveCommissionPercentage(restaurant);
                                    const updateData: any = {
                                      hasInHouseDrivers: nextVal,
                                      commissionPercentage: targetComm,
                                    };
                                    try {
                                      await updateDoc(doc(db, 'restaurants', restaurant.id), updateData);
                                      setRestaurants(prev => prev.map(r => r.id === restaurant.id ? { ...r, ...updateData } : r));
                                    } catch (err: any) {
                                      appToast('Failed to update in-house drivers status: ' + err.message);
                                    }
                                  }}
                                  className={cn(
                                    "flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-black uppercase tracking-wider transition-all border cursor-pointer shadow-sm",
                                    restaurant.hasInHouseDrivers
                                      ? "bg-amber-500 text-stone-950 border-amber-600 hover:bg-amber-600"
                                      : "bg-amber-50 text-amber-800 border-amber-300 hover:bg-amber-100"
                                  )}
                                  title={`Informal spot commission: 7%-9% (${isOwner ? 'Owner can set 5%-9%' : '5%-6.9% Owner only'})`}
                                >
                                  <Bike size={11} />
                                  <span>{restaurant.hasInHouseDrivers ? "In-House ON" : "In-House OFF"}</span>
                                </button>
                              ) : (
                                <span className="text-[10px] font-bold text-stone-500 bg-stone-100 px-2 py-0.5 rounded border border-stone-200">
                                  Couriers
                                </span>
                              )}
                            </div>
                            <div className="text-right">
                              <div className="text-[10px] font-bold text-text-dim uppercase mb-0.5">Visibility Radius</div>
                              <select
                                value={normalizeVisibilityPerimeterSelectValue(restaurant.visibilityPerimeter)}
                                onChange={async (e) => {
                                  const val = Number(e.target.value);
                                  try {
                                    await updateDoc(doc(db, 'restaurants', restaurant.id), { visibilityPerimeter: val });
                                    setRestaurants(prev => prev.map(r => r.id === restaurant.id ? { ...r, visibilityPerimeter: val } : r));
                                  } catch (err: any) {
                                    appToast('Failed to update visibility: ' + err.message);
                                  }
                                }}
                                className="text-xs font-bold text-stone-700 bg-stone-50 border border-stone-200 rounded px-1.5 py-0.5 outline-none cursor-pointer hover:border-primary focus:ring-1 focus:ring-primary"
                              >
                                {VISIBILITY_PERIMETER_OPTIONS.map((opt) => (
                                  <option key={opt.value} value={opt.value}>{opt.label}</option>
                                ))}
                              </select>
                            </div>
                            <div className="text-right">
                              <div className="text-[10px] font-bold text-text-dim uppercase mb-0.5">Batch Window</div>
                              <button
                                type="button"
                                onClick={async () => {
                                  const nextVal = !restaurant.isBatchingDisabled;
                                  try {
                                    await updateDoc(doc(db, 'restaurants', restaurant.id), { isBatchingDisabled: nextVal });
                                    setRestaurants(prev => prev.map(r => r.id === restaurant.id ? { ...r, isBatchingDisabled: nextVal } : r));
                                  } catch (err: any) {
                                    appToast('Failed to update batching status: ' + err.message);
                                  }
                                }}
                                className={cn(
                                  "text-[10px] font-black px-2 py-0.5 rounded border transition-all cursor-pointer",
                                  restaurant.isBatchingDisabled
                                    ? "bg-red-50 text-red-600 border-red-200 hover:bg-red-100"
                                    : "bg-emerald-50 text-emerald-700 border-emerald-300 hover:bg-emerald-100"
                                )}
                                title={restaurant.isBatchingDisabled ? "Background 5-min batching OFF" : "Background 5-min batching ON (hidden from customers)"}
                              >
                                {restaurant.isBatchingDisabled ? "OFF" : "ON"}
                              </button>
                            </div>
                            {restaurant.pendingTakebackAmount !== undefined && restaurant.pendingTakebackAmount > 0 && (
                              <div className="text-right bg-amber-50 px-2.5 py-1 rounded-xl border border-amber-200">
                                <div className="text-[10px] font-bold text-amber-800 uppercase">Takeback</div>
                                <div className="text-xs font-bold text-amber-900 font-mono font-bold">R{(restaurant.pendingTakebackAmount ?? 0).toFixed(2)}</div>
                              </div>
                            )}
                            {restaurant.penaltyDebt !== undefined && restaurant.penaltyDebt > 0 && (
                              <div className="text-right bg-red-50 px-2.5 py-1 rounded-xl border border-red-200 flex flex-col items-end gap-1">
                                <div className="text-[10px] font-bold text-red-800 uppercase">Penalty Debt</div>
                                <div className="text-xs font-bold text-red-900 font-mono">R{(restaurant.penaltyDebt ?? 0).toFixed(2)}</div>
                                <button
                                  onClick={async (e) => {
                                    e.stopPropagation();
                                    try {
                                      await updateDoc(doc(db, 'restaurants', restaurant.id), { penaltyDebt: 0 });
                                      setRestaurants(prev => prev.map(r => r.id === restaurant.id ? { ...r, penaltyDebt: 0 } : r));
                                      appToast('Outstanding penalty cleared!');
                                    } catch (error: any) {
                                      appToast('Failed to clear penalty: ' + error.message);
                                    }
                                  }}
                                  className="px-1.5 py-0.5 bg-red-600 hover:bg-red-700 text-white text-[8px] font-black uppercase rounded cursor-pointer transition-colors"
                                >
                                  Clear
                                </button>
                              </div>
                            )}
                            {restaurant.pendingRefundDebt !== undefined && restaurant.pendingRefundDebt > 0 && (
                              <div className="text-right bg-indigo-50 px-2.5 py-1 rounded-xl border border-indigo-200 flex flex-col items-end gap-1">
                                <div className="text-[10px] font-bold text-indigo-800 uppercase">Refund Recovery Debt</div>
                                <div className="text-xs font-bold text-indigo-900 font-mono">R{(restaurant.pendingRefundDebt ?? 0).toFixed(2)}</div>
                                <button
                                  onClick={async (e) => {
                                    e.stopPropagation();
                                    try {
                                      await updateDoc(doc(db, 'restaurants', restaurant.id), { pendingRefundDebt: 0 });
                                      setRestaurants(prev => prev.map(r => r.id === restaurant.id ? { ...r, pendingRefundDebt: 0 } : r));
                                    } catch (error: any) {
                                      appToast('Failed to clear refund recovery debt: ' + error.message);
                                    }
                                  }}
                                className="px-1.5 py-0.5 bg-indigo-600 hover:bg-indigo-700 text-white text-[8px] font-black uppercase rounded cursor-pointer transition-colors"
                              >
                                Clear
                              </button>
                            </div>
                          )}
                          <div className="text-right">
                            <div className="text-[10px] font-bold text-text-dim uppercase">Contract</div>
                            {(restaurant as any).contractAccepted ? (
                              (restaurant as any).contractDriveFileUrl ? (
                                <a 
                                  href={(restaurant as any).contractDriveFileUrl} 
                                  target="_blank" 
                                  rel="noreferrer"
                                  className="text-xs font-black text-[#005f73] hover:underline flex items-center gap-1 uppercase"
                                  title={`Signed by ${(restaurant as any).contractRepresentativeName} on ${new Date((restaurant as any).contractAcceptedAt).toLocaleDateString()}`}
                                >
                                  Signed 
                                  <ExternalLink size={10} />
                                </a>
                              ) : (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setActiveTab('drive_backup');
                                  }}
                                  className="text-xs font-black text-amber-600 hover:underline flex items-center gap-1 uppercase cursor-pointer"
                                  title={`Signed on ${new Date((restaurant as any).contractAcceptedAt || restaurant.createdAt).toLocaleDateString()} — awaiting ${OWNER_ARCHIVE_EMAIL} Google Drive archive`}
                                >
                                  Signed (Drive Pending)
                                </button>
                              )
                            ) : (
                              <span className="text-xs font-bold text-stone-400 uppercase">Unsigned</span>
                            )}
                          </div>
                          <div className="text-right flex flex-col items-end gap-1">
                            <div className="text-[10px] font-bold text-text-dim uppercase">Paystack Subaccount</div>
                            <div className="flex items-center gap-1.5 flex-wrap justify-end">
                              <PaystackSubaccountStatusBadge
                                code={restaurant.paystackSubaccountCode}
                                isVerified={restaurant.paystackSubaccountVerified}
                                active={restaurant.paystackSubaccountActive}
                                settlementBank={restaurant.paystackSubaccountSettlementBank}
                                accountNumberMask={restaurant.paystackSubaccountAccountNumberMask}
                                compact
                              />
                              {restaurant.paystackSubaccountCode && (
                                <button
                                  type="button"
                                  disabled={verifyingSubaccountKey === `restaurant_${restaurant.id}`}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handleVerifySubaccountStatus(restaurant.paystackSubaccountCode!, 'restaurant', restaurant.id);
                                  }}
                                  className="px-1.5 py-0.5 bg-stone-100 hover:bg-stone-200 text-stone-700 text-[9px] font-bold rounded border border-stone-200 inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                                  title="Check Verified & Active status on Paystack"
                                >
                                  {verifyingSubaccountKey === `restaurant_${restaurant.id}` ? <Loader2 size={10} className="animate-spin" /> : <RefreshCw size={10} />}
                                  Verify
                                </button>
                              )}
                            </div>
                            {restaurant.paystackSubaccountCode && (
                              <span className="text-[9px] font-mono text-stone-400">
                                {restaurant.paystackSubaccountCode}{restaurant.paystackSubaccountSettlementBank ? ` · ${restaurant.paystackSubaccountSettlementBank}` : ''}
                              </span>
                            )}
                          </div>
                          <div className="text-right">
                            <div className="text-[10px] font-bold text-text-dim uppercase">Status</div>
                            <span className={`px-2 py-0.5 rounded text-[9px] font-black uppercase ${isRestaurantOpen(restaurant) ? 'bg-green-100 text-green-700' : 'bg-red-100 text-red-700'}`}>
                              {isRestaurantOpen(restaurant) ? 'Open' : 'Closed'}
                            </span>
                          </div>
                          <div className="flex gap-2">
                            <button 
                              onClick={() => setEditingRestaurant(restaurant)}
                              className="p-2 hover:bg-bg-light rounded-lg text-text-dim hover:text-primary transition-colors"
                            >
                              <Edit2 size={18} />
                            </button>
                            <button 
                              onClick={() => setDeleteRestaurantId(restaurant.id)}
                              className="p-2 hover:bg-red-50 rounded-lg text-text-dim hover:text-red-600 transition-colors"
                            >
                              <Trash2 size={18} />
                            </button>
                          </div>
                        </div>
                      </div>
                    )
                  ))}
                </div>
              </div>

              {/* FRANCHISE HEADQUARTERS SECTION */}
              <div className="space-y-4 pt-4">
                <h3 className="text-xs font-extrabold text-[#f58220] uppercase tracking-widest flex items-center gap-2 border-b border-stone-250 pb-2">
                  <Building size={14} />
                  Franchise Headquarters ({restaurants.filter(r => r.isFranchise && !r.franchiseId).length})
                </h3>
                
                <div className="grid grid-cols-1 gap-6">
                  {restaurants.filter(r => r.isFranchise && !r.franchiseId).map((franchise, fIdx) => (
                    editingRestaurant?.id === franchise.id ? (
                      <RestaurantEditor 
                        key={franchise.id || `franchise-edit-${fIdx}`}
                        initialData={franchise}
                        defaultGatewayMode={businessSettings?.paymentMode === 'test' ? 'test' : 'live'}
                        onSave={handleSaveRestaurant}
                        onCancel={() => setEditingRestaurant(null)}
                      />
                    ) : (
                      <div key={franchise.id || `franchise-card-${fIdx}`} className="card bg-stone-50/40 border border-stone-200/80 rounded-3xl p-6 space-y-6">
                        <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4 border-b border-stone-100 pb-4">
                          <div className="flex items-center gap-4">
                            {franchise.imageUrl ? (
                              <div className="w-14 h-14 rounded-2xl overflow-hidden border border-stone-100 shadow-sm shrink-0">
                                <img 
                                  src={franchise.imageUrl} 
                                  alt={franchise.name} 
                                  className="w-full h-full object-cover"
                                  referrerPolicy="no-referrer"
                                />
                              </div>
                            ) : (
                              <div className="w-14 h-14 bg-[#f58220]/10 rounded-2xl flex items-center justify-center text-[#f58220] font-bold text-lg shrink-0">
                                <Building size={24} />
                              </div>
                            )}
                            <div>
                              <div className="flex items-center gap-2">
                                <h3 className="font-extrabold text-lg text-text-main">{franchise.name}</h3>
                                <span className="px-2 py-0.5 text-[9px] font-black uppercase rounded-md bg-[#f58220]/10 text-[#f58220] border border-[#f58220]/20">
                                  Franchise HQ
                                </span>
                              </div>
                              <p className="text-xs text-text-dim">{franchise.description}</p>
                              <span className="text-[10px] font-bold bg-stone-100 text-stone-600 px-2.5 py-0.5 rounded-full mt-1.5 inline-block uppercase">
                                Category: {franchise.category || 'N/A'}
                              </span>
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center gap-2.5">
                            <button
                              onClick={() => {
                                localStorage.setItem('admin_franchise_id', franchise.id);
                                window.open('/franchise', '_blank');
                              }}
                              className="px-3.5 py-2 bg-gradient-to-r from-[#f58220] to-[#f58220]/90 hover:opacity-95 text-white font-black text-[10px] uppercase rounded-xl flex items-center gap-1.5 shadow-sm transition-all"
                            >
                              <ExternalLink size={13} />
                              Franchise Portal
                            </button>

                            <button 
                              onClick={() => setAddingOutletForFranchiseId(franchise.id)}
                              className="px-3.5 py-2 bg-primary hover:bg-primary/95 text-white font-black text-[10px] uppercase rounded-xl flex items-center gap-1.5 transition-colors"
                            >
                              <Plus size={13} />
                              Add Outlet
                            </button>

                            <button 
                              onClick={() => setEditingRestaurant(franchise)}
                              className="p-1.5 hover:bg-stone-100 rounded-lg text-stone-500 hover:text-primary transition-colors"
                              title="Edit HQ Profile"
                            >
                              <Edit2 size={16} />
                            </button>

                            <button 
                              onClick={() => setDeleteRestaurantId(franchise.id)}
                              className="p-1.5 hover:bg-red-50 rounded-lg text-stone-500 hover:text-red-600 transition-colors"
                              title="Delete Franchise"
                            >
                              <Trash2 size={16} />
                            </button>
                          </div>
                        </div>

                        {/* OUTLETS SECTION */}
                        <div className="space-y-3">
                          <h4 className="text-[10px] font-extrabold text-stone-400 uppercase tracking-widest flex items-center gap-1.5">
                            <Store size={12} />
                            Active Outlets ({restaurants.filter(r => r.franchiseId === franchise.id).length})
                          </h4>

                          {restaurants.filter(r => r.franchiseId === franchise.id).length === 0 ? (
                            <div className="text-center py-6 border border-dashed border-stone-200 rounded-2xl bg-white/55">
                              <p className="text-xs text-stone-400 italic font-bold">No outlets added yet. Click "Add Outlet" to deploy a branch of this franchise.</p>
                            </div>
                          ) : (
                            <div className="grid grid-cols-1 gap-3">
                              {restaurants.filter(r => r.franchiseId === franchise.id).map((outlet, oIdx) => {
                                const outletAuth = authorizedUsers.find(au => au.restaurantId === outlet.id);
                                return (
                                  <div key={outlet.id || `outlet-${oIdx}`} className="bg-white border border-stone-150 rounded-2xl p-4 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 hover:shadow-sm transition-shadow">
                                    <div className="space-y-1 min-w-0 flex-1">
                                      <div className="flex items-center gap-2">
                                        <span className="font-extrabold text-xs bg-[#f58220]/5 border border-[#f58220]/15 text-[#f58220] px-2 py-0.5 rounded uppercase">Outlet</span>
                                        <span className="text-xs text-stone-500 truncate">
                                          {outlet.address || 'Address awaiting partner login location sync'}
                                        </span>
                                      </div>
                                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-text-dim">
                                        <span className="font-semibold">Time: <strong className="text-stone-700">{outlet.deliveryTime || 'N/A'}</strong></span>
                                        <div className="flex items-center gap-1">
                                          <span className="font-semibold text-stone-500">Batch Window:</span>
                                          <button
                                            type="button"
                                            onClick={async () => {
                                              const nextVal = !outlet.isBatchingDisabled;
                                              try {
                                                await updateDoc(doc(db, 'restaurants', outlet.id), { isBatchingDisabled: nextVal });
                                                setRestaurants(prev => prev.map(r => r.id === outlet.id ? { ...r, isBatchingDisabled: nextVal } : r));
                                              } catch (err: any) {
                                                appToast('Failed to update batching status: ' + err.message);
                                              }
                                            }}
                                            className={cn(
                                              "text-[10px] font-black px-1.5 py-0.5 rounded border transition-all cursor-pointer",
                                              outlet.isBatchingDisabled
                                                ? "bg-red-50 text-red-600 border-red-200 hover:bg-red-100"
                                                : "bg-emerald-50 text-emerald-700 border-emerald-300 hover:bg-emerald-100"
                                            )}
                                          >
                                            {outlet.isBatchingDisabled ? "OFF" : "ON"}
                                          </button>
                                        </div>
                                        <span className="font-semibold">Commission: <strong className="text-stone-700">{getEffectiveCommissionPercentage(outlet)}%</strong></span>
                                        <div className="flex items-center gap-1">
                                          <span className="font-semibold text-stone-500">Visibility:</span>
                                          <select
                                            value={normalizeVisibilityPerimeterSelectValue(outlet.visibilityPerimeter)}
                                            onChange={async (e) => {
                                              const val = Number(e.target.value);
                                              try {
                                                await updateDoc(doc(db, 'restaurants', outlet.id), { visibilityPerimeter: val });
                                                setRestaurants(prev => prev.map(r => r.id === outlet.id ? { ...r, visibilityPerimeter: val } : r));
                                              } catch (err: any) {
                                                appToast('Failed to update visibility: ' + err.message);
                                              }
                                            }}
                                            className="text-[10px] font-bold text-stone-700 bg-stone-50 border border-stone-200 rounded px-1.5 py-0.5 outline-none cursor-pointer hover:border-primary focus:ring-1 focus:ring-primary"
                                          >
                                            {VISIBILITY_PERIMETER_OPTIONS.map((opt) => (
                                              <option key={opt.value} value={opt.value}>{opt.label}</option>
                                            ))}
                                          </select>
                                        </div>
                                        {outlet.paystackSubaccountCode ? (
                                          <span className="font-semibold font-mono inline-flex items-center gap-1.5 flex-wrap">
                                            <span>Paystack: <strong className="text-stone-700">{outlet.paystackSubaccountCode}</strong></span>
                                            <PaystackSubaccountStatusBadge
                                              code={outlet.paystackSubaccountCode}
                                              isVerified={outlet.paystackSubaccountVerified}
                                              active={outlet.paystackSubaccountActive}
                                              settlementBank={outlet.paystackSubaccountSettlementBank}
                                              accountNumberMask={outlet.paystackSubaccountAccountNumberMask}
                                              compact
                                            />
                                            <button
                                              type="button"
                                              disabled={verifyingSubaccountKey === `restaurant_${outlet.id}`}
                                              onClick={() => handleVerifySubaccountStatus(outlet.paystackSubaccountCode!, 'restaurant', outlet.id)}
                                              className="px-1.5 py-0.5 bg-stone-100 hover:bg-stone-200 text-stone-700 text-[9px] font-bold rounded border border-stone-200 inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                                            >
                                              {verifyingSubaccountKey === `restaurant_${outlet.id}` ? <Loader2 size={9} className="animate-spin" /> : <RefreshCw size={9} />}
                                              Check
                                            </button>
                                          </span>
                                        ) : (
                                          <PaystackSubaccountStatusBadge compact />
                                        )}
                                        {outlet.transportContractorId && (
                                          <span className="font-semibold bg-cyan-50 text-cyan-800 border border-cyan-200 px-2 py-0.5 rounded flex items-center gap-1">
                                            <Bike size={10} /> Rental Gateway: {outlet.transportContractorName || transportContractors.find(c => c.id === outlet.transportContractorId)?.name || 'Assigned'}
                                          </span>
                                        )}
                                        {outletAuth && (
                                          <span className="font-semibold bg-primary/5 px-2 py-0.5 rounded text-primary flex items-center gap-1">
                                            <Mail size={10} /> {outletAuth.email} (Code: <strong className="font-mono">{outletAuth.accessCode}</strong>)
                                          </span>
                                        )}
                                      </div>
                                    </div>

                                    <div className="flex items-center gap-2 shrink-0">
                                      <span className={`px-2 py-0.5 rounded text-[9px] font-black uppercase ${isRestaurantOpen(outlet) ? 'bg-green-100 text-green-700' : 'bg-red-100 text-red-700'}`}>
                                        {isRestaurantOpen(outlet) ? 'Open' : 'Closed'}
                                      </span>
                                      <button 
                                        onClick={() => setEditingOutlet(outlet)}
                                        className="p-1.5 hover:bg-stone-50 rounded-lg text-stone-400 hover:text-primary transition-colors"
                                        title="Edit Outlet"
                                      >
                                        <Edit2 size={14} />
                                      </button>
                                      <button 
                                        onClick={() => setDeleteRestaurantId(outlet.id)}
                                        className="p-1.5 hover:bg-red-50 rounded-lg text-stone-400 hover:text-red-600 transition-colors"
                                        title="Delete Outlet"
                                      >
                                        <Trash2 size={14} />
                                      </button>
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      </div>
                    )
                  ))}
                </div>
              </div>

              {/* DUPLICATE RESTAURANTS DETECTOR & CLEANUP (e.g. if duplicate The Crave was saved previously) */}
              {(() => {
                const nameCounts: Record<string, Restaurant[]> = {};
                restaurants.forEach(r => {
                  const key = r.name.trim().toLowerCase();
                  if (!nameCounts[key]) nameCounts[key] = [];
                  nameCounts[key].push(r);
                });

                const duplicateGroups = Object.values(nameCounts).filter(group => group.length > 1);
                if (duplicateGroups.length === 0) return null;

                return (
                  <div className="mt-8 pt-6 border-t border-amber-200 bg-amber-50/60 p-6 rounded-3xl space-y-4">
                    <div>
                      <h4 className="text-xs font-black text-amber-700 uppercase tracking-widest flex items-center gap-2">
                        <TriangleAlert size={16} />
                        Duplicate Restaurant Entries Detected ({duplicateGroups.length} Name Conflicts)
                      </h4>
                      <p className="text-xs text-stone-600 mt-1">
                        The following restaurant entries share identical names. Remove any unintended duplicate copies below to clean up your database.
                      </p>
                    </div>

                    <div className="space-y-3">
                      {duplicateGroups.map((group, gIdx) => (
                        <div key={group[0]?.name ? `dup-group-${group[0].name}-${gIdx}` : `dup-group-${gIdx}`} className="bg-white border border-amber-200 rounded-2xl p-4 space-y-3">
                          <div className="font-black text-sm text-amber-900 uppercase tracking-wider">
                            "{group[0].name}" ({group.length} entries)
                          </div>
                          <div className="grid grid-cols-1 gap-2">
                            {group.map((item, idx) => (
                              <div key={item.id ? `dup-item-${item.id}` : `dup-item-${idx}`} className="flex justify-between items-center p-3 bg-stone-50 rounded-xl border border-stone-200 text-xs">
                                <div>
                                  <div className="font-extrabold text-stone-900">
                                    {item.name} {idx === 0 ? '(Original / Older)' : '(Potential Duplicate)'}
                                  </div>
                                  <div className="text-[10px] text-stone-500 font-mono mt-0.5">
                                    ID: {item.id} | Subaccount: <span className="font-bold">{item.paystackSubaccountCode || 'None'}</span> | Type: {item.isFranchise ? 'Franchise HQ' : (item.franchiseId ? 'Outlet' : 'Independent')}
                                  </div>
                                </div>
                                <button
                                  onClick={() => setDeleteRestaurantId(item.id)}
                                  className="px-3 py-1.5 bg-red-600 hover:bg-red-700 text-white font-bold text-[11px] rounded-lg flex items-center gap-1 transition-all shadow-sm cursor-pointer"
                                >
                                  <Trash2 size={12} />
                                  Delete Copy
                                </button>
                              </div>
                            ))}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })()}

              {/* ORPHANED OUTLETS SECTION (Outlets whose HQ was deleted) */}
              {(() => {
                const franchiseHqIds = new Set(restaurants.filter(r => r.isFranchise && !r.franchiseId).map(r => r.id));
                const orphanedOutlets = restaurants.filter(r => r.franchiseId && !franchiseHqIds.has(r.franchiseId));
                if (orphanedOutlets.length === 0) return null;

                return (
                  <div className="mt-8 pt-6 border-t border-red-200 bg-red-50/50 p-6 rounded-3xl space-y-4">
                    <div className="flex justify-between items-center">
                      <div>
                        <h4 className="text-xs font-black text-red-600 uppercase tracking-widest flex items-center gap-2">
                          <TriangleAlert size={16} />
                          Orphaned Outlets / Pending Cleanup ({orphanedOutlets.length})
                        </h4>
                        <p className="text-xs text-stone-500 mt-1">
                          These outlets belong to deleted parent franchises. Delete them below so they are completely removed from the database.
                        </p>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 gap-3">
                      {orphanedOutlets.map((outlet, oIdx) => (
                        <div key={outlet.id || `orphan-${oIdx}`} className="bg-white border border-red-200 rounded-2xl p-4 flex justify-between items-center gap-4">
                          <div>
                            <div className="font-extrabold text-sm text-stone-900">{outlet.name} — {outlet.address || 'No address'}</div>
                            <div className="text-xs text-stone-400 mt-0.5 font-mono">ID: {outlet.id} (Franchise HQ ID: {outlet.franchiseId})</div>
                          </div>
                          <button
                            onClick={() => setDeleteRestaurantId(outlet.id)}
                            className="px-3.5 py-2 bg-red-600 hover:bg-red-700 text-white font-bold text-xs rounded-xl flex items-center gap-1.5 transition-all shadow-sm cursor-pointer"
                          >
                            <Trash2 size={14} />
                            Delete Outlet
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })()}
            </div>
          </div>
        </div>
      )}

      {activeTab === 'menu' && (
        <div className="space-y-6">
          <div className="flex justify-between items-center">
            <div>
              <button 
                onClick={() => setActiveTab('settings')}
                className="text-sm text-primary font-bold hover:underline mb-2 block"
              >
                ← Back to Settings
              </button>
              <h2 className="text-2xl font-bold">Pricing & Menu</h2>
            </div>
            <button 
              onClick={() => setIsAddingProduct(true)}
              className="btn-primary flex items-center gap-2"
            >
              <Plus size={18} />
              Add Product
            </button>
          </div>

          <div className="grid grid-cols-1 gap-4">
            {isAddingProduct && (
              <ProductEditor 
                restaurants={restaurants}
                onSave={handleSaveProduct} 
                onCancel={() => setIsAddingProduct(false)} 
              />
            )}
            {products.map((product, pIdx) => (
              editingProduct?.id === product.id ? (
                <ProductEditor 
                  key={product.id || `prod-edit-${pIdx}`}
                  restaurants={restaurants}
                  initialData={product}
                  onSave={handleSaveProduct}
                  onCancel={() => setEditingProduct(null)}
                />
              ) : (
                <div key={product.id || `prod-card-${pIdx}`} className="card flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
                  <div className="flex items-center gap-4">
                    {product.imageUrl ? (
                      <div className="w-12 h-12 rounded-2xl overflow-hidden border border-stone-100 shadow-sm shrink-0">
                        <img 
                          src={product.imageUrl} 
                          alt={product.name} 
                          className="w-full h-full object-cover"
                          referrerPolicy="no-referrer"
                        />
                      </div>
                    ) : (
                      <div className="w-12 h-12 bg-primary/10 rounded-2xl flex items-center justify-center text-primary font-bold text-lg shrink-0">
                        <Package size={20} />
                      </div>
                    )}
                    <div>
                      <h3 className="font-bold text-text-main">{product.name}</h3>
                      <div className="flex items-center gap-2">
                        <p className="text-xs text-text-dim">{product.description}</p>
                        {restaurants.find(r => r.id === product.restaurantId) && (
                          <span className="text-[9px] font-black uppercase text-primary bg-primary/5 px-1.5 py-0.5 rounded tracking-tighter">
                            {restaurants.find(r => r.id === product.restaurantId)?.name}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-8">
                    <div className="text-right">
                      <div className="text-[10px] font-bold text-text-dim uppercase">Price</div>
                      <div className="font-bold text-primary">{formatCurrency(product.price)}</div>
                      {typeof product.originalPrice === 'number' && product.originalPrice > 0 && (
                        <div className="text-[10px] text-text-dim font-mono">
                          Base {formatCurrency(product.originalPrice)} + {product.appliedCommissionPercentage ?? getEffectiveCommissionPercentage(restaurants.find(r => r.id === product.restaurantId))}%
                        </div>
                      )}
                    </div>
                    {product.category && (
                      <div className="text-right">
                        <div className="text-[10px] font-bold text-text-dim uppercase">Category</div>
                        <div className="text-sm font-bold text-stone-600">{product.category}</div>
                      </div>
                    )}
                    <div className="flex gap-2">
                      <button 
                        onClick={() => setEditingProduct(product)}
                        className="p-2 hover:bg-bg-light rounded-lg text-text-dim hover:text-primary transition-colors"
                      >
                        <Edit2 size={18} />
                      </button>
                      <button 
                        onClick={() => handleDeleteProduct(product.id)}
                        className="p-2 hover:bg-red-50 rounded-lg text-text-dim hover:text-red-600 transition-colors"
                      >
                        <Trash2 size={18} />
                      </button>
                    </div>
                  </div>
                </div>
              )
            ))}
          </div>
        </div>
      )}
      {activeTab === 'team' && (
        <div className="space-y-6">
          <div className="flex justify-between items-center">
            <div>
              <button 
                onClick={() => setActiveTab('settings')}
                className="text-sm text-primary font-bold hover:underline mb-2 block"
              >
                ← Back to Settings
              </button>
              <h2 className="text-2xl font-bold">Team Management</h2>
            </div>
            <button 
              onClick={() => {
                setEditingTeamMember(null);
                setIsAddingTeamMember(true);
              }}
              className="btn-primary flex items-center gap-2"
            >
              <Plus size={18} />
              Register Member
            </button>
          </div>

          {teamAssignSuccess && (
            <div className="p-4 bg-emerald-50 border border-emerald-200 rounded-2xl flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="space-y-0.5 text-xs text-emerald-900">
                <div className="font-black uppercase tracking-wider flex items-center gap-1.5">
                  <ShieldCheck size={15} className="text-emerald-600" />
                  Portal Assigned — Share Access Code with User
                </div>
                <div>
                  Email: <strong className="font-mono">{teamAssignSuccess.email}</strong> · Role:{' '}
                  <strong className="uppercase">{teamAssignSuccess.role.replace('_', ' ')}</strong>
                  {teamAssignSuccess.entityName ? ` (${teamAssignSuccess.entityName})` : ''} · Access Code:{' '}
                  <strong className="font-mono text-sm bg-white px-2 py-0.5 rounded border border-emerald-300">{teamAssignSuccess.accessCode}</strong>
                </div>
                {teamAssignSuccess.role === 'driver' && (
                  <div className="text-[11px] font-bold text-emerald-800 pt-0.5 flex flex-wrap items-center gap-2">
                    <span>Driver Payout Method: Thursday ERP / CSV Driver Payouts (Weekly 23:59 CAT)</span>
                    {teamAssignSuccess.isDriverHq && (
                      <span className="px-2 py-0.5 rounded-full bg-amber-500 text-white text-[10px] font-black uppercase">
                        HQ Driver Portal Activated{teamAssignSuccess.driverHqName ? `: ${teamAssignSuccess.driverHqName}` : ''}
                      </span>
                    )}
                  </div>
                )}
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard?.writeText(teamAssignSuccess.accessCode);
                  }}
                  className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-bold cursor-pointer"
                >
                  Copy Code
                </button>
                <button
                  type="button"
                  onClick={() => setTeamAssignSuccess(null)}
                  className="px-2 py-1.5 text-emerald-700 hover:text-emerald-950 text-xs font-bold cursor-pointer"
                >
                  Dismiss
                </button>
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 gap-4">
            {(isAddingTeamMember || editingTeamMember) && (
              <TeamMemberEditor 
                restaurants={restaurants.filter(r => r.id && r.name)}
                transportContractors={transportContractors}
                initialContractorId={prefillContractorIdForTeam}
                initialMember={editingTeamMember}
                onSave={handleAddAuthorizedUser} 
                onCancel={() => {
                  setIsAddingTeamMember(false);
                  setEditingTeamMember(null);
                  setPrefillContractorIdForTeam('');
                }} 
              />
            )}
            <div className="bg-white rounded-3xl border border-stone-200 overflow-x-auto shadow-sm">
              <table className="w-full text-left">
                <thead className="bg-stone-50 border-b border-stone-200">
                  <tr>
                    <th className="px-6 py-4 text-sm font-bold text-stone-500 uppercase">Email</th>
                    <th className="px-6 py-4 text-sm font-bold text-stone-500 uppercase">Role</th>
                    <th className="px-6 py-4 text-sm font-bold text-stone-500 uppercase">Assigned Entity / Payout</th>
                    <th className="px-6 py-4 text-sm font-bold text-stone-500 uppercase">Access Code</th>
                    <th className="px-6 py-4 text-sm font-bold text-stone-500 uppercase text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-100">
                  {authorizedUsers.map((member) => (
                      <tr key={member.email} className="hover:bg-stone-50 transition-colors">
                        <td className="px-6 py-4 font-medium">{member.email}</td>
                        <td className="px-6 py-4">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className={`px-3 py-1 rounded-full text-[10px] font-bold uppercase ${
                              member.role.startsWith('admin') ? 'bg-purple-100 text-purple-700' : 
                              member.role === 'restaurant' ? 'bg-orange-100 text-orange-700' :
                              member.role === 'rental_contractor' ? 'bg-cyan-100 text-cyan-800' : 'bg-blue-100 text-blue-700'
                            }`}>
                              {member.role.replace('_', ' ')}
                            </span>
                            {member.role === 'driver' && member.isDriverHq && (
                              <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase bg-amber-500/15 text-amber-800 border border-amber-400/50">
                                HQ Portal
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="px-6 py-4">
                          {member.role === 'restaurant' && member.restaurantId ? (
                            <div className="flex items-center gap-2">
                              <Store size={14} className="text-primary" />
                              <span className="text-sm font-bold">
                                {restaurants.find(r => r.id === member.restaurantId)?.name || 'Unknown Restaurant'}
                              </span>
                            </div>
                          ) : member.role === 'rental_contractor' && member.contractorId ? (
                            <div className="flex items-center gap-2">
                              <Bike size={14} className="text-cyan-700" />
                              <span className="text-sm font-bold text-cyan-900">
                                {transportContractors.find(c => c.id === member.contractorId)?.name || 'Rental Contractor'}
                              </span>
                            </div>
                          ) : member.role === 'driver' ? (
                            <div className="flex flex-wrap items-center gap-1.5">
                              {member.isDriverHq ? (
                                <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10px] font-black uppercase bg-amber-500/15 text-amber-900 border border-amber-400">
                                  <Truck size={11} />
                                  {member.driverHqName || 'Fleet HQ'} · Multi-Driver Portal
                                </div>
                              ) : member.driverHqId ? (
                                <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10px] font-black uppercase bg-blue-50 text-blue-800 border border-blue-200">
                                  <Truck size={11} />
                                  HQ Driver ({member.driverHqName || member.driverHqEmail || 'Fleet'})
                                </div>
                              ) : (
                                <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10px] font-black uppercase bg-amber-50 text-amber-800 border border-amber-200">
                                  <Clock size={11} />
                                  Thursday ERP / CSV Payouts
                                </div>
                              )}
                            </div>
                          ) : (
                            <span className="text-xs text-stone-400 font-medium">Business Wide</span>
                          )}
                        </td>
                        <td className="px-6 py-4 font-mono text-sm">{member.accessCode}</td>
                        <td className="px-6 py-4 text-right">
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => {
                                setIsAddingTeamMember(false);
                                setEditingTeamMember(member);
                              }}
                              className="p-2 hover:bg-stone-100 rounded-lg text-text-dim hover:text-primary transition-colors cursor-pointer"
                              title="Edit Role & Access Code"
                            >
                              <Edit2 size={16} />
                            </button>
                            <button 
                              onClick={() => setDeleteAuthEmail(member.email)}
                              className="p-2 hover:bg-red-50 rounded-lg text-text-dim hover:text-red-600 transition-colors cursor-pointer"
                              title="Remove Member"
                            >
                              <Trash2 size={18} />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
      {activeTab === 'bank' && (
        <div className="space-y-6">
          <div className="flex justify-between items-center text-left">
            <div>
              <button 
                onClick={() => setActiveTab('settings')}
                className="text-sm text-primary font-bold hover:underline mb-2 block"
              >
                ← Back to Settings
              </button>
              <h2 className="text-2xl font-bold">Bank Details & Payments</h2>
              <p className="text-text-dim text-sm">Configure how you receive money from customers</p>
            </div>
          </div>

          <BankDetailsEditor 
            initialData={{
              ...(businessSettings?.bankDetails || {}),
              paystackLiveSecretKey: paymentSecrets.paystackLiveSecretKey ?? businessSettings?.bankDetails?.paystackLiveSecretKey ?? '',
              paystackTestSecretKey: paymentSecrets.paystackTestSecretKey ?? businessSettings?.bankDetails?.paystackTestSecretKey ?? '',
            } as BankDetails}
            initialWhatsapp={businessSettings?.whatsappNumber}
            initialDeliveryFee={businessSettings?.deliveryFee}
            initialDeliveryBaseFee={businessSettings?.deliveryBaseFee}
            initialDeliveryPerKmRate={businessSettings?.deliveryPerKmRate}
            onSave={(details, whatsappNum, delFee, delBaseFee, delPerKm) => {
              handleSaveSettings({
                ...businessSettings,
                bankDetails: details as BankDetails,
                whatsappNumber: whatsappNum,
                deliveryFee: delFee,
                deliveryBaseFee: delBaseFee || 0,
                deliveryPerKmRate: delPerKm || 0,
                updatedAt: new Date().toISOString()
              } as BusinessSettings);
            }}
          />
        </div>
      )}

      {activeTab === 'drivers' && (
        <div className="space-y-8 animate-in fade-in duration-300">
          <div>
            <h2 className="text-2xl font-black text-white uppercase italic tracking-tight">Driver Payouts & Deliveries</h2>
            <p className="text-white/45 text-xs font-semibold uppercase tracking-wider mt-1">Manage compensation, view grouped runs, and reset driver balances after wiring payments</p>
          </div>

          {(() => {
            const authorizedDriverEmails = new Set(
              authorizedUsers
                .filter(u => u.role === 'driver' && !u.isDriverHq && u.email)
                .map(u => u.email.trim().toLowerCase())
            );
            const inHouseEmails = new Set<string>();
            const inHouseUids = new Set<string>();

            inHouseDriversRoster.forEach((d: any) => {
              if (d?.status !== 'revoked') {
                if (typeof d?.email === 'string' && d.email.trim()) inHouseEmails.add(d.email.trim().toLowerCase());
                if (typeof d?.uid === 'string' && d.uid) inHouseUids.add(d.uid);
              }
            });
            restaurants.forEach((r) => {
              (r.inHouseDrivers || []).forEach((d) => {
                if (d?.status !== 'revoked' && typeof d?.email === 'string' && d.email.trim()) {
                  inHouseEmails.add(d.email.trim().toLowerCase());
                }
              });
            });
            driverLocations.forEach((loc: any) => {
              const locId = loc.driverId || loc.id || '';
              if (loc.isInHouseDriver || Boolean(loc.inHouseRestaurantId) || locId.startsWith('inhouse_')) {
                if (locId) inHouseUids.add(locId);
                if (typeof loc.driverEmail === 'string' && loc.driverEmail.trim()) {
                  inHouseEmails.add(loc.driverEmail.trim().toLowerCase());
                }
              }
            });

            const drivers = customers.filter(c => {
              if (c.role !== 'driver' || c.isDriverHq) return false;
              const cEmail = (c.email || '').trim().toLowerCase();
              const cUid = c.uid || c.id || '';
              // Exclude drivers signed into or locked in an in-house portal (paid directly by their restaurant)
              if (
                c.isInHouseDriver ||
                Boolean(c.inHouseRestaurantId) ||
                (cEmail && inHouseEmails.has(cEmail)) ||
                (cUid && inHouseUids.has(cUid))
              ) {
                return false;
              }
              // Exclude drivers deleted from Team Management
              if (authorizedUsersLoaded && (!cEmail || !authorizedDriverEmails.has(cEmail))) {
                return false;
              }
              return true;
            });
            const deliveryPricingConfig: DeliveryPricingConfig = {
              deliveryBaseFee: businessSettings?.deliveryBaseFee,
              deliveryPerKmRate: businessSettings?.deliveryPerKmRate,
              deliveryFee: businessSettings?.deliveryFee
            };
            const effectiveRates = resolveEffectiveDeliveryRates(deliveryPricingConfig);

            const payoutCycles = buildDriverPayoutCycles(orders, driverCycleNowMs, 8);
            const selectedCycle =
              selectedDriverCycleId === 'current'
                ? payoutCycles[0]
                : payoutCycles.find(c => c.id === selectedDriverCycleId) || payoutCycles[0];
            const selectedCycleIdx = payoutCycles.findIndex(c => c.id === selectedCycle.id);
            const canGoOlderCycle = selectedCycleIdx >= 0 && selectedCycleIdx < payoutCycles.length - 1;
            const canGoNewerCycle = selectedCycleIdx > 0;

            const driverKeys = drivers.map(d => d.uid || d.id || d.email || '').filter(Boolean);
            const ordersByCycleId = new Map<string, Order[]>();
            orders.forEach(o => {
              if (!o.driverId || !isRealPlatformDeliveredOrder(o)) return;
              const ts = getOrderDeliveryTimestampMs(o);
              if (ts < Date.UTC(2020, 0, 1)) return;
              const cid = getPayoutCycleForTimestamp(ts, driverCycleNowMs).id;
              const list = ordersByCycleId.get(cid);
              if (list) list.push(o);
              else ordersByCycleId.set(cid, [o]);
            });

            const cycleSummaryMap = new Map<
              string,
              { totalDue: number; totalCyclePayout: number; runsCount: number; ordersCount: number }
            >();
            payoutCycles.forEach(c => {
              const cOrders = ordersByCycleId.get(c.id) || [];
              if (cOrders.length === 0) {
                cycleSummaryMap.set(c.id, { totalDue: 0, totalCyclePayout: 0, runsCount: 0, ordersCount: 0 });
                return;
              }
              let cDue = 0;
              let cCyclePayout = 0;
              let cRuns = 0;
              let cOrdersCount = 0;
              driverKeys.forEach(key => {
                const info = calculateDriverDue(cOrders, key, deliveryPricingConfig);
                cDue += info.totalDue;
                cCyclePayout += info.totalCyclePayout;
                cRuns += info.totalCycleRunsCount;
                cOrdersCount += info.totalCycleOrdersCount;
              });
              cycleSummaryMap.set(c.id, {
                totalDue: Math.round(cDue * 100) / 100,
                totalCyclePayout: Math.round(cCyclePayout * 100) / 100,
                runsCount: cRuns,
                ordersCount: cOrdersCount
              });
            });

            const selectedCycleOrders = ordersByCycleId.get(selectedCycle.id) || [];
            
            // Calculate global stats across Thursday ERP / CSV drivers for the selected Friday-to-Thursday CAT cycle
            let totalDueAll = 0;
            let totalSettledInCycleAll = 0;
            let totalCyclePayoutAll = 0;
            let totalUnpaidRunsAll = 0;
            let totalUnpaidOrdersAll = 0;
            let totalCycleRunsAll = 0;
            let totalCycleOrdersAll = 0;
            let totalCodDeductionAll = 0;
            let activeDriversInCycleCount = 0;
            
            const driverPayoutData = drivers
              .map(d => {
                const dueInfo = calculateDriverDue(
                  selectedCycleOrders,
                  d.uid || d.id || d.email || '',
                  deliveryPricingConfig
                );
                totalDueAll += dueInfo.totalDue;
                totalSettledInCycleAll += Math.max(0, dueInfo.totalPaidInScope);
                totalCyclePayoutAll += dueInfo.totalCyclePayout;
                totalUnpaidRunsAll += dueInfo.unpaidRunsCount;
                totalUnpaidOrdersAll += dueInfo.unpaidOrdersCount;
                totalCycleRunsAll += dueInfo.totalCycleRunsCount;
                totalCycleOrdersAll += dueInfo.totalCycleOrdersCount;
                totalCodDeductionAll += dueInfo.totalCodDeductionDue;
                if (dueInfo.totalCycleRunsCount > 0) activeDriversInCycleCount += 1;

                return {
                  driver: d,
                  dueInfo
                };
              })
              .sort((a, b) => {
                if (b.dueInfo.totalCyclePayout !== a.dueInfo.totalCyclePayout) {
                  return b.dueInfo.totalCyclePayout - a.dueInfo.totalCyclePayout;
                }
                if (b.dueInfo.totalCycleRunsCount !== a.dueInfo.totalCycleRunsCount) {
                  return b.dueInfo.totalCycleRunsCount - a.dueInfo.totalCycleRunsCount;
                }
                return (a.driver.displayName || '').localeCompare(b.driver.displayName || '');
              });

            const recentVisibleCycles = payoutCycles.slice(0, 6);

            return (
              <>
                {/* Deep-linked Driver Info & Stuck / Breakdown Alert Panel */}
                {focusedDriverId && (() => {
                  const focusedProfile = customers.find(
                    c => c.uid === focusedDriverId || c.id === focusedDriverId || c.email?.toLowerCase() === focusedDriverId.toLowerCase()
                  );
                  const focusedLoc = driverLocations.find(d => d.driverId === focusedDriverId);
                  const focusedActiveOrders = orders.filter(
                    o =>
                      ['preparing', 'ready_for_collection', 'out_for_delivery'].includes(o.status) &&
                      (o.driverId === focusedDriverId || o.handoffFromDriverId === focusedDriverId)
                  );
                  const fName =
                    (focusedProfile?.firstName ? `${focusedProfile.firstName} ${focusedProfile.lastName || ''}`.trim() : '') ||
                    focusedProfile?.displayName ||
                    focusedLoc?.driverName ||
                    focusedActiveOrders[0]?.driverName ||
                    focusedActiveOrders[0]?.handoffFromDriverName ||
                    'Driver';
                  const fPhone =
                    focusedProfile?.phone ||
                    focusedLoc?.driverPhone ||
                    focusedActiveOrders[0]?.driverPhone ||
                    focusedActiveOrders[0]?.handoffFromDriverPhone ||
                    '';
                  const fEmail =
                    focusedProfile?.email ||
                    focusedLoc?.driverEmail ||
                    focusedActiveOrders[0]?.driverEmail ||
                    focusedActiveOrders[0]?.handoffFromDriverEmail ||
                    '';
                  const fVehicle = focusedProfile?.vehicleType || focusedLoc?.vehicleType || 'Driver';
                  const movedMs = focusedLoc?.lastMovedAtIso ? new Date(focusedLoc.lastMovedAtIso).getTime() : 0;
                  const stationaryMins = movedMs > 0 ? Math.max(0, Math.floor((driverCycleNowMs - movedMs) / 60000)) : null;

                  return (
                    <div
                      id="admin-focused-driver-banner"
                      className="bg-amber-500/10 border border-amber-500/40 rounded-[2rem] p-5 sm:p-6 space-y-4 text-white"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-4">
                        <div className="flex items-center gap-3.5">
                          <div className="w-12 h-12 rounded-2xl bg-amber-500/20 border border-amber-500/40 text-amber-300 flex items-center justify-center font-black text-lg italic shrink-0">
                            {fName.slice(0, 2).toUpperCase()}
                          </div>
                          <div>
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-[10px] font-black uppercase tracking-widest text-amber-300">
                                Driver Info &amp; Live Alert View
                              </span>
                              {focusedLoc?.lastStuckAlertReason && (
                                <span className="px-2 py-0.5 rounded-md bg-rose-500/20 border border-rose-500/35 text-rose-200 text-[10px] font-black uppercase">
                                  Stuck Alert
                                </span>
                              )}
                            </div>
                            <h3 className="text-xl font-black text-white uppercase italic mt-0.5">{fName}</h3>
                            <p className="text-xs text-white/60 font-semibold capitalize">
                              Vehicle: {fVehicle} · Status: {focusedLoc?.status || 'offline'}
                              {stationaryMins !== null ? ` · Stationary ${stationaryMins} min` : ''}
                            </p>
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={() => {
                            setFocusedDriverId(null);
                            try {
                              const p = new URLSearchParams(location.search);
                              p.delete('driverId');
                              const s = p.toString();
                              window.history.replaceState({}, '', `${location.pathname}${s ? `?${s}` : ''}`);
                            } catch {}
                          }}
                          className="min-h-[40px] px-3.5 py-2 rounded-xl bg-white/10 hover:bg-white/20 border border-white/15 text-xs font-bold text-white cursor-pointer"
                        >
                          Clear Focus
                        </button>
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
                        <div className="p-3.5 rounded-2xl bg-black/35 border border-white/10 space-y-1.5">
                          <span className="text-[10px] font-black uppercase tracking-wider text-white/45 block">Contact Details</span>
                          <div className="flex justify-between gap-2">
                            <span className="text-white/55">Phone:</span>
                            {fPhone ? (
                              <a href={`tel:${fPhone}`} className="font-bold text-amber-300 hover:underline tabular-nums">
                                {fPhone}
                              </a>
                            ) : (
                              <span className="text-white/45">Not provided</span>
                            )}
                          </div>
                          <div className="flex justify-between gap-2">
                            <span className="text-white/55">Email:</span>
                            {fEmail ? (
                              <a href={`mailto:${fEmail}`} className="font-semibold text-white hover:underline truncate">
                                {fEmail}
                              </a>
                            ) : (
                              <span className="text-white/45">N/A</span>
                            )}
                          </div>
                        </div>

                        <div className="p-3.5 rounded-2xl bg-black/35 border border-white/10 space-y-1.5">
                          <span className="text-[10px] font-black uppercase tracking-wider text-white/45 block">Live Location &amp; Movement</span>
                          <div className="font-mono text-white/85 tabular-nums">
                            {typeof focusedLoc?.lat === 'number' && typeof focusedLoc?.lng === 'number'
                              ? `${focusedLoc.lat.toFixed(5)}, ${focusedLoc.lng.toFixed(5)}`
                              : 'No live GPS coordinates'}
                          </div>
                          <div className="text-[11px] text-white/60">
                            {focusedLoc?.lastStuckAlertReason || (stationaryMins !== null ? `Last meaningful movement ${stationaryMins}m ago` : 'Tracking movement')}
                          </div>
                        </div>

                        <div className="p-3.5 rounded-2xl bg-black/35 border border-white/10 space-y-1.5">
                          <span className="text-[10px] font-black uppercase tracking-wider text-white/45 block">
                            Active Orders ({focusedActiveOrders.length})
                          </span>
                          {focusedActiveOrders.length === 0 ? (
                            <p className="text-white/45">No active orders currently assigned.</p>
                          ) : (
                            <div className="space-y-1 max-h-24 overflow-y-auto">
                              {focusedActiveOrders.map(ao => (
                                <div key={ao.id} className="text-[11px] flex items-center justify-between gap-2">
                                  <span className="font-bold text-white tabular-nums">#{ao.id.slice(-6).toUpperCase()}</span>
                                  <span className="text-amber-300 uppercase text-[10px] font-black">
                                    {ao.handoffStatus === 'searching'
                                      ? 'Breakdown: No Rescue Yet'
                                      : ao.handoffStatus === 'rescue_en_route'
                                        ? `Rescue ETA ${ao.rescueEtaMinutes ?? '?'}m`
                                        : ao.status.replace(/_/g, ' ')}
                                  </span>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })()}

                {/* Weekly Friday 00:00 - Thursday 23:59 CAT Cycle Selector */}
                <div className="bg-[#1c1917]/60 border border-white/10 rounded-[2rem] p-5 sm:p-6 space-y-4">
                  <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                    <div>
                      <div className="flex flex-wrap items-center gap-2 mb-1.5">
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-amber-500/15 border border-amber-500/30 text-amber-300 text-[10px] font-black uppercase tracking-wider">
                          <Calendar size={12} /> Weekly Payout Cycle (Fri 00:00 → Thu 23:59 CAT)
                        </span>
                        {selectedCycle.isCurrent ? (
                          <span className="px-2.5 py-1 rounded-lg bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 text-[10px] font-black uppercase tracking-wider">
                            Active Cycle · Rolls Over Fri 00:00 CAT
                          </span>
                        ) : (
                          <span className="px-2.5 py-1 rounded-lg bg-white/10 border border-white/15 text-white/70 text-[10px] font-black uppercase tracking-wider">
                            Previous Cycle History
                          </span>
                        )}
                      </div>
                      <h3 className="text-xl sm:text-2xl font-black text-white italic uppercase tracking-tight">
                        {selectedCycle.label}
                      </h3>
                      <p className="text-[11px] font-semibold text-white/45 mt-0.5">
                        {selectedCycle.shortRangeLabel} · Cutoff: Automated Payment Dispatch Every Thursday at 23:59 CAT
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={!canGoOlderCycle}
                        onClick={() => canGoOlderCycle && setSelectedDriverCycleId(payoutCycles[selectedCycleIdx + 1].id)}
                        className="p-2.5 rounded-xl bg-white/5 border border-white/10 text-white hover:bg-white/10 disabled:opacity-30 disabled:cursor-not-allowed transition-all cursor-pointer"
                        title="Previous Week Cycle"
                      >
                        <ChevronLeft size={16} />
                      </button>

                      <select
                        value={selectedCycle.id}
                        onChange={(e) => {
                          const val = e.target.value;
                          setSelectedDriverCycleId(val === payoutCycles[0]?.id ? 'current' : val);
                        }}
                        aria-label="Select payout cycle"
                        className="px-3.5 py-2.5 rounded-xl bg-[#111] border border-white/15 text-white text-xs font-bold outline-none focus:border-amber-500/50 cursor-pointer min-w-[240px]"
                      >
                        {payoutCycles.map((cycle) => {
                          const summary = cycleSummaryMap.get(cycle.id);
                          const displayAmount = cycle.isCurrent
                            ? (summary?.totalDue ?? 0)
                            : (summary?.totalCyclePayout ?? 0);
                          return (
                            <option key={cycle.id} value={cycle.id}>
                              {cycle.label}{cycle.isCurrent ? ' (Current)' : ''} — {formatCurrency(displayAmount)} ({summary?.ordersCount ?? 0} orders)
                            </option>
                          );
                        })}
                      </select>

                      <button
                        type="button"
                        disabled={!canGoNewerCycle}
                        onClick={() => {
                          if (!canGoNewerCycle) return;
                          const nextCycle = payoutCycles[selectedCycleIdx - 1];
                          setSelectedDriverCycleId(nextCycle.isCurrent ? 'current' : nextCycle.id);
                        }}
                        className="p-2.5 rounded-xl bg-white/5 border border-white/10 text-white hover:bg-white/10 disabled:opacity-30 disabled:cursor-not-allowed transition-all cursor-pointer"
                        title="Newer Week Cycle"
                      >
                        <ChevronRight size={16} />
                      </button>

                      {!selectedCycle.isCurrent && (
                        <button
                          type="button"
                          onClick={() => setSelectedDriverCycleId('current')}
                          className="px-3.5 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-stone-950 font-black text-[11px] uppercase tracking-wider transition-all cursor-pointer"
                        >
                          Current Cycle
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Quick Recent Cycles Strip */}
                  <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 pt-1">
                    {recentVisibleCycles.map((cycle) => {
                      const summary = cycleSummaryMap.get(cycle.id);
                      const isSelected = cycle.id === selectedCycle.id;
                      const amt = cycle.isCurrent ? (summary?.totalDue ?? 0) : (summary?.totalCyclePayout ?? 0);
                      return (
                        <button
                          key={cycle.id}
                          type="button"
                          onClick={() => setSelectedDriverCycleId(cycle.isCurrent ? 'current' : cycle.id)}
                          className={cn(
                            'text-left p-3 rounded-2xl border transition-all cursor-pointer',
                            isSelected
                              ? 'bg-amber-500/15 border-amber-500/50 shadow-lg shadow-amber-950/20'
                              : 'bg-[#111]/80 border-white/5 hover:border-white/20 hover:bg-white/5'
                          )}
                        >
                          <div className="flex items-center justify-between gap-1 mb-1">
                            <span className={cn(
                              'text-[10px] font-black uppercase tracking-tight truncate',
                              isSelected ? 'text-amber-300' : 'text-white/60'
                            )}>
                              {cycle.label}
                            </span>
                            {cycle.isCurrent && (
                              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 shrink-0" title="Current active cycle" />
                            )}
                          </div>
                          <div className="text-sm font-black text-white">{formatCurrency(amt)}</div>
                          <div className="text-[10px] font-semibold text-white/40 mt-0.5">
                            {summary?.runsCount ?? 0} runs · {summary?.ordersCount ?? 0} orders
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Stats Summary Banner */}
                <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                  <div className="bg-[#1c1917]/40 border border-amber-500/20 p-6 rounded-[2rem] relative overflow-hidden">
                    <div className="absolute top-0 right-0 w-32 h-32 bg-amber-500/5 rounded-full blur-2xl pointer-events-none" />
                    <span className="text-[10px] font-black uppercase tracking-widest text-amber-500 block mb-2">
                      {selectedCycle.isCurrent ? 'Total Owed This Cycle' : 'Cycle Payout Total'}
                    </span>
                    <h2 className="text-4xl font-black italic tracking-tight text-white mb-1">
                      {formatCurrency(selectedCycle.isCurrent ? totalDueAll : totalCyclePayoutAll)}
                    </h2>
                    <p className="text-white/55 text-[10px] font-bold uppercase tracking-wider">
                      {selectedCycle.label} · {selectedCycle.isCurrent
                        ? `${totalUnpaidRunsAll} unpaid runs (${totalUnpaidOrdersAll} orders)`
                        : `${totalCycleRunsAll} runs (${totalCycleOrdersAll} orders)`}
                    </p>
                    {selectedCycle.isCurrent && totalSettledInCycleAll > 0 && (
                      <p className="text-emerald-400/90 text-[10px] font-bold mt-1">
                        +{formatCurrency(totalSettledInCycleAll)} already marked paid in this cycle
                      </p>
                    )}
                    {!selectedCycle.isCurrent && (
                      <p className={cn(
                        'text-[10px] font-bold mt-1',
                        totalDueAll > 0 ? 'text-amber-300/90' : 'text-emerald-400/90'
                      )}>
                        {totalDueAll > 0
                          ? `Unreset / Pending: ${formatCurrency(totalDueAll)}${totalSettledInCycleAll > 0 ? ` · Marked Paid: ${formatCurrency(totalSettledInCycleAll)}` : ''}`
                          : totalCyclePayoutAll > 0
                            ? 'All deliveries in this cycle marked paid'
                            : 'No deliveries completed in this cycle'}
                      </p>
                    )}
                    {totalCodDeductionAll > 0 && (
                      <p className="text-amber-400/90 text-[10px] font-bold mt-1">
                        Includes -{formatCurrency(totalCodDeductionAll)} COD 5% platform deductions
                      </p>
                    )}
                  </div>

                  <div className="bg-white/5 border border-white/10 p-6 rounded-[2rem]">
                    <span className="text-[10px] font-black uppercase tracking-widest text-white/40 block mb-2">Active Driver Profiles</span>
                    <h2 className="text-4xl font-black italic tracking-tight text-white mb-1">
                      {drivers.length}
                    </h2>
                    <p className="text-white/40 text-[10px] font-bold uppercase tracking-wider">
                      {activeDriversInCycleCount} earned in {selectedCycle.label} · Dispatch Thu 23:59 CAT
                    </p>
                  </div>

                  <div className="bg-white/5 border border-white/10 p-6 rounded-[2rem] flex flex-col justify-between">
                    <div>
                      <h3 className="text-xs font-black text-white uppercase tracking-wider mb-2 flex items-center gap-1.5">
                        ⚙️ Compensation Policy (Pricing Config − 5%)
                      </h3>
                      <ul className="space-y-1 text-[11px] font-semibold text-white/50">
                        <li className="flex justify-between">
                          <span>OSM Base Fee (≤ 3 km):</span>
                          <span className="text-white font-bold">{formatCurrency(effectiveRates.baseFee)} / order</span>
                        </li>
                        <li className="flex justify-between">
                          <span>Per KM Rate (&gt; 3 km):</span>
                          <span className="text-white font-bold">+{formatCurrency(effectiveRates.perKmRate)} / km</span>
                        </li>
                        <li className="flex justify-between">
                          <span>Fallback Flat Fee:</span>
                          <span className="text-white font-bold">{formatCurrency(effectiveRates.fallbackFee)} (no GPS)</span>
                        </li>
                        <li className="flex justify-between">
                          <span>Platform Fee:</span>
                          <span className="text-amber-400 font-bold">5% (Online 95% + 85% tips; COD 5% offset)</span>
                        </li>
                      </ul>
                    </div>
                  </div>
                </div>

                {/* Drivers List */}
                <div className="space-y-6">
                  {drivers.length === 0 ? (
                    <div className="text-center py-20 bg-white/5 border border-dashed border-white/10 rounded-[2rem]">
                      <span className="text-4xl">🛵</span>
                      <h3 className="text-lg font-bold text-white mt-4">No Driver Profiles Found</h3>
                      <p className="text-white/40 text-sm max-w-xs mx-auto mt-1">Assign users the 'Driver' role in Team Management to register them here.</p>
                    </div>
                  ) : (
                    driverPayoutData.map(({ driver, dueInfo }) => {
                      const driverUid = driver.uid || driver.id || driver.email || '';
                      const isExpanded = expandedDriverId === driverUid;
                      const hqBank = driver.driverHqId ? driverHqs.find(h => h.id === driver.driverHqId) : undefined;
                      const primaryDriverAmount = selectedCycle.isCurrent ? dueInfo.totalDue : dueInfo.totalCyclePayout;

                      const driverLoc = driverLocations.find(d => d.driverId === driverUid);
                      const isFocusedDriver = focusedDriverId === driverUid;
                      const cardPhone = driver.phone || driverLoc?.driverPhone || '';
                      const movedMs = driverLoc?.lastMovedAtIso ? new Date(driverLoc.lastMovedAtIso).getTime() : 0;
                      const stationaryMins = movedMs > 0 ? Math.max(0, Math.floor((driverCycleNowMs - movedMs) / 60000)) : null;

                      return (
                        <div
                          key={driverUid}
                          id={`admin-driver-card-${driverUid}`}
                          className={cn(
                            "bg-white/5 border rounded-[2.5rem] p-6 sm:p-8 hover:border-white/15 transition-all",
                            isFocusedDriver ? "border-amber-400 ring-2 ring-amber-400/40" : "border-white/10"
                          )}
                        >
                          {/* Driver Info Row */}
                          <div className="flex flex-col lg:flex-row justify-between items-start lg:items-center gap-6 pb-6 border-b border-white/5">
                            <div className="flex items-center gap-4">
                              <div className="w-16 h-16 bg-primary/20 border border-primary/30 rounded-full flex items-center justify-center text-primary font-black text-2xl italic shadow-md">
                                {driver.displayName?.slice(0, 2).toUpperCase() || 'DR'}
                              </div>
                              <div>
                                <div className="flex flex-wrap items-center gap-2">
                                  <h3 className="text-xl font-black text-white uppercase italic">{driver.displayName || 'Unnamed Driver'}</h3>
                                  <span className="px-2.5 py-0.5 rounded-full text-[9px] font-black uppercase bg-amber-500/15 border border-amber-500/30 text-amber-300">
                                    Thursday ERP / CSV
                                  </span>
                                  {driverLoc?.status === 'online' && (
                                    <span className="px-2.5 py-0.5 rounded-full text-[9px] font-black uppercase bg-emerald-500/15 border border-emerald-500/30 text-emerald-300">
                                      Online{stationaryMins !== null && stationaryMins >= 5 ? ` · Stationary ${stationaryMins}m` : ''}
                                    </span>
                                  )}
                                  {driver.driverHqId && (
                                    <span className="px-2.5 py-0.5 rounded-full text-[9px] font-black uppercase bg-indigo-500/15 border border-indigo-500/30 text-indigo-300">
                                      HQ Fleet: {hqBank?.name || driver.driverHqName || 'Registered Driver'}
                                    </span>
                                  )}
                                </div>
                                <p className="text-xs text-white/40 font-bold mt-0.5">{driver.email || 'No Email'} • {cardPhone || 'No Phone'}</p>
                              </div>
                            </div>

                            <div className="flex flex-wrap items-center gap-6 w-full lg:w-auto justify-between lg:justify-end">
                              <div className="text-left lg:text-right">
                                <span className="text-[10px] font-black uppercase tracking-widest text-white/40 block">
                                  {selectedCycle.isCurrent ? `Owed (${selectedCycle.label})` : `Payout (${selectedCycle.label})`}
                                </span>
                                <span className="text-3xl font-black text-white">{formatCurrency(primaryDriverAmount)}</span>
                                <span className="text-[10px] text-white/40 font-bold uppercase block mt-0.5">
                                  {selectedCycle.isCurrent
                                    ? `${dueInfo.unpaidRunsCount} runs (${dueInfo.unpaidOrdersCount} orders) unpaid`
                                    : `${dueInfo.totalCycleRunsCount} runs (${dueInfo.totalCycleOrdersCount} orders) · ${
                                        dueInfo.totalDue > 0
                                          ? `Unpaid: ${formatCurrency(dueInfo.totalDue)}`
                                          : dueInfo.totalCyclePayout > 0
                                            ? 'Settled'
                                            : 'No runs'
                                      }`}
                                </span>
                                {selectedCycle.isCurrent && dueInfo.totalPaidInScope > 0 && (
                                  <span className="text-[10px] text-emerald-400 font-bold block mt-0.5">
                                    Settled early: {formatCurrency(dueInfo.totalPaidInScope)}
                                  </span>
                                )}
                                {dueInfo.totalCodDeductionDue > 0 && (
                                  <span className="text-[10px] text-amber-300 font-bold block mt-0.5">
                                    COD 5% Offset: -{formatCurrency(dueInfo.totalCodDeductionDue)}
                                    {dueInfo.carriedCodDebtBalance > 0 ? ` (${formatCurrency(dueInfo.carriedCodDebtBalance)} carried)` : ''}
                                  </span>
                                )}
                              </div>

                              <div className="flex flex-wrap gap-3">
                                <button
                                  onClick={() => setExpandedDriverId(isExpanded ? null : driverUid)}
                                  className="px-5 py-3 bg-white/5 border border-white/10 text-white rounded-xl font-black text-xs uppercase tracking-wider hover:bg-white/10 transition-all flex items-center gap-2 cursor-pointer"
                                >
                                  {isExpanded ? 'Hide Details' : 'View Deliveries'}
                                </button>
                                
                                <button
                                  disabled={dueInfo.totalDue === 0 || resettingDriverId === driverUid}
                                  onClick={() => handleResetDriverPayout(driverUid, driver.displayName || 'Driver', selectedCycle)}
                                  className="px-5 py-3 bg-red-600 disabled:opacity-40 text-white rounded-xl font-black text-xs uppercase tracking-widest hover:bg-red-500 disabled:hover:bg-red-600 transition-all flex items-center gap-2 shadow-lg shadow-red-900/20 cursor-pointer"
                                >
                                  {resettingDriverId === driverUid ? (
                                    <>
                                      <RefreshCw className="animate-spin" size={14} />
                                      Resetting...
                                    </>
                                  ) : (
                                    <>
                                      💰 Reset to R0
                                    </>
                                  )}
                                </button>
                              </div>
                            </div>
                          </div>

                          {/* Banking & Phone Details Section */}
                          <div className="mt-4 pt-4 border-t border-white/5 grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                            <div className="bg-[#111] p-4 rounded-2xl border border-white/5 space-y-2">
                              <span className="text-[10px] font-black uppercase tracking-widest text-primary block">
                                📞 Contact &amp; Payout Process
                              </span>
                              <div className="flex flex-col gap-1 text-white/70">
                                <div className="flex justify-between">
                                  <span>Phone (Updated):</span>
                                  {cardPhone ? (
                                    <a href={`tel:${cardPhone}`} className="font-bold text-amber-300 hover:underline">
                                      {cardPhone}
                                    </a>
                                  ) : (
                                    <span className="font-bold text-white">Not provided</span>
                                  )}
                                </div>
                                <div className="flex justify-between">
                                  <span>Email:</span>
                                  {driver.email ? (
                                    <a href={`mailto:${driver.email}`} className="font-semibold text-white/75 hover:underline">
                                      {driver.email}
                                    </a>
                                  ) : (
                                    <span className="font-semibold text-white/50">N/A</span>
                                  )}
                                </div>
                                <div className="flex justify-between items-center pt-1">
                                  <span>Payout Process:</span>
                                  <span className="text-[10px] font-bold text-amber-400">
                                    Thursday ERP / Capitec CSV (Weekly 23:59 CAT)
                                  </span>
                                </div>
                              </div>
                            </div>

                            {(() => {
                              const effectiveBankName = hqBank?.bankName || driver.bankName;
                              const effectiveAccountHolder = hqBank?.accountHolder || driver.accountHolder;
                              const effectiveAccountNumber = hqBank?.accountNumber || driver.accountNumber;
                              const effectiveBranchCode = hqBank?.branchCode || driver.branchCode;
                              return (
                                <div className="bg-[#111] p-4 rounded-2xl border border-white/5 space-y-2">
                                  <div className="flex justify-between items-center gap-2">
                                    <span className="text-[10px] font-black uppercase tracking-widest text-emerald-400 block">
                                      🏦 Banking details for Thursday ERP / CSV {hqBank ? '(Shared HQ Account)' : ''}
                                    </span>
                                    {effectiveBankName && effectiveAccountNumber ? (
                                      <span className="px-1.5 py-0.5 bg-emerald-500/10 border border-emerald-500/20 text-emerald-400 text-[8px] font-black uppercase rounded">
                                        Ready
                                      </span>
                                    ) : (
                                      <span className="px-1.5 py-0.5 bg-amber-500/10 border border-amber-500/20 text-amber-400 text-[8px] font-black uppercase rounded">
                                        Missing
                                      </span>
                                    )}
                                  </div>
                                  {effectiveBankName && effectiveAccountNumber ? (
                                    <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-white/70">
                                      <div className="flex flex-col">
                                        <span className="text-[9px] text-white/30 uppercase font-bold">Bank Name</span>
                                        <span className="font-bold text-white text-[13px]">{effectiveBankName}</span>
                                      </div>
                                      <div className="flex flex-col">
                                        <span className="text-[9px] text-white/30 uppercase font-bold">Account Holder</span>
                                        <span className="font-bold text-white text-[13px]">{effectiveAccountHolder}</span>
                                      </div>
                                      <div className="flex flex-col mt-1">
                                        <span className="text-[9px] text-white/30 uppercase font-bold">Account Number</span>
                                        <span className="font-mono font-bold text-white text-[13px]">{effectiveAccountNumber}</span>
                                      </div>
                                      <div className="flex flex-col mt-1">
                                        <span className="text-[9px] text-white/30 uppercase font-bold">Branch Code</span>
                                        <span className="font-mono font-bold text-white text-[13px]">{effectiveBranchCode || 'N/A'}</span>
                                      </div>
                                    </div>
                                  ) : (
                                    <div className="text-white/40 italic text-center py-2 text-[11px] font-semibold">
                                      {driver.driverHqId ? 'No shared banking details added on HQ portal yet.' : 'No banking details provided by driver yet.'}
                                    </div>
                                  )}
                                </div>
                              );
                            })()}
                          </div>

                          {/* Expanded Details Section */}
                          {isExpanded && (
                            <div className="pt-6 space-y-6 animate-in slide-in-from-top-3 duration-300">
                              {/* Unpaid Runs Details */}
                              <div>
                                <h4 className="text-sm font-black text-white uppercase tracking-wider mb-4 flex items-center gap-2">
                                  <Clock size={16} className="text-primary" /> Unpaid Deliveries in {selectedCycle.label} ({dueInfo.unpaidRunsCount})
                                </h4>
                                {dueInfo.unpaidRuns.length === 0 ? (
                                  <div className="p-6 bg-white/5 rounded-2xl text-center border border-dashed border-white/5 text-white/40 text-xs font-semibold">
                                    No unpaid completed deliveries in {selectedCycle.label}. Balance is clean!
                                  </div>
                                ) : (
                                  <div className="space-y-4">
                                    {dueInfo.unpaidRuns.map((run, index) => (
                                      <div key={run.id || `unpaid-run-${index}`} className="bg-white/5 p-5 rounded-2xl border border-white/5 space-y-4">
                                        <div className="flex justify-between items-start border-b border-white/5 pb-3">
                                          <div>
                                            <span className="text-xs font-black text-primary uppercase tracking-widest">Run #{dueInfo.unpaidRuns.length - index}</span>
                                            <span className="text-[10px] text-white/45 block mt-0.5">
                                              Completed: {new Date(run.timeEnd).toLocaleString('en-ZA', { dateStyle: 'medium', timeStyle: 'short' })}
                                            </span>
                                          </div>
                                          <div className="text-right">
                                            <span className={cn(
                                              'text-lg font-black block',
                                              run.payout < 0 ? 'text-amber-400' : 'text-white'
                                            )}>
                                              {run.payout < 0 ? `-${formatCurrency(Math.abs(run.payout))}` : formatCurrency(run.payout)}
                                            </span>
                                            <span className="text-[9px] text-white/40 font-bold uppercase tracking-widest">
                                              Grouped Batch ({run.orders.length} order{run.orders.length > 1 ? 's' : ''})
                                            </span>
                                          </div>
                                        </div>

                                        {/* Detailed Pricing Transparency Breakdown */}
                                        <div className="bg-white/[0.02] border border-white/5 rounded-2xl p-4 mb-4 grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs font-semibold text-white/70">
                                          <div className="space-y-1.5">
                                            <span className="text-[9px] font-black uppercase text-white/40 tracking-widest block mb-1">Fee Breakdown (Pricing Config)</span>
                                            <div className="flex justify-between">
                                              <span className="text-white/50">OSM Base Fee (First 3km):</span>
                                              <span className="text-white font-bold">{formatCurrency(run.basePayout)}</span>
                                            </div>
                                            <div className="flex justify-between">
                                              <span className="text-white/50">Extra Distance (&gt; 3km):</span>
                                              <span className="text-emerald-400 font-bold">+{formatCurrency(run.extraDistancePayout)}</span>
                                            </div>
                                            <div className="flex justify-between border-t border-white/5 pt-1">
                                              <span className="text-white/60">Gross Delivery Earnings:</span>
                                              <span className="text-white font-bold">{formatCurrency(run.grossDeliveryEarnings)}</span>
                                            </div>
                                            <div className="flex justify-between text-amber-400">
                                              <span>Platform Fee (5%):</span>
                                              <span className="font-bold">-{formatCurrency(run.platformFee)}</span>
                                            </div>
                                            <div className="flex justify-between text-emerald-400">
                                              <span>Net Delivery Pay (95%):</span>
                                              <span className="font-bold">{formatCurrency(run.netDeliveryEarnings)}</span>
                                            </div>
                                            {run.customerTips !== undefined && run.customerTips > 0 && (
                                              <div className="flex justify-between text-emerald-400">
                                                <span>Customer Tips (85%):</span>
                                                <span className="font-bold">+{formatCurrency(run.customerTips)}</span>
                                              </div>
                                            )}
                                            {run.codPlatformDeduction > 0 && (
                                              <div className="flex justify-between text-amber-400 border-t border-white/5 pt-1">
                                                <span>COD 5% Platform Deduction ({run.codOrdersCount} COD):</span>
                                                <span className="font-bold">-{formatCurrency(run.codPlatformDeduction)}</span>
                                              </div>
                                            )}
                                          </div>
                                          <div className="space-y-1.5 border-t sm:border-t-0 sm:border-l border-white/5 pt-3 sm:pt-0 sm:pl-4">
                                            <span className="text-[9px] font-black uppercase text-white/40 tracking-widest block mb-1">Route &amp; Paystack Share</span>
                                            <div className="flex justify-between">
                                              <span className="text-white/50">Total OSM route:</span>
                                              <span className="text-white font-bold">{run.totalDistance} km</span>
                                            </div>
                                            {run.paystackFeeTotal > 0 && (
                                              <>
                                                <div className="flex justify-between text-amber-500">
                                                  <span>Total Paystack fee:</span>
                                                  <span className="font-bold">{formatCurrency(run.paystackFeeTotal)}</span>
                                                </div>
                                                <div className="flex justify-between text-emerald-400">
                                                  <span>Driver's Paystack share:</span>
                                                  <span className="font-extrabold">R0.00 (Excluded)</span>
                                                </div>
                                              </>
                                            )}
                                          </div>
                                        </div>

                                        <div className="space-y-2">
                                          {run.orders.map((order, oIdx) => (
                                            <div key={order.id || `run-order-${oIdx}`} className="p-3 bg-[#111] border border-white/5 rounded-xl flex justify-between items-center text-xs">
                                              <div>
                                                <div className="flex items-center gap-2">
                                                  <span className="font-bold text-white/80">#{order.id.slice(-6).toUpperCase()}</span>
                                                  <span className="px-1.5 py-0.5 bg-primary/10 border border-primary/20 text-primary text-[9px] font-black uppercase rounded">
                                                    {order.restaurantName}
                                                  </span>
                                                  {(order.paymentMethod === 'cod' || order.isCod) && (
                                                    <span className="px-1.5 py-0.5 bg-amber-500/15 border border-amber-500/30 text-amber-300 text-[9px] font-black uppercase rounded">
                                                      COD
                                                    </span>
                                                  )}
                                                </div>
                                                <p className="font-semibold text-white/60 mt-1">Customer: {order.customerName} • {order.location.address}</p>
                                              </div>
                                              <span className="text-[10px] text-white/40">
                                                Delivered: {order.deliveredAt ? new Date(order.deliveredAt).toLocaleTimeString('en-ZA', { hour: '2-digit', minute: '2-digit' }) : 'N/A'}
                                              </span>
                                            </div>
                                          ))}
                                        </div>
                                      </div>
                                    ))}
                                  </div>
                                )}
                              </div>

                              {/* Paid Runs History */}
                              {dueInfo.paidRuns.length > 0 && (
                                <div className="pt-4 border-t border-white/5">
                                  <h4 className="text-sm font-black text-white/70 uppercase tracking-wider mb-4 flex items-center gap-2">
                                    <CheckCircle size={16} className="text-emerald-500" /> Paid History ({dueInfo.paidRuns.length})
                                  </h4>
                                  <div className="grid grid-cols-1 gap-3">
                                    {dueInfo.paidRuns.map((run, index) => (
                                      <div key={run.id || `paid-run-${index}`} className="p-5 bg-white/5 rounded-2xl border border-white/5 opacity-80 hover:opacity-100 transition-opacity space-y-3">
                                        <div className="flex justify-between items-center">
                                          <div>
                                            <span className="text-xs font-black text-white/70 block">Payout Run #{dueInfo.paidRuns.length - index}</span>
                                            <span className="text-[10px] text-white/45 block mt-0.5">
                                              {run.orders.length} order{run.orders.length > 1 ? 's' : ''} • Paid
                                            </span>
                                          </div>
                                          <div className="text-right">
                                            <span className={cn(
                                              'text-md font-black block',
                                              run.payout < 0 ? 'text-amber-400' : 'text-emerald-400'
                                            )}>
                                              {run.payout < 0 ? `-${formatCurrency(Math.abs(run.payout))}` : formatCurrency(run.payout)}
                                            </span>
                                          </div>
                                        </div>

                                        {/* Detailed Pricing Transparency Breakdown */}
                                        <div className="bg-white/[0.02] border border-white/5 rounded-2xl p-4 grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs font-semibold text-white/50">
                                          <div className="space-y-1.5">
                                            <span className="text-[9px] font-black uppercase text-white/30 tracking-widest block mb-1">Fee Breakdown (Pricing Config)</span>
                                            <div className="flex justify-between">
                                              <span>OSM Base Fee (First 3km):</span>
                                              <span className="text-white/70 font-bold">{formatCurrency(run.basePayout)}</span>
                                            </div>
                                            <div className="flex justify-between">
                                              <span>Extra Distance (&gt; 3km):</span>
                                              <span className="text-emerald-400/80 font-bold">+{formatCurrency(run.extraDistancePayout)}</span>
                                            </div>
                                            <div className="flex justify-between border-t border-white/5 pt-1">
                                              <span>Gross Delivery Earnings:</span>
                                              <span className="text-white/70 font-bold">{formatCurrency(run.grossDeliveryEarnings)}</span>
                                            </div>
                                            <div className="flex justify-between text-amber-400/80">
                                              <span>Platform Fee (5%):</span>
                                              <span className="font-bold">-{formatCurrency(run.platformFee)}</span>
                                            </div>
                                            <div className="flex justify-between text-emerald-400/80">
                                              <span>Net Delivery Pay (95%):</span>
                                              <span className="font-bold">{formatCurrency(run.netDeliveryEarnings)}</span>
                                            </div>
                                            {run.customerTips !== undefined && run.customerTips > 0 && (
                                              <div className="flex justify-between text-emerald-400/80">
                                                <span>Customer Tips (85%):</span>
                                                <span className="font-bold">+{formatCurrency(run.customerTips)}</span>
                                              </div>
                                            )}
                                            {run.codPlatformDeduction > 0 && (
                                              <div className="flex justify-between text-amber-400/80 border-t border-white/5 pt-1">
                                                <span>COD 5% Platform Deduction ({run.codOrdersCount} COD):</span>
                                                <span className="font-bold">-{formatCurrency(run.codPlatformDeduction)}</span>
                                              </div>
                                            )}
                                          </div>
                                          <div className="space-y-1.5 border-t sm:border-t-0 sm:border-l border-white/5 pt-3 sm:pt-0 sm:pl-4">
                                            <span className="text-[9px] font-black uppercase text-white/30 tracking-widest block mb-1">Route &amp; Paystack Share</span>
                                            <div className="flex justify-between">
                                              <span>Total OSM route:</span>
                                              <span className="text-white/70 font-bold">{run.totalDistance} km</span>
                                            </div>
                                            {run.paystackFeeTotal > 0 && (
                                              <>
                                                <div className="flex justify-between text-amber-500/80">
                                                  <span>Total Paystack fee:</span>
                                                  <span className="font-bold">{formatCurrency(run.paystackFeeTotal)}</span>
                                                </div>
                                                <div className="flex justify-between text-emerald-400/80">
                                                  <span>Driver's Paystack share:</span>
                                                  <span className="font-extrabold">R0.00 (Excluded)</span>
                                                </div>
                                              </>
                                            )}
                                          </div>
                                        </div>
                                      </div>
                                    ))}
                                  </div>
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>
              </>
            );
          })()}
        </div>
      )}

      {activeTab === 'support' && (() => {
        const pendingAdRefunds = adImages.filter(ad => ad.status === 'rejected' && ad.refundStatus !== 'resolved');
        const resolvedAdRefunds = adImages.filter(ad => ad.status === 'rejected' && ad.refundStatus === 'resolved');
        const pendingOrders = cancellationAlerts.filter(a => a.status === 'pending');
        const resolvedOrders = cancellationAlerts.filter(a => a.status === 'resolved');
        const requestedDuplicateRefunds = duplicatePaymentAlerts.filter(d => d.status === 'refund_requested');
        const awaitingCustomerDuplicateChecks = duplicatePaymentAlerts.filter(d => d.status === 'pending_customer_choice');
        const resolvedDuplicateRefunds = duplicatePaymentAlerts.filter(d => d.status === 'refunded' || d.status === 'resolved_manually');

        return (
          <div className="space-y-8">
            {refundFeedbackBanner && (
              <div className={cn(
                "p-4 rounded-2xl border flex items-center justify-between gap-3 text-xs font-bold",
                refundFeedbackBanner.type === 'success'
                  ? "bg-emerald-50 border-emerald-200 text-emerald-800"
                  : "bg-red-50 border-red-200 text-red-700"
              )}>
                <div className="flex items-center gap-2">
                  {refundFeedbackBanner.type === 'success' ? <CheckCircle size={16} /> : <TriangleAlert size={16} />}
                  <span>{refundFeedbackBanner.text}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setRefundFeedbackBanner(null)}
                  className="p-1 hover:bg-black/5 rounded-lg cursor-pointer"
                >
                  <X size={14} />
                </button>
              </div>
            )}
            <div className="space-y-4">
              <div className="flex items-center gap-2 border-b border-stone-100 pb-1 flex-wrap">
                <button 
                  onClick={() => setRefundHistoryTab('pending')}
                  className={cn(
                    "px-4 py-2 text-sm font-bold transition-all border-b-2",
                    refundHistoryTab === 'pending' ? "border-red-500 text-red-600" : "border-transparent text-stone-400 hover:text-stone-600"
                  )}
                >
                  Pending Refunds ({pendingOrders.length + requestedDuplicateRefunds.length + pendingAdRefunds.length})
                </button>
                <button 
                  onClick={() => setRefundHistoryTab('resolved')}
                  className={cn(
                    "px-4 py-2 text-sm font-bold transition-all border-b-2",
                    refundHistoryTab === 'resolved' ? "border-green-500 text-green-600" : "border-transparent text-stone-400 hover:text-stone-600"
                  )}
                >
                  Refund History & Ledger ({resolvedOrders.length + resolvedDuplicateRefunds.length + resolvedAdRefunds.length})
                </button>
              </div>

              {refundHistoryTab === 'pending' ? (
                <>
                  {pendingOrders.length === 0 && requestedDuplicateRefunds.length === 0 && awaitingCustomerDuplicateChecks.length === 0 && pendingAdRefunds.length === 0 ? (
                    <div className="text-center py-20 bg-stone-50 rounded-3xl border-2 border-dashed border-stone-200">
                      <p className="text-stone-400 font-bold">No pending refunds!</p>
                    </div>
                  ) : (
                    <div className="space-y-8">
                      {requestedDuplicateRefunds.length > 0 && (
                        <div className="space-y-4">
                          <div className="bg-indigo-50 p-4 rounded-3xl border border-indigo-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                            <h2 className="text-xl font-extrabold text-indigo-900 flex items-center gap-2">
                              <CreditCard size={20} className="text-indigo-600" />
                              Duplicate / Multi-Charge Refunds Requested by Customers ({requestedDuplicateRefunds.length})
                            </h2>
                            <span className="text-[11px] font-bold text-indigo-700 bg-white px-3 py-1 rounded-full border border-indigo-200">
                              Active order excluded · Restaurant split protected via Ledger
                            </span>
                          </div>

                          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                            {requestedDuplicateRefunds.map((dup) => {
                              const restObj = restaurants.find(r => r.id === dup.restaurantId);
                              const currentRestDebt = Number(restObj?.pendingRefundDebt || 0);
                              return (
                                <div key={dup.id} className="bg-white p-6 rounded-3xl border-2 border-indigo-200 shadow-sm relative overflow-hidden">
                                  <div className="absolute top-0 right-0 px-3 py-1.5 bg-indigo-600 text-white rounded-bl-2xl text-[10px] font-black uppercase tracking-tight">
                                    Customer Requested Refund
                                  </div>
                                  <div className="flex items-center gap-4 mb-4">
                                    <div className="w-12 h-12 bg-indigo-100 text-indigo-700 rounded-2xl flex items-center justify-center shrink-0">
                                      <RotateCcw size={22} />
                                    </div>
                                    <div>
                                      <h3 className="font-bold text-text-main">
                                        Refund Extra Charge • {formatCurrency(dup.extraAmount)}
                                      </h3>
                                      <p className="text-xs text-text-dim">
                                        {dup.customerName} • {dup.restaurantName}
                                      </p>
                                    </div>
                                  </div>

                                  <div className="bg-emerald-50 border border-emerald-200 rounded-2xl p-3 mb-3 text-xs space-y-1">
                                    <div className="text-[10px] font-black uppercase text-emerald-800">
                                      Active Order Excluded (Keep Intact)
                                    </div>
                                    <div className="flex justify-between font-bold text-emerald-950">
                                      <span>Order #{dup.activeOrderId.slice(-6).toUpperCase()}</span>
                                      <span>{formatCurrency(dup.activeOrderAmount)}</span>
                                    </div>
                                    <div className="font-mono text-[10px] text-emerald-800 break-all">
                                      Active Ref: {dup.activeOrderReference}
                                    </div>
                                  </div>

                                  <div className="bg-stone-50 border border-stone-200 rounded-2xl p-3 mb-4 text-xs space-y-1.5">
                                    <div className="flex justify-between">
                                      <span className="text-text-dim">Exact Amount to Refund:</span>
                                      <span className="font-black text-red-600">{formatCurrency(dup.extraAmount)}</span>
                                    </div>
                                    <div className="flex justify-between gap-2">
                                      <span className="text-text-dim shrink-0">Extra Paystack Ref:</span>
                                      <span className="font-mono text-[11px] font-bold bg-white border border-stone-200 px-2 py-0.5 rounded text-right break-all">
                                        {dup.extraPaystackReference}
                                      </span>
                                    </div>
                                    <div className="flex justify-between">
                                      <span className="text-text-dim">Subaccount Split Recovery:</span>
                                      <span className="font-bold text-indigo-800">
                                        {dup.hasSubaccountSplit
                                          ? `${formatCurrency(dup.estimatedRestaurantSubaccountShare)} → Restaurant Ledger`
                                          : 'R0.00 (No subaccount split)'}
                                      </span>
                                    </div>
                                    {currentRestDebt > 0 && (
                                      <div className="flex justify-between text-[11px] text-indigo-700 pt-1 border-t border-stone-200">
                                        <span>Current {dup.restaurantName} Recovery Debt:</span>
                                        <span className="font-bold">{formatCurrency(currentRestDebt)}</span>
                                      </div>
                                    )}
                                  </div>

                                  <div className="flex flex-col sm:flex-row gap-2">
                                    <button
                                      type="button"
                                      onClick={() => openDuplicateRefundModal(dup, 'paystack')}
                                      className="flex-1 bg-red-600 hover:bg-red-700 text-white py-3 px-3 rounded-xl font-bold text-xs flex items-center justify-center gap-2 shadow-sm transition-colors cursor-pointer"
                                    >
                                      <RotateCcw size={14} /> Refund via Paystack & Protect Ledger
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => openDuplicateRefundModal(dup, 'manual_ledger_only')}
                                      className="py-3 px-3 rounded-xl font-bold text-xs bg-indigo-50 hover:bg-indigo-100 text-indigo-800 border border-indigo-200 flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                                      title="Use if you already refunded this transaction inside Paystack Dashboard and only need to record the restaurant recovery ledger debt."
                                    >
                                      <Landmark size={14} /> Mark Manual + Ledger
                                    </button>
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      )}

                      {awaitingCustomerDuplicateChecks.length > 0 && (
                        <div className="space-y-3">
                          <div className="bg-amber-50 p-3.5 rounded-2xl border border-amber-200 flex items-center justify-between">
                            <h3 className="text-sm font-extrabold text-amber-900 flex items-center gap-2">
                              <Clock size={16} className="text-amber-600" />
                              Extra Charges Awaiting Customer Confirmation ({awaitingCustomerDuplicateChecks.length})
                            </h3>
                            <span className="text-[11px] font-semibold text-amber-800">
                              Customer asked via push & Order Tracker if intentional
                            </span>
                          </div>
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                            {awaitingCustomerDuplicateChecks.map((dup) => (
                              <div key={dup.id} className="bg-white p-4 rounded-2xl border border-amber-200 text-xs space-y-2 shadow-sm">
                                <div className="flex justify-between items-start gap-2">
                                  <div>
                                    <div className="font-bold text-text-main">
                                      {dup.customerName} • Extra {formatCurrency(dup.extraAmount)}
                                    </div>
                                    <div className="text-text-dim">
                                      Active Order #{dup.activeOrderId.slice(-6).toUpperCase()} ({formatCurrency(dup.activeOrderAmount)}) • {dup.restaurantName}
                                    </div>
                                  </div>
                                  <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 font-bold text-[10px]">
                                    Awaiting Reply
                                  </span>
                                </div>
                                <div className="font-mono text-[10px] text-stone-600 bg-stone-50 p-2 rounded-xl border border-stone-100 break-all">
                                  Extra Ref: {dup.extraPaystackReference} | Active Ref (excluded): {dup.activeOrderReference}
                                </div>
                                <div className="flex justify-end">
                                  <button
                                    type="button"
                                    onClick={() => openDuplicateRefundModal(dup, 'paystack')}
                                    className="px-3 py-1.5 rounded-xl bg-stone-900 hover:bg-stone-800 text-white font-bold text-[11px] cursor-pointer"
                                  >
                                    Issue Duplicate Refund Now
                                  </button>
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      {pendingOrders.length > 0 && (
                        <div className="space-y-4">
                          <div className="bg-red-50 p-4 rounded-3xl border border-red-100 flex items-center justify-between">
                            <h2 className="text-xl font-extrabold text-red-700 flex items-center gap-2">
                              <TriangleAlert size={20} />
                              Immediate Action: Cancelled Orders (Refunds Required)
                            </h2>
                          </div>
                          
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                            {pendingOrders.map((alert, aIdx) => {
                              const matchingOrder = orders.find(o => o.id === alert.orderId);
                              const canRefundInApp = Boolean(
                                matchingOrder &&
                                matchingOrder.paymentMethod === 'online' &&
                                matchingOrder.paystackReference &&
                                !['pending', 'processing', 'processed'].includes((matchingOrder.refundStatus || '').toLowerCase())
                              );
                              return (
                              <div key={alert.id || `pending-alert-${aIdx}`} className="bg-white p-6 rounded-3xl border border-red-200 shadow-sm relative overflow-hidden">
                                <div className="absolute top-0 right-0 p-3 bg-red-50 rounded-bl-2xl text-[10px] font-black text-red-600 uppercase tracking-tighter">
                                  Cancellation Alert
                                </div>
                                <div className="flex items-center gap-4 mb-4">
                                  <div className="w-12 h-12 bg-red-100 text-red-600 rounded-2xl flex items-center justify-center shrink-0">
                                    <RefreshCw size={24} />
                                  </div>
                                  <div>
                                    <h3 className="font-bold text-text-main">Refund Order #{alert.orderId.slice(-6).toUpperCase()}</h3>
                                    <p className="text-xs text-text-dim">Cancelled by: {alert.restaurantName}</p>
                                  </div>
                                </div>
                                
                                <div className="space-y-3 mb-6">
                                  <div className="flex justify-between text-sm">
                                    <span className="text-text-dim">Customer:</span>
                                    <span className="font-bold">{alert.customerName}</span>
                                  </div>
                                  <div className="flex justify-between text-sm">
                                    <span className="text-text-dim">Amount:</span>
                                    <span className="font-bold text-red-600">{formatCurrency(alert.totalAmount)}</span>
                                  </div>
                                  <div className="flex justify-between text-sm">
                                    <span className="text-text-dim">Paystack Ref:</span>
                                    <span className="font-mono text-[11px] font-bold bg-stone-100 px-2 rounded">{alert.paystackReference}</span>
                                  </div>
                                </div>

                                <div className="flex flex-wrap gap-2">
                                  {canRefundInApp && matchingOrder ? (
                                    <button
                                      type="button"
                                      onClick={() => openPaystackRefundModal(matchingOrder, alert.id)}
                                      className="flex-1 bg-red-600 hover:bg-red-700 text-white py-3 px-3 rounded-xl font-bold text-xs flex items-center justify-center gap-2 shadow-sm transition-colors cursor-pointer"
                                    >
                                      <RotateCcw size={14} /> Refund via Paystack
                                    </button>
                                  ) : (
                                    <a 
                                      href="https://dashboard.paystack.com/#/transactions" 
                                      target="_blank" 
                                      rel="noopener noreferrer"
                                      className="flex-1 bg-primary text-white py-3 px-3 rounded-xl font-bold text-xs flex items-center justify-center gap-2"
                                    >
                                      <CreditCard size={14} /> Open Paystack
                                    </a>
                                  )}
                                  <button 
                                    disabled={loadingAlertId === alert.id}
                                    onClick={async () => {
                                      console.log('Mark Refunded clicked for alert:', alert.id);
                                      const isAlreadyConfirming = loadingAlertId === `confirm_${alert.id}`;
                                      
                                      if (!isAlreadyConfirming) {
                                        setLoadingAlertId(`confirm_${alert.id}`);
                                        setTimeout(() => {
                                          setLoadingAlertId(current => current === `confirm_${alert.id}` ? null : current);
                                        }, 3000);
                                        return;
                                      }

                                      setLoadingAlertId(alert.id);
                                      try {
                                        await updateDoc(doc(db, 'cancellation_alerts', alert.id), { 
                                          status: 'resolved', 
                                          resolvedAt: new Date().toISOString() 
                                        });
                                        setRefundHistoryTab('resolved');
                                      } catch (error) {
                                        console.error('Error marking as refunded:', error);
                                        handleFirestoreError(error, OperationType.UPDATE, `cancellation_alerts/${alert.id}`);
                                        appToast('Failed to mark as refunded. Please check console for details.');
                                      } finally {
                                        setLoadingAlertId(null);
                                      }
                                    }}
                                    className={cn(
                                      "flex-1 py-3 px-3 rounded-xl font-bold text-xs flex items-center justify-center gap-2 transition-all cursor-pointer",
                                      loadingAlertId === `confirm_${alert.id}` 
                                        ? "bg-orange-100 text-orange-700 border border-orange-200"
                                        : "bg-green-50 text-green-700 border border-green-200 hover:bg-green-100",
                                      (loadingAlertId === alert.id) && "opacity-50 cursor-not-allowed"
                                    )}
                                  >
                                    {loadingAlertId === alert.id ? (
                                      <Loader2 size={14} className="animate-spin" />
                                    ) : loadingAlertId === `confirm_${alert.id}` ? (
                                      <TriangleAlert size={14} />
                                    ) : (
                                      <CheckCircle size={14} />
                                    )}
                                    {loadingAlertId === `confirm_${alert.id}` ? "Confirm Resolved?" : "Mark Resolved Manually"}
                                  </button>
                                </div>
                              </div>
                            );
                            })}
                          </div>
                        </div>
                      )}

                      {pendingAdRefunds.length > 0 && (
                        <div className="space-y-4 pt-6 border-t border-stone-100">
                          <div className="bg-amber-50 p-4 rounded-3xl border border-amber-100 flex items-center justify-between">
                            <h2 className="text-xl font-extrabold text-amber-700 flex items-center gap-2">
                              <TriangleAlert size={20} />
                              Disapproved Promotional Ads (Refunds Required)
                            </h2>
                          </div>

                          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                            {pendingAdRefunds.map((ad, adIdx) => (
                              <div key={ad.id || `pending-ad-${adIdx}`} className="bg-white p-6 rounded-3xl border border-amber-200 shadow-sm relative overflow-hidden flex flex-col justify-between">
                                <div className="absolute top-0 right-0 p-3 bg-amber-50 rounded-bl-2xl text-[10px] font-black text-amber-600 uppercase tracking-tighter">
                                  Ad Banner Refund
                                </div>
                                
                                <div>
                                  <div className="flex items-center gap-4 mb-4">
                                    <div className="w-14 h-10 bg-amber-100 rounded-lg overflow-hidden shrink-0 border border-amber-200">
                                      <img src={ad.imageUrl} className="w-full h-full object-cover" referrerPolicy="no-referrer" />
                                    </div>
                                    <div>
                                      <h3 className="font-bold text-text-main">Refund Ad for {ad.restaurantName}</h3>
                                      <p className="text-xs text-text-dim">Rejected on: {ad.rejectedAt ? new Date(ad.rejectedAt).toLocaleDateString() : 'Recently'}</p>
                                    </div>
                                  </div>

                                  <div className="space-y-3 mb-6">
                                    <div className="flex justify-between text-sm">
                                      <span className="text-text-dim">Business:</span>
                                      <span className="font-bold">{ad.restaurantName}</span>
                                    </div>
                                    <div className="flex justify-between text-sm">
                                      <span className="text-text-dim">Refund Amount:</span>
                                      <span className="font-bold text-amber-600">{formatCurrency(ad.pricePaid || ad.price || 0)}</span>
                                    </div>
                                    <div className="flex justify-between text-sm">
                                      <span className="text-text-dim">Paystack Ref:</span>
                                      <span className="font-mono text-[11px] font-bold bg-stone-100 px-2 rounded">{ad.paystackReference || 'N/A'}</span>
                                    </div>
                                  </div>
                                </div>

                                <div className="flex gap-2">
                                  {ad.paystackReference ? (
                                    <a 
                                      href="https://dashboard.paystack.com/#/transactions" 
                                      target="_blank" 
                                      rel="noopener noreferrer"
                                      className="flex-1 bg-stone-800 text-white py-3 rounded-xl font-bold text-xs flex items-center justify-center gap-2 hover:bg-stone-900 transition-colors"
                                    >
                                      <CreditCard size={14} /> Open Paystack
                                    </a>
                                  ) : (
                                    <div className="flex-1 bg-stone-100 text-stone-400 py-3 rounded-xl font-bold text-xs flex items-center justify-center gap-2">
                                      <CreditCard size={14} /> No Reference
                                    </div>
                                  )}
                                  <button 
                                    disabled={loadingAlertId === ad.id}
                                    onClick={async () => {
                                      const isAlreadyConfirming = loadingAlertId === `confirm_${ad.id}`;
                                      if (!isAlreadyConfirming) {
                                        setLoadingAlertId(`confirm_${ad.id}`);
                                        setTimeout(() => {
                                          setLoadingAlertId(current => current === `confirm_${ad.id}` ? null : current);
                                        }, 3000);
                                        return;
                                      }

                                      setLoadingAlertId(ad.id);
                                      try {
                                        await updateDoc(doc(db, 'ad_images', ad.id), { 
                                          refundStatus: 'resolved', 
                                          refundedAt: new Date().toISOString(),
                                          updatedAt: new Date().toISOString()
                                        });
                                        setRefundHistoryTab('resolved');
                                      } catch (error) {
                                        console.error('Error marking ad as refunded:', error);
                                        appToast('Failed to mark as refunded.');
                                      } finally {
                                        setLoadingAlertId(null);
                                      }
                                    }}
                                    className={cn(
                                      "flex-1 py-3 rounded-xl font-bold text-xs flex items-center justify-center gap-2 transition-all",
                                      loadingAlertId === `confirm_${ad.id}` 
                                        ? "bg-orange-100 text-orange-700 border border-orange-200"
                                        : "bg-green-50 text-green-700 border border-green-200 hover:bg-green-100",
                                      (loadingAlertId === ad.id) && "opacity-50 cursor-not-allowed"
                                    )}
                                  >
                                    {loadingAlertId === ad.id ? (
                                      <Loader2 size={14} className="animate-spin" />
                                    ) : loadingAlertId === `confirm_${ad.id}` ? (
                                      <TriangleAlert size={14} />
                                    ) : (
                                      <CheckCircle size={14} />
                                    )}
                                    {loadingAlertId === `confirm_${ad.id}` ? "Confirm Refund?" : "Mark Refunded"}
                                  </button>
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </>
              ) : (
                <div className="space-y-8">
                  {resolvedOrders.length === 0 && resolvedDuplicateRefunds.length === 0 && resolvedAdRefunds.length === 0 && refundLedgerEntries.length === 0 ? (
                    <div className="text-center py-20 bg-stone-50 rounded-3xl border-2 border-dashed border-stone-200">
                      <p className="text-stone-400 font-bold">No refund history yet.</p>
                    </div>
                  ) : (
                    <div className="space-y-8">
                      {resolvedDuplicateRefunds.length > 0 && (
                        <div className="space-y-4">
                          <h3 className="text-lg font-bold text-text-dim">Resolved Duplicate Payment Refunds</h3>
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                            {resolvedDuplicateRefunds.map((dup) => (
                              <div key={dup.id} className="bg-white p-6 rounded-3xl border border-indigo-200 shadow-sm relative">
                                <div className="absolute top-0 right-0 p-3 bg-emerald-50 rounded-bl-2xl text-[10px] font-black text-emerald-700 uppercase tracking-tighter">
                                  {dup.actionMode === 'manual_ledger_only' ? 'Manual + Ledger' : `Paystack: ${dup.refundStatus || 'refunded'}`}
                                </div>
                                <div className="flex items-center gap-4 mb-4">
                                  <div className="w-12 h-12 bg-emerald-100 text-emerald-700 rounded-2xl flex items-center justify-center shrink-0">
                                    <CheckCircle size={24} />
                                  </div>
                                  <div>
                                    <h3 className="font-bold text-text-main">Extra Charge Refunded ({formatCurrency(dup.refundAmount ?? dup.extraAmount)})</h3>
                                    <p className="text-xs text-text-dim">{dup.customerName} • Kept Order #{dup.activeOrderId.slice(-6).toUpperCase()}</p>
                                  </div>
                                </div>
                                <div className="space-y-2 text-xs">
                                  <div className="flex justify-between">
                                    <span className="text-text-dim">Extra Ref Refunded:</span>
                                    <span className="font-mono font-bold bg-stone-100 px-2 rounded">{dup.extraPaystackReference}</span>
                                  </div>
                                  <div className="flex justify-between">
                                    <span className="text-text-dim">Active Ref Preserved:</span>
                                    <span className="font-mono font-bold text-emerald-700">{dup.activeOrderReference}</span>
                                  </div>
                                  {typeof dup.refundRestaurantDebtCharged === 'number' && dup.refundRestaurantDebtCharged > 0 && (
                                    <div className="flex justify-between pt-2 border-t border-stone-100 text-indigo-700 font-bold">
                                      <span>Added to {dup.restaurantName} Ledger Debt:</span>
                                      <span>{formatCurrency(dup.refundRestaurantDebtCharged)}</span>
                                    </div>
                                  )}
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      {refundLedgerEntries.length > 0 && (
                        <div className="space-y-4">
                          <div className="flex items-center justify-between">
                            <h3 className="text-lg font-bold text-indigo-950 flex items-center gap-2">
                              <Landmark size={18} className="text-indigo-600" />
                              Restaurant Subaccount Recovery Ledger
                            </h3>
                            <span className="text-[11px] font-bold text-indigo-700 bg-indigo-50 px-3 py-1 rounded-full border border-indigo-200">
                              Auto-recovered via Paystack split on upcoming online orders
                            </span>
                          </div>
                          <div className="bg-white rounded-3xl border border-indigo-100 shadow-sm overflow-hidden">
                            <div className="divide-y divide-stone-100">
                              {refundLedgerEntries.slice(0, 20).map((entry) => {
                                const restLive = restaurants.find(r => r.id === entry.restaurantId);
                                return (
                                  <div key={entry.id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                                    <div>
                                      <div className="font-bold text-text-main">
                                        {entry.restaurantName || entry.restaurantId} • Added {formatCurrency(entry.restaurantRecoveryAdded)}
                                      </div>
                                      <div className="text-text-dim font-mono text-[11px]">
                                        Extra Ref: {entry.extraPaystackReference} | Customer Refunded: {formatCurrency(entry.refundAmount)}
                                      </div>
                                      <div className="text-[10px] text-stone-400 mt-0.5">
                                        {toISODate(entry.createdAt)} • By {entry.processedByEmail}
                                      </div>
                                    </div>
                                    <div className="text-right">
                                      <div className="text-[10px] font-bold uppercase text-indigo-600">
                                        Debt After Entry: {formatCurrency(entry.newPendingRefundDebt)}
                                      </div>
                                      {restLive && (
                                        <div className={cn(
                                          "text-[11px] font-extrabold",
                                          (restLive.pendingRefundDebt || 0) > 0 ? "text-amber-700" : "text-emerald-600"
                                        )}>
                                          Live Remaining Balance: {formatCurrency(restLive.pendingRefundDebt || 0)}
                                        </div>
                                      )}
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        </div>
                      )}

                      {resolvedOrders.length > 0 && (
                        <div className="space-y-4">
                          <h3 className="text-lg font-bold text-text-dim">Resolved Order Refunds</h3>
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                            {resolvedOrders.map((alert, aIdx) => (
                              <div key={alert.id || `res-alert-${aIdx}`} className="bg-white p-6 rounded-3xl border border-stone-200 shadow-sm relative opacity-75 grayscale hover:grayscale-0 transition-all">
                                <div className="absolute top-0 right-0 p-3 bg-green-50 rounded-bl-2xl text-[10px] font-black text-green-600 uppercase tracking-tighter">
                                  {alert.refundStatus ? `Paystack: ${alert.refundStatus}` : 'Resolved'}
                                </div>
                                <div className="flex items-center gap-4 mb-4">
                                  <div className="w-12 h-12 bg-green-100 text-green-600 rounded-2xl flex items-center justify-center shrink-0">
                                    <CheckCircle size={24} />
                                  </div>
                                  <div>
                                    <h3 className="font-bold text-text-main line-through decoration-stone-400">Order #{alert.orderId.slice(-6).toUpperCase()}</h3>
                                    <p className="text-xs text-text-dim">Refunded at: {alert.resolvedAt ? toISODate(alert.resolvedAt) : 'Unknown'}</p>
                                  </div>
                                </div>
                                
                                <div className="space-y-3">
                                  <div className="flex justify-between text-sm">
                                    <span className="text-text-dim">Customer:</span>
                                    <span className="font-bold">{alert.customerName}</span>
                                  </div>
                                  <div className="flex justify-between text-sm">
                                    <span className="text-text-dim">Refund Amount:</span>
                                    <span className="font-bold text-stone-600">{formatCurrency(alert.refundAmount ?? alert.totalAmount)}</span>
                                  </div>
                                  <div className="flex justify-between text-sm">
                                    <span className="text-text-dim">Paystack Ref:</span>
                                    <span className="font-mono text-[11px] font-bold bg-stone-100 px-2 rounded">{alert.paystackReference}</span>
                                  </div>
                                  {typeof alert.refundRestaurantDebtCharged === 'number' && alert.refundRestaurantDebtCharged > 0 && (
                                    <div className="flex justify-between text-xs pt-2 border-t border-stone-100 text-indigo-700 font-bold">
                                      <span>Restaurant Recovery Queued:</span>
                                      <span>{formatCurrency(alert.refundRestaurantDebtCharged)}</span>
                                    </div>
                                  )}
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      {resolvedAdRefunds.length > 0 && (
                        <div className="space-y-4 pt-6 border-t border-stone-100">
                          <h3 className="text-lg font-bold text-text-dim">Resolved Promotional Ad Refunds</h3>
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                            {resolvedAdRefunds.map((ad, adIdx) => (
                              <div key={ad.id || `res-ad-${adIdx}`} className="bg-white p-6 rounded-3xl border border-stone-200 shadow-sm relative opacity-75 grayscale hover:grayscale-0 transition-all">
                                <div className="absolute top-0 right-0 p-3 bg-green-50 rounded-bl-2xl text-[10px] font-black text-green-600 uppercase tracking-tighter">
                                  Resolved
                                </div>
                                <div className="flex items-center gap-4 mb-4">
                                  <div className="w-12 h-12 bg-green-100 text-green-600 rounded-2xl flex items-center justify-center shrink-0">
                                    <CheckCircle size={24} />
                                  </div>
                                  <div>
                                    <h3 className="font-bold text-text-main line-through decoration-stone-400">Ad for {ad.restaurantName}</h3>
                                    <p className="text-xs text-text-dim">Refunded at: {ad.refundedAt ? new Date(ad.refundedAt).toLocaleDateString() : 'Recently'}</p>
                                  </div>
                                </div>
                                
                                <div className="space-y-3">
                                  <div className="flex justify-between text-sm">
                                    <span className="text-text-dim">Business:</span>
                                    <span className="font-bold">{ad.restaurantName}</span>
                                  </div>
                                  <div className="flex justify-between text-sm">
                                    <span className="text-text-dim">Refund Amount:</span>
                                    <span className="font-bold text-stone-600">{formatCurrency(ad.pricePaid || ad.price || 0)}</span>
                                  </div>
                                  <div className="flex justify-between text-sm">
                                    <span className="text-text-dim">Paystack Ref:</span>
                                    <span className="font-mono text-[11px] font-bold bg-stone-100 px-2 rounded">{ad.paystackReference || 'N/A'}</span>
                                  </div>
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>

            <SupportTicketManager 
              tickets={supportTickets}
              onUpdateStatus={async (id, status, notes) => {
                try {
                  const nowIso = new Date().toISOString();
                  await updateDoc(doc(db, 'support_tickets', id), { 
                    status, 
                    adminNotes: notes,
                    lastActivityAt: nowIso,
                    updatedAt: nowIso
                  });
                  void dispatchAdminSupportActivityPush({
                    ticketId: id,
                    activityType: 'updated',
                    summary: notes.trim().slice(0, 100) || `Status changed to ${status}`,
                    actorRole: 'admin'
                  });
                  setRefundFeedbackBanner({ type: 'success', text: 'Support ticket updated and team notified.' });
                } catch (error) {
                  console.error('Error updating ticket:', error);
                  setRefundFeedbackBanner({ type: 'error', text: 'Failed to update ticket.' });
                }
              }}
              onReplyTicket={async (ticket, replyText) => {
                try {
                  const nowIso = new Date().toISOString();
                  const newReply: SupportTicketReply = {
                    id: `rep_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
                    senderRole: 'admin',
                    senderName: user?.displayName || user?.email?.split('@')[0] || 'Admin',
                    senderEmail: user?.email || '',
                    text: replyText.trim(),
                    createdAt: nowIso,
                  };
                  await updateDoc(doc(db, 'support_tickets', ticket.id), {
                    replies: arrayUnion(newReply),
                    status: ticket.status === 'open' ? 'in-progress' : ticket.status,
                    lastActivityAt: nowIso,
                    updatedAt: nowIso,
                  });
                  void dispatchAdminSupportActivityPush({
                    ticketId: ticket.id,
                    activityType: 'reply',
                    summary: replyText.trim().slice(0, 100),
                    actorRole: 'admin',
                  });
                  setRefundFeedbackBanner({ type: 'success', text: 'Reply saved and all admins notified.' });
                } catch (error) {
                  console.error('Error replying to ticket:', error);
                  setRefundFeedbackBanner({ type: 'error', text: 'Failed to send reply.' });
                }
              }}
              onDelete={async (id) => {
                try {
                  await deleteDoc(doc(db, 'support_tickets', id));
                  setRefundFeedbackBanner({ type: 'success', text: 'Support ticket removed.' });
                } catch (error) {
                  console.error('Error deleting ticket:', error);
                  setRefundFeedbackBanner({ type: 'error', text: 'Failed to delete ticket.' });
                }
              }}
            />
          </div>
        );
      })()}

      {activeTab === 'pabbly' && (
        <div className="space-y-6">
          <div className="flex justify-between items-center text-left">
            <div>
              <button 
                onClick={() => setActiveTab('settings')}
                className="text-sm text-primary font-bold hover:underline mb-2 block"
              >
                ← Back to Settings
              </button>
              <h2 className="text-2xl font-bold">Pabbly Integration</h2>
              <p className="text-text-dim text-sm">Automate your workflows via Pabbly Connect webhooks</p>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-6">
             <div className="card border-2 border-indigo-100 bg-indigo-50/30">
               <h3 className="font-bold mb-4 flex items-center gap-2 text-indigo-700">
                 <ArrowRight size={18} />
                 Incoming (Your App → Pabbly)
               </h3>
               <p className="text-xs text-stone-500 mb-6">
                 Every time an order is completed, the details will be sent to the webhook URL below. 
                 Use this to log orders to Google Sheets, send custom SMS notifications, or update CRM.
               </p>
               <div className="space-y-4">
                 <div>
                   <label className="block text-[10px] font-black text-stone-400 uppercase tracking-widest mb-1">Your Pabbly Webhook URL</label>
                   <input 
                     type="text"
                     value={businessSettings?.pabblyWebhookUrl || ''}
                     onChange={(e) => setBusinessSettings(prev => prev ? ({ ...prev, pabblyWebhookUrl: e.target.value }) : null)}
                     placeholder="https://connect.pabbly.com/workflow/sendwebhookdata/..."
                     className="w-full px-4 py-3 rounded-xl border border-indigo-100 focus:ring-2 focus:ring-indigo-500/20 outline-none font-mono text-sm"
                   />
                 </div>
                 <button
                    onClick={() => handleSaveSettings({
                      ...businessSettings,
                      pabblyWebhookUrl: businessSettings?.pabblyWebhookUrl,
                      updatedAt: new Date().toISOString()
                    } as BusinessSettings)}
                    className="px-6 py-2 bg-indigo-600 text-white rounded-xl font-bold text-xs hover:bg-indigo-700 transition-all"
                 >
                   Save Outbound Hook
                 </button>
               </div>
             </div>

             <div className="card">
               <h3 className="font-bold mb-4 flex items-center gap-2 text-stone-700">
                 <ArrowLeft size={18} />
                 Outgoing (Pabbly → Your App)
               </h3>
               <p className="text-xs text-stone-500 mb-6">
                 If you want Pabbly to perform actions on your website (e.g. update product prices), use the endpoint below in your Pabbly workflow.
               </p>
               
               <div className="space-y-6">
                 <div>
                   <label className="block text-[10px] font-black text-stone-400 uppercase tracking-widest mb-1">Webhook Endpoint URL</label>
                   <div className="flex gap-2">
                     <input 
                       readOnly
                       value={`${window.location.origin}/api/webhooks/pabbly`}
                       className="w-full px-4 py-3 rounded-xl border border-stone-100 bg-stone-50 font-mono text-[11px] outline-none"
                     />
                     <button 
                       onClick={() => {
                         navigator.clipboard.writeText(`${window.location.origin}/api/webhooks/pabbly`);
                         appToast('Copied to clipboard!');
                       }}
                       className="px-4 py-2 bg-stone-100 rounded-xl font-bold text-[10px] uppercase hover:bg-stone-200"
                     >
                       Copy
                     </button>
                   </div>
                 </div>

                 <div className="p-4 bg-amber-50 rounded-2xl border border-amber-100">
                   <div className="flex items-center gap-2 text-amber-800 font-bold text-xs mb-2">
                     <ShieldCheck size={14} />
                     API Security
                   </div>
                   <p className="text-[10px] text-amber-700 mb-4 font-medium italic leading-relaxed">
                     Protect your endpoint by requiring an API Key. If set, Pabbly must include this key in the <strong>'x-api-key'</strong> header or as a <strong>Bearer Token</strong>.
                   </p>
                   <div className="flex gap-2 mb-4">
                     <input 
                       type="text"
                       value={businessSettings?.pabblyApiKey || ''}
                       onChange={(e) => setBusinessSettings(prev => prev ? ({ ...prev, pabblyApiKey: e.target.value }) : null)}
                       placeholder="Enter custom API Key"
                       className="w-full px-4 py-3 rounded-xl border border-amber-200 bg-white focus:ring-2 focus:ring-amber-500/20 outline-none font-mono text-sm"
                     />
                     <button 
                        onClick={() => {
                          const key = Math.random().toString(36).substring(2, 15) + Math.random().toString(36).substring(2, 15);
                          setBusinessSettings(prev => prev ? ({ ...prev, pabblyApiKey: key }) : null);
                        }}
                        className="px-4 py-2 bg-amber-200 text-amber-800 rounded-xl font-bold text-[10px] uppercase hover:bg-amber-300"
                     >
                       Generate
                     </button>
                   </div>
                   <button
                      onClick={() => handleSaveSettings({
                        ...businessSettings,
                        pabblyApiKey: businessSettings?.pabblyApiKey,
                        updatedAt: new Date().toISOString()
                      } as BusinessSettings)}
                      className="px-6 py-2 bg-amber-600 text-white rounded-xl font-bold text-xs hover:bg-amber-700 transition-all"
                   >
                     Save Security Policy
                   </button>
                 </div>
               </div>
             </div>
          </div>
        </div>
      )}

      {activeTab === 'drive_backup' && (
        <div className="space-y-6 text-left text-white">
          <div className="flex justify-between items-center text-left">
            <div>
              <button 
                onClick={() => setActiveTab('settings')}
                className="text-sm text-primary font-bold hover:underline mb-2 block"
              >
                ← Back to Settings
              </button>
              <h2 className="text-2xl font-bold text-white flex items-center gap-2">
                <Folder className="text-teal-400" />
                Google Drive Archive Backup
              </h2>
              <p className="text-text-dim text-sm text-white/50">Configure automatic duplicate storage of all candidate documents & agreements inside your own Google Drive.</p>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-6">
            <div className="bg-white text-stone-900 p-6 sm:p-8 rounded-[2rem] border border-stone-200 shadow-xl">
              <h3 className="font-extrabold text-base mb-4 flex items-center gap-2 text-teal-700">
                <Folder size={20} />
                Admin Google Drive Backup Configuration
              </h3>
              
              <div className="space-y-5">
                <div className="text-sm text-stone-600 space-y-3 leading-relaxed">
                  <p>
                    By setting up a backup folder, when drivers or merchant partners sign up and submit files, or complete agreements, 
                    those items are <strong className="text-teal-700">automatically uploaded directly into your own secure Google Drive</strong>. 
                    This ensures you hold permanent copies and prevents candidates from withdrawing their proof or deleting files.
                  </p>
                  
                  <div className="p-5 bg-stone-50 border border-stone-200 rounded-2xl text-xs space-y-3 font-mono shadow-inner text-stone-700">
                    <span className="font-black text-stone-800 uppercase block tracking-wider">
                      💡 COMPLETE STEP-BY-STEP SETUP:
                    </span>
                    <ol className="list-decimal pl-5 space-y-2 text-stone-600">
                      <li>Open your personal or company Google Drive and create a folder (e.g. <strong className="text-stone-700">"Crave Applicant Archives"</strong>).</li>
                      <li>Right-click the folder and select <strong className="text-stone-700">"Share"</strong>.</li>
                      <li>Under <strong className="text-stone-700">General Access</strong>, change the setting from <strong className="text-stone-700">"Restricted"</strong> to <strong className="text-stone-700 font-bold text-teal-600">"Anyone with the link"</strong>.</li>
                      <li>Change the role dropdown on the right from <strong className="text-stone-700">"Viewer"</strong> to <strong className="text-stone-700 font-bold text-red-600">"Editor"</strong>. <span className="text-red-500 font-bold block mt-0.5">(CRITICAL: This allows the portal scripts to write files directly into this designated folder).</span></li>
                      <li>Look at your browser's address bar. Copy the long code of letters and numbers after <strong className="text-stone-700 font-bold">/folders/</strong> (e.g. <em className="text-teal-600">1a2b3c4D_efG-hIjK...</em>) and paste it below.</li>
                    </ol>
                  </div>
                </div>

                <div className="border-t border-stone-200 pt-5 space-y-4">
                  {/* Owner-Exclusive (236lack@gmail.com) Google Drive OAuth Authorization */}
                  {(() => {
                    const isOwnerDriveUser = isOwnerArchiveAccount(user?.email);
                    const pendingRestaurants = restaurants.filter(isRestaurantContractPendingDrive);
                    const pendingDrivers = driverAgreements.filter(isDriverAgreementPendingDrive);
                    const pendingSeniorAdmins = signedSeniorContracts.filter(isSeniorAdminContractPendingDrive);
                    const totalPendingContracts =
                      pendingRestaurants.length + pendingDrivers.length + pendingSeniorAdmins.length;

                    const ensureOwnerToken = async (): Promise<string | null> => {
                      if (!isOwnerDriveUser) {
                        setDriveArchiveFeedback({
                          type: 'error',
                          text: `Only ${OWNER_ARCHIVE_EMAIL} can authorize Google Drive archival.`
                        });
                        return null;
                      }
                      const existing = getInMemoryOwnerDriveToken();
                      if (existing) return existing;
                      const authRes = await authorizeOwnerGoogleDrive();
                      if (!authRes.token) {
                        setDriveArchiveFeedback({
                          type: 'error',
                          text: authRes.error || `Please authorize ${OWNER_ARCHIVE_EMAIL} to save contracts to Google Drive.`
                        });
                        return null;
                      }
                      return authRes.token;
                    };

                    return (
                      <div className="p-4 bg-teal-50 border border-teal-200 rounded-2xl space-y-3">
                        <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
                          <div className="space-y-1">
                            <h4 className="text-xs font-black uppercase text-teal-800 flex items-center gap-1.5">
                              <Folder size={14} /> Owner Google Drive Authorization ({OWNER_ARCHIVE_EMAIL})
                            </h4>
                            <p className="text-[11px] text-teal-700 font-medium">
                              {!isOwnerDriveUser
                                ? `Signed contracts from partners, drivers, and admins are safely stored in Firestore and archived exclusively into ${OWNER_ARCHIVE_EMAIL}'s Google Drive.`
                                : hasOwnerDriveToken
                                  ? `Authorized as ${OWNER_ARCHIVE_EMAIL}. Contracts can be saved directly to your Google Drive.`
                                  : `Authorize ${OWNER_ARCHIVE_EMAIL} to archive signed contracts directly into your Google Drive.`}
                            </p>
                          </div>

                          {isOwnerDriveUser && (
                            <div className="flex flex-wrap items-center gap-2 shrink-0">
                              <button
                                type="button"
                                onClick={async () => {
                                  setDriveArchiveFeedback(null);
                                  const res = await authorizeOwnerGoogleDrive();
                                  if (res.token) {
                                    setDriveArchiveFeedback({
                                      type: 'success',
                                      text: `Google Drive authorized for ${OWNER_ARCHIVE_EMAIL}.`
                                    });
                                  } else if (res.error) {
                                    setDriveArchiveFeedback({ type: 'error', text: res.error });
                                  }
                                }}
                                className="h-10 px-4 bg-white hover:bg-stone-100 text-[#1f1f1f] border border-[#747775]/40 rounded-xl text-xs font-semibold transition-all flex items-center gap-2 shrink-0 cursor-pointer shadow-sm"
                              >
                                <svg version="1.1" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48" className="w-4 h-4 shrink-0">
                                  <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
                                  <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
                                  <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
                                  <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
                                </svg>
                                <span>{hasOwnerDriveToken ? 'Re-authorize Google Drive' : 'Authorize Google Drive'}</span>
                              </button>

                              {totalPendingContracts > 0 && (
                                <button
                                  type="button"
                                  disabled={isArchivingAllContracts}
                                  onClick={async () => {
                                    setDriveArchiveFeedback(null);
                                    setIsArchivingAllContracts(true);
                                    try {
                                      const token = await ensureOwnerToken();
                                      if (!token) return;
                                      const result = await archiveAllPendingContractsToOwnerDrive({
                                        pendingRestaurants,
                                        pendingDrivers,
                                        pendingSeniorAdmins,
                                        token,
                                        masterFolderId: businessSettings?.adminDriveFolderId || DEFAULT_ADMIN_DRIVE_FOLDER_ID
                                      });
                                      if (result.authExpired) {
                                        setDriveArchiveFeedback({
                                          type: 'error',
                                          text: 'Google Drive session expired. Please authorize again.'
                                        });
                                      } else if (result.failedCount > 0) {
                                        setDriveArchiveFeedback({
                                          type: 'error',
                                          text: `Archived ${result.archivedCount} contract(s); ${result.failedCount} failed (${result.errors[0] || ''}).`
                                        });
                                      } else {
                                        setDriveArchiveFeedback({
                                          type: 'success',
                                          text: `Archived ${result.archivedCount} signed contract(s) to ${OWNER_ARCHIVE_EMAIL}'s Google Drive.`
                                        });
                                      }
                                    } finally {
                                      setIsArchivingAllContracts(false);
                                    }
                                  }}
                                  className="h-10 px-4 bg-teal-600 hover:bg-teal-700 text-white rounded-xl text-xs font-black transition-all flex items-center gap-1.5 cursor-pointer shadow-sm disabled:opacity-50"
                                >
                                  {isArchivingAllContracts ? <Loader2 size={14} className="animate-spin" /> : <Upload size={14} />}
                                  <span>Archive All Pending ({totalPendingContracts})</span>
                                </button>
                              )}
                            </div>
                          )}
                        </div>

                        {driveArchiveFeedback && (
                          <div
                            className={`px-3 py-2 rounded-xl text-xs font-semibold border ${
                              driveArchiveFeedback.type === 'success'
                                ? 'bg-emerald-100 border-emerald-300 text-emerald-800'
                                : 'bg-red-100 border-red-300 text-red-800'
                            }`}
                          >
                            {driveArchiveFeedback.text}
                          </div>
                        )}
                      </div>
                    );
                  })()}

                  <div>
                    <label className="block text-[10px] font-black text-stone-400 uppercase tracking-widest mb-1.5">Backup Google Drive Folder ID</label>
                    <input 
                      type="text"
                      value={businessSettings?.adminDriveFolderId || ''}
                      onChange={(e) => setBusinessSettings(prev => prev ? ({ ...prev, adminDriveFolderId: e.target.value.trim() }) : null)}
                      placeholder="e.g. 1aBC-dEFghIjKlMnOpQrStUvWxYz12345"
                      className="w-full px-4 py-3.5 rounded-xl border border-stone-200 focus:border-teal-500 focus:ring-2 focus:ring-teal-500/20 outline-none font-mono text-xs text-stone-800 bg-stone-50"
                    />
                  </div>
                  
                  <div className="flex flex-col sm:flex-row gap-3">
                    <button
                      onClick={async () => {
                        const folderId = businessSettings?.adminDriveFolderId || '';
                        if (!folderId) {
                          appToast('Please enter a valid Google Drive Folder ID');
                          return;
                        }
                        const folderUrl = `https://drive.google.com/drive/folders/${folderId}`;
                        await handleSaveSettings({
                          ...businessSettings,
                          adminDriveFolderId: folderId,
                          adminDriveFolderUrl: folderUrl,
                          updatedAt: new Date().toISOString()
                        } as BusinessSettings);
                        appToast('Google Drive backup folder saved and connected successfully!');
                      }}
                      className="px-6 py-3 bg-teal-600 hover:bg-teal-700 text-white rounded-xl font-extrabold text-xs transition-all cursor-pointer shadow-md flex items-center justify-center gap-1.5"
                    >
                      Save Configuration
                    </button>

                    {businessSettings?.adminDriveFolderId && (
                      <a
                        href={businessSettings.adminDriveFolderUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="px-6 py-3 bg-stone-100 hover:bg-stone-200 text-stone-600 border border-stone-200 rounded-xl font-bold text-xs transition-all flex items-center gap-1.5 justify-center"
                      >
                        <ExternalLink size={14} /> Open & Test Backup Folder
                      </a>
                    )}
                  </div>
                </div>
              </div>
            </div>

            {/* Signed Restaurant & Merchant Agreements Repository */}
            <div className="bg-stone-900 text-white p-6 sm:p-8 rounded-[2rem] border border-teal-500/30 shadow-2xl space-y-5">
              <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 border-b border-teal-500/20 pb-4">
                <div className="flex items-center gap-3">
                  <div className="w-11 h-11 rounded-2xl bg-teal-500/20 border border-teal-500/30 flex items-center justify-center text-teal-400 shrink-0">
                    <Store size={22} />
                  </div>
                  <div>
                    <span className="px-2.5 py-0.5 bg-teal-500/20 text-teal-300 border border-teal-500/30 text-[9px] font-black uppercase tracking-widest rounded-full">
                      Merchant Contracts • Saved to {OWNER_ARCHIVE_EMAIL}
                    </span>
                    <h3 className="font-extrabold text-lg text-white mt-1">
                      Signed Restaurant & Informal Merchant Agreements
                    </h3>
                  </div>
                </div>
              </div>

              {(() => {
                const signedRestaurants = restaurants.filter((r) => Boolean(r.contractAccepted));
                if (signedRestaurants.length === 0) {
                  return (
                    <div className="p-6 text-center bg-white/5 border border-white/10 rounded-2xl text-stone-400 text-xs">
                      No restaurant agreements have been signed yet. Partners sign without connecting Google Drive, and contracts queue here for {OWNER_ARCHIVE_EMAIL}.
                    </div>
                  );
                }

                return (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {signedRestaurants.map((rest) => {
                      const isPending = isRestaurantContractPendingDrive(rest);
                      const isWorking = archivingContractKey === `rest_${rest.id}`;
                      return (
                        <div key={rest.id} className="bg-black/60 border border-white/10 rounded-2xl p-4 space-y-3 flex flex-col justify-between">
                          <div className="space-y-1.5">
                            <div className="flex items-start justify-between gap-2">
                              <div>
                                <h4 className="text-sm font-extrabold text-white">{rest.name}</h4>
                                <p className="text-[11px] text-stone-400">
                                  Signee: {rest.contractRepresentativeName || 'Authorized Representative'} ({rest.contractRepresentativeTitle || 'Owner'})
                                </p>
                              </div>
                              <span className={`px-2 py-0.5 text-[10px] font-extrabold rounded-lg uppercase shrink-0 border ${
                                isPending
                                  ? 'bg-amber-500/20 text-amber-300 border-amber-500/30'
                                  : 'bg-emerald-500/20 text-emerald-300 border-emerald-500/30'
                              }`}>
                                {isPending ? 'Pending Drive' : 'Archived'}
                              </span>
                            </div>
                            <p className="text-[10px] text-stone-500 font-mono">
                              Signed: {rest.contractAcceptedAt ? new Date(rest.contractAcceptedAt).toLocaleString() : 'Recorded'}
                            </p>
                          </div>

                          <div className="flex flex-wrap gap-2 pt-2 border-t border-white/10">
                            <button
                              type="button"
                              onClick={() =>
                                setSelectedContractModalDoc({
                                  name: rest.name,
                                  idNumber: rest.contractRepresentativeName || 'Merchant Signee',
                                  signedAt: rest.contractAcceptedAt,
                                  contractText: rest.contractText || buildRestaurantContractFallbackText(rest),
                                  driveWebViewLink: rest.contractDriveFileUrl || null
                                })
                              }
                              className="flex-1 py-2 px-3 bg-white/10 hover:bg-white/20 text-white rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                            >
                              <FileText size={13} /> View Text
                            </button>

                            {rest.contractDriveFileUrl ? (
                              <a
                                href={rest.contractDriveFileUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="flex-1 py-2 px-3 bg-emerald-600/25 hover:bg-emerald-600/35 text-emerald-300 border border-emerald-500/40 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5"
                              >
                                <ExternalLink size={13} /> Open in Drive
                              </a>
                            ) : isOwnerArchiveAccount(user?.email) ? (
                              <button
                                type="button"
                                disabled={isWorking}
                                onClick={async () => {
                                  setArchivingContractKey(`rest_${rest.id}`);
                                  setDriveArchiveFeedback(null);
                                  try {
                                    let token = getInMemoryOwnerDriveToken();
                                    if (!token) {
                                      const authRes = await authorizeOwnerGoogleDrive();
                                      token = authRes.token;
                                      if (!token) {
                                        setDriveArchiveFeedback({ type: 'error', text: authRes.error || 'Authorization required.' });
                                        return;
                                      }
                                    }
                                    const res = await archiveRestaurantContractToOwnerDrive(
                                      rest,
                                      token,
                                      businessSettings?.adminDriveFolderId || DEFAULT_ADMIN_DRIVE_FOLDER_ID
                                    );
                                    if (res.success) {
                                      setDriveArchiveFeedback({ type: 'success', text: `Saved ${rest.name} contract to ${OWNER_ARCHIVE_EMAIL} Drive.` });
                                    } else {
                                      setDriveArchiveFeedback({ type: 'error', text: res.error || 'Archive failed.' });
                                    }
                                  } finally {
                                    setArchivingContractKey(null);
                                  }
                                }}
                                className="flex-1 py-2 px-3 bg-teal-600 hover:bg-teal-700 text-white rounded-xl text-xs font-black flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                              >
                                {isWorking ? <Loader2 size={13} className="animate-spin" /> : <Upload size={13} />}
                                Save to My Drive
                              </button>
                            ) : null}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                );
              })()}
            </div>

            {/* Signed Driver Contractor Agreements Repository */}
            <div className="bg-stone-900 text-white p-6 sm:p-8 rounded-[2rem] border border-blue-500/30 shadow-2xl space-y-5">
              <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 border-b border-blue-500/20 pb-4">
                <div className="flex items-center gap-3">
                  <div className="w-11 h-11 rounded-2xl bg-blue-500/20 border border-blue-500/30 flex items-center justify-center text-blue-400 shrink-0">
                    <Truck size={22} />
                  </div>
                  <div>
                    <span className="px-2.5 py-0.5 bg-blue-500/20 text-blue-300 border border-blue-500/30 text-[9px] font-black uppercase tracking-widest rounded-full">
                      Driver Contracts • Saved to {OWNER_ARCHIVE_EMAIL}
                    </span>
                    <h3 className="font-extrabold text-lg text-white mt-1">
                      Signed Driver Independent Contractor Agreements
                    </h3>
                  </div>
                </div>
              </div>

              {(() => {
                const signedDrivers = driverAgreements.filter((d) => Boolean(d.fullName || d.driverId));
                if (signedDrivers.length === 0) {
                  return (
                    <div className="p-6 text-center bg-white/5 border border-white/10 rounded-2xl text-stone-400 text-xs">
                      No driver agreements have been signed yet. Drivers sign inside their portal and contracts queue here for {OWNER_ARCHIVE_EMAIL}.
                    </div>
                  );
                }

                return (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {signedDrivers.map((drv) => {
                      const isPending = isDriverAgreementPendingDrive(drv);
                      const isWorking = archivingContractKey === `drv_${drv.id}`;
                      return (
                        <div key={drv.id} className="bg-black/60 border border-white/10 rounded-2xl p-4 space-y-3 flex flex-col justify-between">
                          <div className="space-y-1.5">
                            <div className="flex items-start justify-between gap-2">
                              <div>
                                <h4 className="text-sm font-extrabold text-white">{drv.fullName || 'Driver'}</h4>
                                <p className="text-[11px] text-stone-400">
                                  ID: <span className="font-mono">{drv.saIdNumber || 'N/A'}</span> • {drv.phone || drv.driverEmail || drv.driverId}
                                </p>
                              </div>
                              <span className={`px-2 py-0.5 text-[10px] font-extrabold rounded-lg uppercase shrink-0 border ${
                                isPending
                                  ? 'bg-amber-500/20 text-amber-300 border-amber-500/30'
                                  : 'bg-emerald-500/20 text-emerald-300 border-emerald-500/30'
                              }`}>
                                {isPending ? 'Pending Drive' : 'Archived'}
                              </span>
                            </div>
                            <p className="text-[10px] text-stone-500 font-mono">
                              Signed: {drv.acceptedAt ? new Date(drv.acceptedAt).toLocaleString() : 'Recorded'}
                            </p>
                          </div>

                          <div className="flex flex-wrap gap-2 pt-2 border-t border-white/10">
                            <button
                              type="button"
                              onClick={() =>
                                setSelectedContractModalDoc({
                                  name: drv.fullName || 'Driver Agreement',
                                  idNumber: drv.saIdNumber || 'Recorded',
                                  signedAt: drv.acceptedAt,
                                  contractText: drv.agreementText || buildDriverAgreementFallbackText(drv),
                                  driveWebViewLink: drv.driveWebViewLink || null
                                })
                              }
                              className="flex-1 py-2 px-3 bg-white/10 hover:bg-white/20 text-white rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                            >
                              <FileText size={13} /> View Text
                            </button>

                            {drv.driveWebViewLink ? (
                              <a
                                href={drv.driveWebViewLink}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="flex-1 py-2 px-3 bg-emerald-600/25 hover:bg-emerald-600/35 text-emerald-300 border border-emerald-500/40 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5"
                              >
                                <ExternalLink size={13} /> Open in Drive
                              </a>
                            ) : isOwnerArchiveAccount(user?.email) ? (
                              <button
                                type="button"
                                disabled={isWorking}
                                onClick={async () => {
                                  setArchivingContractKey(`drv_${drv.id}`);
                                  setDriveArchiveFeedback(null);
                                  try {
                                    let token = getInMemoryOwnerDriveToken();
                                    if (!token) {
                                      const authRes = await authorizeOwnerGoogleDrive();
                                      token = authRes.token;
                                      if (!token) {
                                        setDriveArchiveFeedback({ type: 'error', text: authRes.error || 'Authorization required.' });
                                        return;
                                      }
                                    }
                                    const res = await archiveDriverContractToOwnerDrive(
                                      drv,
                                      token,
                                      businessSettings?.adminDriveFolderId || DEFAULT_ADMIN_DRIVE_FOLDER_ID
                                    );
                                    if (res.success) {
                                      setDriveArchiveFeedback({ type: 'success', text: `Saved ${drv.fullName || 'Driver'} agreement to ${OWNER_ARCHIVE_EMAIL} Drive.` });
                                    } else {
                                      setDriveArchiveFeedback({ type: 'error', text: res.error || 'Archive failed.' });
                                    }
                                  } finally {
                                    setArchivingContractKey(null);
                                  }
                                }}
                                className="flex-1 py-2 px-3 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-black flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                              >
                                {isWorking ? <Loader2 size={13} className="animate-spin" /> : <Upload size={13} />}
                                Save to My Drive
                              </button>
                            ) : null}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                );
              })()}
            </div>

            {/* Executed Senior Admin Contracts Archival Repository */}
            <div className="bg-stone-900 text-white p-6 sm:p-8 rounded-[2rem] border border-amber-500/30 shadow-2xl space-y-6">
              <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 border-b border-amber-500/20 pb-5">
                <div className="flex items-center gap-3">
                  <div className="w-11 h-11 rounded-2xl bg-amber-500/20 border border-amber-500/30 flex items-center justify-center text-amber-400 shrink-0">
                    <ShieldCheck size={24} />
                  </div>
                  <div>
                    <span className="px-2.5 py-0.5 bg-amber-500/20 text-amber-400 border border-amber-500/30 text-[9px] font-black uppercase tracking-widest rounded-full">
                      Legal Compliance & Archival Records
                    </span>
                    <h3 className="font-extrabold text-lg text-white mt-1">
                      Executed Senior Admin Interactive Contracts Archive
                    </h3>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  {signedSeniorContracts.some(c => (c.name === 'Senior Admin' && (!c.signedAt || !c.contractText)) || !c.email) && (
                    <button
                      type="button"
                      onClick={async () => {
                        const invalidDocs = signedSeniorContracts.filter(c => (c.name === 'Senior Admin' && (!c.signedAt || !c.contractText)) || !c.email || c.status === 'EMPTY');
                        if (await appConfirm(`Purge ${invalidDocs.length} empty placeholder "Senior Admin" record(s) from Firestore?`)) {
                          for (const docToDel of invalidDocs) {
                            try {
                              await deleteDoc(doc(db, 'signedSeniorAdminContracts', docToDel.id));
                            } catch (err) {
                              console.warn('Purge error:', err);
                            }
                          }
                          appToast('Empty placeholder records successfully purged!');
                        }
                      }}
                      className="px-3 py-2 bg-red-500/20 hover:bg-red-500/30 text-red-300 border border-red-500/40 rounded-xl font-bold text-xs transition-all flex items-center gap-1.5 cursor-pointer"
                    >
                      <Trash2 size={14} /> Purge Empty Records
                    </button>
                  )}

                  {businessSettings?.adminDriveFolderId && (
                    <a
                      href={`https://drive.google.com/drive/folders/${businessSettings.adminDriveFolderId}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="px-4 py-2.5 bg-amber-500/20 hover:bg-amber-500/30 text-amber-300 border border-amber-500/40 rounded-xl font-bold text-xs transition-all flex items-center gap-2 shrink-0"
                    >
                      <Folder size={16} /> Open Google Drive Backup Folder ↗
                    </a>
                  )}
                </div>
              </div>

              <p className="text-xs text-stone-300 leading-relaxed">
                Whenever senior administrators sign the Interactive Senior Admin & Shareholder Agreement, an executed copy is legally recorded under South African law (ECTA Act 25 of 2002) in Firestore and queued for archival in {OWNER_ARCHIVE_EMAIL}'s Google Drive. Below are all senior admin signatures and their current Google Drive backup status:
              </p>

              {/* List of Signed Senior Admin Contracts */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2">
                {(() => {
                  const validSignedContracts = signedSeniorContracts.filter((contract) => {
                    if (!contract) return false;
                    const name = (contract.name || '').trim();
                    const email = (contract.email || '').trim();
                    if (name === 'Senior Admin' && (!contract.signedAt || !contract.contractText || !email)) return false;
                    if (!email && name === 'Senior Admin') return false;
                    if (!email && !name) return false;
                    if (contract.status === 'EMPTY') return false;
                    return true;
                  });

                  if (validSignedContracts.length === 0) {
                    return (
                      <div className="col-span-full p-8 text-center bg-white/5 border border-white/10 rounded-2xl text-stone-400 text-xs space-y-2">
                        <p className="font-bold text-amber-400">No external Senior Admin signed contracts recorded in Firestore yet.</p>
                        <p className="text-[11px] text-stone-400">
                          When a Senior Admin (Frans, Bongani, Linda, etc.) logs in and signs the contract, their signed document will appear here automatically with direct Google Drive links and backup buttons.
                        </p>
                      </div>
                    );
                  }

                  return validSignedContracts.map((contract) => {
                    const isResyncing = resyncingContractUid === contract.id;
                    const matchedUser = customers.find((u: any) => u.uid === contract.id || u.uid === contract.uid || u.email === contract.email);
                    const cardDisplayName = (contract.name && contract.name !== 'Senior Admin') 
                      ? contract.name 
                      : (matchedUser && (matchedUser.firstName || matchedUser.lastName) ? `${matchedUser.firstName || ''} ${matchedUser.lastName || ''}`.trim() : '')
                      || (contract.email?.includes('frans') ? 'Frans Sibiya' : contract.email?.includes('bongani') ? 'Bongani Sithole' : contract.email?.includes('linda') || contract.email?.includes('236lack') ? 'Linda Mabuya' : 'Senior Admin');

                    return (
                      <div key={contract.id} className="bg-black/60 border border-white/10 rounded-2xl p-5 space-y-4 shadow-lg hover:border-amber-500/40 transition-all flex flex-col justify-between">
                        <div className="space-y-2">
                          <div className="flex items-center justify-between gap-2 border-b border-white/10 pb-2.5">
                            <div>
                              <h4 className="text-sm font-extrabold text-white flex items-center gap-1.5">
                                <span>{cardDisplayName}</span>
                              </h4>
                              <p className="text-[11px] text-stone-400 font-medium">{contract.email}</p>
                            </div>
                            <div className="flex items-center gap-2">
                              <span className="px-2.5 py-1 bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 text-[10px] font-extrabold rounded-lg uppercase tracking-wider shrink-0">
                                EXECUTED
                              </span>
                              <button
                                type="button"
                                onClick={async () => {
                                  if (await appConfirm(`Remove contract record for ${cardDisplayName} from Firestore?`)) {
                                    try {
                                      await deleteDoc(doc(db, 'signedSeniorAdminContracts', contract.id));
                                      appToast('Contract record removed.');
                                    } catch (err: any) {
                                      appToast('Delete failed: ' + (err?.message || err));
                                    }
                                  }
                                }}
                                className="p-1.5 text-stone-400 hover:text-red-400 hover:bg-white/10 rounded-lg transition-all cursor-pointer"
                                title="Delete Record"
                              >
                                <Trash2 size={14} />
                              </button>
                            </div>
                          </div>

                          <div className="grid grid-cols-2 gap-2 text-[11px] pt-1">
                            <div className="bg-white/5 p-2.5 rounded-xl border border-white/5">
                              <span className="text-stone-400 text-[9px] uppercase font-bold block">SA ID Number</span>
                              <strong className="text-amber-300 font-mono font-bold">{contract.idNumber || 'N/A'}</strong>
                            </div>
                            <div className="bg-white/5 p-2.5 rounded-xl border border-white/5">
                              <span className="text-stone-400 text-[9px] uppercase font-bold block">Capacity</span>
                              <span className="text-stone-200 font-semibold truncate block">{contract.roleDescription || 'Senior Administrator'}</span>
                            </div>
                          </div>

                          <div className="text-[10px] text-stone-400 font-mono flex items-center justify-between pt-1">
                            <span>Signed on: {contract.signedAt ? new Date(contract.signedAt).toLocaleString() : 'Recently'}</span>
                          </div>
                        </div>

                        {/* Actions */}
                        <div className="space-y-2 pt-2 border-t border-white/10">
                          {contract.driveWebViewLink ? (
                            <a
                              href={contract.driveWebViewLink}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="w-full py-2.5 px-3 bg-emerald-600/20 hover:bg-emerald-600/30 text-emerald-300 border border-emerald-500/40 rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-2"
                            >
                              <ExternalLink size={14} /> Open Signed Copy in Google Drive
                            </a>
                          ) : (
                            <div className="p-2 bg-amber-500/10 border border-amber-500/20 rounded-xl text-[10px] text-amber-300 text-center font-medium">
                              Queued for {OWNER_ARCHIVE_EMAIL} Google Drive archival
                            </div>
                          )}

                          <div className="flex gap-2">
                            <button
                              type="button"
                              onClick={() => setSelectedContractModalDoc(contract)}
                              className="flex-1 py-2 px-3 bg-white/10 hover:bg-white/20 text-white rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-1.5 cursor-pointer"
                            >
                              <FileText size={13} /> View Full Text
                            </button>

                            {isOwnerArchiveAccount(user?.email) && (
                              <button
                                type="button"
                                disabled={isResyncing}
                                onClick={async () => {
                                  setResyncingContractUid(contract.id);
                                  setDriveArchiveFeedback(null);
                                  try {
                                    let token = getInMemoryOwnerDriveToken();
                                    if (!token) {
                                      const authRes = await authorizeOwnerGoogleDrive();
                                      token = authRes.token;
                                      if (!token) {
                                        setDriveArchiveFeedback({
                                          type: 'error',
                                          text: authRes.error || `Please authorize ${OWNER_ARCHIVE_EMAIL} first.`
                                        });
                                        return;
                                      }
                                    }

                                    const userObj = customers.find((u: any) => u.uid === contract.id || u.uid === contract.uid || u.email === contract.email);
                                    const resolvedName = contract.name || (userObj && (userObj.firstName || userObj.lastName) ? `${userObj.firstName || ''} ${userObj.lastName || ''}`.trim() : '') || contract.email || 'Senior Admin';
                                    const hydratedContract = {
                                      ...contract,
                                      name: resolvedName,
                                      idNumber: contract.idNumber || userObj?.idNumber || '0009195210084',
                                      email: contract.email || userObj?.email || '',
                                      roleDescription: contract.roleDescription || 'Senior Administrator'
                                    };

                                    const driveRes = await archiveSeniorAdminContractToOwnerDrive(
                                      hydratedContract,
                                      token,
                                      businessSettings?.adminDriveFolderId || DEFAULT_ADMIN_DRIVE_FOLDER_ID
                                    );

                                    if (driveRes.success && driveRes.webViewLink) {
                                      setDriveArchiveFeedback({
                                        type: 'success',
                                        text: `Contract for ${resolvedName} archived to ${OWNER_ARCHIVE_EMAIL} Google Drive.`
                                      });
                                    } else {
                                      setDriveArchiveFeedback({
                                        type: 'error',
                                        text: driveRes.error || 'Upload to Google Drive failed.'
                                      });
                                    }
                                  } catch (err: any) {
                                    setDriveArchiveFeedback({
                                      type: 'error',
                                      text: err?.message || 'Error syncing to Google Drive'
                                    });
                                  } finally {
                                    setResyncingContractUid(null);
                                  }
                                }}
                                className="flex-1 py-2 px-3 bg-amber-500 hover:bg-amber-600 text-stone-900 rounded-xl text-xs font-black transition-all flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                              >
                                {isResyncing ? (
                                  <>
                                    <Loader2 size={13} className="animate-spin" /> Syncing...
                                  </>
                                ) : (
                                  <>
                                    <RefreshCw size={13} /> Save to {OWNER_ARCHIVE_EMAIL} Drive
                                  </>
                                )}
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  });
                })()}
              </div>
            </div>
          </div>
        </div>
      )}

      {activeTab === 'ad_approvals' && (
        <div className="space-y-6 text-left">
          <div className="flex justify-between items-center text-left">
            <div>
              <button 
                onClick={() => setActiveTab('settings')}
                className="text-sm text-primary font-bold hover:underline mb-2 block"
              >
                ← Back to Settings
              </button>
              <h2 className="text-2xl font-bold">Promotional Ad Approvals</h2>
              <p className="text-text-dim text-sm">Review, approve, or reject promotional ad banners uploaded by restaurants</p>
            </div>
          </div>

          <div className="bg-white rounded-3xl p-6 border border-stone-200 shadow-sm space-y-6">
            {adImages.length > 0 ? (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                {adImages.map((ad) => {
                  const associatedRestaurant = restaurants.find(r => r.id === ad.restaurantId);
                  const commPercentage = getEffectiveVisibilityCommission(associatedRestaurant);
                  const isBronze = commPercentage >= 13 && commPercentage < 16;
                  const isSilver = commPercentage >= 16 && commPercentage < 18;
                  const isGold = commPercentage >= 18;

                  return (
                    <div key={ad.id} className="border border-stone-200 rounded-2xl overflow-hidden flex flex-col bg-stone-50">
                      <div className="relative aspect-[16/9] w-full bg-stone-200">
                        <img 
                          src={ad.imageUrl} 
                          alt="Promotional Banner" 
                          className="w-full h-full object-cover"
                          referrerPolicy="no-referrer"
                        />
                        {/* Status badge */}
                        <div className="absolute top-3 left-3 z-10 flex flex-col gap-1.5">
                          {ad.status === 'pending' && (
                            <span className="px-2.5 py-1 bg-amber-500 text-black text-[10px] font-black uppercase rounded-full shadow">
                              Pending Approval
                            </span>
                          )}
                          {ad.status === 'approved' && (
                            <span className="px-2.5 py-1 bg-green-500 text-white text-[10px] font-black uppercase rounded-full shadow">
                              Approved
                            </span>
                          )}
                          {ad.status === 'rejected' && (
                            <span className="px-2.5 py-1 bg-red-500 text-white text-[10px] font-black uppercase rounded-full shadow">
                              Rejected
                            </span>
                          )}
                        </div>

                        {/* Bronze/Silver/Gold tag badge if restaurant has it */}
                        <div className="absolute bottom-3 left-3 z-10 flex gap-2">
                          {isBronze && (
                            <span className="px-2 py-0.5 bg-amber-800 text-amber-100 border border-amber-600 font-black text-[9px] uppercase rounded-full shadow flex items-center gap-1">
                              Basic Tier (7% Commission)
                            </span>
                          )}
                          {isSilver && (
                            <span className="px-2 py-0.5 bg-slate-200 text-slate-900 border border-slate-300 font-black text-[9px] uppercase rounded-full shadow flex items-center gap-1">
                              Silver Tier (8% Commission)
                            </span>
                          )}
                          {isGold && (
                            <span className="px-2 py-0.5 bg-amber-400 text-amber-950 border border-amber-300 font-black text-[9px] uppercase rounded-full shadow flex items-center gap-1 animate-pulse">
                              Gold Tier (9% Commission)
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="p-4 flex-1 flex flex-col justify-between">
                        <div>
                          <h4 className="font-bold text-stone-800 text-base">{ad.restaurantName}</h4>
                          <p className="text-xs text-stone-500 font-mono mt-1">
                            Uploaded on: {ad.createdAt ? new Date(ad.createdAt).toLocaleDateString() : ''}
                          </p>
                          {ad.message && (
                            <div className="mt-2.5 p-2.5 bg-amber-50/80 border border-amber-200/60 rounded-xl space-y-1">
                              <span className="text-[10px] font-bold text-amber-800 uppercase tracking-wider block flex items-center gap-1">
                                💬 Customer Lock Screen Notification Message:
                              </span>
                              <p className="text-xs text-stone-800 font-medium italic">"{ad.message}"</p>
                            </div>
                          )}
                        </div>

                        <div className="flex gap-2 mt-4 pt-4 border-t border-stone-100">
                          {ad.status === 'pending' && (
                            <>
                              <button
                                onClick={async () => {
                                  try {
                                    await updateDoc(doc(db, 'ad_images', ad.id), { status: 'approved', updatedAt: new Date().toISOString() });
                                    
                                    const idToken = user ? await user.getIdToken() : '';
                                    const pushResult = await notifyCustomersInRestaurantRadiusForApprovedBanner({
                                      bannerId: ad.id,
                                      restaurantId: ad.restaurantId,
                                      restaurantName: ad.restaurantName,
                                      message: ad.message,
                                      imageUrl: ad.imageUrl
                                    }, idToken);

                                    if (pushResult.success) {
                                      appToast(`Promotional ad approved. Expo accepted the announcement for ${pushResult.recipientCount} customer devices inside the restaurant’s visibility radius.`);
                                    } else {
                                      appToast(`Promotional ad was approved, but its nearby customer push could not be sent: ${pushResult.error || 'No push-enabled customers inside the restaurant’s visibility radius were found.'}`);
                                    }
                                  } catch (error) {
                                    console.error('Error approving ad:', error);
                                  }
                                }}
                                className="flex-1 px-4 py-2 bg-green-600 hover:bg-green-700 text-white font-bold text-xs uppercase rounded-xl transition-all shadow-sm"
                              >
                                Approve
                              </button>
                              <button
                                onClick={async () => {
                                  try {
                                    await updateDoc(doc(db, 'ad_images', ad.id), { 
                                      status: 'rejected', 
                                      refundStatus: 'pending',
                                      rejectedAt: new Date().toISOString(),
                                      updatedAt: new Date().toISOString() 
                                    });
                                    appToast('Promotional ad disapproved. It has been sent to Support & Refunds for payout/refund processing.');
                                  } catch (error) {
                                    console.error('Error rejecting ad:', error);
                                  }
                                }}
                                className="flex-1 px-4 py-2 bg-red-600 hover:bg-red-700 text-white font-bold text-xs uppercase rounded-xl transition-all shadow-sm"
                              >
                                Disapprove & Refund
                              </button>
                            </>
                          )}
                          {ad.status === 'approved' && (
                            <div className="flex-1 space-y-2">
                              <p className={`text-[10px] font-bold ${ad.pushNotificationStatus === 'sent' ? 'text-green-700' : 'text-amber-700'}`}>
                                {ad.pushNotificationStatus === 'sent'
                                  ? `Nearby push accepted for ${ad.pushNotificationRecipientCount || 0} devices.`
                                  : ad.pushNotificationError || 'Nearby customer push has not been sent yet.'}
                              </p>
                              {ad.pushNotificationStatus !== 'sent' && (
                                <button
                                  onClick={async () => {
                                    try {
                                      const idToken = user ? await user.getIdToken() : '';
                                      const pushResult = await notifyCustomersInRestaurantRadiusForApprovedBanner({
                                        bannerId: ad.id,
                                        restaurantId: ad.restaurantId
                                      }, idToken);
                                      if (pushResult.success) {
                                        appToast(`Expo accepted the announcement for ${pushResult.recipientCount} customer devices inside the restaurant’s visibility radius.`);
                                      } else {
                                        appToast(`The nearby customer push could not be sent: ${pushResult.error || 'No push-enabled customers inside the restaurant’s visibility radius were found.'}`);
                                      }
                                    } catch (error) {
                                      console.error('Error retrying approved banner push:', error);
                                    }
                                  }}
                                  className="w-full px-4 py-2 bg-amber-500 hover:bg-amber-600 text-white font-bold text-xs uppercase rounded-xl transition-all"
                                >
                                  Retry Nearby Customer Push
                                </button>
                              )}
                            </div>
                          )}
                          {ad.status !== 'pending' && (
                            <button
                              onClick={async () => {
                                if (await appConfirm('Are you sure you want to reset this ad status to pending? This will remove its refund ticket.')) {
                                  try {
                                    await updateDoc(doc(db, 'ad_images', ad.id), { 
                                      status: 'pending', 
                                      refundStatus: null,
                                      rejectedAt: null,
                                      updatedAt: new Date().toISOString() 
                                    });
                                  } catch (error) {
                                    console.error('Error resetting ad:', error);
                                  }
                                }
                              }}
                              className="w-full px-4 py-2 bg-stone-200 hover:bg-stone-300 text-stone-700 font-bold text-xs uppercase rounded-xl transition-all"
                            >
                              Reset to Pending
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="text-center py-12 text-stone-400 text-sm italic">
                No promotional ad banners have been uploaded by restaurants.
              </div>
            )}
          </div>
        </div>
      )}

      {activeTab === 'partner_applications' && (() => {
        // Filter and search
        const filteredApps = partnerApplications.filter((app) => {
          const matchesType = partnerTypeFilter === 'all' || app.type === partnerTypeFilter;
          const matchesStatus = partnerStatusFilter === 'all' || app.status === partnerStatusFilter;
          const searchLower = partnerSearch.toLowerCase();
          const matchesSearch = 
            (app.name || '').toLowerCase().includes(searchLower) ||
            (app.email || '').toLowerCase().includes(searchLower) ||
            (app.phone || '').toLowerCase().includes(searchLower);
          return matchesType && matchesStatus && matchesSearch;
        });

        return (
          <div className="space-y-6 text-left text-text-main">
            <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
              <div>
                <h2 className="text-2xl font-bold text-white font-sans uppercase italic tracking-tight">Partner Applications</h2>
                <p className="text-white/40 text-xs font-bold uppercase tracking-wider mt-1">Review, manage, approve, or reject Crave Driver and Merchant Partner registration applications.</p>
              </div>
            </div>

            {/* Master Google Drive Archive Repository Banner */}
            <div className="bg-gradient-to-r from-teal-950/70 via-stone-900 to-stone-900 border border-teal-500/40 rounded-3xl p-6 shadow-2xl flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
              <div className="flex items-center gap-4">
                <div className="w-12 h-12 rounded-2xl bg-teal-500/20 border border-teal-500/40 flex items-center justify-center text-teal-400 shrink-0 shadow-lg">
                  <Folder size={26} />
                </div>
                <div>
                  <div className="flex items-center gap-2.5">
                    <h3 className="font-extrabold text-lg text-white">Master Google Drive Archive Repository</h3>
                    <span className="px-2.5 py-0.5 bg-teal-500/20 text-teal-300 border border-teal-500/30 text-[10px] font-black uppercase tracking-wider rounded-full">
                      Protected & Connected
                    </span>
                  </div>
                  <p className="text-xs text-stone-300 mt-1 max-w-2xl leading-relaxed">
                    Driver and merchant supporting documents are filed into organized folders named by applicant (<code className="text-teal-300 font-mono text-[11px]">[Driver] Name</code> or <code className="text-teal-300 font-mono text-[11px]">[Merchant] Name</code>) inside your Master Drive: <span className="font-mono text-teal-300 font-bold">{businessSettings?.adminDriveFolderId || DEFAULT_ADMIN_DRIVE_FOLDER_ID}</span>. Review all files below or open the master repository.
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2.5 shrink-0 w-full md:w-auto">
                <a
                  href={businessSettings?.adminDriveFolderUrl || DEFAULT_ADMIN_DRIVE_FOLDER_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-4 py-2.5 bg-teal-600 hover:bg-teal-700 text-white rounded-xl text-xs font-black transition-all flex items-center justify-center gap-2 shadow-md shrink-0 cursor-pointer"
                >
                  <Folder size={15} />
                  <span>Open Master Drive Archive</span>
                  <ExternalLink size={13} />
                </a>

                {isOwnerArchiveAccount(user?.email) && (
                  <button
                    type="button"
                    onClick={async () => {
                      const authRes = await authorizeOwnerGoogleDrive();
                      if (authRes.token) {
                        appToast(`✅ Google Drive successfully authorized for ${OWNER_ARCHIVE_EMAIL}!`);
                      } else if (authRes.error) {
                        appToast(authRes.error);
                      }
                    }}
                    className="px-3.5 py-2.5 bg-stone-800 hover:bg-stone-700 text-stone-300 hover:text-white border border-white/10 rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-1.5 shrink-0 cursor-pointer"
                  >
                    <Key size={13} className="text-amber-400" />
                    <span>{hasOwnerDriveToken ? 'Re-auth Drive' : 'Authorize Owner Drive'}</span>
                  </button>
                )}
              </div>
            </div>

            {/* Filter and Search Bar */}
            <div className="bg-[#2f2f2f]/80 backdrop-blur-xl rounded-3xl p-6 border border-white/10 space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
                {/* Search */}
                <div className="relative">
                  <span className="absolute inset-y-0 left-0 flex items-center pl-3 pointer-events-none text-white/40">
                    <Search size={18} />
                  </span>
                  <input
                    type="text"
                    value={partnerSearch}
                    onChange={(e) => setPartnerSearch(e.target.value)}
                    placeholder="Search name, email, phone..."
                    className="w-full pl-10 pr-4 py-3 bg-white/5 border border-white/10 rounded-xl text-white placeholder-white/30 text-sm focus:outline-none focus:border-primary transition-all"
                  />
                </div>

                {/* Type Filter */}
                <div>
                  <select
                    value={partnerTypeFilter}
                    onChange={(e: any) => setPartnerTypeFilter(e.target.value)}
                    className="w-full px-4 py-3 bg-[#232323] border border-white/10 rounded-xl text-white text-sm focus:outline-none focus:border-primary transition-all"
                  >
                    <option value="all">👥 All Programs</option>
                    <option value="driver">🛵 Crave Driver Program</option>
                    <option value="merchant">🏢 Merchant Partner Program</option>
                    <option value="franchise">👑 Franchise Merchant Partner</option>
                  </select>
                </div>

                {/* Status Filter */}
                <div>
                  <select
                    value={partnerStatusFilter}
                    onChange={(e: any) => setPartnerStatusFilter(e.target.value)}
                    className="w-full px-4 py-3 bg-[#232323] border border-white/10 rounded-xl text-white text-sm focus:outline-none focus:border-primary transition-all"
                  >
                    <option value="all">📝 All Statuses</option>
                    <option value="pending">⏳ Pending Review</option>
                    <option value="approved">✅ Approved</option>
                    <option value="rejected">❌ Rejected</option>
                  </select>
                </div>

                {/* Total Stats */}
                <div className="flex items-center justify-end px-2 text-white/60 text-sm font-semibold">
                  Showing {filteredApps.length} of {partnerApplications.length} applications
                </div>
              </div>
            </div>

            {/* Applications List */}
            <div className="space-y-4">
              {filteredApps.length > 0 ? (
                filteredApps.map((app) => {
                  const isExpanded = expandedPartnerId === app.id;
                  const isPending = app.status === 'pending';
                  const isApproved = app.status === 'approved';
                  const isRejected = app.status === 'rejected';

                  return (
                    <div
                      key={app.id}
                      className="bg-[#2f2f2f]/80 backdrop-blur-xl border border-white/10 rounded-3xl overflow-hidden transition-all hover:border-white/20"
                    >
                      {/* Summary Row */}
                      <div
                        onClick={() => setExpandedPartnerId(isExpanded ? null : app.id)}
                        className="p-6 flex flex-col md:flex-row justify-between items-start md:items-center gap-4 cursor-pointer hover:bg-white/5 transition-all"
                      >
                        <div className="flex items-center gap-4">
                          <div className={`w-12 h-12 rounded-2xl flex items-center justify-center ${
                            app.type === 'driver' ? 'bg-amber-500/10 text-amber-500' :
                            app.type === 'franchise' ? 'bg-amber-400/20 text-amber-400' : 'bg-green-500/10 text-green-500'
                          }`}>
                            {app.type === 'driver' ? <Car size={24} /> : app.type === 'franchise' ? <Crown size={24} /> : <Building size={24} />}
                          </div>
                          <div>
                            <div className="flex items-center gap-2">
                              <h3 className="font-bold text-lg text-white">{app.name}</h3>
                              <span className={`px-2 py-0.5 text-[10px] font-black uppercase rounded ${
                                app.type === 'driver' ? 'bg-amber-500/20 text-amber-500' :
                                app.type === 'franchise' ? 'bg-amber-400/20 text-amber-400' : 'bg-green-500/20 text-green-500'
                              }`}>
                                {app.type === 'driver' ? 'Driver' : app.type === 'franchise' ? 'Franchise' : 'Merchant'}
                              </span>
                            </div>
                            <div className="text-sm text-white/50 flex flex-wrap gap-x-4 gap-y-1 mt-1">
                              <span>📧 {app.email}</span>
                              <span>📞 {app.phone}</span>
                              <span>📅 {app.createdAt ? new Date(app.createdAt).toLocaleDateString() : 'N/A'}</span>
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center gap-3 w-full md:w-auto justify-between md:justify-end">
                          <span className={`px-3 py-1 rounded-full text-xs font-black uppercase ${
                            isPending ? 'bg-amber-500 text-black' :
                            isApproved ? 'bg-green-500 text-white' : 'bg-red-500 text-white'
                          }`}>
                            {app.status}
                          </span>
                          <span className="text-white/40 font-bold text-xs uppercase">
                            {isExpanded ? 'Collapse ▲' : 'Expand ▼'}
                          </span>
                        </div>
                      </div>

                      {/* Expanded Details */}
                      {isExpanded && (
                        <div className="border-t border-white/10 bg-black/20 p-6 space-y-6">
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                            {/* Applicant Information */}
                            <div className="space-y-4">
                              <h4 className="text-sm font-bold text-white uppercase tracking-wider">Application Details</h4>
                              <div className="bg-white/5 border border-white/10 rounded-2xl p-4 space-y-3 text-sm text-white/80">
                                <div className="flex justify-between py-1 border-b border-white/5">
                                  <span className="text-white/40">Full Name</span>
                                  <span className="font-semibold text-white">{app.name}</span>
                                </div>
                                <div className="flex justify-between py-1 border-b border-white/5">
                                  <span className="text-white/40">Email Address</span>
                                  <span className="font-semibold text-white">{app.email}</span>
                                </div>
                                <div className="flex justify-between py-1 border-b border-white/5">
                                  <span className="text-white/40">Phone Number</span>
                                  <span className="font-semibold text-white">{app.phone}</span>
                                </div>
                                {app.type === 'driver' ? (
                                  <>
                                    <div className="flex justify-between py-1 border-b border-white/5">
                                      <span className="text-white/40">Vehicle Option</span>
                                      <span className="font-semibold text-white capitalize">{app.vehicleOption || 'N/A'}</span>
                                    </div>
                                    <div className="flex justify-between py-1 border-b border-white/5">
                                      <span className="text-white/40">Right to Work Document</span>
                                      <span className="font-semibold text-white capitalize">{app.rightToWorkType || 'N/A'}</span>
                                    </div>
                                  </>
                                ) : (
                                  <>
                                    <div className="flex justify-between py-1 border-b border-white/5">
                                      <span className="text-white/40">Store Name</span>
                                      <span className="font-semibold text-white">{app.storeName || 'N/A'}</span>
                                    </div>
                                    <div className="flex justify-between py-1 border-b border-white/5">
                                      <span className="text-white/40">Store Address</span>
                                      <span className="font-semibold text-white">{app.storeAddress || 'N/A'}</span>
                                    </div>
                                    <div className="flex justify-between py-1 border-b border-white/5">
                                      <span className="text-white/40">Cuisine / Business Type</span>
                                      <span className="font-semibold text-white capitalize">{app.cuisineType || 'N/A'}</span>
                                    </div>
                                  </>
                                )}
                              </div>

                              {/* Huru Screening Link */}
                              {app.type === 'driver' && (
                                <div className="bg-white/5 border border-white/10 rounded-2xl p-4">
                                  <div className="flex items-center gap-2 text-sm font-bold text-white mb-2">
                                    <ShieldCheck size={18} className="text-emerald-500" />
                                    HURU background check
                                  </div>
                                  {app.huruLink ? (
                                    <a
                                      href={app.huruLink}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="inline-flex items-center gap-1.5 text-xs font-bold text-emerald-500 hover:underline"
                                    >
                                      View Applicant HURU Screening Profile <ExternalLink size={12} />
                                    </a>
                                  ) : (
                                    <p className="text-xs text-white/40">No HURU system link provided; document submitted instead.</p>
                                  )}
                                </div>
                              )}
                            </div>

                            {/* Verification Documents & Drive Folders */}
                            <div className="space-y-4">
                              <div className="flex flex-wrap justify-between items-center gap-2">
                                <h4 className="text-sm font-bold text-white uppercase tracking-wider flex items-center gap-2">
                                  <Folder size={16} className="text-teal-400" />
                                  Google Drive Archives & Documents
                                </h4>
                                
                                <div className="flex flex-wrap items-center gap-2">
                                  {/* Master Drive Subfolder link */}
                                  {(app.adminBackupFolderUrl || app.adminBackupFolderId) ? (
                                    <a
                                      href={app.adminBackupFolderUrl || `https://drive.google.com/drive/folders/${app.adminBackupFolderId}`}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="px-3 py-1.5 bg-teal-500/20 hover:bg-teal-500/30 text-teal-300 border border-teal-500/40 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 shadow-sm"
                                    >
                                      <Folder size={13} className="text-teal-400" />
                                      <span>Master Archive Folder</span>
                                      <ExternalLink size={11} />
                                    </a>
                                  ) : (
                                    <button
                                      type="button"
                                      onClick={() => handleSyncApplicationToMasterDrive(app)}
                                      disabled={syncingAppId === app.id}
                                      className="px-3 py-1.5 bg-amber-500/20 hover:bg-amber-500/30 text-amber-300 border border-amber-500/40 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer shadow-sm"
                                    >
                                      {syncingAppId === app.id ? <Loader2 size={13} className="animate-spin" /> : <Folder size={13} />}
                                      <span>Save to Master Drive</span>
                                    </button>
                                  )}

                                  {/* Candidate's Own Drive Folder link */}
                                  {app.driveFolderUrl && (
                                    <a
                                      href={app.driveFolderUrl}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="px-3 py-1.5 bg-white/5 hover:bg-white/10 text-white/70 border border-white/10 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5"
                                    >
                                      <span>Applicant Personal Folder</span>
                                      <ExternalLink size={11} />
                                    </a>
                                  )}
                                </div>
                              </div>

                              {/* Master Archive Subfolder Path info */}
                              <div className="bg-teal-950/30 border border-teal-500/20 rounded-xl px-3.5 py-2 text-[11px] text-teal-300/80 flex items-center justify-between gap-2">
                                <span className="truncate">
                                  📁 Archive Target: <strong className="text-white font-mono">[{app.type === 'driver' ? 'Driver' : app.type === 'franchise' ? 'Franchise' : 'Merchant'}] {app.name}</strong>
                                </span>
                                <span className="shrink-0 text-white/40 text-[10px]">
                                  {app.adminBackupFolderId ? '✅ Archived in Master Drive' : 'Pending Master Sync'}
                                </span>
                              </div>

                              <div className="space-y-2">
                                {(() => {
                                  const PARTNER_DOC_LABELS: Record<string, string> = {
                                    license: "Driver License",
                                    prdp: "PrDP Permit",
                                    background: "Background Check (HURU)",
                                    licenseDisc: "Vehicle License Disc",
                                    banking: "Bank Confirmation",
                                    insurance: "Vehicle Insurance",
                                    sars: "SARS Tax Document",
                                    coa: "Certificate of Acceptability",
                                    registration: "Business Registration",
                                    ownerId: "Owner Identity Document",
                                    safetyPermit: "Health and Safety Permit",
                                    liquorLicense: "Liquor License",
                                    bankAccount: "Bank Account Proof",
                                    taxClearance: "SARS Tax Clearance",
                                    franchiseAgreement: "Franchise Agreement",
                                    applicationSummary: "Application Summary Dossier"
                                  };

                                  const allDocs = { ...(app.documents || {}), ...(app.adminDocuments || {}) };
                                  const docEntries = Object.entries(allDocs);

                                  if (docEntries.length === 0) {
                                    return (
                                      <div className="text-center py-6 text-white/30 text-xs italic bg-white/5 border border-white/10 rounded-2xl">
                                        No direct Drive files uploaded or tracked in metadata.
                                      </div>
                                    );
                                  }

                                  return docEntries.map(([key, docInfo]: [string, any]) => {
                                    const isString = typeof docInfo === 'string';
                                    const docUrl = isString ? docInfo : (docInfo?.url || docInfo?.webViewLink || '');
                                    const docLabel = PARTNER_DOC_LABELS[key] || (!isString && docInfo?.label ? docInfo.label : key.replace(/([A-Z])/g, ' $1').trim());
                                    const docName = (!isString && docInfo?.name) ? docInfo.name : `${app.name} - ${docLabel}.pdf`;
                                    const fileIdMatch = docUrl.match(/\/file\/d\/([a-zA-Z0-9_-]+)/) || docUrl.match(/\/d\/([a-zA-Z0-9_-]+)/) || docUrl.match(/id=([a-zA-Z0-9_-]+)/);
                                    const fileId = (!isString && docInfo?.id) ? docInfo.id : (fileIdMatch ? fileIdMatch[1] : undefined);

                                    return (
                                      <div
                                        key={key}
                                        className="bg-white/5 border border-white/10 rounded-xl p-3 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3 hover:bg-white/10 transition-all text-sm"
                                      >
                                        <div className="flex items-center gap-3 font-sans overflow-hidden">
                                          <div className="p-2 bg-primary/10 text-primary rounded-lg shrink-0">
                                            <FileText size={18} />
                                          </div>
                                          <div className="min-w-0">
                                            <div className="font-semibold text-white truncate">
                                              {docLabel}
                                            </div>
                                            <div className="text-[11px] text-teal-300 font-mono truncate max-w-[260px] sm:max-w-[320px]">
                                              {docName}
                                            </div>
                                          </div>
                                        </div>

                                        <div className="flex items-center gap-2 shrink-0 self-end sm:self-auto">
                                          {/* In-app Preview Modal Button */}
                                          <button
                                            type="button"
                                            onClick={() => setPreviewDocModal({
                                              isOpen: true,
                                              title: docLabel,
                                              applicantName: app.name,
                                              type: app.type === 'driver' ? 'Driver Applicant' : app.type === 'franchise' ? 'Franchise Partner' : 'Merchant Partner',
                                              url: docUrl,
                                              fileId: fileId,
                                              originalName: docName
                                            })}
                                            className="px-3 py-1.5 bg-teal-500/20 hover:bg-teal-500/30 text-teal-300 font-bold text-xs rounded-lg transition-all flex items-center gap-1.5 cursor-pointer shadow-sm"
                                          >
                                            <span>Review / Preview</span>
                                          </button>

                                          {/* Direct Google Drive / Protected API File link */}
                                          {docUrl && (
                                            <a
                                              href={withAdminAuthToken(docUrl)}
                                              target="_blank"
                                              rel="noopener noreferrer"
                                              className="px-2.5 py-1.5 bg-white/10 hover:bg-white/20 text-white font-bold text-xs rounded-lg transition-all flex items-center gap-1"
                                              title="Open Document"
                                            >
                                              <ExternalLink size={12} />
                                            </a>
                                          )}
                                        </div>
                                      </div>
                                    );
                                  });
                                })()}
                              </div>
                            </div>
                          </div>

                          {/* Action Bar */}
                          <div className="pt-4 border-t border-white/10 flex flex-wrap justify-between items-center gap-4 font-sans">
                            <div className="text-xs text-white/40 font-semibold uppercase">
                              Applicant UID: {app.uid || 'Anonymous'}
                            </div>

                            <div className="flex items-center gap-2">
                              {/* Rejection button */}
                              {!isRejected && (
                                <button
                                  onClick={() => handleUpdatePartnerStatus(app.id, 'rejected')}
                                  disabled={actionProgressId === app.id}
                                  className="px-4 py-2 bg-red-600 hover:bg-red-700 text-white font-bold text-xs rounded-lg transition-all flex items-center gap-1.5"
                                >
                                  {actionProgressId === app.id ? <Loader2 size={14} className="animate-spin" /> : <X size={14} />}
                                  Reject Applicant
                                </button>
                              )}

                              {/* Approval button */}
                              {!isApproved && (
                                <button
                                  onClick={() => handleUpdatePartnerStatus(app.id, 'approved')}
                                  disabled={actionProgressId === app.id}
                                  className="px-4 py-2 bg-green-600 hover:bg-green-700 text-white font-bold text-xs rounded-lg transition-all flex items-center gap-1.5"
                                >
                                  {actionProgressId === app.id ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />}
                                  Approve Applicant
                                </button>
                              )}

                              {/* Delete application completely */}
                              <button
                                onClick={() => handleDeletePartnerApp(app.id, app.name)}
                                disabled={actionProgressId === app.id}
                                className="p-2 bg-white/5 hover:bg-red-500/20 hover:text-red-500 border border-white/10 rounded-lg text-white/60 transition-all"
                                title="Delete Application Record"
                              >
                                <Trash2 size={14} />
                              </button>
                            </div>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })
              ) : (
                <div className="text-center py-16 text-white/40 italic bg-white/5 border border-white/10 rounded-3xl">
                  No partner applications match the selected criteria.
                </div>
              )}
            </div>
          </div>
        );
      })()}

      {activeTab === 'business_plan' && (
        <div className="space-y-8 text-stone-900 font-sans">
          {/* Business Plan Selector Tabs */}
          <div className="flex flex-wrap items-center justify-between gap-4 bg-white p-3 rounded-2xl border border-stone-200/80 shadow-sm">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setSelectedPlanView('master')}
                className={cn(
                  "px-5 py-2.5 rounded-xl text-xs font-black transition-all flex items-center gap-2 cursor-pointer",
                  selectedPlanView === 'master'
                    ? "bg-[#f58220] text-white shadow-md shadow-amber-500/20"
                    : "bg-stone-100 text-stone-600 hover:bg-stone-200 hover:text-stone-900"
                )}
              >
                <Sparkles size={16} />
                <span>Full Master Enterprise Plan (40-Page Comprehensive Edition)</span>
              </button>

              <button
                type="button"
                onClick={() => setSelectedPlanView('executive')}
                className={cn(
                  "px-5 py-2.5 rounded-xl text-xs font-black transition-all flex items-center gap-2 cursor-pointer",
                  selectedPlanView === 'executive'
                    ? "bg-stone-900 text-white shadow-md"
                    : "bg-stone-100 text-stone-600 hover:bg-stone-200 hover:text-stone-900"
                )}
              >
                <FileText size={16} />
                <span>Executive Summary Model (10-Page Snapshot)</span>
              </button>
            </div>

            <div className="text-xs font-bold text-stone-500 px-2">
              Showing: <span className="text-stone-900">{selectedPlanView === 'master' ? 'Full 40-Page Enterprise Edition' : '10-Page Executive Snapshot'}</span>
            </div>
          </div>

          {/* Top Banner / Document Controls */}
          {(() => {
            const planData = selectedPlanView === 'master' ? COMPREHENSIVE_MASTER_BUSINESS_PLAN : ADMIN_BUSINESS_PLAN;
            return (
              <>
                <div className="bg-gradient-to-r from-stone-900 via-stone-800 to-stone-900 border border-stone-800 p-6 md:p-8 rounded-3xl shadow-2xl flex flex-wrap items-center justify-between gap-6 text-white">
                  <div className="flex items-center gap-5">
                    <div className="bg-white/10 p-3 rounded-2xl border border-white/20 backdrop-blur">
                      <img src={logo} alt="The Crave Logo" className="h-12 md:h-14 object-contain" />
                    </div>
                    <div>
                      <span className="text-[10px] font-extrabold uppercase tracking-widest text-[#f58220] bg-[#f58220]/20 px-2.5 py-1 rounded-full border border-[#f58220]/30">
                        {'companyName' in planData ? (planData as any).companyName : "THE CRAVE DELIVERY"}
                      </span>
                      <h2 className="text-xl md:text-3xl font-black text-white mt-1">
                        {'documentTitle' in planData ? (planData as any).documentTitle : (planData as any).title}
                      </h2>
                      <p className="text-xs text-stone-400 mt-1 max-w-xl">
                        {planData.subtitle}
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-3">
                    <button
                      type="button"
                      onClick={async () => {
                        setIsGeneratingDoc(true);
                        try {
                          await generatePdfDocument('business_plan', undefined, selectedPlanView);
                        } catch (e) {
                          console.error('Error generating PDF:', e);
                        } finally {
                          setIsGeneratingDoc(false);
                        }
                      }}
                      disabled={isGeneratingDoc}
                      className="px-5 py-3 bg-[#f58220] hover:bg-amber-600 text-white font-extrabold text-xs rounded-xl flex items-center gap-2 shadow-lg hover:shadow-amber-500/20 transition-all disabled:opacity-50 cursor-pointer"
                    >
                      {isGeneratingDoc ? <Loader2 size={16} className="animate-spin" /> : <Download size={16} />}
                      <span>Download PDF ({selectedPlanView === 'master' ? '40-Page Plan' : 'PDF Plan'})</span>
                    </button>

                    <button
                      type="button"
                      onClick={async () => {
                        setIsGeneratingDoc(true);
                        try {
                          await generateDocxBusinessPlan(selectedPlanView);
                        } catch (e) {
                          console.error('Error generating DOCX:', e);
                        } finally {
                          setIsGeneratingDoc(false);
                        }
                      }}
                      disabled={isGeneratingDoc}
                      className="px-5 py-3 bg-stone-700 hover:bg-stone-600 text-white font-extrabold text-xs rounded-xl flex items-center gap-2 border border-stone-600 shadow transition-all disabled:opacity-50 cursor-pointer"
                    >
                      {isGeneratingDoc ? <Loader2 size={16} className="animate-spin" /> : <FileText size={16} />}
                      <span>Download DOCX ({selectedPlanView === 'master' ? '40-Page Plan' : 'DOCX Plan'})</span>
                    </button>
                  </div>
                </div>

                {/* Quick Stats Grid */}
                <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
                  <div className="bg-white p-5 rounded-2xl border border-stone-200/80 shadow-sm">
                    <span className="text-[10px] font-bold uppercase text-stone-400 tracking-wider">Default Commission</span>
                    <div className="text-2xl font-black text-stone-900 mt-1">7% - 9% <span className="text-xs text-stone-500 font-normal">/ order</span></div>
                    <p className="text-[11px] text-stone-500 mt-1">7% Basic, 8% Silver, 9% Gold (Owner 5%-6.9% floor)</p>
                  </div>
                  <div className="bg-white p-5 rounded-2xl border border-stone-200/80 shadow-sm">
                    <span className="text-[10px] font-bold uppercase text-stone-400 tracking-wider">Batch Window</span>
                    <div className="text-2xl font-black text-[#f58220] mt-1">5 Minutes</div>
                    <p className="text-[11px] text-stone-500 mt-1">Exact timer calculated from original order timestamp</p>
                  </div>
                  <div className="bg-white p-5 rounded-2xl border border-stone-200/80 shadow-sm">
                    <span className="text-[10px] font-bold uppercase text-stone-400 tracking-wider">Total Detailed Chapters</span>
                    <div className="text-2xl font-black text-stone-900 mt-1">{planData.sections.length} Chapters</div>
                    <p className="text-[11px] text-stone-500 mt-1">Full operational, technological & financial schedules</p>
                  </div>
                  <div className="bg-white p-5 rounded-2xl border border-stone-200/80 shadow-sm">
                    <span className="text-[10px] font-bold uppercase text-stone-400 tracking-wider">Target Market Target</span>
                    <div className="text-2xl font-black text-stone-900 mt-1">ZAR 945M GMV</div>
                    <p className="text-[11px] text-stone-500 mt-1">Projected 5-Year target across South African metros</p>
                  </div>
                </div>

                {/* Business Plan Sections */}
                <div className="space-y-6">
                  {planData.sections.map((sec, idx) => (
                    <div key={idx} className="bg-white rounded-3xl p-6 md:p-8 shadow-sm border border-stone-200/80 space-y-4">
                      <div className="flex items-center justify-between border-b border-stone-100 pb-3">
                        <h3 className="text-lg md:text-xl font-black text-stone-900 flex items-center gap-3">
                          <span className="w-8 h-8 rounded-xl bg-amber-500/10 text-[#f58220] font-extrabold text-sm flex items-center justify-center border border-amber-500/20">
                            {idx + 1}
                          </span>
                          {sec.heading}
                        </h3>
                        <span className="text-[10px] font-bold uppercase text-stone-400 tracking-widest">Chapter {idx + 1} of {planData.sections.length}</span>
                      </div>

                      {sec.content.map((p, pIdx) => (
                        <p key={pIdx} className="text-xs md:text-sm text-stone-600 leading-relaxed">
                          {p}
                        </p>
                      ))}

                      {sec.bullets && (
                        <div className="bg-stone-50/80 p-4 md:p-5 rounded-2xl border border-stone-100">
                          <ul className="space-y-2.5">
                            {sec.bullets.map((b, bIdx) => (
                              <li key={bIdx} className="text-xs md:text-sm text-stone-700 flex items-start gap-3">
                                <Check size={16} className="text-[#f58220] flex-shrink-0 mt-0.5" />
                                <span>{b}</span>
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}

                      {sec.table && (
                        <div className="pt-2 overflow-x-auto">
                          <table className="w-full text-left text-xs md:text-sm border-collapse border border-stone-200 rounded-2xl overflow-hidden shadow-sm">
                            <thead>
                              <tr className="bg-stone-900 text-white font-bold text-xs uppercase tracking-wider">
                                {sec.table.headers.map((h, hIdx) => (
                                  <th key={hIdx} className="p-4 border-b border-stone-800">{h}</th>
                                ))}
                              </tr>
                            </thead>
                            <tbody>
                              {sec.table.rows.map((row, rIdx) => (
                                <tr key={rIdx} className={rIdx % 2 === 0 ? "bg-stone-50/50 hover:bg-stone-100/50" : "bg-white hover:bg-stone-50/50"}>
                                  {row.map((cell, cIdx) => (
                                    <td key={cIdx} className="p-4 border-t border-stone-200/80 text-stone-700 font-medium">{cell}</td>
                                  ))}
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>
                  ))}
                </div>

                {/* Download Action Footer Banner */}
                <div className="bg-stone-900 text-white p-6 md:p-8 rounded-3xl flex flex-wrap items-center justify-between gap-6 shadow-xl border border-stone-800">
                  <div>
                    <h4 className="text-lg font-extrabold text-white">Need an offline copy for investors or bank presentation?</h4>
                    <p className="text-xs text-stone-400 mt-1">Download this comprehensive business plan in PDF or editable DOCX format with embedded Crave logo branding.</p>
                  </div>
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      onClick={async () => {
                        setIsGeneratingDoc(true);
                        try {
                          await generatePdfDocument('business_plan', undefined, selectedPlanView);
                        } catch (e) {
                          console.error('Error generating PDF:', e);
                        } finally {
                          setIsGeneratingDoc(false);
                        }
                      }}
                      disabled={isGeneratingDoc}
                      className="px-6 py-3 bg-[#f58220] hover:bg-amber-600 text-white font-extrabold text-xs rounded-xl flex items-center gap-2 shadow transition-all disabled:opacity-50 cursor-pointer"
                    >
                      {isGeneratingDoc ? <Loader2 size={16} className="animate-spin" /> : <Download size={16} />}
                      <span>Download PDF ({selectedPlanView === 'master' ? '40-Page Plan' : 'PDF Plan'})</span>
                    </button>

                    <button
                      type="button"
                      onClick={async () => {
                        setIsGeneratingDoc(true);
                        try {
                          await generateDocxBusinessPlan(selectedPlanView);
                        } catch (e) {
                          console.error('Error generating DOCX:', e);
                        } finally {
                          setIsGeneratingDoc(false);
                        }
                      }}
                      disabled={isGeneratingDoc}
                      className="px-6 py-3 bg-stone-800 hover:bg-stone-700 text-white font-extrabold text-xs rounded-xl flex items-center gap-2 border border-stone-700 shadow transition-all disabled:opacity-50 cursor-pointer"
                    >
                      {isGeneratingDoc ? <Loader2 size={16} className="animate-spin" /> : <FileText size={16} />}
                      <span>Download Word DOCX ({selectedPlanView === 'master' ? '40-Page Plan' : 'DOCX Plan'})</span>
                    </button>
                  </div>
                </div>
              </>
            );
          })()}
        </div>
      )}

      {activeTab === 'erp_bridge' && isOwner && (
        <ERPBridgePanel 
          orders={orders} 
          customers={customers} 
          driverHqs={driverHqs}
          authorizedUsers={authorizedUsers}
          authorizedUsersLoaded={authorizedUsersLoaded}
          inHouseDrivers={inHouseDriversRoster}
          restaurants={restaurants}
          driverLocations={driverLocations}
          deliveryBaseFee={businessSettings?.deliveryBaseFee}
          deliveryPerKmRate={businessSettings?.deliveryPerKmRate}
          deliveryFee={businessSettings?.deliveryFee}
          onNavigateToAccounting={() => setActiveTab('accounting')}
        />
      )}

      {activeTab === 'erp_bridge' && !isOwner && (
        <div className="p-12 text-center bg-stone-900 rounded-3xl border border-stone-800 text-white space-y-4 my-6 shadow-2xl">
          <ShieldCheck size={48} className="mx-auto text-amber-500 animate-bounce" />
          <h2 className="text-2xl font-black italic uppercase tracking-wider">Access Restricted</h2>
          <p className="text-stone-400 text-sm max-w-md mx-auto">
            Only the primary owner account (<strong className="text-amber-400">236lack@gmail.com</strong>) has permission to open and manage ERP Bridge settings.
          </p>
          <button
            onClick={() => setActiveTab('orders')}
            className="px-6 py-2.5 bg-primary hover:bg-primary-dark text-white font-black rounded-xl text-xs uppercase tracking-wider transition-all cursor-pointer shadow-md"
          >
            Return to Dashboard
          </button>
        </div>
      )}

      {activeTab === 'team_chat' && (isAdminJunior || isAccountant || isOwner) && (
        <TeamChatPanel
          currentUser={user}
          currentProfile={profile}
          allUsers={customers}
          authorizedUsers={authorizedUsers}
          chats={teamChats}
          initialChatId={deepLinkChatId}
        />
      )}

      {activeTab === 'accounting' && (isAdminSenior || isAccountant) && (
        <AccountingDashboard
          orders={orders}
          customers={customers}
          driverHqs={driverHqs}
          authorizedUsers={authorizedUsers}
          authorizedUsersLoaded={authorizedUsersLoaded}
          inHouseDrivers={inHouseDriversRoster}
          restaurants={restaurants}
          driverLocations={driverLocations}
          deliveryPricing={{
            deliveryBaseFee: businessSettings?.deliveryBaseFee,
            deliveryPerKmRate: businessSettings?.deliveryPerKmRate,
            deliveryFee: businessSettings?.deliveryFee,
          }}
        />
      )}

      {activeTab === 'accounting' && !isAdminSenior && !isAccountant && (
        <div className="p-12 text-center bg-stone-900 rounded-3xl border border-stone-800 text-white space-y-4 my-6 shadow-2xl">
          <ShieldCheck size={48} className="mx-auto text-amber-500 animate-bounce" />
          <h2 className="text-2xl font-black italic uppercase tracking-wider">Access Restricted</h2>
          <p className="text-stone-400 text-sm max-w-md mx-auto">
            Only accounts with the <strong className="text-amber-400">Admin Senior</strong> or <strong className="text-amber-400">Accountant</strong> role have permission to open and manage Accounting & Google Sheets.
          </p>
          <button
            onClick={() => setActiveTab('orders')}
            className="px-6 py-2.5 bg-primary hover:bg-primary-dark text-white font-black rounded-xl text-xs uppercase tracking-wider transition-all cursor-pointer shadow-md"
          >
            Return to Dashboard
          </button>
        </div>
      )}

      <AnimatePresence>
        {deleteProfileId && (
          <div key={`delete-profile-modal-backdrop-${deleteProfileId}`} className="fixed inset-0 z-[2000] flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
            <motion.div
              key={`delete-profile-modal-${deleteProfileId}`}
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="bg-white rounded-3xl p-8 max-w-sm w-full shadow-2xl overflow-hidden relative"
            >
              <div className="absolute top-0 left-0 w-full h-2 bg-red-500"></div>
              <div className="w-16 h-16 bg-red-100 text-red-600 rounded-full flex items-center justify-center mx-auto mb-6">
                <Trash2 size={32} />
              </div>
              <h3 className="text-xl font-extrabold text-text-main text-center mb-2">Delete Profile?</h3>
              <p className="text-text-dim text-center text-sm mb-8">
                This action cannot be undone. All customer information for this account will be permanently removed.
              </p>
              <div className="flex flex-col gap-3">
                <button
                  onClick={handleDeleteProfile}
                  disabled={isDeleting}
                  className="w-full py-4 bg-red-600 text-white rounded-xl font-bold flex items-center justify-center gap-2 hover:bg-red-700 transition-all shadow-lg shadow-red-100 disabled:opacity-50"
                >
                  {isDeleting ? <Loader2 className="animate-spin" size={20} /> : <Trash2 size={20} />}
                  Confirm Permanent Delete
                </button>
                <button
                  onClick={() => setDeleteProfileId(null)}
                  disabled={isDeleting}
                  className="w-full py-4 bg-stone-100 text-text-dim rounded-xl font-bold hover:bg-stone-200 transition-all"
                >
                  Cancel
                </button>
              </div>
            </motion.div>
          </div>
        )}

        {deleteRestaurantId && (
          <div className="fixed inset-0 z-[2000] flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="bg-white rounded-3xl p-8 max-w-sm w-full shadow-2xl overflow-hidden relative"
            >
              <div className="absolute top-0 left-0 w-full h-2 bg-red-500"></div>
              <div className="w-16 h-16 bg-red-100 text-red-600 rounded-full flex items-center justify-center mx-auto mb-6">
                <Store size={32} />
              </div>
              <h3 className="text-xl font-extrabold text-text-main text-center mb-2">Delete Restaurant?</h3>
              <p className="text-text-dim text-center text-sm mb-8">
                This will permanently remove <span className="text-text-main font-bold">"{restaurants.find(r => r.id === deleteRestaurantId)?.name}"</span> and ALL its menu items. This action cannot be undone.
              </p>
              <div className="flex flex-col gap-3">
                <button
                  onClick={handleDeleteRestaurant}
                  disabled={isDeleting}
                  className="w-full py-4 bg-red-600 text-white rounded-xl font-bold flex items-center justify-center gap-2 hover:bg-red-700 transition-all shadow-lg shadow-red-100 disabled:opacity-50"
                >
                  {isDeleting ? <Loader2 className="animate-spin" size={20} /> : <Trash2 size={20} />}
                  Confirm Permanent Delete
                </button>
                <button
                  onClick={() => setDeleteRestaurantId(null)}
                  disabled={isDeleting}
                  className="w-full py-4 bg-stone-100 text-text-dim rounded-xl font-bold hover:bg-stone-200 transition-all"
                >
                  Cancel
                </button>
              </div>
            </motion.div>
          </div>
        )}

        {deleteAuthEmail && (
          <div className="fixed inset-0 z-[2000] flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="bg-white rounded-3xl p-8 max-w-sm w-full shadow-2xl overflow-hidden relative"
            >
              <div className="absolute top-0 left-0 w-full h-2 bg-red-500"></div>
              <div className="w-16 h-16 bg-red-100 text-red-600 rounded-full flex items-center justify-center mx-auto mb-6">
                <Users size={32} />
              </div>
              <h3 className="text-xl font-extrabold text-text-main text-center mb-2">Remove Team Member?</h3>
              <p className="text-text-dim text-center text-sm mb-8">
                This will revoke access for <span className="text-text-main font-bold">"{deleteAuthEmail}"</span>. They will no longer be able to access administrative or partner features.
              </p>
              <div className="flex flex-col gap-3">
                <button
                  onClick={handleDeleteAuthorizedUser}
                  disabled={isDeleting}
                  className="w-full py-4 bg-red-600 text-white rounded-xl font-bold flex items-center justify-center gap-2 hover:bg-red-700 transition-all shadow-lg shadow-red-100 disabled:opacity-50"
                >
                  {isDeleting ? <Loader2 className="animate-spin" size={20} /> : <Trash2 size={20} />}
                  Confirm Revoke Access
                </button>
                <button
                  onClick={() => setDeleteAuthEmail(null)}
                  disabled={isDeleting}
                  className="w-full py-4 bg-stone-100 text-text-dim rounded-xl font-bold hover:bg-stone-200 transition-all"
                >
                  Cancel
                </button>
              </div>
            </motion.div>
          </div>
        )}

        {selectedContractModalDoc && (
          <div 
            className="fixed inset-0 z-[3000] flex items-center justify-center p-4 bg-black/80 backdrop-blur-md overflow-y-auto"
            style={{
              paddingTop: 'max(44px, var(--admin-top-padding, 0px))',
            }}
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="bg-stone-900 border border-amber-500/40 text-white rounded-3xl p-6 sm:p-8 max-w-3xl w-full max-h-[90vh] flex flex-col shadow-2xl relative overflow-hidden"
            >
              <div className="flex items-center justify-between border-b border-amber-500/30 pb-4 mb-4">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-2xl bg-amber-500/20 border border-amber-500/30 flex items-center justify-center text-amber-400">
                    <ShieldCheck size={20} />
                  </div>
                  <div>
                    <span className="text-[9px] font-black uppercase text-amber-400 tracking-widest block">
                      EXECUTED CONTRACT DOCUMENT
                    </span>
                    <h3 className="text-base font-extrabold text-white">
                      {selectedContractModalDoc.name || 'Senior Admin Contract'}
                    </h3>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedContractModalDoc(null)}
                  className="p-2 hover:bg-white/10 text-stone-400 hover:text-white rounded-xl transition-all cursor-pointer"
                >
                  <X size={20} />
                </button>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-xs mb-4">
                <div className="bg-white/5 p-2.5 rounded-xl border border-white/10">
                  <span className="text-stone-400 text-[9px] uppercase font-bold block">Signatory</span>
                  <span className="text-amber-400 font-bold">{selectedContractModalDoc.name}</span>
                </div>
                <div className="bg-white/5 p-2.5 rounded-xl border border-white/10">
                  <span className="text-stone-400 text-[9px] uppercase font-bold block">Reference / ID</span>
                  <span className="text-amber-300 font-mono font-bold">{selectedContractModalDoc.idNumber || 'Verified'}</span>
                </div>
                <div className="bg-white/5 p-2.5 rounded-xl border border-white/10 col-span-2 sm:col-span-1">
                  <span className="text-stone-400 text-[9px] uppercase font-bold block">Signed Date</span>
                  <span className="text-stone-300 font-mono text-[11px]">{selectedContractModalDoc.signedAt ? new Date(selectedContractModalDoc.signedAt).toLocaleString() : 'Executed'}</span>
                </div>
              </div>

              <div className="flex-1 overflow-y-auto bg-black/70 border border-white/10 rounded-2xl p-4 text-xs font-mono text-stone-300 leading-relaxed space-y-2 whitespace-pre-wrap select-text mb-4">
                {selectedContractModalDoc.contractText || generateFullSignedContractDocument({
                  name: selectedContractModalDoc.name || 'Signatory',
                  idNumber: selectedContractModalDoc.idNumber || 'N/A',
                  email: selectedContractModalDoc.email || '',
                  roleDescription: selectedContractModalDoc.roleDescription || 'Signatory'
                }, selectedContractModalDoc.signedAt || new Date().toISOString())}
              </div>

              <div className="flex flex-col sm:flex-row items-center justify-between gap-3 pt-3 border-t border-white/10">
                <div className="text-[11px] text-stone-400">
                  Status: <strong className="text-emerald-400">EXECUTED & DIGITALLY ARCHIVED (ECTA ACT 25 OF 2002)</strong>
                </div>
                <div className="flex gap-2 w-full sm:w-auto">
                  {selectedContractModalDoc.driveWebViewLink && (
                    <a
                      href={selectedContractModalDoc.driveWebViewLink}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs rounded-xl flex items-center justify-center gap-1.5 transition-all"
                    >
                      <ExternalLink size={14} /> Open in Google Drive
                    </a>
                  )}
                  <button
                    type="button"
                    onClick={() => setSelectedContractModalDoc(null)}
                    className="px-5 py-2 bg-stone-800 hover:bg-stone-700 text-white font-bold text-xs rounded-xl transition-all"
                  >
                    Close Viewer
                  </button>
                </div>
              </div>
            </motion.div>
          </div>
        )}

        {previewDocModal && (
          <div 
            className="fixed inset-0 z-[3000] flex items-center justify-center p-4 bg-black/80 backdrop-blur-md overflow-y-auto"
            style={{
              paddingTop: 'max(44px, var(--admin-top-padding, 0px))',
            }}
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="bg-stone-900 border border-teal-500/40 text-white rounded-3xl p-6 sm:p-8 max-w-4xl w-full max-h-[92vh] flex flex-col shadow-2xl relative overflow-hidden"
            >
              <div className="flex items-center justify-between border-b border-teal-500/30 pb-4 mb-4">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-2xl bg-teal-500/20 border border-teal-500/30 flex items-center justify-center text-teal-400">
                    <FileText size={20} />
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-[9px] font-black uppercase text-teal-400 tracking-widest block">
                        PARTNER APPLICATION VERIFICATION DOCUMENT
                      </span>
                      <span className="px-2 py-0.5 bg-teal-500/20 text-teal-300 text-[10px] font-bold rounded">
                        {previewDocModal.type}
                      </span>
                    </div>
                    <h3 className="text-base font-extrabold text-white">
                      {previewDocModal.title} — {previewDocModal.applicantName}
                    </h3>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setPreviewDocModal(null)}
                  className="p-2 hover:bg-white/10 text-stone-400 hover:text-white rounded-xl transition-all cursor-pointer"
                >
                  <X size={20} />
                </button>
              </div>

              <div className="bg-stone-950/70 border border-white/10 rounded-2xl p-3 mb-3 text-xs flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 truncate">
                  <span className="text-stone-400">Organized Filename:</span>
                  <span className="font-mono text-teal-300 font-bold truncate">{previewDocModal.originalName}</span>
                </div>
                {previewDocModal.url && (
                  <a
                    href={withAdminAuthToken(previewDocModal.url)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-xs text-teal-400 hover:underline flex items-center gap-1 font-bold shrink-0"
                  >
                    <ExternalLink size={12} /> Open Original
                  </a>
                )}
              </div>

              <div className="flex-1 overflow-hidden bg-black/60 border border-white/10 rounded-2xl p-2 mb-4 min-h-[420px] flex items-center justify-center">
                {previewDocModal.fileId && !previewDocModal.url?.startsWith('/api') && !previewDocModal.url?.startsWith('data:') ? (
                  <iframe
                    src={`https://drive.google.com/file/d/${previewDocModal.fileId}/preview`}
                    className="w-full h-[58vh] rounded-xl border-0 bg-stone-900"
                    allow="autoplay"
                    title={previewDocModal.title}
                  />
                ) : previewDocModal.url ? (
                  (previewDocModal.url.match(/\.(jpg|jpeg|png|webp)($|\?)/i) || previewDocModal.url.startsWith('data:image/')) ? (
                    <img
                      src={withAdminAuthToken(previewDocModal.url)}
                      alt={previewDocModal.title}
                      className="max-h-[58vh] max-w-full object-contain rounded-xl mx-auto shadow-lg"
                    />
                  ) : (
                    <iframe
                      src={withAdminAuthToken(previewDocModal.url)}
                      className="w-full h-[58vh] rounded-xl border-0 bg-stone-900"
                      title={previewDocModal.title}
                    />
                  )
                ) : (
                  <div className="text-center py-12 text-stone-400 text-sm">
                    No preview available for this document format. Use the button below to view or download.
                  </div>
                )}
              </div>

              <div className="flex flex-col sm:flex-row items-center justify-between gap-3 pt-3 border-t border-white/10">
                <div className="text-[11px] text-stone-400">
                  Secured Archive: <strong className="text-teal-400">Master Drive Archive ({businessSettings?.adminDriveFolderId || DEFAULT_ADMIN_DRIVE_FOLDER_ID})</strong>
                </div>
                <div className="flex gap-2 w-full sm:w-auto">
                  {previewDocModal.url && (
                    <a
                      href={withAdminAuthToken(previewDocModal.url)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="px-4 py-2 bg-teal-600 hover:bg-teal-700 text-white font-bold text-xs rounded-xl flex items-center justify-center gap-1.5 transition-all"
                    >
                      <ExternalLink size={14} /> Open Original
                    </a>
                  )}
                  <button
                    type="button"
                    onClick={() => setPreviewDocModal(null)}
                    className="px-5 py-2 bg-stone-800 hover:bg-stone-700 text-white font-bold text-xs rounded-xl transition-all cursor-pointer"
                  >
                    Close Review
                  </button>
                </div>
              </div>
            </motion.div>
          </div>
        )}
        {refundModalState && (
          <div className="fixed inset-0 z-[3200] flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm overflow-y-auto">
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="bg-white rounded-3xl p-6 sm:p-8 max-w-lg w-full shadow-2xl border border-stone-200 space-y-5"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="w-11 h-11 rounded-2xl bg-red-50 text-red-600 border border-red-100 flex items-center justify-center shrink-0">
                    <RotateCcw size={20} />
                  </div>
                  <div>
                    <h3 className="text-lg font-extrabold text-text-main">Issue Paystack Refund</h3>
                    <p className="text-xs text-text-dim">
                      Order #{refundModalState.order.id.slice(-6).toUpperCase()} • {refundModalState.order.customerName}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={refundModalState.submitting}
                  onClick={() => setRefundModalState(null)}
                  className="p-2 hover:bg-stone-100 rounded-xl text-stone-400 hover:text-stone-700 cursor-pointer"
                >
                  <X size={18} />
                </button>
              </div>

              <div className="bg-stone-50 rounded-2xl p-4 border border-stone-200 space-y-2 text-xs">
                <div className="flex justify-between">
                  <span className="text-text-dim">Original Paid Total:</span>
                  <span className="font-extrabold text-text-main">{formatCurrency(refundModalState.maxRefundable)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-text-dim">Paystack Reference:</span>
                  <span className="font-mono font-bold text-stone-700">{refundModalState.order.paystackReference}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-text-dim">Subaccount Split Used:</span>
                  <span className="font-bold text-stone-700">
                    {refundModalState.hasSubaccountSplit ? 'Yes (Restaurant Subaccount)' : 'No (100% Platform Balance)'}
                  </span>
                </div>
              </div>

              <div className="space-y-4">
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-[11px] font-bold text-text-dim uppercase">Refund Amount to Customer (R)</label>
                    <button
                      type="button"
                      onClick={() => setRefundModalState(prev => prev ? {
                        ...prev,
                        refundAmount: prev.maxRefundable.toFixed(2),
                        restaurantRecoveryAmount: prev.recoveryEditedManually
                          ? prev.restaurantRecoveryAmount
                          : prev.estimatedRestaurantShare.toFixed(2)
                      } : null)}
                      className="text-[10px] font-bold text-primary hover:underline cursor-pointer"
                    >
                      Use Full Amount ({formatCurrency(refundModalState.maxRefundable)})
                    </button>
                  </div>
                  <input
                    type="number"
                    min="0.01"
                    max={refundModalState.maxRefundable}
                    step="0.01"
                    value={refundModalState.refundAmount}
                    onChange={(e) => {
                      const val = e.target.value;
                      setRefundModalState(prev => {
                        if (!prev) return null;
                        const num = Math.max(0, Number(val) || 0);
                        const ratio = prev.maxRefundable > 0 ? Math.min(1, num / prev.maxRefundable) : 0;
                        const nextRecovery = prev.recoveryEditedManually
                          ? prev.restaurantRecoveryAmount
                          : (Math.round(prev.estimatedRestaurantShare * ratio * 100) / 100).toFixed(2);
                        return {
                          ...prev,
                          refundAmount: val,
                          restaurantRecoveryAmount: nextRecovery,
                          error: ''
                        };
                      });
                    }}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-stone-200 focus:ring-2 focus:ring-primary/20 outline-none font-mono font-bold text-sm"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-text-dim uppercase mb-1">
                    Recover from Restaurant Payouts (R)
                  </label>
                  <input
                    type="number"
                    min="0"
                    max={Number(refundModalState.refundAmount) || refundModalState.maxRefundable}
                    step="0.01"
                    value={refundModalState.restaurantRecoveryAmount}
                    onChange={(e) => setRefundModalState(prev => prev ? {
                      ...prev,
                      restaurantRecoveryAmount: e.target.value,
                      recoveryEditedManually: true,
                      error: ''
                    } : null)}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-indigo-200 bg-indigo-50/40 focus:ring-2 focus:ring-indigo-500/20 outline-none font-mono font-bold text-sm text-indigo-950"
                  />
                  <p className="text-[11px] text-text-dim mt-1.5 leading-relaxed">
                    {refundModalState.hasSubaccountSplit
                      ? `Estimated restaurant share was ${formatCurrency(refundModalState.estimatedRestaurantShare)}. This amount is added to the restaurant's recovery balance and automatically clawed back from their upcoming online Paystack payouts.`
                      : 'No restaurant subaccount was used on this order, so default recovery is R0.00. You may still adjust this if needed.'}
                  </p>
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-text-dim uppercase mb-1">Reason / Customer Note</label>
                  <input
                    type="text"
                    maxLength={250}
                    value={refundModalState.reason}
                    onChange={(e) => setRefundModalState(prev => prev ? { ...prev, reason: e.target.value } : null)}
                    placeholder="e.g. Order cancelled — customer refund"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-stone-200 focus:ring-2 focus:ring-primary/20 outline-none text-sm"
                  />
                </div>

                <div className="bg-blue-50 border border-blue-100 rounded-xl p-3 text-[11px] text-blue-900 leading-relaxed">
                  Paystack refunds the customer directly from your platform Paystack balance (usually 3–10 business days) and sends them an email confirmation automatically.
                </div>

                {refundModalState.error && (
                  <div className="p-3 bg-red-50 border border-red-200 rounded-xl text-xs font-bold text-red-700 flex items-center gap-2">
                    <TriangleAlert size={14} className="shrink-0" />
                    <span>{refundModalState.error}</span>
                  </div>
                )}
              </div>

              <div className="flex gap-3 pt-2">
                <button
                  type="button"
                  disabled={refundModalState.submitting}
                  onClick={() => setRefundModalState(null)}
                  className="flex-1 py-3 bg-stone-100 hover:bg-stone-200 text-stone-700 rounded-xl font-bold text-xs transition-all cursor-pointer disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={refundModalState.submitting}
                  onClick={handleSubmitPaystackRefund}
                  className="flex-1 py-3 bg-red-600 hover:bg-red-700 text-white rounded-xl font-bold text-xs flex items-center justify-center gap-2 shadow-lg shadow-red-100 transition-all cursor-pointer disabled:opacity-50"
                >
                  {refundModalState.submitting ? <Loader2 size={15} className="animate-spin" /> : <RotateCcw size={15} />}
                  {refundModalState.submitting ? 'Submitting to Paystack...' : 'Confirm & Issue Refund'}
                </button>
              </div>
            </motion.div>
          </div>
        )}
        {duplicateRefundModal && (
          <div className="fixed inset-0 z-[3250] flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm overflow-y-auto">
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="bg-white rounded-3xl p-6 sm:p-8 max-w-lg w-full shadow-2xl border border-stone-200 space-y-5"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="w-11 h-11 rounded-2xl bg-indigo-50 text-indigo-600 border border-indigo-100 flex items-center justify-center shrink-0">
                    <RotateCcw size={20} />
                  </div>
                  <div>
                    <h3 className="text-lg font-extrabold text-text-main">
                      {duplicateRefundModal.actionMode === 'manual_ledger_only'
                        ? 'Record Manual Duplicate Refund + Ledger Recovery'
                        : 'Refund Extra Charge & Protect via Ledger'}
                    </h3>
                    <p className="text-xs text-text-dim">
                      {duplicateRefundModal.alert.customerName} • {duplicateRefundModal.alert.restaurantName}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={duplicateRefundModal.submitting}
                  onClick={() => setDuplicateRefundModal(null)}
                  className="p-2 hover:bg-stone-100 rounded-xl text-stone-400 hover:text-stone-700 cursor-pointer"
                >
                  <X size={18} />
                </button>
              </div>

              <div className="bg-emerald-50 border border-emerald-200 rounded-2xl p-3.5 text-xs space-y-1">
                <div className="text-[10px] font-black uppercase text-emerald-800">
                  Active Order Excluded (Untouched)
                </div>
                <div className="flex justify-between font-bold text-emerald-950">
                  <span>Order #{duplicateRefundModal.alert.activeOrderId.slice(-6).toUpperCase()}</span>
                  <span>{formatCurrency(duplicateRefundModal.alert.activeOrderAmount)}</span>
                </div>
                <div className="font-mono text-[10px] text-emerald-800 break-all">
                  Active Ref: {duplicateRefundModal.alert.activeOrderReference}
                </div>
              </div>

              <div className="bg-stone-50 rounded-2xl p-4 border border-stone-200 space-y-2 text-xs">
                <div className="flex justify-between">
                  <span className="text-text-dim">Extra Charge Available to Refund:</span>
                  <span className="font-extrabold text-text-main">{formatCurrency(duplicateRefundModal.maxRefundable)}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-text-dim shrink-0">Extra Paystack Reference:</span>
                  <span className="font-mono font-bold text-stone-800 break-all text-right">
                    {duplicateRefundModal.alert.extraPaystackReference}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-text-dim">Subaccount Split Used:</span>
                  <span className="font-bold text-stone-700">
                    {duplicateRefundModal.alert.hasSubaccountSplit
                      ? `Yes (${duplicateRefundModal.alert.paystackSubaccountCode || 'Restaurant Subaccount'})`
                      : 'No (100% Platform Balance)'}
                  </span>
                </div>
              </div>

              <div className="space-y-4">
                <div>
                  <label className="block text-[11px] font-bold text-text-dim uppercase mb-1">
                    Refund Amount to Customer (R) — Extra Charge Only
                  </label>
                  <input
                    type="number"
                    min="0.01"
                    max={duplicateRefundModal.maxRefundable}
                    step="0.01"
                    value={duplicateRefundModal.refundAmount}
                    onChange={(e) => {
                      const val = e.target.value;
                      setDuplicateRefundModal(prev => {
                        if (!prev) return null;
                        const num = Math.max(0, Number(val) || 0);
                        const ratio = prev.maxRefundable > 0 ? Math.min(1, num / prev.maxRefundable) : 0;
                        const nextRecovery = prev.recoveryEditedManually
                          ? prev.restaurantRecoveryAmount
                          : (Math.round(prev.estimatedRestaurantShare * ratio * 100) / 100).toFixed(2);
                        return {
                          ...prev,
                          refundAmount: val,
                          restaurantRecoveryAmount: nextRecovery,
                          error: ''
                        };
                      });
                    }}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-stone-200 focus:ring-2 focus:ring-primary/20 outline-none font-mono font-bold text-sm"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-text-dim uppercase mb-1">
                    Add to Restaurant Payout Recovery Ledger (R)
                  </label>
                  <input
                    type="number"
                    min="0"
                    max={Number(duplicateRefundModal.refundAmount) || duplicateRefundModal.maxRefundable}
                    step="0.01"
                    value={duplicateRefundModal.restaurantRecoveryAmount}
                    onChange={(e) => setDuplicateRefundModal(prev => prev ? {
                      ...prev,
                      restaurantRecoveryAmount: e.target.value,
                      recoveryEditedManually: true,
                      error: ''
                    } : null)}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-indigo-200 bg-indigo-50/40 focus:ring-2 focus:ring-indigo-500/20 outline-none font-mono font-bold text-sm text-indigo-950"
                  />
                  <p className="text-[11px] text-text-dim mt-1.5 leading-relaxed">
                    Because Paystack refunds come out of your Platform balance and cannot auto-debit what already settled to a restaurant subaccount, this recovery amount is added to <strong>{duplicateRefundModal.alert.restaurantName}&apos;s</strong> ledger debt and automatically clawed back from their upcoming online Paystack splits.
                  </p>
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-text-dim uppercase mb-1">Refund Note</label>
                  <input
                    type="text"
                    maxLength={250}
                    value={duplicateRefundModal.reason}
                    onChange={(e) => setDuplicateRefundModal(prev => prev ? { ...prev, reason: e.target.value } : null)}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-stone-200 focus:ring-2 focus:ring-primary/20 outline-none text-sm"
                  />
                </div>

                {duplicateRefundModal.error && (
                  <div className="p-3 bg-red-50 border border-red-200 rounded-xl text-xs font-bold text-red-700 flex items-center gap-2">
                    <TriangleAlert size={14} className="shrink-0" />
                    <span>{duplicateRefundModal.error}</span>
                  </div>
                )}
              </div>

              <div className="flex gap-3 pt-2">
                <button
                  type="button"
                  disabled={duplicateRefundModal.submitting}
                  onClick={() => setDuplicateRefundModal(null)}
                  className="flex-1 py-3 bg-stone-100 hover:bg-stone-200 text-stone-700 rounded-xl font-bold text-xs transition-all cursor-pointer disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={duplicateRefundModal.submitting}
                  onClick={handleSubmitDuplicateRefund}
                  className="flex-1 py-3 bg-red-600 hover:bg-red-700 text-white rounded-xl font-bold text-xs flex items-center justify-center gap-2 shadow-lg shadow-red-100 transition-all cursor-pointer disabled:opacity-50"
                >
                  {duplicateRefundModal.submitting ? <Loader2 size={15} className="animate-spin" /> : <RotateCcw size={15} />}
                  {duplicateRefundModal.submitting
                    ? 'Processing...'
                    : duplicateRefundModal.actionMode === 'manual_ledger_only'
                      ? 'Confirm & Add to Ledger'
                      : 'Confirm Refund & Update Ledger'}
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
      </div>
    </div>
  );
}

function SupportTicketManager({ 
  tickets, 
  onUpdateStatus, 
  onReplyTicket,
  onDelete 
}: { 
  tickets: SupportTicket[]; 
  onUpdateStatus: (id: string, status: SupportTicket['status'], notes: string) => void;
  onReplyTicket: (ticket: SupportTicket, replyText: string) => Promise<void>;
  onDelete: (id: string) => void;
}) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [adminNotes, setAdminNotes] = useState('');
  const [status, setStatus] = useState<SupportTicket['status']>('open');
  const [replyTexts, setReplyTexts] = useState<Record<string, string>>({});
  const [sendingReplyId, setSendingReplyId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  return (
    <div className="space-y-6">
      <div className="bg-white p-4 rounded-3xl border border-stone-200 shadow-sm">
        <h2 className="text-xl font-extrabold text-text-main flex items-center gap-2">
          <HelpCircle size={20} className="text-primary" />
          Support & Refunds
          <span className="text-xs font-bold bg-bg-light px-2 py-0.5 rounded-full text-text-dim ml-2 tabular-nums">{tickets.length} Total</span>
        </h2>
      </div>

      <div className="grid grid-cols-1 gap-4">
        {tickets.length === 0 ? (
          <div className="bg-white p-20 rounded-3xl border border-dashed border-stone-200 text-center">
            <MessageCircle size={40} className="mx-auto text-stone-200 mb-4" />
            <p className="text-text-dim font-bold uppercase tracking-widest text-xs">No support tickets found</p>
          </div>
        ) : (
          tickets.map(ticket => (
            <motion.div 
              key={ticket.id}
              layout
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              className={`bg-white rounded-3xl border ${editingId === ticket.id ? 'border-primary shadow-xl ring-4 ring-primary/5' : 'border-stone-200 shadow-sm'} overflow-hidden transition-all`}
            >
              <div className="p-6">
                <div className="flex flex-col md:flex-row justify-between items-start gap-4 mb-6">
                  <div className="flex gap-4">
                    <div className={`w-12 h-12 rounded-2xl flex items-center justify-center shrink-0 ${ticket.type === 'refund' ? 'bg-red-50 text-red-600' : 'bg-blue-50 text-blue-600'}`}>
                      {ticket.type === 'refund' ? <RefreshCw size={24} /> : <MessageCircle size={24} />}
                    </div>
                    <div>
                      <div className="flex items-center gap-2 mb-1">
                        <span className={`text-[9px] font-black uppercase tracking-widest px-2 py-0.5 rounded-full ${
                          ticket.type === 'refund' ? 'bg-red-100 text-red-700' : 'bg-blue-100 text-blue-700'
                        }`}>
                          {ticket.type}
                        </span>
                        <span className={`text-[9px] font-black uppercase tracking-widest px-2 py-0.5 rounded-full ${
                          ticket.status === 'open' ? 'bg-blue-100 text-blue-700' :
                          ticket.status === 'in-progress' ? 'bg-amber-100 text-amber-700' :
                          ticket.status === 'resolved' ? 'bg-green-100 text-green-700' : 'bg-red-100 text-red-700'
                        }`}>
                          {ticket.status}
                        </span>
                      </div>
                      <h3 className="text-lg font-bold text-text-main">{ticket.subject}</h3>
                      <div className="text-xs text-text-dim flex items-center gap-2 mt-1 flex-wrap">
                        <User size={12} /> {ticket.customerName}
                        <span className="opacity-30">·</span>
                        <Clock size={12} /> <span className="tabular-nums">{new Date(ticket.createdAt).toLocaleString()}</span>
                      </div>
                    </div>
                  </div>
                  <div className="flex gap-2 shrink-0">
                    {editingId !== ticket.id ? (
                      <button 
                        onClick={() => {
                          setEditingId(ticket.id);
                          setAdminNotes(ticket.adminNotes || '');
                          setStatus(ticket.status);
                        }}
                        className="p-3 min-h-[44px] min-w-[44px] bg-stone-50 hover:bg-primary hover:text-white rounded-xl text-stone-400 transition-all active:scale-95 border border-stone-100 flex items-center justify-center"
                        title="Handle Ticket"
                      >
                        <Edit2 size={20} />
                      </button>
                    ) : (
                      <button 
                        onClick={() => setEditingId(null)}
                        className="p-3 min-h-[44px] min-w-[44px] bg-stone-100 hover:bg-stone-200 rounded-xl text-stone-600 transition-all active:scale-95 flex items-center justify-center"
                      >
                        <X size={20} />
                      </button>
                    )}
                    {confirmDeleteId === ticket.id ? (
                      <div className="flex items-center gap-1.5">
                        <button
                          onClick={() => {
                            onDelete(ticket.id);
                            setConfirmDeleteId(null);
                          }}
                          className="px-3 min-h-[44px] bg-red-600 text-white rounded-xl text-xs font-bold whitespace-nowrap shrink-0"
                        >
                          Confirm Delete
                        </button>
                        <button
                          onClick={() => setConfirmDeleteId(null)}
                          className="px-3 min-h-[44px] bg-stone-100 text-stone-600 rounded-xl text-xs font-bold whitespace-nowrap shrink-0"
                        >
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <button 
                        onClick={() => setConfirmDeleteId(ticket.id)}
                        className="p-3 min-h-[44px] min-w-[44px] bg-red-50 hover:bg-red-600 hover:text-white rounded-xl text-red-600 transition-all active:scale-95 border border-red-100 flex items-center justify-center"
                        title="Delete Ticket"
                      >
                        <Trash2 size={20} />
                      </button>
                    )}
                  </div>
                </div>

                <div className="bg-stone-50 rounded-2xl p-5 border border-stone-100 mb-4">
                  <p className="text-sm text-text-main leading-relaxed">"{ticket.message}"</p>
                  
                  {(ticket.customerEmail || ticket.customerPhone) && (
                    <div className="mt-4 pt-4 border-t border-stone-200 grid grid-cols-1 md:grid-cols-2 gap-4">
                      <div className="flex items-center gap-3 text-xs font-bold text-text-dim">
                        <Mail size={14} className="text-primary" />
                        {ticket.customerEmail}
                      </div>
                      <div className="flex items-center gap-3 text-xs font-bold text-text-dim">
                        <Phone size={14} className="text-primary" />
                        {ticket.customerPhone}
                      </div>
                    </div>
                  )}
                </div>

                {ticket.type === 'refund' && ticket.bankDetails && (
                  <div className="mb-4 p-5 bg-stone-900 rounded-2xl text-white">
                    <h4 className="text-[10px] font-black uppercase tracking-[0.2em] mb-4 text-primary">Refund Bank Destination</h4>
                    <div className="grid grid-cols-2 gap-y-4 gap-x-8">
                      <div>
                        <div className="text-[9px] font-bold text-white/40 uppercase mb-1">Account Holder</div>
                        <div className="text-sm font-bold tracking-tight">{ticket.bankDetails.accountHolder}</div>
                      </div>
                      <div>
                        <div className="text-[9px] font-bold text-white/40 uppercase mb-1">Bank Name</div>
                        <div className="text-sm font-bold tracking-tight">{ticket.bankDetails.bankName}</div>
                      </div>
                      <div>
                        <div className="text-[9px] font-bold text-white/40 uppercase mb-1">Account Number</div>
                        <div className="text-sm font-mono font-bold tracking-tighter">{ticket.bankDetails.accountNumber}</div>
                      </div>
                      <div>
                        <div className="text-[9px] font-bold text-white/40 uppercase mb-1">Branch Code</div>
                        <div className="text-sm font-mono font-bold tracking-tighter">{ticket.bankDetails.branchCode}</div>
                      </div>
                      {ticket.orderId && (
                        <div className="col-span-2 pt-2 border-t border-white/10">
                          <div className="text-[9px] font-bold text-white/40 uppercase mb-1">Order Reference</div>
                          <div className="text-xs font-bold text-primary">{ticket.orderId}</div>
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {editingId === ticket.id ? (
                  <motion.div 
                    initial={{ opacity: 0, height: 0 }}
                    animate={{ opacity: 1, height: 'auto' }}
                    className="p-5 bg-primary/5 rounded-2xl border border-primary/20 mb-4"
                  >
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-4">
                      <div>
                        <label className="text-[10px] font-black uppercase tracking-widest text-primary block mb-2">Update Status</label>
                        <select 
                          value={status}
                          onChange={(e) => setStatus(e.target.value as SupportTicketStatus)}
                          className="w-full bg-white border border-primary/20 rounded-xl px-4 py-3 text-sm font-bold outline-none focus:ring-2 focus:ring-primary/20"
                        >
                          <option value="open">Open (New)</option>
                          <option value="in-progress">In Progress</option>
                          <option value="resolved">Resolved</option>
                          <option value="rejected">Rejected</option>
                        </select>
                      </div>
                      <div className="md:col-span-2">
                        <label className="text-[10px] font-black uppercase tracking-widest text-primary block mb-2">Admin Notes / Response (Sent to customer)</label>
                        <textarea 
                          value={adminNotes}
                          onChange={(e) => setAdminNotes(e.target.value)}
                          placeholder="e.g. Refund processed successfully. Funds will reflect in 48 hours."
                          className="w-full bg-white border border-primary/20 rounded-xl px-4 py-3 text-sm outline-none focus:ring-2 focus:ring-primary/20 resize-none h-24"
                        />
                      </div>
                    </div>
                    <div className="flex justify-end gap-3">
                      <button 
                        onClick={() => setEditingId(null)}
                        className="px-6 min-h-[44px] text-sm font-bold text-text-dim hover:text-text-main whitespace-nowrap shrink-0"
                      >
                        Cancel
                      </button>
                      <button 
                        onClick={() => {
                          onUpdateStatus(ticket.id, status, adminNotes);
                          setEditingId(null);
                        }}
                        className="bg-primary text-white px-8 min-h-[44px] rounded-xl font-black text-sm shadow-sm hover:opacity-95 transition-opacity whitespace-nowrap shrink-0"
                      >
                        Update & Save
                      </button>
                    </div>
                  </motion.div>
                ) : ticket.adminNotes && (
                   <div className="p-4 bg-green-50 rounded-2xl border border-green-100 flex gap-3 mb-4">
                      <CheckCircle className="text-green-600 shrink-0" size={18} />
                      <div>
                        <p className="text-[10px] font-black text-green-700 uppercase tracking-[0.1em] mb-1">Internal Notes / Customer Feedback</p>
                        <p className="text-sm text-green-800">{ticket.adminNotes}</p>
                      </div>
                   </div>
                )}

                {Array.isArray(ticket.replies) && ticket.replies.length > 0 && (
                  <div className="mb-4 pt-4 border-t border-stone-100 space-y-2">
                    <p className="text-[10px] font-black uppercase tracking-widest text-stone-400">Ticket Thread</p>
                    {ticket.replies.map((rep) => (
                      <div
                        key={rep.id}
                        className={`p-3 rounded-xl border text-xs ${
                          rep.senderRole === 'admin'
                            ? 'bg-primary/5 border-primary/20 text-text-main'
                            : 'bg-stone-50 border-stone-200 text-text-main'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 mb-1">
                          <span className={`text-[10px] font-black uppercase tracking-wider ${rep.senderRole === 'admin' ? 'text-primary' : 'text-stone-600'}`}>
                            {rep.senderRole === 'admin' ? `Admin · ${rep.senderName}` : `Customer · ${rep.senderName}`}
                          </span>
                          <span className="text-[10px] font-mono tabular-nums text-stone-400">
                            {new Date(rep.createdAt).toLocaleString()}
                          </span>
                        </div>
                        <p className="leading-relaxed">{rep.text}</p>
                      </div>
                    ))}
                  </div>
                )}

                <div className="pt-3 border-t border-stone-100 flex items-center gap-2">
                  <input
                    type="text"
                    value={replyTexts[ticket.id] || ''}
                    onChange={(e) => setReplyTexts((prev) => ({ ...prev, [ticket.id]: e.target.value }))}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        const text = (replyTexts[ticket.id] || '').trim();
                        if (!text || sendingReplyId) return;
                        setSendingReplyId(ticket.id);
                        void onReplyTicket(ticket, text).finally(() => {
                          setReplyTexts((prev) => ({ ...prev, [ticket.id]: '' }));
                          setSendingReplyId(null);
                        });
                      }
                    }}
                    placeholder="Reply to customer on this ticket..."
                    className="flex-1 min-w-0 bg-stone-50 border border-stone-200 rounded-xl px-4 py-2.5 min-h-[44px] text-xs text-text-main placeholder-stone-400 focus:border-primary outline-none transition-colors"
                  />
                  <button
                    type="button"
                    disabled={sendingReplyId === ticket.id || !(replyTexts[ticket.id] || '').trim()}
                    onClick={() => {
                      const text = (replyTexts[ticket.id] || '').trim();
                      if (!text || sendingReplyId) return;
                      setSendingReplyId(ticket.id);
                      void onReplyTicket(ticket, text).finally(() => {
                        setReplyTexts((prev) => ({ ...prev, [ticket.id]: '' }));
                        setSendingReplyId(null);
                      });
                    }}
                    className="px-4 min-h-[44px] bg-stone-900 hover:bg-primary text-white rounded-xl text-xs font-bold whitespace-nowrap shrink-0 transition-colors disabled:opacity-40 flex items-center gap-1.5"
                  >
                    <Send size={14} />
                    <span>{sendingReplyId === ticket.id ? 'Sending' : 'Reply'}</span>
                  </button>
                </div>
              </div>
            </motion.div>
          ))
        )}
      </div>
    </div>
  );
}

function TeamMemberEditor({ 
  restaurants,
  transportContractors = [],
  initialContractorId = '',
  initialMember,
  onSave, 
  onCancel 
}: { 
  restaurants: Restaurant[];
  transportContractors?: TransportRentalContractor[];
  initialContractorId?: string;
  initialMember?: AuthorizedUser | null;
  onSave: (m: AuthorizedUser) => void; 
  onCancel: () => void; 
}) {
  const buildInitialForm = (): AuthorizedUser => {
    if (initialMember) {
      return {
        email: initialMember.email || '',
        role: initialMember.role,
        accessCode: initialMember.accessCode || Math.floor(100000 + Math.random() * 900000).toString(),
        restaurantId: initialMember.restaurantId || '',
        contractorId: initialMember.contractorId || '',
        driverPayoutMode: initialMember.role === 'driver' ? 'thursday_erp_csv' : undefined,
        isDriverHq: Boolean(initialMember.isDriverHq),
        driverHqId: initialMember.driverHqId || '',
        driverHqName: initialMember.driverHqName || '',
        driverHqEmail: initialMember.driverHqEmail || ''
      };
    }
    const prefilledContractor = initialContractorId ? transportContractors.find(c => c.id === initialContractorId) : undefined;
    return {
      email: prefilledContractor?.email || '',
      role: initialContractorId ? 'rental_contractor' : 'driver',
      accessCode: Math.floor(100000 + Math.random() * 900000).toString(),
      restaurantId: '',
      contractorId: initialContractorId || '',
      driverPayoutMode: initialContractorId ? undefined : 'thursday_erp_csv',
      isDriverHq: false,
      driverHqId: '',
      driverHqName: '',
      driverHqEmail: ''
    };
  };

  const [formData, setFormData] = useState<AuthorizedUser>(buildInitialForm);

  useEffect(() => {
    setFormData(buildInitialForm());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialMember, initialContractorId]);

  return (
    <div className="card border-2 border-primary/20 bg-primary/5 space-y-4">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-black uppercase tracking-wider text-text-main">
          {initialMember ? `Edit Team Member (${initialMember.email})` : 'Register Team Member & Assign Role'}
        </h3>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
        <div>
          <label className="block text-[10px] font-bold text-text-dim uppercase mb-1">Google Email</label>
          <input 
            type="email"
            placeholder="user@gmail.com"
            value={formData.email}
            readOnly={Boolean(initialMember)}
            onChange={e => setFormData({ ...formData, email: e.target.value })}
            className={cn(
              "w-full px-3 py-2 rounded-lg border border-border-custom focus:ring-2 focus:ring-primary/20 outline-none",
              initialMember ? "bg-stone-100 text-stone-600 cursor-not-allowed" : "bg-white"
            )}
          />
        </div>
        <div>
          <label className="block text-[10px] font-bold text-text-dim uppercase mb-1">Role</label>
          <select 
            value={formData.role}
            onChange={e => {
              const nextRole = e.target.value as AuthorizedUser['role'];
              setFormData({
                ...formData,
                role: nextRole,
                restaurantId: '',
                contractorId: '',
                driverPayoutMode: nextRole === 'driver' ? 'thursday_erp_csv' : undefined,
                isDriverHq: nextRole === 'driver' ? formData.isDriverHq : false
              });
            }}
            className="w-full px-3 py-2 rounded-lg border border-border-custom focus:ring-2 focus:ring-primary/20 outline-none bg-white font-bold"
          >
            <option value="driver">Driver</option>
            <option value="restaurant">Restaurant Partner</option>
            <option value="franchise">Franchise Partner</option>
            <option value="rental_contractor">Transport Rental Contractor</option>
            <option value="admin">Admin</option>
            <option value="admin_junior">Admin Junior</option>
            <option value="admin_senior">Admin Senior</option>
            <option value="accountant">Accountant</option>
          </select>
        </div>
        {formData.role === 'restaurant' && (
          <div className="animate-in slide-in-from-left-2 duration-300">
            <label className="block text-[10px] font-bold text-text-dim uppercase mb-1">Link to Restaurant</label>
            <select 
              value={formData.restaurantId || ''}
              onChange={e => setFormData({ ...formData, restaurantId: e.target.value })}
              className="w-full px-3 py-2 rounded-lg border border-primary/30 focus:ring-2 focus:ring-primary/20 outline-none bg-white font-bold text-primary"
            >
              <option value="">Select Restaurant...</option>
              {restaurants.filter(r => !r.isFranchise || r.franchiseId).map(r => (
                <option key={r.id} value={r.id}>{r.name} {r.franchiseId ? `(Outlet)` : ''}</option>
              ))}
            </select>
          </div>
        )}
        {formData.role === 'franchise' && (
          <div className="animate-in slide-in-from-left-2 duration-300">
            <label className="block text-[10px] font-bold text-text-dim uppercase mb-1">Link to Franchise HQ</label>
            <select 
              value={formData.restaurantId || ''}
              onChange={e => setFormData({ ...formData, restaurantId: e.target.value })}
              className="w-full px-3 py-2 rounded-lg border border-primary/30 focus:ring-2 focus:ring-primary/20 outline-none bg-white font-bold text-primary"
            >
              <option value="">Select Franchise...</option>
              {restaurants.filter(r => r.isFranchise && !r.franchiseId).map(r => (
                <option key={r.id} value={r.id}>{r.name}</option>
              ))}
            </select>
          </div>
        )}
        {formData.role === 'rental_contractor' && (
          <div className="animate-in slide-in-from-left-2 duration-300">
            <label className="block text-[10px] font-bold text-text-dim uppercase mb-1">Link to Rental Contractor</label>
            <select 
              value={formData.contractorId || ''}
              onChange={e => {
                const picked = transportContractors.find(c => c.id === e.target.value);
                setFormData({
                  ...formData,
                  contractorId: e.target.value,
                  email: formData.email || picked?.email || ''
                });
              }}
              className="w-full px-3 py-2 rounded-lg border border-cyan-500/40 focus:ring-2 focus:ring-cyan-500/20 outline-none bg-white font-bold text-cyan-800"
            >
              <option value="">Select Contractor...</option>
              {transportContractors.map(c => (
                <option key={c.id} value={c.id}>
                  {c.name} ({c.transportType === 'both' ? 'Bicycle & Scooter' : c.transportType})
                </option>
              ))}
            </select>
          </div>
        )}
        <div>
          <label className="block text-[10px] font-bold text-text-dim uppercase mb-1">Access Code</label>
          <div className="flex gap-2">
            <input 
              type="text"
              value={formData.accessCode || ''}
              onChange={e => setFormData({ ...formData, accessCode: e.target.value })}
              className="w-full px-3 py-2 rounded-lg border border-border-custom font-mono focus:ring-2 focus:ring-primary/20 outline-none bg-white"
            />
            <button 
              type="button"
              onClick={() => setFormData({ ...formData, accessCode: Math.floor(100000 + Math.random() * 900000).toString() })}
              className="p-2 bg-white border border-stone-200 rounded-lg hover:bg-stone-50 cursor-pointer"
              title="Regenerate"
            >
              <Key size={18} />
            </button>
          </div>
        </div>
      </div>

      {formData.role === 'driver' && (
        <div className="space-y-3">
          <div className={cn(
            "rounded-xl px-4 py-3 border transition-all flex flex-col md:flex-row md:items-center justify-between gap-4",
            formData.isDriverHq
              ? "bg-amber-50 border-amber-400"
              : "bg-white border-stone-200"
          )}>
            <label className="flex items-center gap-3 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={Boolean(formData.isDriverHq)}
                onChange={e => setFormData({ ...formData, isDriverHq: e.target.checked })}
                className="w-5 h-5 rounded accent-amber-600 cursor-pointer"
              />
              <div>
                <div className="text-xs font-black uppercase tracking-wider text-stone-900 flex items-center gap-2">
                  <span>Activate HQ Driver Portal (Multi-Driver Transport Company)</span>
                  {formData.isDriverHq && (
                    <span className="px-2 py-0.5 rounded-full text-[9px] font-black uppercase bg-amber-500 text-white">
                      HQ Active
                    </span>
                  )}
                </div>
                <p className="text-[11px] font-medium text-stone-600 mt-0.5">
                  Toggle ON to give this account an HQ Driver Portal where its admin can register fleet drivers, view live map status, set shared company bank details, and accept requests.
                </p>
              </div>
            </label>

            {formData.isDriverHq && (
              <div className="min-w-[240px]">
                <label className="block text-[10px] font-bold text-amber-900 uppercase mb-1">Transport Company / HQ Name</label>
                <input
                  type="text"
                  placeholder="e.g. FastMove Couriers"
                  value={formData.driverHqName || ''}
                  onChange={e => setFormData({ ...formData, driverHqName: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-amber-300 focus:ring-2 focus:ring-amber-500/30 outline-none bg-white text-sm font-bold"
                />
              </div>
            )}
          </div>

          <div className="bg-amber-50/80 border border-amber-200 rounded-xl px-4 py-3 text-xs font-semibold text-amber-900 flex items-center gap-2.5">
            <Clock size={16} className="text-amber-600 shrink-0" />
            <span>
              All platform drivers are paid via the <strong>Thursday 23:59 CAT ERP CSV</strong> batch EFT process (95% of Delivery Pricing Configuration + 85% tips on online orders, less 5% platform fee on completed COD orders).
            </span>
          </div>
        </div>
      )}

      <div className="flex justify-end gap-3">
        <button 
          type="button"
          onClick={onCancel}
          className="px-4 py-2 text-sm font-bold text-text-dim hover:text-text-main cursor-pointer"
        >
          Cancel
        </button>
        <button 
          type="button"
          onClick={() => onSave(formData)}
          disabled={
            !formData.email ||
            !formData.accessCode ||
            (formData.role === 'restaurant' && !formData.restaurantId) ||
            (formData.role === 'franchise' && !formData.restaurantId) ||
            (formData.role === 'rental_contractor' && !formData.contractorId)
          }
          className="btn-primary flex items-center gap-2 px-6 disabled:opacity-50 cursor-pointer"
        >
          <Save size={18} />
          {initialMember ? 'Update Member' : 'Register Member'}
        </button>
      </div>
    </div>
  );
}

function ProductEditor({ 
  initialData, 
  restaurants,
  onSave, 
  onCancel 
}: { 
  initialData?: FoodProduct; 
  restaurants: Restaurant[];
  onSave: (p: Partial<FoodProduct>) => void; 
  onCancel: () => void;
  key?: React.Key;
}) {
  const initialOriginalPrice = typeof initialData?.originalPrice === 'number' && initialData.originalPrice > 0
    ? initialData.originalPrice
    : (initialData?.price || 0);
  const [formData, setFormData] = useState<Partial<FoodProduct>>({
    name: initialData?.name || '',
    originalPrice: initialOriginalPrice,
    price: initialData?.price || 0,
    category: initialData?.category || '',
    description: initialData?.description || '',
    imageUrl: initialData?.imageUrl || '',
    restaurantId: initialData?.restaurantId || ''
  });
  const [isCompressing, setIsCompressing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const selectedRestaurantObj = restaurants.find(r => r.id === formData.restaurantId);
  const effectiveCommRate = getEffectiveCommissionPercentage(selectedRestaurantObj);
  const originalPriceValue = Number(formData.originalPrice || 0);
  const commissionFeeAmount = calculateCommissionFeeAmount(originalPriceValue, effectiveCommRate);
  const computedFinalPrice = calculatePriceWithCommission(originalPriceValue, effectiveCommRate);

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

  return (
    <div className="card border-2 border-primary/20 bg-primary/5">
      {error && (
        <div className="mb-4 p-3 bg-red-50 text-red-600 rounded-xl flex items-center gap-2 text-xs font-bold">
          <TriangleAlert size={14} />
          {error}
        </div>
      )}
      <div className="grid grid-cols-1 lg:grid-cols-6 gap-6 mb-6">
        <div className="lg:col-span-2">
          <label className="block text-[10px] font-bold text-text-dim uppercase mb-2">Product Image</label>
          <div 
            onClick={() => fileInputRef.current?.click()}
            className="group relative h-40 bg-white rounded-2xl overflow-hidden cursor-pointer border-2 border-dashed border-stone-200 hover:border-primary transition-all flex flex-col items-center justify-center gap-2"
          >
            {formData.imageUrl ? (
              <>
                <img 
                  src={formData.imageUrl} 
                  alt="Preview" 
                  className="w-full h-full object-cover" 
                  referrerPolicy="no-referrer"
                />
                <div className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity">
                  <div className="flex items-center gap-2 text-white font-bold text-xs">
                    <Upload size={16} />
                    Change Image
                  </div>
                </div>
              </>
            ) : (
              <>
                {isCompressing ? (
                  <Loader2 className="animate-spin text-primary" size={24} />
                ) : (
                  <ImagePlus className="text-stone-300" size={24} />
                )}
                <span className="text-[10px] font-bold text-stone-400 uppercase tracking-widest">
                  {isCompressing ? 'Compressing...' : 'Upload Image'}
                </span>
                <span className="text-[8px] text-stone-400 text-center px-4 italic">Auto-compressing all images (Up to 20MB selection)</span>
              </>
            )}
            <input 
              type="file" 
              ref={fileInputRef} 
              onChange={handleImageUpload} 
              className="hidden" 
              accept="image/*"
            />
          </div>
          <div className="mt-2">
            <label className="block text-[10px] font-bold text-text-dim uppercase mb-1">Or Image URL</label>
            <input 
              type="text"
              value={formData.imageUrl || ''}
              onChange={e => setFormData({ ...formData, imageUrl: e.target.value })}
              placeholder="https://..."
              className="w-full px-3 py-2 rounded-lg border border-border-custom focus:ring-2 focus:ring-primary/20 outline-none text-xs"
            />
          </div>
        </div>

        <div className="lg:col-span-4 grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="block text-[10px] font-bold text-text-dim uppercase mb-1">Product Name</label>
            <input 
              type="text"
              value={formData.name || ''}
              onChange={e => setFormData({ ...formData, name: e.target.value })}
              className="w-full px-3 py-2 rounded-lg border border-border-custom focus:ring-2 focus:ring-primary/20 outline-none"
            />
          </div>
          <div>
            <label className="block text-[10px] font-bold text-text-dim uppercase mb-1">Restaurant</label>
            <select 
              value={formData.restaurantId || ''}
              onChange={e => setFormData({ ...formData, restaurantId: e.target.value })}
              className="w-full px-3 py-2 rounded-lg border border-border-custom focus:ring-2 focus:ring-primary/20 outline-none bg-white"
            >
              <option value="">Select Restaurant</option>
              {restaurants.map(r => (
                <option key={r.id} value={r.id}>{r.name}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-[10px] font-bold text-text-dim uppercase mb-1">Original Price (R)</label>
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
                  price: calculatePriceWithCommission(orig, effectiveCommRate),
                });
              }}
              className="w-full px-3 py-2 rounded-lg border border-border-custom focus:ring-2 focus:ring-primary/20 outline-none"
            />
          </div>
          <div>
            <label className="block text-[10px] font-bold text-text-dim uppercase mb-1">Category</label>
            <input 
              type="text"
              value={formData.category || ''}
              onChange={e => setFormData({ ...formData, category: e.target.value })}
              placeholder="e.g. Mains, Sides"
              className="w-full px-3 py-2 rounded-lg border border-border-custom focus:ring-2 focus:ring-primary/20 outline-none"
            />
          </div>
          <div className="md:col-span-2 bg-white border border-border-custom rounded-xl p-3 flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs text-stone-600">
              <span className="block text-[10px] font-bold uppercase text-text-dim">
                Auto Commission Markup ({effectiveCommRate}%)
              </span>
              Original {formatCurrency(originalPriceValue)} + Fee {formatCurrency(commissionFeeAmount)}
            </div>
            <div className="text-right">
              <span className="block text-[9px] font-black uppercase text-emerald-700">Final Menu Price</span>
              <span className="text-base font-black text-emerald-700 font-mono">{formatCurrency(computedFinalPrice)}</span>
            </div>
          </div>
          <div className="md:col-span-2">
            <label className="block text-[10px] font-bold text-text-dim uppercase mb-1">Description</label>
            <textarea 
              value={formData.description || ''}
              onChange={e => setFormData({ ...formData, description: e.target.value })}
              rows={2}
              className="w-full px-3 py-2 rounded-lg border border-border-custom focus:ring-2 focus:ring-primary/20 outline-none resize-none"
            />
          </div>
        </div>
      </div>
      <div className="flex justify-end gap-3">
        <button 
          onClick={onCancel}
          className="px-4 py-2 text-sm font-bold text-text-dim hover:text-text-main"
        >
          Cancel
        </button>
        <button 
          onClick={() => onSave({
            ...formData,
            originalPrice: originalPriceValue,
            price: computedFinalPrice,
            appliedCommissionPercentage: effectiveCommRate,
          })}
          className="btn-primary flex items-center gap-2 px-6"
        >
          <Save size={18} />
          Save Product
        </button>
      </div>
    </div>
  );
}

function RestaurantEditor({ 
  initialData, 
  transportContractors = [],
  onSave, 
  onCancel,
  defaultFranchise = false,
  defaultInformalSpot = false,
  defaultGatewayMode = 'live'
}: { 
  initialData?: Restaurant; 
  transportContractors?: TransportRentalContractor[];
  onSave: (r: Partial<Restaurant>) => void; 
  onCancel: () => void;
  key?: React.Key;
  defaultFranchise?: boolean;
  defaultInformalSpot?: boolean;
  defaultGatewayMode?: 'live' | 'test';
}) {
  const { isOwner } = useAuth();
  const [formData, setFormData] = useState<Partial<Restaurant>>({
    id: initialData?.id,
    franchiseId: initialData?.franchiseId,
    name: initialData?.name || '',
    description: initialData?.description || '',
    imageUrl: initialData?.imageUrl || '',
    category: initialData?.category || (defaultInformalSpot ? 'Kota / Informal Spot' : ''),
    rating: (initialData?.ratingCount && initialData.ratingCount > 0 && typeof initialData?.rating === 'number') ? initialData.rating : 0,
    ratingCount: initialData?.ratingCount || 0,
    totalRatings: initialData?.totalRatings || 0,
    deliveryTime: initialData?.deliveryTime || '20-30 min',
    address: initialData?.address || '',
    lat: initialData?.lat || 0,
    lng: initialData?.lng || 0,
    isOpen: initialData?.isOpen ?? true,
    paystackSubaccountCode: initialData?.paystackSubaccountCode || '',
    paystackSubaccountVerified: initialData?.paystackSubaccountVerified,
    paystackSubaccountActive: initialData?.paystackSubaccountActive,
    paystackSubaccountSettlementBank: initialData?.paystackSubaccountSettlementBank,
    paystackSubaccountAccountNumberMask: initialData?.paystackSubaccountAccountNumberMask,
    paystackSubaccountAccountName: initialData?.paystackSubaccountAccountName,
    paystackSubaccountCheckedAt: initialData?.paystackSubaccountCheckedAt,
    commissionPercentage: initialData ? getEffectiveCommissionPercentage(initialData as Restaurant) : 7,
    visibilityPerimeter: normalizeVisibilityPerimeterSelectValue(initialData?.visibilityPerimeter),
    isBatchingDisabled: initialData?.isBatchingDisabled ?? false,
    pendingTakebackAmount: initialData?.pendingTakebackAmount ?? 0,
    penaltyDebt: initialData?.penaltyDebt ?? 0,
    pendingRefundDebt: initialData?.pendingRefundDebt ?? 0,
    isFranchise: initialData?.isFranchise ?? defaultFranchise,
    isInformalSpot: initialData?.isInformalSpot ?? defaultInformalSpot,
    spotType: initialData?.spotType ?? ((defaultInformalSpot || initialData?.isInformalSpot) ? 'kota_spot' : 'standard'),
    customDeliveryFee: initialData?.customDeliveryFee ?? 20,
    hasInHouseDrivers: initialData?.hasInHouseDrivers ?? defaultInformalSpot,
    transportContractorId: initialData?.transportContractorId || '',
    transportContractorName: initialData?.transportContractorName || '',
    transportRentalVehicleType: initialData?.transportRentalVehicleType || 'bicycle',
    transportRentalUnits: initialData?.transportRentalUnits ?? 1
  });
  const [isCompressing, setIsCompressing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const isInformalMode = Boolean(formData.isInformalSpot || formData.spotType === 'kota_spot');
  const isFranchiseMode = Boolean(formData.isFranchise || formData.spotType === 'franchise_or_independent');

  const handleSave = () => {
    const isInformal = isInformalMode;
    const isFranchise = isFranchiseMode;
    const hasInHouse = Boolean(formData.hasInHouseDrivers && !isFranchise);

    const rate = Number(formData.commissionPercentage ?? 7);
    const preservedOwnerSpecialRate = Boolean(
      initialData?.commissionPercentage !== undefined &&
      initialData.commissionPercentage >= 5 &&
      initialData.commissionPercentage < 7 &&
      rate === initialData.commissionPercentage
    );
    if (isNaN(rate) || rate > 9) {
      setError('Commission rate cannot exceed 9%. Standard range is 7% - 9% on top of original menu price.');
      return;
    }
    if (rate < 5) {
      setError('Commission rate cannot be lower than 5%.');
      return;
    }
    if (rate < 7 && !isOwner && !preservedOwnerSpecialRate) {
      setError('Only the Platform Owner can set a commission rate below 7% (down to 5%). Standard range is 7% - 9%.');
      return;
    }
    const savedId = initialData?.id || formData.id;
    const payload: Partial<Restaurant> = {
      ...initialData,
      ...formData,
      hasInHouseDrivers: hasInHouse,
      commissionPercentage: rate,
      spotType: isInformal ? 'kota_spot' : (isFranchise ? 'franchise_or_independent' : 'standard')
    };
    if (savedId) {
      payload.id = savedId;
    } else {
      delete payload.id;
    }
    if (!payload.franchiseId) {
      delete payload.franchiseId;
    }
    onSave(payload);
  };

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

  return (
    <div className="card border-2 border-primary/20 bg-primary/5">
      {error && (
        <div className="mb-4 p-3 bg-red-50 text-red-600 rounded-xl flex items-center gap-2 text-xs font-bold">
          <TriangleAlert size={14} />
          {error}
        </div>
      )}
      <div className="grid grid-cols-1 lg:grid-cols-4 gap-6 mb-6">
        <div className="lg:col-span-1">
          <label className="block text-[10px] font-bold text-text-dim uppercase mb-2">Restaurant Logo</label>
          <div 
            onClick={() => fileInputRef.current?.click()}
            className="group relative h-40 bg-white rounded-2xl overflow-hidden cursor-pointer border-2 border-dashed border-stone-200 hover:border-primary transition-all flex flex-col items-center justify-center gap-2"
          >
            {formData.imageUrl ? (
              <>
                <img 
                  src={formData.imageUrl} 
                  alt="Preview" 
                  className="w-full h-full object-cover" 
                  referrerPolicy="no-referrer"
                />
                <div className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity">
                  <div className="flex items-center gap-2 text-white font-bold text-xs">
                    <Upload size={16} />
                    Change Image
                  </div>
                </div>
              </>
            ) : (
              <>
                {isCompressing ? (
                  <Loader2 className="animate-spin text-primary" size={24} />
                ) : (
                  <ImagePlus className="text-stone-300" size={24} />
                )}
                <span className="text-[10px] font-bold text-stone-400 uppercase tracking-widest">
                  {isCompressing ? 'Compressing...' : 'Upload Image'}
                </span>
                <span className="text-[8px] text-stone-400 text-center px-4 italic">Auto-compressing all images (Up to 20MB selection)</span>
              </>
            )}
            <input 
              type="file" 
              ref={fileInputRef} 
              onChange={handleImageUpload} 
              className="hidden" 
              accept="image/*"
            />
          </div>
          <div className="mt-2">
            <label className="block text-[10px] font-bold text-text-dim uppercase mb-1">Or Image URL</label>
            <input 
              type="text"
              value={formData.imageUrl || ''}
              onChange={e => setFormData({ ...formData, imageUrl: e.target.value })}
              placeholder="https://..."
              className="w-full px-3 py-2 rounded-lg border border-border-custom focus:ring-2 focus:ring-primary/20 outline-none text-xs"
            />
          </div>
        </div>

        <div className="lg:col-span-3 grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="block text-[10px] font-bold text-text-dim uppercase mb-1">Restaurant Name</label>
            <input 
              type="text"
              value={formData.name || ''}
              onChange={e => setFormData({ ...formData, name: e.target.value })}
              className="w-full px-3 py-2 rounded-lg border border-border-custom focus:ring-2 focus:ring-primary/20 outline-none"
            />
          </div>
          <div>
            <label className="block text-[10px] font-bold text-text-dim uppercase mb-1">Category</label>
            <input 
              type="text"
              value={formData.category || ''}
              onChange={e => setFormData({ ...formData, category: e.target.value })}
              placeholder="e.g. Italian, Burgers"
              className="w-full px-3 py-2 rounded-lg border border-border-custom focus:ring-2 focus:ring-primary/20 outline-none"
            />
          </div>
          <div className="md:col-span-2">
            <label className="block text-[10px] font-bold text-text-dim uppercase mb-1">Description</label>
            <input 
              type="text"
              value={formData.description || ''}
              onChange={e => setFormData({ ...formData, description: e.target.value })}
              className="w-full px-3 py-2 rounded-lg border border-border-custom focus:ring-2 focus:ring-primary/20 outline-none"
            />
          </div>
          <div>
            <label className="block text-[10px] font-bold text-text-dim uppercase mb-1">Delivery Time</label>
            <input 
              type="text"
              value={formData.deliveryTime || ''}
              onChange={e => setFormData({ ...formData, deliveryTime: e.target.value })}
              className="w-full px-3 py-2 rounded-lg border border-border-custom focus:ring-2 focus:ring-primary/20 outline-none"
            />
          </div>
          <div className="md:col-span-2 bg-stone-50/80 border border-stone-200/80 rounded-2xl p-3.5 space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-[10px] font-bold text-text-dim uppercase tracking-wider flex items-center gap-1.5">
                <MapPin size={13} className="text-primary" /> Store Location & GPS Coordinates
              </span>
              <button
                type="button"
                onClick={() => {
                  if (navigator.geolocation) {
                    navigator.geolocation.getCurrentPosition(
                      (pos) => {
                        setFormData(prev => ({
                          ...prev,
                          lat: Number(pos.coords.latitude.toFixed(6)),
                          lng: Number(pos.coords.longitude.toFixed(6))
                        }));
                      },
                      (err) => {
                        console.warn("Could not get GPS position:", err);
                      },
                      { enableHighAccuracy: true, timeout: 10000 }
                    );
                  }
                }}
                className="text-[10px] font-bold text-primary hover:underline flex items-center gap-1 cursor-pointer"
              >
                <LocateFixed size={12} /> Auto-detect GPS Pin
              </button>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
              <div className="md:col-span-1">
                <label className="block text-[9px] font-bold text-stone-500 uppercase mb-0.5">Physical Address</label>
                <input 
                  type="text"
                  value={formData.address || ''}
                  onChange={e => setFormData({ ...formData, address: e.target.value })}
                  placeholder="Street, City, Postal Code"
                  className="w-full px-2.5 py-1.5 rounded-lg border border-border-custom bg-white text-xs outline-none focus:ring-2 focus:ring-primary/20"
                />
              </div>
              <div>
                <label className="block text-[9px] font-bold text-stone-500 uppercase mb-0.5">Latitude</label>
                <input 
                  type="number"
                  step="0.000001"
                  value={formData.lat ?? 0}
                  onChange={e => setFormData({ ...formData, lat: parseFloat(e.target.value) || 0 })}
                  placeholder="-25.7479"
                  className="w-full px-2.5 py-1.5 rounded-lg border border-border-custom bg-white text-xs font-mono outline-none focus:ring-2 focus:ring-primary/20"
                />
              </div>
              <div>
                <label className="block text-[9px] font-bold text-stone-500 uppercase mb-0.5">Longitude</label>
                <input 
                  type="number"
                  step="0.000001"
                  value={formData.lng ?? 0}
                  onChange={e => setFormData({ ...formData, lng: parseFloat(e.target.value) || 0 })}
                  placeholder="28.2293"
                  className="w-full px-2.5 py-1.5 rounded-lg border border-border-custom bg-white text-xs font-mono outline-none focus:ring-2 focus:ring-primary/20"
                />
              </div>
            </div>
            <p className="text-[9px] text-stone-400">Used for customer delivery radius distance calculations and map markers on the customer storefront.</p>
          </div>
          <div className="md:col-span-2">
            <PaystackSubaccountField
              label="Paystack Subaccount Code"
              value={formData.paystackSubaccountCode || ''}
              meta={{
                paystackSubaccountVerified: formData.paystackSubaccountVerified,
                paystackSubaccountActive: formData.paystackSubaccountActive,
                paystackSubaccountSettlementBank: formData.paystackSubaccountSettlementBank,
                paystackSubaccountAccountNumberMask: formData.paystackSubaccountAccountNumberMask,
                paystackSubaccountAccountName: formData.paystackSubaccountAccountName,
                paystackSubaccountCheckedAt: formData.paystackSubaccountCheckedAt
              }}
              defaultBusinessName={formData.name || ''}
              defaultPercentageCharge={Number(formData.commissionPercentage ?? 7)}
              entityType="restaurant"
              entityId={formData.id || initialData?.id}
              defaultGatewayMode={defaultGatewayMode}
              onChangeMeta={(meta) => setFormData(prev => ({ ...prev, ...meta }))}
            />
          </div>
          <div>
            <label className="block text-[10px] font-bold text-text-dim uppercase mb-1">Commission Percentage (%)</label>
            <input 
              type="number"
              value={formData.commissionPercentage ?? 7}
              onChange={e => setFormData({ ...formData, commissionPercentage: Number(e.target.value) })}
              min={isOwner ? "5" : "7"}
              max="9"
              step="0.1"
              placeholder="7"
              className="w-full px-3 py-2 rounded-lg border border-border-custom focus:ring-2 focus:ring-primary/20 outline-none font-bold"
            />
            <p className="text-[9px] text-text-dim mt-0.5">
              {isOwner
                ? "Owner Access: 7% - 9% standard, or 5% - 6.9% Owner Special Rate (added on top of original menu price and paid to platform at checkout)."
                : "Standard Commission Rate: 7% - 9% across all kitchens (Only the Platform Owner can set 5% - 6.9% in the Owner Portal)."}
            </p>
          </div>

          {/* Independent Restaurant In-House Drivers Mode */}
          {!formData.isInformalSpot && !formData.isFranchise && (
            <div className="md:col-span-2 bg-blue-500/10 border border-blue-500/30 p-4 rounded-2xl space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="text-xs font-black uppercase text-blue-900 tracking-wider flex items-center gap-1.5">
                    <Bike size={14} className="text-blue-700" />
                    In-House Drivers Mode (Self-Delivery Logistics)
                  </span>
                  <p className="text-[10px] text-stone-600 font-medium mt-0.5">
                    Assign in-house drivers and set custom delivery fees (5% platform fee applies at checkout on delivery fees over R10).
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    const nextVal = !formData.hasInHouseDrivers;
                    setFormData({
                      ...formData,
                      hasInHouseDrivers: nextVal,
                      commissionPercentage: formData.commissionPercentage && formData.commissionPercentage >= 5 && formData.commissionPercentage <= 9
                        ? formData.commissionPercentage
                        : 7,
                      customDeliveryFee: nextVal ? (formData.customDeliveryFee ?? 20) : formData.customDeliveryFee
                    });
                  }}
                  className={cn(
                    "px-3 py-1.5 rounded-lg text-xs font-black uppercase tracking-wider transition-all border cursor-pointer flex items-center gap-1.5",
                    formData.hasInHouseDrivers
                      ? "bg-blue-600 text-white border-blue-700 shadow-sm"
                      : "bg-white text-stone-600 border-stone-200 hover:bg-stone-50"
                  )}
                >
                  <Bike size={13} />
                  {formData.hasInHouseDrivers ? "IN-HOUSE DRIVERS ON" : "PLATFORM COURIERS"}
                </button>
              </div>

              {formData.hasInHouseDrivers && (
                <div className="space-y-3 pt-3 border-t border-blue-500/20">
                  <div className="bg-blue-50/70 border border-blue-200 rounded-xl p-2.5 text-[11px] text-blue-950 font-medium">
                    <strong>Commission &amp; Delivery Fee Split:</strong> All kitchens run on <strong>7% – 9%</strong> (7% Basic = 2 Ads, 8% Silver = 4 Ads, 9% Gold = 10 Ads). Only the Owner can enter <strong>5% – 6.9%</strong> above. In-house delivery fees over R10 carry a 5% platform fee collected at checkout.
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[10px] font-bold text-blue-900 uppercase mb-1">
                        Select Commission Tier (7% - 9%)
                      </label>
                      <div className="grid grid-cols-3 gap-1.5">
                        {[
                          { rate: 7, label: '7% Basic', equiv: 'Basic (2 Ads)' },
                          { rate: 8, label: '8% Silver', equiv: 'Silver (4 Ads)' },
                          { rate: 9, label: '9% Gold', equiv: 'Gold (10 Ads)' },
                        ].map(tier => (
                          <button
                            key={tier.rate}
                            type="button"
                            onClick={() => setFormData({ ...formData, commissionPercentage: tier.rate })}
                            className={cn(
                              "p-2 rounded-lg border text-left cursor-pointer transition-all",
                              formData.commissionPercentage === tier.rate
                                ? "bg-blue-600 text-white border-blue-700 shadow-sm"
                                : "bg-white text-stone-700 border-stone-200 hover:bg-stone-50"
                            )}
                          >
                            <div className="text-xs font-black">{tier.label}</div>
                            <div className={cn("text-[9px]", formData.commissionPercentage === tier.rate ? "text-blue-100" : "text-stone-500")}>
                              {tier.equiv}
                            </div>
                          </button>
                        ))}
                      </div>
                    </div>

                    <div>
                      <label className="block text-[10px] font-bold text-blue-900 uppercase mb-1">
                        In-House Delivery Fee (Rands)
                      </label>
                      <input
                        type="number"
                        min="0"
                        step="1"
                        value={formData.customDeliveryFee ?? 20}
                        onChange={e => setFormData({ ...formData, customDeliveryFee: Number(e.target.value) })}
                        className="w-full px-3 py-2 rounded-lg border border-blue-300 bg-white text-xs font-bold focus:outline-none focus:ring-2 focus:ring-blue-500/20"
                        placeholder="20"
                      />
                      <p className="text-[9px] text-blue-800 mt-0.5">Delivery fees over R10 incur a 5% platform fee taken at checkout; ≤ R10 has 0% platform fee.</p>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Informal / Kota Spot Configuration */}
          <div className="md:col-span-2 bg-amber-500/10 border border-amber-500/30 p-4 rounded-2xl space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <span className="text-xs font-black uppercase text-amber-900 tracking-wider flex items-center gap-1.5">
                  🥪 Informal Spot / Kota Spot Mode
                </span>
                <p className="text-[10px] text-stone-600 font-medium">
                  Standard commission rate is 7% - 9% across all kitchens (Owner can set down to 5% in the Owner Portal).
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  const nextIsInformal = !formData.isInformalSpot;
                  setFormData({
                    ...formData,
                    isInformalSpot: nextIsInformal,
                    spotType: nextIsInformal ? 'kota_spot' : 'standard',
                    hasInHouseDrivers: nextIsInformal ? true : formData.hasInHouseDrivers,
                    commissionPercentage: formData.commissionPercentage && formData.commissionPercentage >= 5 && formData.commissionPercentage <= 9
                      ? formData.commissionPercentage
                      : 7,
                    category: formData.category || (nextIsInformal ? 'Kota / Informal Spot' : '')
                  });
                }}
                className={cn(
                  "px-3 py-1.5 rounded-lg text-xs font-black uppercase tracking-wider transition-all border cursor-pointer",
                  formData.isInformalSpot
                    ? "bg-amber-500 text-stone-950 border-amber-600 shadow-sm"
                    : "bg-white text-stone-600 border-stone-200 hover:bg-stone-50"
                )}
              >
                {formData.isInformalSpot ? "INFORMAL KOTA SPOT" : "STANDARD RESTAURANT"}
              </button>
            </div>

            {formData.isInformalSpot && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-2 border-t border-amber-500/20">
                <div>
                  <label className="block text-[10px] font-bold text-amber-900 uppercase mb-1">
                    In-House Delivery Fee (Rands)
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="1"
                    value={formData.customDeliveryFee ?? 20}
                    onChange={e => setFormData({ ...formData, customDeliveryFee: Number(e.target.value) })}
                    className="w-full px-3 py-1.5 rounded-lg border border-amber-300 bg-white text-xs font-bold focus:outline-none focus:ring-2 focus:ring-amber-500/20"
                    placeholder="20"
                  />
                  <p className="text-[9px] text-amber-800 mt-0.5">5% platform fee is deducted at checkout when in-house delivery fee is over R10.</p>
                </div>
                <div className="flex flex-col justify-between">
                  <div>
                    <label className="block text-[10px] font-bold text-amber-900 uppercase mb-1">
                      In-House Drivers Logistics
                    </label>
                    <button
                      type="button"
                      onClick={() => {
                        const nextInHouse = !formData.hasInHouseDrivers;
                        setFormData({
                          ...formData,
                          hasInHouseDrivers: nextInHouse
                        });
                      }}
                      className={cn(
                        "w-full px-3 py-1.5 rounded-lg text-xs font-black uppercase tracking-wider transition-all border cursor-pointer flex items-center justify-center gap-1.5",
                        formData.hasInHouseDrivers
                          ? "bg-amber-600 text-white border-amber-700 shadow-sm"
                          : "bg-white text-stone-600 border-amber-300 hover:bg-amber-50"
                      )}
                    >
                      <Bike size={13} />
                      {formData.hasInHouseDrivers ? "IN-HOUSE DRIVERS ON" : "ENABLE IN-HOUSE DRIVERS"}
                    </button>
                  </div>
                  <p className="text-[9px] text-amber-800 mt-1">
                    {isOwner
                      ? "Owner access: Commission can be set between 5% and 9%."
                      : "Standard range 7%-9%. Only Platform Owner can set below 7% (down to 5%)."}
                  </p>
                </div>
              </div>
            )}
          </div>
          <div>
            <label className="block text-[10px] font-bold text-text-dim uppercase mb-1">Visibility Perimeter</label>
            <select 
              value={normalizeVisibilityPerimeterSelectValue(formData.visibilityPerimeter)}
              onChange={e => setFormData({ ...formData, visibilityPerimeter: Number(e.target.value) })}
              className="w-full px-3 py-2 rounded-lg border border-border-custom focus:ring-2 focus:ring-primary/20 outline-none text-xs font-bold bg-white"
            >
              {VISIBILITY_PERIMETER_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>{opt.label}</option>
              ))}
            </select>
            <p className="text-[9px] text-text-dim mt-0.5">Limits customer visibility distance, or choose Global to allow customers anywhere in the world to view and order for in-store collection.</p>
          </div>
          <div>
            <label className="block text-[10px] font-bold text-text-dim uppercase mb-1">Background 5-Minute Batching Window</label>
            <button
              type="button"
              onClick={() => setFormData({ ...formData, isBatchingDisabled: !formData.isBatchingDisabled })}
              className={cn(
                "w-full px-3 py-2 rounded-lg border text-xs font-bold transition-all cursor-pointer flex items-center justify-between",
                formData.isBatchingDisabled
                  ? "bg-red-50 text-red-700 border-red-200"
                  : "bg-emerald-50 text-emerald-800 border-emerald-300"
              )}
            >
              <span>{formData.isBatchingDisabled ? "OFF (No Background Batching)" : "ON (5m Silent Background Window)"}</span>
              <span className="text-[10px] font-black uppercase px-2 py-0.5 rounded bg-white border border-stone-200">
                {formData.isBatchingDisabled ? "Disabled" : "Active"}
              </span>
            </button>
            <p className="text-[9px] text-text-dim mt-0.5">Turn OFF for slow-cook menus (e.g. steaks). Hidden from customers; portal batching stays active.</p>
          </div>
          {formData.pendingTakebackAmount !== undefined && formData.pendingTakebackAmount > 0 && (
            <div className="flex flex-col justify-center bg-amber-50 border border-amber-200 rounded-xl px-4 py-2">
              <span className="text-[10px] font-bold text-amber-800 uppercase">Pending Batch Takeback</span>
              <span className="text-xs font-bold text-amber-900 mt-0.5">
                R {(formData.pendingTakebackAmount ?? 0).toFixed(2)}
              </span>
              <p className="text-[8px] text-amber-700">To be recovered from next order(s)</p>
            </div>
          )}
          {formData.penaltyDebt !== undefined && formData.penaltyDebt > 0 && (
            <div className="flex flex-col justify-center bg-red-50 border border-red-200 rounded-xl px-4 py-2">
              <span className="text-[10px] font-bold text-red-800 uppercase">Outstanding Penalty Debt</span>
              <span className="text-xs font-bold text-red-900 mt-0.5">
                R {(formData.penaltyDebt ?? 0).toFixed(2)}
              </span>
              <p className="text-[8px] text-red-700 mb-1.5">Outstanding platform settlement adjustment balance.</p>
              <button
                type="button"
                onClick={() => setFormData({ ...formData, penaltyDebt: 0 })}
                className="px-2 py-0.5 bg-red-600 hover:bg-red-700 text-white text-[8px] font-black uppercase rounded cursor-pointer self-start"
              >
                Clear Penalty
              </button>
            </div>
          )}
          {formData.pendingRefundDebt !== undefined && formData.pendingRefundDebt > 0 && (
            <div className="flex flex-col justify-center bg-indigo-50 border border-indigo-200 rounded-xl px-4 py-2">
              <span className="text-[10px] font-bold text-indigo-800 uppercase">Pending Customer Refund Recovery</span>
              <span className="text-xs font-bold text-indigo-900 mt-0.5">
                R {(formData.pendingRefundDebt ?? 0).toFixed(2)}
              </span>
              <p className="text-[8px] text-indigo-700 mb-1.5">Auto-deducted from upcoming online Paystack payouts.</p>
              <button
                type="button"
                onClick={() => setFormData({ ...formData, pendingRefundDebt: 0 })}
                className="px-2 py-0.5 bg-indigo-600 hover:bg-indigo-700 text-white text-[8px] font-black uppercase rounded cursor-pointer self-start"
              >
                Clear Refund Debt
              </button>
            </div>
          )}
          {/* Transport Rental Service Gateway Assignment */}
          {!isFranchiseMode && (
            <div className="md:col-span-2 bg-cyan-50/70 border border-cyan-200 p-4 rounded-2xl space-y-3">
              <div>
                <span className="text-xs font-black uppercase text-cyan-950 tracking-wider flex items-center gap-1.5">
                  <Bike size={14} className="text-cyan-700" />
                  Transport Rental Service — Restaurant Payment Gateway
                </span>
                <p className="text-[10px] text-cyan-900/75 font-medium mt-0.5">
                  Select the bicycle/scooter rental contractor this restaurant rents from to activate a monthly Paystack rental gateway in their Restaurant Portal.
                </p>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div className="md:col-span-1">
                  <label className="block text-[10px] font-bold text-cyan-900 uppercase mb-1">Rental Contractor</label>
                  <select
                    value={formData.transportContractorId || ''}
                    onChange={e => {
                      const cId = e.target.value;
                      const picked = transportContractors.find(c => c.id === cId);
                      setFormData({
                        ...formData,
                        transportContractorId: cId,
                        transportContractorName: picked?.name || '',
                        transportRentalVehicleType: picked
                          ? (picked.transportType === 'scooter' ? 'scooter' : 'bicycle')
                          : 'bicycle',
                        transportRentalUnits: formData.transportRentalUnits ?? 1
                      });
                    }}
                    className="w-full px-3 py-2 rounded-lg border border-cyan-300 bg-white text-xs font-bold outline-none focus:ring-2 focus:ring-cyan-500/20"
                  >
                    <option value="">None (No Transport Rental)</option>
                    {transportContractors.filter(c => c.isActive || c.id === formData.transportContractorId).map(c => (
                      <option key={c.id} value={c.id}>
                        {c.name} ({c.transportType === 'both' ? `🚲 R${c.monthlyRateBicycle ?? 200} / 🛵 R${c.monthlyRateScooter ?? 200}` : c.transportType === 'scooter' ? `🛵 R${c.monthlyRateScooter ?? 200}` : `🚲 R${c.monthlyRateBicycle ?? 200}`}/mo)
                      </option>
                    ))}
                  </select>
                </div>
                {formData.transportContractorId && (() => {
                  const selectedContractor = transportContractors.find(c => c.id === formData.transportContractorId);
                  return (
                    <>
                      <div>
                        <label className="block text-[10px] font-bold text-cyan-900 uppercase mb-1">Rented Transport Type</label>
                        <select
                          value={formData.transportRentalVehicleType || 'bicycle'}
                          onChange={e => setFormData({ ...formData, transportRentalVehicleType: e.target.value as TransportRentalVehicleType })}
                          disabled={selectedContractor && selectedContractor.transportType !== 'both'}
                          className="w-full px-3 py-2 rounded-lg border border-cyan-300 bg-white text-xs font-bold outline-none disabled:opacity-70"
                        >
                          {(!selectedContractor || selectedContractor.transportType === 'bicycle' || selectedContractor.transportType === 'both') && (
                            <option value="bicycle">🚲 Bicycle (R{selectedContractor?.monthlyRateBicycle ?? 200}/mo)</option>
                          )}
                          {(!selectedContractor || selectedContractor.transportType === 'scooter' || selectedContractor.transportType === 'both') && (
                            <option value="scooter">🛵 Scooter (R{selectedContractor?.monthlyRateScooter ?? 200}/mo)</option>
                          )}
                        </select>
                      </div>
                      <div>
                        <label className="block text-[10px] font-bold text-cyan-900 uppercase mb-1">Units Rented</label>
                        <input
                          type="number"
                          min="1"
                          step="1"
                          value={formData.transportRentalUnits ?? 1}
                          onChange={e => setFormData({ ...formData, transportRentalUnits: Math.max(1, Number(e.target.value) || 1) })}
                          className="w-full px-3 py-2 rounded-lg border border-cyan-300 bg-white text-xs font-bold font-mono outline-none"
                        />
                      </div>
                    </>
                  );
                })()}
              </div>
              {formData.transportContractorId && (() => {
                const selectedContractor = transportContractors.find(c => c.id === formData.transportContractorId);
                if (!selectedContractor) return null;
                const vType = formData.transportRentalVehicleType || (selectedContractor.transportType === 'scooter' ? 'scooter' : 'bicycle');
                const unitPrice = vType === 'scooter' ? (selectedContractor.monthlyRateScooter ?? 200) : (selectedContractor.monthlyRateBicycle ?? 200);
                const units = Math.max(1, Number(formData.transportRentalUnits || 1));
                return (
                  <div className="text-[10px] font-bold text-cyan-900 bg-white/80 px-3 py-2 rounded-lg border border-cyan-200 flex flex-wrap items-center justify-between gap-2">
                    <span>Subaccount: <strong className="font-mono">{selectedContractor.paystackSubaccountCode}</strong></span>
                    <span>Monthly Gateway Charge: <strong className="font-mono">R{(unitPrice * units).toFixed(2)} / month</strong></span>
                  </div>
                );
              })()}
            </div>
          )}

          <div className="flex flex-wrap items-end pb-2 gap-4">
            <label className="flex items-center gap-2 cursor-pointer">
              <input 
                type="checkbox"
                checked={formData.isOpen || false}
                onChange={e => setFormData({ ...formData, isOpen: e.target.checked })}
                className="accent-primary"
              />
              <span className="text-[10px] font-bold text-text-dim uppercase">Open for Orders</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input 
                type="checkbox"
                checked={formData.isFranchise || false}
                onChange={e => setFormData({ ...formData, isFranchise: e.target.checked })}
                className="accent-primary"
              />
              <span className="text-[10px] font-bold text-text-dim uppercase">Is Franchise</span>
            </label>
          </div>
        </div>
      </div>
      <div className="flex justify-end gap-3">
        <button 
          onClick={onCancel}
          className="px-4 py-2 text-sm font-bold text-text-dim hover:text-text-main"
        >
          Cancel
        </button>
        <button 
          onClick={handleSave}
          className="btn-primary flex items-center gap-2 px-6"
        >
          <Save size={18} />
          Save Restaurant
        </button>
      </div>
    </div>
  );
}

function BankDetailsEditor({ 
  initialData,
  initialWhatsapp,
  initialDeliveryFee,
  initialDeliveryBaseFee,
  initialDeliveryPerKmRate,
  onSave
}: { 
  initialData?: BankDetails;
  initialWhatsapp?: string;
  initialDeliveryFee?: number;
  initialDeliveryBaseFee?: number;
  initialDeliveryPerKmRate?: number;
  onSave: (details: Partial<BankDetails>, whatsapp: string, deliveryFee: number, deliveryBaseFee?: number, deliveryPerKmRate?: number) => void;
}) {
  const [formData, setFormData] = useState<BankDetails>({
    accountHolder: initialData?.accountHolder || '',
    bankName: initialData?.bankName || '',
    accountNumber: initialData?.accountNumber || '',
    branchCode: initialData?.branchCode || '',
    paystackPublicKey: initialData?.paystackPublicKey || '',
    paystackLivePublicKey: initialData?.paystackLivePublicKey || (initialData?.paystackPublicKey?.trim().startsWith('pk_live_') ? initialData.paystackPublicKey : ''),
    paystackTestPublicKey: initialData?.paystackTestPublicKey || (initialData?.paystackPublicKey?.trim().startsWith('pk_test_') ? initialData.paystackPublicKey : ''),
    paystackLiveSecretKey: initialData?.paystackLiveSecretKey || '',
    paystackTestSecretKey: initialData?.paystackTestSecretKey || ''
  });
  const [showLiveSecret, setShowLiveSecret] = useState(false);
  const [showTestSecret, setShowTestSecret] = useState(false);
  useEffect(() => {
    if (initialData?.paystackLiveSecretKey || initialData?.paystackTestSecretKey) {
      setFormData(prev => ({
        ...prev,
        paystackLiveSecretKey: prev.paystackLiveSecretKey || initialData?.paystackLiveSecretKey || '',
        paystackTestSecretKey: prev.paystackTestSecretKey || initialData?.paystackTestSecretKey || '',
      }));
    }
  }, [initialData?.paystackLiveSecretKey, initialData?.paystackTestSecretKey]);
  const [whatsapp, setWhatsapp] = useState(initialWhatsapp || '');
  const [deliveryFee, setDeliveryFee] = useState(initialDeliveryFee || 0);
  const [deliveryBaseFee, setDeliveryBaseFee] = useState(initialDeliveryBaseFee || 0);
  const [deliveryPerKmRate, setDeliveryPerKmRate] = useState(initialDeliveryPerKmRate || 0);

  return (
    <div className="space-y-8">
      <div className="card">
        <h3 className="font-bold mb-6 flex items-center gap-2 text-primary">
          <Truck size={20} />
          Delivery & Logistical Pricing Configuration
        </h3>
        <p className="text-sm text-text-dim mb-6">Set up dynamic delivery fee rules using the OpenStreetMap (OSM) optimized routing distance engine to calculate precise routes from your restaurant profile to the customer's address.</p>
        
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6 max-w-2xl mb-6">
          <div>
            <label className="block text-[10px] font-bold text-text-dim uppercase mb-1">OSM Base Fee (R)</label>
            <input 
              type="number"
              value={deliveryBaseFee}
              onChange={e => setDeliveryBaseFee(Number(e.target.value))}
              className="w-full px-4 py-2 rounded-xl border border-border-custom bg-white text-stone-950 focus:ring-2 focus:ring-primary/20 outline-none"
              placeholder="e.g. 15 (Applied to first 3km or less)"
            />
            <p className="text-[10px] text-text-dim mt-1">Charged for any distance ≤ 3km.</p>
          </div>
          <div>
            <label className="block text-[10px] font-bold text-text-dim uppercase mb-1">Per KM Rate (R/km)</label>
            <input 
              type="number"
              value={deliveryPerKmRate}
              onChange={e => setDeliveryPerKmRate(Number(e.target.value))}
              className="w-full px-4 py-2 rounded-xl border border-border-custom bg-white text-stone-950 focus:ring-2 focus:ring-primary/20 outline-none"
              placeholder="e.g. 8 (For every extra km)"
            />
            <p className="text-[10px] text-text-dim mt-1">
              3–8 km: R{(Number(deliveryPerKmRate) || 0).toFixed(2)}/km · 8–15 km: R{((Number(deliveryPerKmRate) || 0) + 1).toFixed(2)}/km (+R1) · &gt;15 km: R{((Number(deliveryPerKmRate) || 0) + 2).toFixed(2)}/km (+R2).
            </p>
          </div>
        </div>

        <div className="mb-6 p-3.5 rounded-xl bg-stone-50 border border-stone-200 grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs tabular-nums">
          <div>
            <div className="text-[10px] font-bold text-text-dim uppercase">≤ 3 km</div>
            <div className="font-bold text-stone-900">{formatCurrency(Number(deliveryBaseFee) || 0)}</div>
          </div>
          <div>
            <div className="text-[10px] font-bold text-text-dim uppercase">8 km</div>
            <div className="font-bold text-stone-900">
              {formatCurrency((Number(deliveryBaseFee) || 0) + calculateProgressiveDistanceExtraFee(8, Number(deliveryPerKmRate) || 0))}
            </div>
          </div>
          <div>
            <div className="text-[10px] font-bold text-text-dim uppercase">15 km (+R1/km)</div>
            <div className="font-bold text-stone-900">
              {formatCurrency((Number(deliveryBaseFee) || 0) + calculateProgressiveDistanceExtraFee(15, Number(deliveryPerKmRate) || 0))}
            </div>
          </div>
          <div>
            <div className="text-[10px] font-bold text-text-dim uppercase">21 km (+R2/km)</div>
            <div className="font-bold text-stone-900">
              {formatCurrency((Number(deliveryBaseFee) || 0) + calculateProgressiveDistanceExtraFee(21, Number(deliveryPerKmRate) || 0))}
            </div>
          </div>
        </div>

        <div className="max-w-md pt-4 border-t border-stone-100">
          <label className="block text-[10px] font-bold text-text-dim uppercase mb-1">Standard Fallback Flat Fee (R)</label>
          <input 
            type="number"
            value={deliveryFee || 0}
            onChange={e => setDeliveryFee(Number(e.target.value))}
            className="w-full px-4 py-2 rounded-xl border border-border-custom bg-white text-stone-950 focus:ring-2 focus:ring-primary/20 outline-none"
            placeholder="e.g. 50"
          />
          <p className="text-[10px] text-text-dim mt-1">Used as fallback when location or distances cannot be loaded.</p>
        </div>

        <div className="mt-5 p-3.5 rounded-2xl bg-amber-50 border border-amber-200 text-xs text-amber-950 font-semibold leading-relaxed">
          <span className="font-black uppercase tracking-wide text-[10px] text-amber-800 block mb-0.5">
            Delivery Fee Platform Cut (5% Platform / 95% Driver &bull; R20 Batched Base)
          </span>
          Platform fleet drivers keep 95% of single-order delivery fees (minus a <strong className="font-black">5% platform share</strong>) + 85% of customer tips. On batched runs, drivers earn a <strong className="font-black">R20.00 base fee cap per order</strong> (the R5.00 base difference goes to the platform alongside the 5% logistics cut), while customers pay full delivery fees with zero discounts. In-house drivers charging over R10 delivery fee also incur a <strong className="font-black">5% platform share</strong> collected automatically at checkout.
        </div>
      </div>

      <div className="card">
        <h3 className="font-bold mb-6 flex items-center gap-2 text-green-600">
          <MessageCircle size={20} />
          WhatsApp Configuration
        </h3>
        <p className="text-sm text-text-dim mb-6">Enter the WhatsApp phone number that customers will use to chat with support. Use international format (e.g. 27821234567).</p>
        <div className="max-w-md">
          <label className="block text-[10px] font-bold text-text-dim uppercase mb-1">WhatsApp Phone Number</label>
          <input 
            type="text"
            value={whatsapp || ''}
            onChange={e => setWhatsapp(e.target.value)}
            className="w-full px-4 py-2 rounded-xl border border-border-custom focus:ring-2 focus:ring-green-500/20 outline-none font-mono"
            placeholder="e.g. 27821234567"
          />
        </div>
      </div>

      <div className="card">
        <h3 className="font-bold mb-6 flex items-center gap-2 text-primary">
          <Landmark size={20} />
          Standard Bank Account (EFT)
        </h3>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <div>
            <label className="block text-[10px] font-bold text-text-dim uppercase mb-1">Account Holder</label>
            <input 
              type="text"
              value={formData.accountHolder || ''}
              onChange={e => setFormData({ ...formData, accountHolder: e.target.value })}
              className="w-full px-4 py-2 rounded-xl border border-border-custom focus:ring-2 focus:ring-primary/20 outline-none"
              placeholder="e.g. The Crave (Pty) Ltd"
            />
          </div>
          <div>
            <label className="block text-[10px] font-bold text-text-dim uppercase mb-1">Bank Name</label>
            <input 
              type="text"
              value={formData.bankName || ''}
              onChange={e => setFormData({ ...formData, bankName: e.target.value })}
              className="w-full px-4 py-2 rounded-xl border border-border-custom focus:ring-2 focus:ring-primary/20 outline-none"
              placeholder="e.g. Standard Bank, FNB..."
            />
          </div>
          <div>
            <label className="block text-[10px] font-bold text-text-dim uppercase mb-1">Account Number</label>
            <input 
              type="text"
              value={formData.accountNumber || ''}
              onChange={e => setFormData({ ...formData, accountNumber: e.target.value })}
              className="w-full px-4 py-2 rounded-xl border border-border-custom focus:ring-2 focus:ring-primary/20 outline-none font-mono"
            />
          </div>
          <div>
            <label className="block text-[10px] font-bold text-text-dim uppercase mb-1">Branch Code</label>
            <input 
              type="text"
              value={formData.branchCode || ''}
              onChange={e => setFormData({ ...formData, branchCode: e.target.value })}
              className="w-full px-4 py-2 rounded-xl border border-border-custom focus:ring-2 focus:ring-primary/20 outline-none font-mono"
            />
          </div>
        </div>
      </div>

      {/* 🌟 Live Payment Gateway for Real Restaurants */}
      <div className="card border border-emerald-500/20 bg-emerald-950/5">
        <div className="flex items-center justify-between mb-2">
          <h3 className="font-bold flex items-center gap-2 text-emerald-500">
            <CreditCard size={20} />
            Payment Gateway (Paystack)
          </h3>
          <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider bg-emerald-500/10 text-emerald-600 border border-emerald-500/20">
            Live Gateway (Real Restaurants)
          </span>
        </div>
        <p className="text-sm text-text-dim mb-6">Integrate with Paystack to receive payments immediately via Card, EFT, or Mobile Money. Leave blank to disable online payment options.</p>
        <div className="grid grid-cols-1 gap-6">
          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="block text-[10px] font-bold text-text-dim uppercase tracking-wider">Paystack Public Key</label>
              {formData.paystackLivePublicKey?.trim().startsWith('pk_live_') ? (
                <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider bg-emerald-500/20 text-emerald-500 border border-emerald-500/30 flex items-center gap-1">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                  LIVE MODE (Production)
                </span>
              ) : formData.paystackLivePublicKey?.trim().startsWith('pk_test_') ? (
                <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider bg-red-500/20 text-red-400 border border-red-500/30 flex items-center gap-1">
                  ⚠️ TEST KEY (Please paste pk_live_...)
                </span>
              ) : formData.paystackLivePublicKey?.trim() ? (
                <span className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase bg-stone-100 text-stone-600">
                  Custom Key Configured
                </span>
              ) : (
                <span className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase bg-stone-100 text-stone-400">
                  Live Gateway Inactive
                </span>
              )}
            </div>
            <input 
              type="text"
              value={formData.paystackLivePublicKey || ''}
              onChange={e => setFormData({ ...formData, paystackLivePublicKey: e.target.value })}
              className="w-full px-4 py-2.5 rounded-xl border border-border-custom focus:ring-2 focus:ring-emerald-500/20 outline-none font-mono text-xs"
              placeholder="pk_live_..."
            />
            {formData.paystackLivePublicKey?.trim().startsWith('pk_live_') && (
              <p className="text-[11px] text-emerald-600 font-medium mt-1.5 bg-emerald-500/10 p-2 rounded-lg border border-emerald-500/20">
                ✅ <strong>Live Gateway Active:</strong> Real restaurants process real bank card transactions with automatic split payments into each merchant's Paystack subaccount.
              </p>
            )}
            {formData.paystackLivePublicKey?.trim().startsWith('pk_test_') && (
              <p className="text-[11px] text-amber-600 font-medium mt-1.5 bg-amber-500/10 p-2 rounded-lg border border-amber-500/20">
                ⚠️ Notice: You entered a <code>pk_test_...</code> sandbox key into the Live gateway. Paste your production <code>pk_live_...</code> key here for real restaurants.
              </p>
            )}
          </div>

          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="block text-[10px] font-bold text-text-dim uppercase tracking-wider">
                Paystack Secret Key (Live / Production)
              </label>
              <span className="text-[10px] text-text-dim">
                {formData.paystackLiveSecretKey ? 'Configured in Settings' : 'Or set PAYSTACK_LIVE_SECRET_KEY in .env'}
              </span>
            </div>
            <div className="relative">
              <input 
                type={showLiveSecret ? "text" : "password"}
                value={formData.paystackLiveSecretKey || ''}
                onChange={e => setFormData({ ...formData, paystackLiveSecretKey: e.target.value })}
                className="w-full px-4 py-2.5 pr-10 rounded-xl border border-border-custom focus:ring-2 focus:ring-emerald-500/20 outline-none font-mono text-xs"
                placeholder="sk_live_..."
              />
              <button
                type="button"
                onClick={() => setShowLiveSecret(!showLiveSecret)}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-text-dim hover:text-text-main p-1"
                title={showLiveSecret ? "Hide Secret Key" : "Show Secret Key"}
              >
                {showLiveSecret ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
            </div>
            <p className="text-[10px] text-text-dim mt-1">
              Used server-side to initialize charges and verify card transactions for real restaurants.
            </p>
          </div>
        </div>
      </div>

      {/* 🧪 Test Payment Gateway for "THE CRAVE" Demo / Reviewer Restaurant */}
      <div className="card border border-amber-500/20 bg-amber-950/5">
        <h3 className="font-bold mb-2 flex items-center gap-2 text-amber-500">
          <ShieldAlert size={20} />
          Payment Gateway (Paystack) — Test Sandbox ("THE CRAVE" Only)
        </h3>
        <p className="text-sm text-text-dim mb-4">
          Test sandbox gateway used exclusively for the demo restaurant <strong>"THE CRAVE"</strong>. Per your security rules, "THE CRAVE" and this test payment gate are <strong>strictly visible only to appreview@thecrave.co.za, 236lack@gmail.com, and joycemabuya9@gmail.com</strong>.
        </p>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="block text-[10px] font-bold text-text-dim uppercase tracking-wider">Paystack Public Key (Test Sandbox for "THE CRAVE")</label>
              {formData.paystackTestPublicKey?.trim().startsWith('pk_test_') ? (
                <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider bg-amber-500/20 text-amber-500 border border-amber-500/30 flex items-center gap-1">
                  <span className="w-1.5 h-1.5 rounded-full bg-amber-500 animate-pulse" />
                  TEST MODE (Sandbox)
                </span>
              ) : formData.paystackTestPublicKey?.trim().startsWith('pk_live_') ? (
                <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider bg-red-500/20 text-red-400 border border-red-500/30 flex items-center gap-1">
                  ⚠️ LIVE KEY IN TEST GATEWAY (Use pk_test_)
                </span>
              ) : formData.paystackTestPublicKey?.trim() ? (
                <span className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase bg-stone-100 text-stone-600">
                  Custom Key Configured
                </span>
              ) : (
                <span className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase bg-stone-100 text-stone-400">
                  Test Gateway Inactive
                </span>
              )}
            </div>
            <input 
              type="text"
              value={formData.paystackTestPublicKey || ''}
              onChange={e => setFormData({ ...formData, paystackTestPublicKey: e.target.value })}
              className="w-full px-4 py-2.5 rounded-xl border border-border-custom focus:ring-2 focus:ring-amber-500/20 outline-none font-mono text-xs"
              placeholder="pk_test_..."
            />
            {formData.paystackTestPublicKey?.trim().startsWith('pk_test_') && (
              <p className="text-[11px] text-amber-600 font-medium mt-1.5 bg-amber-500/10 p-2 rounded-lg border border-amber-500/20">
                🔒 <strong>Test Gate Active:</strong> App Store Reviewers (<code>appreview@thecrave.co.za</code>), Admin (<code>236lack@gmail.com</code>), and <code>joycemabuya9@gmail.com</code> can order from "THE CRAVE" using Paystack sandbox test cards. No real money will be charged.
              </p>
            )}
          </div>

          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="block text-[10px] font-bold text-text-dim uppercase tracking-wider">
                Paystack Secret Key (Test Sandbox)
              </label>
              <span className="text-[10px] text-text-dim">
                {formData.paystackTestSecretKey ? 'Configured in Settings' : 'Or set PAYSTACK_TEST_SECRET_KEY in .env'}
              </span>
            </div>
            <div className="relative">
              <input 
                type={showTestSecret ? "text" : "password"}
                value={formData.paystackTestSecretKey || ''}
                onChange={e => setFormData({ ...formData, paystackTestSecretKey: e.target.value })}
                className="w-full px-4 py-2.5 pr-10 rounded-xl border border-border-custom focus:ring-2 focus:ring-amber-500/20 outline-none font-mono text-xs"
                placeholder="sk_test_..."
              />
              <button
                type="button"
                onClick={() => setShowTestSecret(!showTestSecret)}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-text-dim hover:text-text-main p-1"
                title={showTestSecret ? "Hide Secret Key" : "Show Secret Key"}
              >
                {showTestSecret ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
            </div>
            <p className="text-[10px] text-text-dim mt-1">
              Used server-side to verify sandbox reviewer transactions for "THE CRAVE".
            </p>
          </div>
        </div>
      </div>

      <div className="flex justify-end p-4">
        <button 
          onClick={() => {
            const mergedDetails: BankDetails = {
              ...formData,
              paystackPublicKey: formData.paystackLivePublicKey?.trim() || formData.paystackPublicKey?.trim() || formData.paystackTestPublicKey?.trim() || ''
            };
            onSave(mergedDetails, whatsapp, deliveryFee, deliveryBaseFee, deliveryPerKmRate);
          }}
          className="btn-primary flex items-center gap-2 px-10 py-4 shadow-xl shadow-primary/20 cursor-pointer"
        >
          <Save size={20} />
          Save Business Settings
        </button>
      </div>
    </div>
  );
}

export function FranchiseOutletEditor({
  parentFranchise,
  initialData,
  isOwner = false,
  onSave,
  onCancel,
  authorizedUsers = [],
  transportContractors = []
}: {
  parentFranchise: Restaurant;
  initialData?: Partial<Restaurant>;
  isOwner?: boolean;
  onSave: (outlet: Partial<Restaurant>, assignedEmail: string, accessCode: string) => void;
  onCancel: () => void;
  authorizedUsers?: AuthorizedUser[];
  transportContractors?: TransportRentalContractor[];
}) {
  const { isOwner: authIsOwner } = useAuth();
  const effectiveIsOwner = isOwner || authIsOwner;
  const [deliveryTime, setDeliveryTime] = useState(initialData?.deliveryTime || '20-30 min');
  const [paystackSubaccount, setPaystackSubaccount] = useState(initialData?.paystackSubaccountCode || '');
  const [paystackSubaccountMeta, setPaystackSubaccountMeta] = useState<Omit<PaystackSubaccountMeta, 'paystackSubaccountCode'>>({
    paystackSubaccountVerified: initialData?.paystackSubaccountVerified,
    paystackSubaccountActive: initialData?.paystackSubaccountActive,
    paystackSubaccountSettlementBank: initialData?.paystackSubaccountSettlementBank,
    paystackSubaccountAccountNumberMask: initialData?.paystackSubaccountAccountNumberMask,
    paystackSubaccountAccountName: initialData?.paystackSubaccountAccountName,
    paystackSubaccountCheckedAt: initialData?.paystackSubaccountCheckedAt
  });
  const [commissionPercentage, setCommissionPercentage] = useState(
    initialData ? getEffectiveCommissionPercentage(initialData as Restaurant) : 7
  );
  const [visibilityPerimeter, setVisibilityPerimeter] = useState<number>(normalizeVisibilityPerimeterSelectValue(initialData?.visibilityPerimeter));
  const [isBatchingDisabled, setIsBatchingDisabled] = useState<boolean>(initialData?.isBatchingDisabled ?? false);
  const [address, setAddress] = useState(initialData?.address || '');
  const [lat, setLat] = useState<number>(initialData?.lat || 0);
  const [lng, setLng] = useState<number>(initialData?.lng || 0);
  const [transportContractorId, setTransportContractorId] = useState<string>(initialData?.transportContractorId || '');
  const [transportContractorName, setTransportContractorName] = useState<string>(initialData?.transportContractorName || '');
  const [transportRentalVehicleType, setTransportRentalVehicleType] = useState<TransportRentalVehicleType>(initialData?.transportRentalVehicleType || 'bicycle');
  const [transportRentalUnits, setTransportRentalUnits] = useState<number>(initialData?.transportRentalUnits ?? 1);
  
  // Find linked email
  const existingLink = initialData ? authorizedUsers.find(au => au.restaurantId === initialData.id) : null;
  const [assignedEmail, setAssignedEmail] = useState(existingLink?.email || '');
  const [accessCode, setAccessCode] = useState(existingLink?.accessCode || Math.floor(100000 + Math.random() * 900000).toString());
  const [error, setError] = useState<string | null>(null);

  const handleSave = () => {
    if (!assignedEmail.trim()) {
      setError('An email account must be assigned to this outlet.');
      return;
    }
    const rate = Number(commissionPercentage);
    const preservedOwnerSpecialRate = Boolean(
      initialData?.commissionPercentage !== undefined &&
      initialData.commissionPercentage >= 5 &&
      initialData.commissionPercentage < 7 &&
      rate === initialData.commissionPercentage
    );
    if (isNaN(rate) || rate > 9) {
      setError('Commission rate cannot exceed 9%. Standard range is 7% - 9%.');
      return;
    }
    if (rate < 5) {
      setError('Commission rate cannot be lower than 5%.');
      return;
    }
    if (rate < 7 && !effectiveIsOwner && !preservedOwnerSpecialRate) {
      setError('Only the Platform Owner can set a commission rate below 7% (down to 5%). Standard range is 7% - 9%.');
      return;
    }
    onSave({
      ...initialData,
      deliveryTime,
      paystackSubaccountCode: paystackSubaccount,
      ...paystackSubaccountMeta,
      commissionPercentage: rate,
      visibilityPerimeter: Number(visibilityPerimeter),
      isBatchingDisabled,
      address,
      lat: Number(lat) || 0,
      lng: Number(lng) || 0,
      transportContractorId: transportContractorId || '',
      transportContractorName: transportContractorId ? transportContractorName : '',
      transportRentalVehicleType,
      transportRentalUnits: Math.max(1, Number(transportRentalUnits) || 1),
    }, assignedEmail.trim().toLowerCase(), accessCode);
  };

  return (
    <div className="card border-2 border-primary/20 bg-primary/5 p-6 rounded-3xl space-y-4 animate-in fade-in-50 duration-300">
      <h3 className="font-bold text-text-main text-lg flex items-center gap-2">
        <Store size={20} className="text-[#f58220]" />
        {initialData ? `Edit Restaurant Outlet` : `Add Restaurant to ${parentFranchise.name} Franchise`}
      </h3>
      <p className="text-xs text-text-dim">
        Each restaurant inside this franchise is a separate entity with its own operational settings and portal, sharing the logo, name, category, and description of the <strong>{parentFranchise.name}</strong> franchise.
      </p>

      {error && (
        <div className="p-3 bg-red-50 text-red-600 rounded-xl flex items-center gap-2 text-xs font-bold">
          <TriangleAlert size={14} />
          {error}
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div>
          <label className="block text-[10px] font-bold text-text-dim uppercase mb-1">Delivery Time</label>
          <input 
            type="text"
            value={deliveryTime}
            onChange={e => setDeliveryTime(e.target.value)}
            placeholder="e.g. 20-30 min"
            className="w-full px-3 py-2 rounded-lg border border-border-custom focus:ring-2 focus:ring-primary/20 outline-none bg-white text-xs font-bold"
          />
        </div>

        <div>
          <label className="block text-[10px] font-bold text-text-dim uppercase mb-1">Commission Percentage (%)</label>
          <input 
            type="number"
            value={commissionPercentage}
            onChange={e => setCommissionPercentage(Number(e.target.value))}
            min={effectiveIsOwner ? "5" : "7"}
            max="9"
            step="0.1"
            className="w-full px-3 py-2 rounded-lg border border-border-custom focus:ring-2 focus:ring-primary/20 outline-none bg-white text-xs font-bold"
          />
          <p className="text-[9px] text-text-dim mt-0.5 font-bold">
            {effectiveIsOwner ? 'Owner Range: 7% - 9% standard, or 5% - 6.9% Owner Special' : 'Standard Range: Min 7%, Max 9%'}
          </p>
        </div>

        <div>
          <label className="block text-[10px] font-bold text-text-dim uppercase mb-1">Visibility Perimeter</label>
          <select 
            value={normalizeVisibilityPerimeterSelectValue(visibilityPerimeter)}
            onChange={e => setVisibilityPerimeter(Number(e.target.value))}
            className="w-full px-3 py-2 rounded-lg border border-border-custom focus:ring-2 focus:ring-primary/20 outline-none bg-white text-xs font-bold"
          >
            {VISIBILITY_PERIMETER_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>{opt.label}</option>
            ))}
          </select>
          <p className="text-[9px] text-text-dim mt-0.5">Limits customer visibility distance, or Global for worldwide visibility and in-store pickup.</p>
        </div>

        <div>
          <label className="block text-[10px] font-bold text-text-dim uppercase mb-1">Background 5-Minute Batching Window</label>
          <button
            type="button"
            onClick={() => setIsBatchingDisabled(!isBatchingDisabled)}
            className={cn(
              "w-full px-3 py-2 rounded-lg border text-xs font-bold transition-all cursor-pointer flex items-center justify-between",
              isBatchingDisabled
                ? "bg-red-50 text-red-700 border-red-200"
                : "bg-emerald-50 text-emerald-800 border-emerald-300"
            )}
          >
            <span>{isBatchingDisabled ? "OFF (No Background Batching)" : "ON (5m Silent Background Window)"}</span>
            <span className="text-[10px] font-black uppercase px-2 py-0.5 rounded bg-white border border-stone-200">
              {isBatchingDisabled ? "Disabled" : "Active"}
            </span>
          </button>
          <p className="text-[9px] text-text-dim mt-0.5">Turn OFF for slow-cook menus (e.g. steaks). Hidden from customers; portal batching stays active.</p>
        </div>

        <div className="md:col-span-2">
          <PaystackSubaccountField
            label="Paystack Subaccount Code"
            value={paystackSubaccount}
            meta={paystackSubaccountMeta}
            defaultBusinessName={`${parentFranchise.name} Outlet`}
            defaultEmail={assignedEmail}
            defaultPercentageCharge={Number(commissionPercentage || 7)}
            entityType="restaurant"
            entityId={initialData?.id}
            onChangeMeta={(meta) => {
              setPaystackSubaccount(meta.paystackSubaccountCode);
              setPaystackSubaccountMeta({
                paystackSubaccountVerified: meta.paystackSubaccountVerified,
                paystackSubaccountActive: meta.paystackSubaccountActive,
                paystackSubaccountSettlementBank: meta.paystackSubaccountSettlementBank,
                paystackSubaccountAccountNumberMask: meta.paystackSubaccountAccountNumberMask,
                paystackSubaccountAccountName: meta.paystackSubaccountAccountName,
                paystackSubaccountCheckedAt: meta.paystackSubaccountCheckedAt
              });
            }}
          />
        </div>

        <div>
          <label className="block text-[10px] font-bold text-text-dim uppercase mb-1">Assign to Google Email</label>
          <input 
            type="email"
            value={assignedEmail}
            onChange={e => setAssignedEmail(e.target.value)}
            disabled={!!initialData}
            placeholder="branch-manager@gmail.com"
            className="w-full px-3 py-2 rounded-lg border border-primary/30 focus:ring-2 focus:ring-primary/20 outline-none bg-white text-xs font-bold text-primary disabled:opacity-50"
          />
          <p className="text-[9px] text-text-dim mt-0.5">Assigned partner will use their location coordinates from their profile as the store address.</p>
        </div>

        <div>
          <label className="block text-[10px] font-bold text-text-dim uppercase mb-1">Access Code</label>
          <div className="flex gap-2">
            <input 
              type="text"
              value={accessCode}
              onChange={e => setAccessCode(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-border-custom font-mono text-xs focus:ring-2 focus:ring-primary/20 outline-none bg-white font-bold"
            />
            <button 
              type="button"
              onClick={() => setAccessCode(Math.floor(100000 + Math.random() * 900000).toString())}
              className="p-2 bg-white border border-stone-200 rounded-lg hover:bg-stone-50"
              title="Regenerate"
            >
              <Key size={14} />
            </button>
          </div>
          <p className="text-[9px] text-text-dim mt-0.5">Required for the user to log in and authorize access to this outlet portal.</p>
        </div>

        <div className="md:col-span-2 bg-stone-50/80 border border-stone-200/80 rounded-2xl p-3.5 space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-bold text-text-dim uppercase tracking-wider flex items-center gap-1.5">
              <MapPin size={13} className="text-[#f58220]" /> Outlet Location & GPS Coordinates
            </span>
            <button
              type="button"
              onClick={() => {
                if (navigator.geolocation) {
                  navigator.geolocation.getCurrentPosition(
                    (pos) => {
                      setLat(Number(pos.coords.latitude.toFixed(6)));
                      setLng(Number(pos.coords.longitude.toFixed(6)));
                    },
                    (err) => {
                      console.warn("Could not get GPS position:", err);
                    },
                    { enableHighAccuracy: true, timeout: 10000 }
                  );
                }
              }}
              className="text-[10px] font-bold text-[#f58220] hover:underline flex items-center gap-1 cursor-pointer"
            >
              <LocateFixed size={12} /> Auto-detect GPS Pin
            </button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
            <div className="md:col-span-1">
              <label className="block text-[9px] font-bold text-stone-500 uppercase mb-0.5">Physical Address</label>
              <input 
                type="text"
                value={address}
                onChange={e => setAddress(e.target.value)}
                placeholder="Outlet Street, Suburb, City"
                className="w-full px-2.5 py-1.5 rounded-lg border border-border-custom bg-white text-xs outline-none focus:ring-2 focus:ring-primary/20"
              />
            </div>
            <div>
              <label className="block text-[9px] font-bold text-stone-500 uppercase mb-0.5">Latitude</label>
              <input 
                type="number"
                step="0.000001"
                value={lat}
                onChange={e => setLat(parseFloat(e.target.value) || 0)}
                placeholder="-25.7479"
                className="w-full px-2.5 py-1.5 rounded-lg border border-border-custom bg-white text-xs font-mono outline-none focus:ring-2 focus:ring-primary/20"
              />
            </div>
            <div>
              <label className="block text-[9px] font-bold text-stone-500 uppercase mb-0.5">Longitude</label>
              <input 
                type="number"
                step="0.000001"
                value={lng}
                onChange={e => setLng(parseFloat(e.target.value) || 0)}
                placeholder="28.2293"
                className="w-full px-2.5 py-1.5 rounded-lg border border-border-custom bg-white text-xs font-mono outline-none focus:ring-2 focus:ring-primary/20"
              />
            </div>
          </div>
          <p className="text-[9px] text-stone-400">If left blank, outlet coordinates will automatically sync from the assigned user's profile upon first login.</p>
        </div>

        <div className="md:col-span-2 bg-cyan-50/70 border border-cyan-200 rounded-2xl p-3.5 space-y-2.5">
          <div>
            <span className="text-[10px] font-bold text-cyan-950 uppercase tracking-wider flex items-center gap-1.5">
              <Bike size={13} className="text-cyan-700" /> Transport Rental Service — Outlet Payment Gateway
            </span>
            <p className="text-[9px] text-cyan-900/75 mt-0.5">Select the rental contractor this outlet rents transport from to show the monthly Paystack gateway in its portal.</p>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
            <div>
              <label className="block text-[9px] font-bold text-cyan-900 uppercase mb-0.5">Rental Contractor</label>
              <select
                value={transportContractorId}
                onChange={e => {
                  const cId = e.target.value;
                  const picked = transportContractors.find(c => c.id === cId);
                  setTransportContractorId(cId);
                  setTransportContractorName(picked?.name || '');
                  setTransportRentalVehicleType(picked?.transportType === 'scooter' ? 'scooter' : 'bicycle');
                }}
                className="w-full px-2.5 py-1.5 rounded-lg border border-cyan-300 bg-white text-xs font-bold outline-none"
              >
                <option value="">None (No Transport Rental)</option>
                {transportContractors.filter(c => c.isActive || c.id === transportContractorId).map(c => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({c.transportType === 'scooter' ? `🛵 R${c.monthlyRateScooter ?? 200}` : `🚲 R${c.monthlyRateBicycle ?? 200}`}/mo)
                  </option>
                ))}
              </select>
            </div>
            {transportContractorId && (
              <>
                <div>
                  <label className="block text-[9px] font-bold text-cyan-900 uppercase mb-0.5">Transport Type</label>
                  <select
                    value={transportRentalVehicleType}
                    onChange={e => setTransportRentalVehicleType(e.target.value as TransportRentalVehicleType)}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-cyan-300 bg-white text-xs font-bold outline-none"
                  >
                    <option value="bicycle">🚲 Bicycle</option>
                    <option value="scooter">🛵 Scooter</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[9px] font-bold text-cyan-900 uppercase mb-0.5">Rented Units</label>
                  <input
                    type="number"
                    min="1"
                    step="1"
                    value={transportRentalUnits}
                    onChange={e => setTransportRentalUnits(Math.max(1, Number(e.target.value) || 1))}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-cyan-300 bg-white text-xs font-bold font-mono outline-none"
                  />
                </div>
              </>
            )}
          </div>
        </div>
      </div>

      <div className="flex justify-end gap-3 pt-4 border-t border-stone-100">
        <button 
          type="button"
          onClick={onCancel}
          className="px-4 py-2 text-xs font-bold text-text-dim hover:text-text-main"
        >
          Cancel
        </button>
        <button 
          type="button"
          onClick={handleSave}
          className="btn-primary flex items-center gap-2 px-6 py-2 text-xs font-bold"
        >
          <Save size={16} />
          {initialData ? 'Save Changes' : 'Save Restaurant & Assign'}
        </button>
      </div>
    </div>
  );
}
