import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { db, useAuth, handleFirestoreError, OperationType } from '../firebase';
import { collection, query, onSnapshot, doc, updateDoc, where, orderBy, setDoc, serverTimestamp, getDoc, getDocs, deleteField, limit } from 'firebase/firestore';
import { Order, Restaurant, UserProfile, BusinessSettings, VehicleType, DriverHq } from '../types';
import { sendOrderReceipt } from '../services/emailService';
import { dispatchDriverArrivedPush } from '../services/pushNotificationService';
import { formatCurrency, cn } from '../lib/utils';
import { playOrderAlarm, stopOrderAlarm } from '../lib/sound';
import { moveToNextDriver, findAndQueueDrivers, getEffectiveDeliveryDistanceKm, getHaversineDistance, getMaxOrdersForVehicle, normalizeVehicleType, escalateHqOfferAtOneMinute, optimizeStopsByOsrmDuration, StopSequenceCandidate } from '../utils/assignment';
import { Truck, MapPin, Phone, MessageSquare, ExternalLink, Loader2, CheckCircle, Navigation, Map as MapIcon, List, Route as RouteIcon, Store, Clock, CreditCard, RefreshCw, Award, Info, User, Landmark, Shield, FileText, Check, AlertCircle, Bike, LogOut, X, Key, BellRing, CheckCircle2, Banknote, ArrowUp, CornerUpLeft, CornerUpRight, ChevronDown, ChevronUp, Crosshair, Flag, Volume2, VolumeX, SkipBack, SkipForward, Wrench, LifeBuoy, Maximize2 } from 'lucide-react';
import { calculateDriverDue, calculateDriverTipShare, resolveEffectiveDeliveryRates, DeliveryPricingConfig } from '../lib/payouts';
import { completeOrderDeliveryWithCodSettlement } from '../utils/codSettlement';
import { isOwnerAccount236, isTheCraveRestaurant } from '../utils/ownerScoping';
import { motion, AnimatePresence } from 'motion/react';
import { getMapTileConfig, getCurrentDeviceLocation } from '../utils/mapConfig';
import { MapContainer, TileLayer, Marker, Popup, Polyline, useMap } from 'react-leaflet';
import { SignedStoreMarkers } from './StoreMapMarkers';
import L from 'leaflet';
import { appToast } from '../context/DialogContext';

// Custom Default Icon (SVG)
const defaultIcon = L.divIcon({
  className: 'custom-div-icon',
  html: `<div style="background-color: #005f73; color: white; width: 24px; height: 24px; border-radius: 50%; border: 2px solid white; box-shadow: 0 2px 5px rgba(0,0,0,0.2);"></div>`,
  iconSize: [24, 24],
  iconAnchor: [12, 12]
});

L.Marker.prototype.options.icon = defaultIcon;

// Custom Driver Icon (static circular truck badge)
const driverIcon = L.divIcon({
  className: 'custom-div-icon',
  html: `<div style="background-color: #005f73; color: white; width: 40px; height: 40px; border-radius: 50%; display: flex; align-items: center; justify-content: center; border: 3px solid white; box-shadow: 0 3px 12px rgba(0,0,0,0.4);">
    <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 18V6a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v11a1 1 0 0 0 1 1h2"/><path d="M15 18H9"/><path d="M19 18h2a1 1 0 0 0 1-1v-3.65a1 1 0 0 0-.22-.624l-2.235-2.794a1 1 0 0 0-.78-.332H15V18z"/><circle cx="7" cy="18" r="2"/><circle cx="17" cy="18" r="2"/></svg>
  </div>`,
  iconSize: [40, 40],
  iconAnchor: [20, 20],
  popupAnchor: [0, -22]
});

// Cached Custom Order Icons so re-renders never destroy/recreate DOM nodes during mobile pinch-zoom
const orderIconCache = new Map<number, L.DivIcon>();
const getOrderIcon = (index: number) => {
  const cached = orderIconCache.get(index);
  if (cached) return cached;
  const icon = L.divIcon({
    className: 'custom-div-icon',
    html: `<div style="background-color: #0a9396; color: white; width: 28px; height: 28px; border-radius: 50%; display: flex; align-items: center; justify-content: center; font-weight: 800; border: 2px solid white; box-shadow: 0 2px 6px rgba(0,0,0,0.35); font-size: 12px;">${index + 1}</div>`,
    iconSize: [28, 28],
    iconAnchor: [14, 14]
  });
  orderIconCache.set(index, icon);
  return icon;
};

// Cached Continuous Stop Numbered Pickup Icons (1..N unified with delivery sequence)
const pickupStopIconCache = new Map<string, L.DivIcon>();
const getPickupStopIcon = (stepNum: number, variant: 'pickup' | 'rescue' = 'pickup') => {
  const cacheKey = `${variant}-${stepNum}`;
  const cached = pickupStopIconCache.get(cacheKey);
  if (cached) return cached;
  const bg = variant === 'rescue' ? '#e11d48' : '#d97706';
  const icon = L.divIcon({
    className: 'custom-div-icon',
    html: `<div style="background-color: ${bg}; color: white; width: 32px; height: 32px; border-radius: 10px; display: flex; align-items: center; justify-content: center; font-weight: 900; border: 2.5px solid white; box-shadow: 0 4px 10px rgba(0,0,0,0.35); font-size: 13px;">${stepNum}</div>`,
    iconSize: [32, 32],
    iconAnchor: [16, 16]
  });
  pickupStopIconCache.set(cacheKey, icon);
  return icon;
};

const detourStopIcon = L.divIcon({
  className: 'custom-div-icon',
  html: `<div style="background-color: #ef4444; color: white; width: 24px; height: 24px; border-radius: 50%; display: flex; align-items: center; justify-content: center; font-weight: 900; border: 2px dashed white; box-shadow: 0 2px 8px rgba(239, 68, 68, 0.55); font-size: 11px;">+</div>`,
  iconSize: [24, 24],
  iconAnchor: [12, 12]
});

// Highlighted OSM Turn Step Marker
const turnFocusIcon = L.divIcon({
  className: 'custom-div-icon',
  html: `<div style="width: 22px; height: 22px; border-radius: 9999px; background: #10b981; border: 3px solid #ffffff; box-shadow: 0 0 0 6px rgba(16, 185, 129, 0.35), 0 4px 12px rgba(0,0,0,0.5);"></div>`,
  iconSize: [22, 22],
  iconAnchor: [11, 11]
});

interface OsmGuideStep {
  index: number;
  instruction: string;
  streetName: string;
  distanceMeters: number;
  durationSeconds: number;
  maneuverType: string;
  maneuverModifier?: string;
  location: [number, number];
}

interface OsmGuideStop {
  id: string;
  kind: 'pickup' | 'delivery';
  label: string;
  sublabel: string;
  lat: number;
  lng: number;
}

interface ActiveOsmGuide {
  mode: 'pickup' | 'delivery' | 'combined';
  title: string;
  coordinates: [number, number][];
  distanceKm: number;
  durationMins: number;
  stops: OsmGuideStop[];
  steps: OsmGuideStep[];
  targetRestaurantId?: string;
  isStraightLineFallback?: boolean;
}

function formatStepDistance(meters: number): string {
  if (!Number.isFinite(meters) || meters <= 0) return '0 m';
  if (meters < 1000) return `${Math.round(meters / 10) * 10 || Math.round(meters)} m`;
  return `${(meters / 1000).toFixed(2)} km`;
}

function formatOsrmManeuver(step: any, legDestinationLabel?: string): string {
  const type = step?.maneuver?.type || 'continue';
  const mod = step?.maneuver?.modifier || '';
  const road = step?.name ? ` onto ${step.name}` : '';
  const modText = mod ? mod.replace(/_/g, ' ') : '';

  if (type === 'depart') {
    return step?.name ? `Head ${modText || 'forward'} on ${step.name}` : `Start route${modText ? ` (${modText})` : ''}`;
  }
  if (type === 'arrive') {
    return legDestinationLabel ? `Arrive at ${legDestinationLabel}` : 'Arrive at destination';
  }
  if (type === 'roundabout' || type === 'rotary' || type === 'roundabout turn') {
    const exitNum = step?.maneuver?.exit;
    return exitNum
      ? `Take exit ${exitNum} at the roundabout${road}`
      : `Enter the roundabout${road}`;
  }
  if (type === 'turn' || type === 'end of road') {
    const prefix = type === 'end of road' ? 'At end of road, turn ' : 'Turn ';
    return `${prefix}${modText || 'ahead'}${road}`;
  }
  if (type === 'fork') {
    return `Keep ${modText || 'straight'} at the fork${road}`;
  }
  if (type === 'merge') {
    return `Merge ${modText || ''}${road}`.trim();
  }
  if (type === 'on ramp' || type === 'off ramp') {
    return `Take the ${modText ? `${modText} ` : ''}ramp${road}`;
  }
  if (type === 'new name') {
    return step?.name ? `Continue onto ${step.name}` : 'Continue straight';
  }
  if (modText && modText !== 'straight') {
    return `Keep ${modText}${road}`;
  }
  return step?.name ? `Continue on ${step.name}` : 'Continue straight';
}

function formatSpokenDistance(meters: number): string {
  if (!Number.isFinite(meters) || meters <= 0) return 'a few meters';
  if (meters < 150) {
    const rounded = Math.max(20, Math.round(meters / 10) * 10);
    return `${rounded} meters`;
  }
  if (meters < 950) {
    const rounded = Math.round(meters / 50) * 50;
    return `${rounded} meters`;
  }
  const km = +(meters / 1000).toFixed(1);
  return `${km} ${km === 1 ? 'kilometer' : 'kilometers'}`;
}

function expandRoadAbbreviations(text: string): string {
  return (text || '')
    .replace(/\bRd\b\.?/gi, 'Road')
    .replace(/\bSt\b\.?/gi, 'Street')
    .replace(/\bAve\b\.?/gi, 'Avenue')
    .replace(/\bDr\b\.?/gi, 'Drive')
    .replace(/\bBlvd\b\.?/gi, 'Boulevard')
    .replace(/\bCres\b\.?/gi, 'Crescent')
    .replace(/\bLn\b\.?/gi, 'Lane')
    .replace(/\bHwy\b\.?/gi, 'Highway');
}

function speakNavigationInstruction(text: string, interrupt = true) {
  if (typeof window === 'undefined') return;
  const cleanText = expandRoadAbbreviations(text).trim();
  if (!cleanText) return;

  try {
    if ((window as any).ReactNativeWebView?.postMessage) {
      (window as any).ReactNativeWebView.postMessage(JSON.stringify({
        type: 'SPEAK_NAVIGATION_DIRECTION',
        text: cleanText,
        interrupt
      }));
    }
  } catch {}

  try {
    if ('speechSynthesis' in window && typeof SpeechSynthesisUtterance !== 'undefined') {
      const synth = window.speechSynthesis;
      if (interrupt) {
        synth.cancel();
      }
      const utterance = new SpeechSynthesisUtterance(cleanText);
      const voices = synth.getVoices ? synth.getVoices() : [];
      const preferredVoice =
        voices.find(v => /en[-_]ZA/i.test(v.lang)) ||
        voices.find(v => /en[-_](GB|US|AU)/i.test(v.lang)) ||
        voices.find(v => /^en/i.test(v.lang));
      if (preferredVoice) {
        utterance.voice = preferredVoice;
      }
      utterance.lang = preferredVoice?.lang || 'en-ZA';
      utterance.rate = 0.98;
      utterance.pitch = 1.0;
      utterance.volume = 1.0;
      synth.speak(utterance);
    }
  } catch (err) {
    console.warn('Voice navigation speech notice:', err);
  }
}

function stopVoiceGuidance() {
  if (typeof window === 'undefined') return;
  try {
    if ('speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
  } catch {}
}

function MapStabilityController({
  center,
  zoom,
  isDefaultCenter = false,
  focusVersion = 0,
  focusPoints = null,
  stepFocusTarget = null,
  isFullScreenMap = false,
  savedViewportRef
}: {
  center: [number, number];
  zoom: number;
  isDefaultCenter?: boolean;
  focusVersion?: number;
  focusPoints?: [number, number][] | null;
  stepFocusTarget?: { lat: number; lng: number; seq: number } | null;
  isFullScreenMap?: boolean;
  savedViewportRef?: React.MutableRefObject<{ center: [number, number]; zoom: number } | null>;
}) {
  const map = useMap();
  const hasCenteredOnRealLocationRef = useRef(false);
  const hasUserInteractedRef = useRef(false);
  const lastFocusVersionRef = useRef(0);
  const lastStepSeqRef = useRef(0);

  // Restore saved zoom & pan when toggling between embedded and portal full-screen map
  useEffect(() => {
    if (savedViewportRef?.current) {
      hasCenteredOnRealLocationRef.current = true;
      map.setView(savedViewportRef.current.center, savedViewportRef.current.zoom, { animate: false });
    }
  }, [map, savedViewportRef]);

  useEffect(() => {
    const t1 = window.setTimeout(() => { try { map.invalidateSize({ animate: false }); } catch {} }, 60);
    const t2 = window.setTimeout(() => { try { map.invalidateSize({ animate: false }); } catch {} }, 220);
    const t3 = window.setTimeout(() => { try { map.invalidateSize({ animate: false }); } catch {} }, 420);
    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
      window.clearTimeout(t3);
    };
  }, [map, isFullScreenMap]);

  useEffect(() => {
    const container = map.getContainer();
    const markUserInteracted = () => {
      hasUserInteractedRef.current = true;
    };
    const persistViewport = () => {
      if (!savedViewportRef) return;
      const c = map.getCenter();
      savedViewportRef.current = {
        center: [c.lat, c.lng],
        zoom: map.getZoom()
      };
    };

    map.on('dragstart', markUserInteracted);
    map.on('zoomstart', markUserInteracted);
    map.on('zoomend', markUserInteracted);
    map.on('moveend', persistViewport);
    map.on('zoomend', persistViewport);
    container.addEventListener('touchstart', markUserInteracted, { passive: true });
    container.addEventListener('pointerdown', markUserInteracted, { passive: true });
    container.addEventListener('wheel', markUserInteracted, { passive: true });

    const resizeTimer = window.setTimeout(() => {
      try {
        map.invalidateSize({ animate: false });
      } catch {}
    }, 150);

    return () => {
      window.clearTimeout(resizeTimer);
      map.off('dragstart', markUserInteracted);
      map.off('zoomstart', markUserInteracted);
      map.off('zoomend', markUserInteracted);
      map.off('moveend', persistViewport);
      map.off('zoomend', persistViewport);
      container.removeEventListener('touchstart', markUserInteracted);
      container.removeEventListener('pointerdown', markUserInteracted);
      container.removeEventListener('wheel', markUserInteracted);
    };
  }, [map, savedViewportRef]);

  // Center ONCE on initial real coordinates if the driver hasn't touched or zoomed the map yet
  useEffect(() => {
    if (!center || typeof center[0] !== 'number' || typeof center[1] !== 'number' || isNaN(center[0]) || isNaN(center[1])) {
      return;
    }
    if (hasUserInteractedRef.current || hasCenteredOnRealLocationRef.current) {
      return;
    }
    if (!isDefaultCenter) {
      hasCenteredOnRealLocationRef.current = true;
      map.setView(center, map.getZoom() || zoom, { animate: false });
    }
  }, [center, zoom, isDefaultCenter, map]);

  // Explicit one-time route framing ONLY when user clicks "OSM Optimized Route" or "Fit Route"
  useEffect(() => {
    if (focusVersion <= 0 || focusVersion === lastFocusVersionRef.current) return;
    lastFocusVersionRef.current = focusVersion;
    if (!focusPoints || focusPoints.length === 0) return;

    const validPts = focusPoints.filter(
      (p) => Array.isArray(p) && typeof p[0] === 'number' && typeof p[1] === 'number' && !isNaN(p[0]) && !isNaN(p[1])
    );
    if (validPts.length === 0) return;

    hasUserInteractedRef.current = true;
    hasCenteredOnRealLocationRef.current = true;

    if (validPts.length === 1) {
      map.setView(validPts[0], Math.max(map.getZoom(), 15), { animate: true });
      return;
    }

    const bounds = L.latLngBounds(validPts);
    if (bounds.isValid()) {
      map.fitBounds(bounds, { padding: [48, 48], maxZoom: 16, animate: true });
    }
  }, [focusVersion, focusPoints, map]);

  // Pan smoothly to a tapped turn-by-turn instruction step without resetting user zoom
  useEffect(() => {
    if (!stepFocusTarget || stepFocusTarget.seq <= 0 || stepFocusTarget.seq === lastStepSeqRef.current) return;
    lastStepSeqRef.current = stepFocusTarget.seq;
    hasUserInteractedRef.current = true;
    map.panTo([stepFocusTarget.lat, stepFocusTarget.lng], { animate: true });
  }, [stepFocusTarget, map]);

  return null;
}

export default function DriverPortal() {
  const { user, profile, isAdmin } = useAuth();
  const [queueOrders, setQueueOrders] = useState<Order[]>([]);
  const [driverActiveOrders, setDriverActiveOrders] = useState<Order[]>([]);
  const orders = useMemo(() => {
    const map = new Map<string, Order>();
    queueOrders.forEach(o => map.set(o.id, o));
    driverActiveOrders.forEach(o => map.set(o.id, o));
    return Array.from(map.values()).sort((a, b) => {
      const ta = new Date((a.createdAt as any) || 0).getTime() || 0;
      const tb = new Date((b.createdAt as any) || 0).getTime() || 0;
      return tb - ta;
    });
  }, [queueOrders, driverActiveOrders]);
  const [restaurants, setRestaurants] = useState<Restaurant[]>([]);
  const [restaurantProfiles] = useState<UserProfile[]>([]);
  const [loading, setLoading] = useState(true);
  
  // Online and tracking states persist until manually changed by the driver in the Driver Portal
  const [isOnline, setIsOnline] = useState<boolean>(() => {
    try {
      const stored = localStorage.getItem('driver_is_online');
      if (stored !== null) return stored === 'true';
      return Boolean(window.__driverSessionState?.isOnline);
    } catch {
      return false;
    }
  });

  const [trackingActive, setTrackingActive] = useState<boolean>(() => {
    try {
      const onlineStored = localStorage.getItem('driver_is_online');
      const isOnlineNow = onlineStored !== null ? onlineStored === 'true' : Boolean(window.__driverSessionState?.isOnline);
      const stored = localStorage.getItem('driver_tracking_active');
      if (stored !== null) return isOnlineNow && stored === 'true';
      return Boolean(window.__driverSessionState?.isOnline && window.__driverSessionState?.trackingActive);
    } catch {
      return false;
    }
  });

  const [confirmingOrderId, setConfirmingOrderId] = useState<string | null>(null);
  const [confirmInput, setConfirmInput] = useState('');
  const [inspectingPackageOrderId, setInspectingPackageOrderId] = useState<string | null>(null);
  const [verifyingPackageOrderId, setVerifyingPackageOrderId] = useState<string | null>(null);
  const [packageVerifyFeedback, setPackageVerifyFeedback] = useState<{ orderId: string; type: 'error'; text: string } | null>(null);
  const [viewMode, setViewMode] = useState<'list' | 'map' | 'earnings' | 'profile'>('list');
  const [currentPos, setCurrentPos] = useState<[number, number] | null>(null);
  const [isMounted, setIsMounted] = useState(false);
  const [offerRemainingSeconds, setOfferRemainingSeconds] = useState<number | null>(null);
  const [allDriverCompletedOrders, setAllDriverCompletedOrders] = useState<Order[]>([]);
  const [hasLoadedOlderDeliveries, setHasLoadedOlderDeliveries] = useState(false);
  const [loadingOlderDeliveries, setLoadingOlderDeliveries] = useState(false);
  const [businessSettings, setBusinessSettings] = useState<BusinessSettings | null>(null);

  // Cash on Delivery (COD) Handover PIN State
  const [codHandoverPins, setCodHandoverPins] = useState<{ [orderId: string]: string }>({});
  const [verifyingCodOrderId, setVerifyingCodOrderId] = useState<string | null>(null);

  const handleConfirmCashHandover = async (order: Order) => {
    const enteredPin = (codHandoverPins[order.id] || '').trim();
    if (!enteredPin || enteredPin !== order.codHandoverPin) {
      appToast("Invalid Handover PIN! Please ask the restaurant staff for the 4-digit PIN displayed on their portal screen.");
      return;
    }

    setVerifyingCodOrderId(order.id);
    try {
      await updateDoc(doc(db, 'orders', order.id), {
        cashHandedOver: true,
        cashHandedOverAt: new Date().toISOString(),
        cashHandoverPinVerifiedByDriverId: user?.uid || profile?.uid || 'driver',
        paymentStatus: 'completed'
      });
      appToast("Cash handover successfully confirmed with restaurant!");
    } catch (err) {
      console.error("Error confirming cash handover:", err);
      appToast("Failed to confirm cash handover.");
    } finally {
      setVerifyingCodOrderId(null);
    }
  };

  // In-App OSM / OSRM Route Guide State (no external OpenStreetMap redirects)
  const [activeOsmGuide, setActiveOsmGuide] = useState<ActiveOsmGuide | null>(null);
  const [isOsmDirectionsDrawerOpen, setIsOsmDirectionsDrawerOpen] = useState<boolean>(false);
  const [isLoadingOsrmRoute, setIsLoadingOsrmRoute] = useState<boolean>(false);
  const [osmGuideError, setOsmGuideError] = useState<string | null>(null);
  const [isOsmGuideStepsOpen, setIsOsmGuideStepsOpen] = useState<boolean>(true);
  const [activeGuideStepIdx, setActiveGuideStepIdx] = useState<number>(0);
  const [routeFocusState, setRouteFocusState] = useState<{ version: number; points: [number, number][] | null }>({
    version: 0,
    points: null
  });
  const [stepFocusTarget, setStepFocusTarget] = useState<{ lat: number; lng: number; seq: number } | null>(null);
  const [isRoutePanelCollapsed, setIsRoutePanelCollapsed] = useState<boolean>(false);
  const [isFullScreenMap, setIsFullScreenMap] = useState<boolean>(false);
  const lastMapViewportRef = useRef<{ center: [number, number]; zoom: number } | null>(null);
  const [osrmOrderedStopIds, setOsrmOrderedStopIds] = useState<string[] | null>(null);
  const [redDetourPreview, setRedDetourPreview] = useState<{
    offerId: string;
    coordinates: [number, number][];
    extraKm: number;
    extraMinutes: number;
    targetStopPoints: Array<{ lat: number; lng: number; label: string }>;
  } | null>(null);
  const skipNextAutoRerouteRef = useRef<boolean>(false);
  const prevActiveRouteSigRef = useRef<string>('');
  const [voiceNavEnabled, setVoiceNavEnabled] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem('driver_voice_nav_enabled');
      return saved === null ? true : saved === 'true';
    } catch {
      return true;
    }
  });
  const voiceNavEnabledRef = useRef(voiceNavEnabled);
  const spokenPreAlertStepRef = useRef<number>(-1);
  const spokenTurnStepRef = useRef<number>(-1);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    if (isFullScreenMap && viewMode === 'map') {
      const prevOverflow = document.body.style.overflow;
      document.body.style.overflow = 'hidden';
      return () => {
        document.body.style.overflow = prevOverflow;
      };
    }
  }, [isFullScreenMap, viewMode]);

  useEffect(() => {
    voiceNavEnabledRef.current = voiceNavEnabled;
    try {
      localStorage.setItem('driver_voice_nav_enabled', String(voiceNavEnabled));
    } catch {}
    if (!voiceNavEnabled) {
      stopVoiceGuidance();
    }
  }, [voiceNavEnabled]);

  useEffect(() => {
    return () => {
      stopVoiceGuidance();
    };
  }, []);

  // Profile & Banking form state
  const [phoneInput, setPhoneInput] = useState('');
  const [bankNameInput, setBankNameInput] = useState('');
  const [accountHolderInput, setAccountHolderInput] = useState('');
  const [accountNumberInput, setAccountNumberInput] = useState('');
  const [branchCodeInput, setBranchCodeInput] = useState('');
  const [hqBankInfo, setHqBankInfo] = useState<DriverHq | null>(null);
  const [vehicleType, setVehicleType] = useState<VehicleType>('motorcycle');
  const [prefOption1, setPrefOption1] = useState(false);
  const [prefOption2, setPrefOption2] = useState(false);
  const [prefOption3, setPrefOption3] = useState(false);
  const [isSavingProfile, setIsSavingProfile] = useState(false);
  const [saveSuccess, setSaveSuccess] = useState(false);

  // Driver Agreement Form State
  const [agreementName, setAgreementName] = useState('');
  const [agreementIdNumber, setAgreementIdNumber] = useState('');
  const [agreementPhone, setAgreementPhone] = useState('');
  const [agreementChecked, setAgreementChecked] = useState(false);
  const [submittingAgreement, setSubmittingAgreement] = useState(false);
  const [agreementError, setAgreementError] = useState('');
  const [hasLocallyAcceptedAgreement, setHasLocallyAcceptedAgreement] = useState<boolean>(() => {
    try {
      if (typeof window !== 'undefined' && user?.uid) {
        return localStorage.getItem(`crave_driver_agreement_${user.uid}`) === 'true' ||
               sessionStorage.getItem(`crave_driver_agreement_${user.uid}`) === 'true';
      }
    } catch {}
    return false;
  });

  // Driver "I'm Here" Arrival Notification State
  const [arrivedNotifyingIds, setArrivedNotifyingIds] = useState<string[]>([]);
  const [arrivalSuccessBanner, setArrivalSuccessBanner] = useState<string | null>(null);

  // 20m Pickup Arrival Pop-up State
  const [pickupArrivalPrompt, setPickupArrivalPrompt] = useState<{
    stopKey: string;
    restaurantId: string;
    restaurantName: string;
    distanceMeters: number;
    orders: Order[];
    nearbyStopsCount?: number;
  } | null>(null);
  const dismissedArrivalStopKeysRef = useRef<Set<string>>(new Set());

  // Mechanical Breakdown Cancel & Rescue Handoff State
  const [mechanicalCancelModal, setMechanicalCancelModal] = useState<{
    title: string;
    subtitle: string;
    orders: Order[];
    allScopeOrders?: Order[];
    isPostPickup: boolean;
  } | null>(null);
  const [mechanicalIncludeAllVehicleOrders, setMechanicalIncludeAllVehicleOrders] = useState<boolean>(true);
  const [mechanicalGoOffline, setMechanicalGoOffline] = useState<boolean>(true);
  const [isSubmittingMechanicalCancel, setIsSubmittingMechanicalCancel] = useState<boolean>(false);
  const [mechanicalActionFeedback, setMechanicalActionFeedback] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);
  const [confirmingRescueGroupKey, setConfirmingRescueGroupKey] = useState<string | null>(null);

  // In-House Driver Session State
  const [inHouseSession, setInHouseSession] = useState<{
    driverId?: string;
    restaurantId: string;
    restaurantName: string;
    driverEmail: string;
    driverName: string;
    driverPhone?: string;
    vehicleType: string;
    accessCode: string;
  } | null>(() => {
    try {
      const saved = localStorage.getItem('in_house_driver_session');
      return saved ? JSON.parse(saved) : null;
    } catch {
      return null;
    }
  });

  const [showInHouseLoginModal, setShowInHouseLoginModal] = useState(false);
  const [inHouseLoginEmail, setInHouseLoginEmail] = useState('');
  const [inHouseLoginCode, setInHouseLoginCode] = useState('');
  const [inHouseLoginError, setInHouseLoginError] = useState<string | null>(null);
  const [isLoggingInInHouse, setIsLoggingInInHouse] = useState(false);

  const handleInHouseLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inHouseLoginEmail.trim() || !inHouseLoginCode.trim()) {
      setInHouseLoginError('Please enter both Email and Access Code.');
      return;
    }

    setIsLoggingInInHouse(true);
    setInHouseLoginError(null);

    const cleanEmail = inHouseLoginEmail.trim().toLowerCase();
    const cleanCode = inHouseLoginCode.trim();

    try {
      let snap: any = null;
      try {
        const qInHouse = query(
          collection(db, 'in_house_drivers'),
          where('email', '==', cleanEmail),
          where('accessCode', '==', cleanCode)
        );
        snap = await getDocs(qInHouse);
      } catch {
        snap = null;
      }

      let matchData: any = null;
      if (snap && !snap.empty) {
        matchData = { id: snap.docs[0].id, ...snap.docs[0].data() };
      } else {
        const qR = query(collection(db, 'restaurants'));
        const rSnap = await getDocs(qR);
        for (const rDoc of rSnap.docs) {
          const rData = rDoc.data() as Restaurant;
          if (rData.inHouseDrivers && Array.isArray(rData.inHouseDrivers)) {
            const matched = rData.inHouseDrivers.find(
              d => d.email === cleanEmail && d.accessCode === cleanCode
            );
            if (matched) {
              matchData = {
                id: matched.id,
                restaurantId: rDoc.id,
                restaurantName: rData.name,
                email: matched.email,
                name: matched.name,
                phone: matched.phone,
                vehicleType: matched.vehicleType,
                accessCode: matched.accessCode
              };
              break;
            }
          }
        }
      }

      if (matchData) {
        const session = {
          driverId: matchData.id,
          restaurantId: matchData.restaurantId,
          restaurantName: matchData.restaurantName,
          driverEmail: matchData.email,
          driverName: matchData.name || 'In-House Driver',
          driverPhone: matchData.phone,
          vehicleType: matchData.vehicleType || 'bicycle',
          accessCode: matchData.accessCode
        };
        setInHouseSession(session);
        setViewMode('list');
        localStorage.setItem('in_house_driver_session', JSON.stringify(session));
        window.dispatchEvent(new Event('in_house_session_changed'));

        if (user?.uid && !isAdmin) {
          await setDoc(doc(db, 'users', user.uid), {
            isInHouseDriver: true,
            inHouseRestaurantId: matchData.restaurantId,
            inHouseRestaurantName: matchData.restaurantName || '',
            inHouseDriverEmail: cleanEmail
          }, { merge: true }).catch(() => {});
        }

        const locId = user?.uid || `inhouse_${matchData.restaurantId}_${cleanEmail.replace(/[^a-z0-9]/g, '_')}`;
        await setDoc(doc(db, 'driver_locations', locId), {
          driverId: locId,
          driverName: session.driverName,
          driverEmail: cleanEmail,
          isInHouseDriver: true,
          inHouseRestaurantId: matchData.restaurantId,
          inHouseDriverId: matchData.id || cleanEmail,
          vehicleType: session.vehicleType,
          lastUpdated: serverTimestamp()
        }, { merge: true }).catch(() => {});

        setShowInHouseLoginModal(false);
        setInHouseLoginEmail('');
        setInHouseLoginCode('');
      } else {
        setInHouseLoginError('Invalid Email or Access Code. Please verify credentials with your restaurant manager.');
      }
    } catch (err: any) {
      setInHouseLoginError(err.message || 'Login failed. Please try again.');
    } finally {
      setIsLoggingInInHouse(false);
    }
  };

  const handleInHouseLogout = async () => {
    if (!isAdmin) return;
    setInHouseSession(null);
    localStorage.removeItem('in_house_driver_session');
    window.dispatchEvent(new Event('in_house_session_changed'));
    if (user?.uid) {
      await updateDoc(doc(db, 'users', user.uid), {
        isInHouseDriver: false,
        inHouseRestaurantId: null,
        inHouseRestaurantName: null,
        inHouseDriverEmail: null
      }).catch(() => {});
      await updateDoc(doc(db, 'driver_locations', user.uid), {
        isInHouseDriver: deleteField(),
        inHouseRestaurantId: deleteField(),
        inHouseDriverId: deleteField()
      }).catch(() => {});
    }
  };

  const revokingInHouseRef = useRef(false);

  // Auto-restore in-house lock from user profile if cleared locally, and auto-unlock ONLY if restaurant revoked driver
  useEffect(() => {
    if (isAdmin) return;

    const unlockRevokedInHouse = async () => {
      if (revokingInHouseRef.current) return;
      revokingInHouseRef.current = true;
      setInHouseSession(null);
      try {
        localStorage.removeItem('in_house_driver_session');
      } catch {}
      window.dispatchEvent(new Event('in_house_session_changed'));
      try {
        if (user?.uid) {
          await updateDoc(doc(db, 'users', user.uid), {
            isInHouseDriver: false,
            inHouseRestaurantId: null,
            inHouseRestaurantName: null,
            inHouseDriverEmail: null
          }).catch(() => {});
          await updateDoc(doc(db, 'driver_locations', user.uid), {
            status: 'offline',
            trackingActive: false,
            isInHouseDriver: deleteField(),
            inHouseRestaurantId: deleteField(),
            inHouseDriverId: deleteField(),
            activePushToken: deleteField(),
            activePushTokenUpdatedAt: deleteField()
          }).catch(() => {});
        }
      } finally {
        revokingInHouseRef.current = false;
      }
    };

    if (inHouseSession) {
      if (viewMode === 'earnings' || viewMode === 'profile') {
        setViewMode('list');
      }
      if (restaurants.length > 0 && !revokingInHouseRef.current) {
        const rest = restaurants.find(r => r.id === inHouseSession.restaurantId);
        const ihEmail = inHouseSession.driverEmail.toLowerCase();
        const stillInRestaurantList = Boolean(
          rest?.inHouseDrivers?.some(d => d.email?.toLowerCase() === ihEmail && d.status !== 'revoked')
        );
        if (rest && !stillInRestaurantList) {
          // Double check standalone in_house_drivers collection before unlocking
          getDoc(doc(db, 'in_house_drivers', `${rest.id}_${ihEmail}`))
            .then((snap) => {
              if (!snap.exists() || snap.data()?.status === 'revoked') {
                void unlockRevokedInHouse();
              }
            })
            .catch(() => {});
        }
      }
      return;
    }

    if (user?.uid && (profile?.isInHouseDriver || profile?.inHouseRestaurantId) && !revokingInHouseRef.current) {
      const targetRestId = profile.inHouseRestaurantId || '';
      const targetEmail = (profile.inHouseDriverEmail || user.email || '').toLowerCase();
      if (!targetRestId || !targetEmail) return;

      const rest = restaurants.find(r => r.id === targetRestId);
      const matched = rest?.inHouseDrivers?.find(d => d.email?.toLowerCase() === targetEmail && d.status !== 'revoked');
      if (matched && rest) {
        const restored = {
          driverId: matched.id,
          restaurantId: rest.id,
          restaurantName: rest.name,
          driverEmail: matched.email,
          driverName: matched.name || 'In-House Driver',
          driverPhone: matched.phone,
          vehicleType: matched.vehicleType || 'bicycle',
          accessCode: matched.accessCode
        };
        setInHouseSession(restored);
        try {
          localStorage.setItem('in_house_driver_session', JSON.stringify(restored));
        } catch {}
        window.dispatchEvent(new Event('in_house_session_changed'));
      } else if (restaurants.length > 0) {
        getDoc(doc(db, 'in_house_drivers', `${targetRestId}_${targetEmail}`))
          .then((snap) => {
            if (snap.exists() && snap.data()?.status !== 'revoked') {
              const d = snap.data() as any;
              const restored = {
                driverId: snap.id,
                restaurantId: d.restaurantId,
                restaurantName: d.restaurantName || profile.inHouseRestaurantName || 'Restaurant',
                driverEmail: d.email,
                driverName: d.name || 'In-House Driver',
                driverPhone: d.phone,
                vehicleType: d.vehicleType || 'bicycle',
                accessCode: d.accessCode
              };
              setInHouseSession(restored);
              try {
                localStorage.setItem('in_house_driver_session', JSON.stringify(restored));
              } catch {}
              window.dispatchEvent(new Event('in_house_session_changed'));
            } else {
              void unlockRevokedInHouse();
            }
          })
          .catch(() => {});
      }
    }
  }, [inHouseSession, restaurants, profile?.isInHouseDriver, profile?.inHouseRestaurantId, profile?.inHouseDriverEmail, profile?.inHouseRestaurantName, user?.uid, user?.email, isAdmin, viewMode]);

  const handleToggleOption1 = (checked: boolean) => {
    if (checked) {
      setPrefOption1(true);
      setPrefOption2(true);
      setPrefOption3(true);
    } else {
      setPrefOption1(false);
    }
  };

  const handleToggleOption2 = (checked: boolean) => {
    if (checked) {
      setPrefOption1(false);
      setPrefOption2(true);
      setPrefOption3(true);
    } else {
      setPrefOption1(false);
      setPrefOption2(false);
    }
  };

  const handleToggleOption3 = (checked: boolean) => {
    if (checked) {
      setPrefOption3(true);
    } else {
      setPrefOption1(false);
      setPrefOption2(false);
      setPrefOption3(false);
    }
  };

  const handleVehicleTypeChange = (type: VehicleType) => {
    setVehicleType(type);
    if (type === 'car') {
      setPrefOption1(true);
      setPrefOption2(true);
      setPrefOption3(true);
    } else {
      setPrefOption1(false);
      setPrefOption2(false);
      setPrefOption3(false);
    }
  };

  useEffect(() => {
    if (profile) {
      setPhoneInput(profile.phone || '');
      setBankNameInput(profile.bankName || '');
      setAccountHolderInput(profile.accountHolder || '');
      setAccountNumberInput(profile.accountNumber || '');
      setBranchCodeInput(profile.branchCode || '');
      setVehicleType(profile.vehicleType || 'motorcycle');
      setPrefOption1(profile.prefOption1 || false);
      setPrefOption2(profile.prefOption2 || false);
      setPrefOption3(profile.prefOption3 || false);

      // Prefill Driver Agreement fields
      setAgreementName(prev => prev || `${profile.firstName || ''} ${profile.lastName || ''}`.trim());
      setAgreementPhone(prev => prev || profile.phone || '');
    }
  }, [profile]);

  // Subscribe to shared HQ Transport Company banking details when registered under an HQ
  useEffect(() => {
    if (!profile?.driverHqId || profile?.isDriverHq) {
      setHqBankInfo(null);
      return;
    }

    const unsubHq = onSnapshot(
      doc(db, 'driver_hqs', profile.driverHqId),
      (snap) => {
        if (snap.exists()) {
          const data = { id: snap.id, ...snap.data() } as DriverHq;
          setHqBankInfo(data);
          if (data.bankName) setBankNameInput(data.bankName);
          if (data.accountHolder) setAccountHolderInput(data.accountHolder);
          if (data.accountNumber) setAccountNumberInput(data.accountNumber);
          if (data.branchCode !== undefined) setBranchCodeInput(data.branchCode || '');
        }
      },
      (err) => console.warn('HQ bank info listener notice:', err)
    );

    return () => unsubHq();
  }, [profile?.driverHqId, profile?.isDriverHq]);

  // Sync and persist local driver agreement state across reloads and wrapper sessions
  useEffect(() => {
    if (user?.uid) {
      try {
        const stored = localStorage.getItem(`crave_driver_agreement_${user.uid}`) ||
                       sessionStorage.getItem(`crave_driver_agreement_${user.uid}`);
        if (stored === 'true') {
          setHasLocallyAcceptedAgreement(true);
        }
      } catch {}
    }
  }, [user?.uid]);

  useEffect(() => {
    if (profile?.driverAgreementAccepted && user?.uid) {
      try {
        localStorage.setItem(`crave_driver_agreement_${user.uid}`, 'true');
        sessionStorage.setItem(`crave_driver_agreement_${user.uid}`, 'true');
        setHasLocallyAcceptedAgreement(true);
      } catch {}
    }
  }, [profile?.driverAgreementAccepted, user?.uid]);

  const handleSubmitAgreement = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    
    if (!agreementChecked) {
      setAgreementError('You must check the box to accept the agreement and POPI Act Compliance Policy.');
      return;
    }
    if (!agreementName.trim()) {
      setAgreementError('Driver Full Name is required.');
      return;
    }
    if (!agreementIdNumber.trim()) {
      setAgreementError('South African ID / Passport Number is required.');
      return;
    }
    if (!agreementPhone.trim()) {
      setAgreementError('Cell Phone Number is required.');
      return;
    }

    setSubmittingAgreement(true);
    setAgreementError('');

    try {
      const agreementText = `========================================================================
THE CRAVE — INDEPENDENT LOGISTICS CONTRACTOR SERVICES AGREEMENT
(WITH INTEGRATED POPI ACT COMPLIANCE & PLATFORM STANDARDS)
========================================================================

This Independent Logistics Contractor Services Agreement (the "Agreement") is entered into by and between:

1. THE PLATFORM OPERATOR: The Crave (PTY) LTD, a private company duly incorporated in accordance with the laws of the Republic of South Africa (hereinafter referred to as "The Platform").
2. THE INDEPENDENT CONTRACTOR: The individual executing this Agreement digitally via the onboarding interface of The Crave Driver Portal (hereinafter referred to as "The Driver").

Collectively, the Platform and the Driver shall be referred to as the "Parties," and individually as a "Party."

------------------------------------------------------------------------
1. LEGAL STATUS AND NATURE OF THE RELATIONSHIP
------------------------------------------------------------------------
1.1 INDEPENDENT CONTRACTOR STATUS: The Parties explicitly acknowledge and agree that this Agreement does not create an employer-employee relationship, partnership, joint venture, or agency relationship between The Platform and The Driver. The Driver is engaged strictly as an independent logistics service provider (independent contractor) in terms of South African labor laws, including the Basic Conditions of Employment Act and the Labour Relations Act.
1.2 NO CONTROL OVER HOURS: The Driver has full autonomy and sole discretion to determine their own working hours, shift duration, start/end times, and when they wish to log on or off the Platform. There is no minimum hour requirement or mandatory shift scheduling.
1.3 PROVISION OF VEHICLE & TOOLS: The Driver is solely responsible for providing, operating, and maintaining all tools and equipment necessary to perform the delivery services. This includes, but is not limited to:
    a) A fully licensed, roadworthy, and regularly serviced delivery vehicle (motorcycle, scooter, or car) suitable for the safe transport of cooked food products.
    b) A functional smartphone with active internet connectivity, GPS capabilities, and sufficient mobile data.
    c) A high-quality, insulated thermal food delivery bag.
    d) Fuel, maintenance, tolls, traffic fines, licenses, and operational costs.
1.4 TAX OBLIGATIONS: As an independent contractor, the Driver is solely responsible for their own tax obligations, including registering for and paying personal Income Tax to the South African Revenue Service (SARS). The Platform will not deduct Pay-As-You-Earn (PAYE) tax, Unemployment Insurance Fund (UIF) contributions, or any other statutory employment deductions from the Driver's earnings.

------------------------------------------------------------------------
2. COMPENSATION, PAYOUT STRUCTURE, AND LOGISTICS FEES
------------------------------------------------------------------------
2.1 TRANSPARENT TRIP FEES: The Driver is compensated per completed delivery directly from the Platform's Delivery & Logistical Pricing Configuration set in the Owner Portal. Currently: Base Fee of R${effectiveDriverRates.baseFee.toFixed(2)} for the first 3.0 km (or R${effectiveDriverRates.fallbackFee.toFixed(2)} standard flat fee when GPS distance is unavailable).
2.2 EXTRA DISTANCE SURCHARGE: For distances beyond the 3.0-kilometer baseline from the merchant's location to the delivery address, the Driver earns tiered progressive rates: R${effectiveDriverRates.perKmRate.toFixed(2)}/km from 3–8 km, R${(effectiveDriverRates.perKmRate + 1).toFixed(2)}/km (+R1) from 8–15 km, and R${(effectiveDriverRates.perKmRate + 2).toFixed(2)}/km (+R2) above 15 km.
2.3 PLATFORM SHARE (5%) & 85% TIPS: The Platform retains a 5% platform logistics fee from the Driver's delivery earnings (the Driver receives 95% of online delivery fees) and a 15% tip processing fee (the Driver keeps 85% of customer tips). For completed Cash on Delivery (COD) orders where the Driver collects the delivery fee in cash from the customer, the Platform deducts that 5% fee from the Driver's next Thursday online payout balance.
2.4 WEEKLY PAYOUT FREQUENCY: The Platform processes all completed digital delivery earnings and digital tips weekly via the Thursday ERP/CSV batch EFT payout process. Payouts will be remitted directly into the Driver's verified South African bank account. The Driver warrants that bank details provided are accurate and belong to the Driver.
2.5 CASH ON DELIVERY (COD) PROTOCOLS:
    a) The Driver may opt to accept cash-on-delivery orders, requiring them to collect cash from customers upon physical food hand-off.
    b) The Driver agrees to handle all cash collections with absolute integrity and care.
    c) The Driver must reconcile and settle all collected cash balances owed to the platform or partner restaurants at designated cut-off times.
    d) Any outstanding cash balances exceeding the daily limit of R500.00 will result in temporary suspension of the Driver's portal access until the cash is fully reconciled and deposited.

------------------------------------------------------------------------
3. POPIA COMPLIANCE & STRICT CUSTOMER DATA PROTECTION RULES
------------------------------------------------------------------------
3.1 ACCESS TO PERSONAL INFORMATION: The Driver acknowledges that in the course of performing delivery services, they will be provided with temporary, highly sensitive personal data of customers, including the customer's full name, precise delivery address, GPS coordinates, delivery landmark notes, and phone number.
3.2 COMPLIANCE WITH THE POPI ACT: In terms of the Protection of Personal Information Act (POPI Act) No. 4 of 2013, the Driver is designated as an "Operator" processing personal information on behalf of the Platform ("Responsible Party"). The Driver strictly agrees to the following statutory and platform rules:
    a) SINGLE-USE ACCESS ONLY: The customer's personal information may ONLY be processed and used for the sole, exclusive purpose of navigating to the delivery address and communicating with the customer regarding their active, live delivery order.
    b) NO RECORD-KEEPING OR RETENTION: The Driver is strictly prohibited from storing, recording, writing down, saving, or keeping any records of customer names, phone numbers, or addresses. The Driver MUST NOT save customer contact numbers to their personal phone contacts, nor are they allowed to take screenshots of customer details.
    c) NO PRIVATE OR AFTER-HOURS CONTACT: Contacting a customer via telephone call, SMS, WhatsApp, social media, or in-person in a personal capacity—whether during the delivery or after the delivery has been successfully completed—is strictly prohibited and illegal under South African privacy laws.
3.3 ZERO-TOLERANCE AND LEGAL CONSEQUENCES: Any breach of customer privacy or violation of this Section 3 will result in immediate, severe, and irreversible consequences, including:
    a) Immediate and permanent deactivation of the Driver's platform account and portal access.
    b) Full forfeiture of any outstanding platform bonuses, rewards, or incentives.
    c) Immediate referral of the incident, including the Driver's verified identity, ID number, and GPS log history, to the South African Police Service (SAPS) and the POPI Information Regulator for criminal prosecution and statutory civil liability.

------------------------------------------------------------------------
4. PROFESSIONAL CONDUCT, HYGIENE, AND ROAD SAFETY
------------------------------------------------------------------------
4.1 VEHICLE AND ROAD SAFETY: The Driver warrants that they hold a valid South African driver's license or professional driving permit (PrDP) appropriate for their vehicle type. The Driver agrees to operate their vehicle safely, wear a helmet and protective gear (if riding a motorcycle or scooter), and strictly obey all national and local traffic regulations, including speed limits, across Soshanguve blocks.
4.2 FOOD HYGIENE AND INTEGRITY: The Driver agrees to maintain a high standard of personal hygiene and present themselves professionally. Cooked food must be kept securely inside a clean, closed, insulated thermal bag at all times during transit to prevent contamination or temperature loss. Food seals and tamper-evident packaging applied by the restaurant must remain completely unbroken.
4.3 BRAND REPRESENTATION: The Driver must conduct themselves with utmost professionalism, courtesy, and integrity when interacting with customers, restaurant staff, and platform support personnel.

------------------------------------------------------------------------
5. INDEMNIFICATION, LIMITATION OF LIABILITY, AND INSURANCE
------------------------------------------------------------------------
5.1 ASSUMPTION OF RISK: The Driver acknowledges that operating a delivery vehicle involves inherent risks of road accidents, personal injury, theft, highjacking, and property damage. The Driver accepts all risks associated with performing delivery services.
5.2 INDEMNIFICATION: The Driver hereby agrees to indemnify, defend, and hold harmless The Platform, its affiliates, directors, employees, and agents from and against any and all claims, losses, civil lawsuits, damages, traffic fines, liabilities, or legal costs (including attorney fees) arising from:
    a) Any road traffic accident, collision, or property damage caused by the Driver's vehicle.
    b) Any personal injury or death of the Driver or any third party occurring during delivery services.
    c) Any criminal act, negligence, or willful misconduct by the Driver.
5.3 THIRD-PARTY INSURANCE: The Driver must maintain, at their own cost, adequate third-party liability insurance covering their vehicle, as well as any other insurance required by South African law.
5.4 LIMITATION OF LIABILITY: To the maximum extent permitted by applicable law, The Platform shall not be liable to the Driver for any indirect, incidental, special, exemplary, punitive, or consequential damages, including lost profits, lost data, personal injury, or property damage related to or arising out of the use of the platform.

------------------------------------------------------------------------
6. TERMINATION AND SUSPENSION
------------------------------------------------------------------------
6.1 TERMINATION FOR CONVENIENCE: Either Party may terminate this Agreement for convenience at any time, with or without cause, by providing written notice or by simply deactivating/deleting the driver account.
6.2 IMMEDIATE SUSPENSION FOR BREACH: The Platform reserves the right to suspend or block the Driver's access to the Driver Portal instantly and without notice if the Driver is suspected of:
    a) Misusing customer data or violating POPI Act rules.
    b) Fraudulent activities, including using multiple accounts, spoofing GPS location, or marking orders completed without physical delivery.
    c) Receiving excessive customer or merchant complaints regarding unprofessional conduct, late deliveries, or damaged food.
    d) Failing to reconcile cash-on-delivery balances.

------------------------------------------------------------------------
7. GOVERNING LAW AND RESOLUTION OF DISPUTES
------------------------------------------------------------------------
7.1 GOVERNING LAW: This Agreement shall be governed by, interpreted, and construed in accordance with the laws of the Republic of South Africa.
7.2 DISPUTE RESOLUTION: Any dispute arising out of or in connection with this Agreement shall first be referred to amicable mediation. If mediation fails, the dispute shall be referred to and finally resolved by arbitration in accordance with the Rules of the Arbitration Foundation of Southern Africa (AFSA).

------------------------------------------------------------------------
8. CLICK-WRAP ACCEPTANCE AND ELECTRONIC SIGNATURES
------------------------------------------------------------------------
8.1 ELECTRONIC CONTRACTING: The Parties agree that this Agreement is executed electronically in terms of the Electronic Communications and Transactions Act (ECT Act) No. 25 of 2002.
8.2 VALIDITY OF ACCEPTANCE: By checking the digital box labeled "I agree to the Independent Contractor Agreement and POPI Act Compliance Policy" and submitting their legal details, the Driver:
    a) Confirms they have read, understood, and agreed to be legally bound by all terms of this Agreement.
    b) Certifies that they are at least 18 years of age and hold the legal capacity to enter into binding contracts.
    c) Acknowledges that checking the box constitutes a valid, enforceable digital signature having the same legal standing as a handwritten signature.

========================================================================
DIGITAL ACCEPTANCE LOGGING & AUDIT TRAIL
========================================================================
* Driver Full Name: ${agreementName}
* South African ID / Passport Number: ${agreementIdNumber}
* Cell Phone Number: ${agreementPhone}
* Date of Digital Acceptance: ${new Date().toLocaleDateString('en-ZA')}
* Timestamp: ${new Date().toISOString()} (UTC)
* Driver User ID: ${user.uid}
========================================================================`;

      // 1. Immediately record optimistic local acceptance so the driver is never stuck behind the gate
      setHasLocallyAcceptedAgreement(true);
      setSubmittingAgreement(false);
      try {
        localStorage.setItem(`crave_driver_agreement_${user.uid}`, 'true');
        sessionStorage.setItem(`crave_driver_agreement_${user.uid}`, 'true');
      } catch {}

      // 2. Notify native Expo wrapper if running inside React Native WebView
      if (typeof window !== 'undefined' && (window as any).ReactNativeWebView?.postMessage) {
        try {
          (window as any).ReactNativeWebView.postMessage(JSON.stringify({
            type: 'DRIVER_AGREEMENT_ACCEPTED',
            driverId: user.uid,
            driverName: agreementName
          }));
        } catch {}
      }

      // 3. Save to Firestore in background without blocking the UI (queued for 236lack@gmail.com Drive archival)
      const sanitizedDriverName = agreementName.replace(/[^a-z0-9]/gi, '_').toLowerCase();
      setDoc(doc(db, 'driver_agreements', user.uid), {
        driverId: user.uid,
        driverEmail: user.email || '',
        fullName: agreementName,
        saIdNumber: agreementIdNumber,
        phone: agreementPhone,
        acceptedAt: new Date().toISOString(),
        agreementText: agreementText,
        contractFileName: `Driver_Contractor_Agreement_${sanitizedDriverName}.txt`,
        driveArchiveStatus: 'pending_owner_drive_archive',
        driveOwnerArchiveTargetEmail: '236lack@gmail.com'
      }, { merge: true }).catch((err) => console.warn('Driver agreement write notice:', err));

      setDoc(doc(db, 'users', user.uid), {
        driverAgreementAccepted: true,
        driverAgreementAcceptedAt: new Date().toISOString()
      }, { merge: true }).catch((err) => console.warn('User agreement update notice:', err));

    } catch (error) {
      console.warn('Driver agreement background sync notice:', error);
      setSubmittingAgreement(false);
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    setIsSavingProfile(true);
    setSaveSuccess(false);
    try {
      const isHqRegistered = Boolean(profile?.driverHqId && !profile?.isDriverHq);
      await updateDoc(doc(db, 'users', user.uid), {
        phone: phoneInput,
        bankName: isHqRegistered ? (hqBankInfo?.bankName || bankNameInput) : bankNameInput,
        accountHolder: isHqRegistered ? (hqBankInfo?.accountHolder || accountHolderInput) : accountHolderInput,
        accountNumber: isHqRegistered ? (hqBankInfo?.accountNumber || accountNumberInput) : accountNumberInput,
        branchCode: isHqRegistered ? (hqBankInfo?.branchCode ?? branchCodeInput) : branchCodeInput,
        vehicleType: vehicleType,
        prefOption1: prefOption1,
        prefOption2: prefOption2,
        prefOption3: prefOption3
      });
      setSaveSuccess(true);
      setTimeout(() => setSaveSuccess(false), 4000);
    } catch (error) {
      console.error('Error saving profile/banking details:', error);
      appToast('Failed to save profile details. Please try again.');
    } finally {
      setIsSavingProfile(false);
    }
  };

  const driverPricingConfig = useMemo<DeliveryPricingConfig>(() => ({
    deliveryBaseFee: businessSettings?.deliveryBaseFee,
    deliveryPerKmRate: businessSettings?.deliveryPerKmRate,
    deliveryFee: businessSettings?.deliveryFee
  }), [businessSettings?.deliveryBaseFee, businessSettings?.deliveryPerKmRate, businessSettings?.deliveryFee]);

  const effectiveDriverRates = useMemo(
    () => resolveEffectiveDeliveryRates(driverPricingConfig),
    [driverPricingConfig]
  );

  const earningsInfo = useMemo(() => {
    if (!user?.uid) {
      return {
        totalDue: 0,
        totalBasePayoutDue: 0,
        totalExtraDistanceDue: 0,
        totalGrossDeliveryDue: 0,
        totalPlatformFeeDue: 0,
        totalNetDeliveryDue: 0,
        totalTipsDue: 0,
        unpaidRunsCount: 0,
        unpaidOrdersCount: 0,
        allRuns: [],
        unpaidRuns: [],
        paidRuns: []
      };
    }
    return calculateDriverDue(allDriverCompletedOrders, user.uid, driverPricingConfig);
  }, [allDriverCompletedOrders, user?.uid, driverPricingConfig]);

  const activeLocationDocId = useMemo(() => {
    if (user?.uid) return user.uid;
    if (inHouseSession) {
      return `inhouse_${inHouseSession.restaurantId}_${inHouseSession.driverEmail.toLowerCase().replace(/[^a-z0-9]/g, '_')}`;
    }
    return null;
  }, [user?.uid, inHouseSession]);

  const activeDriverVehicleType = useMemo<VehicleType>(() => {
    const raw = (inHouseSession?.vehicleType || vehicleType || profile?.vehicleType || 'motorcycle') as VehicleType;
    return raw;
  }, [inHouseSession?.vehicleType, vehicleType, profile?.vehicleType]);

  const currentDriverKey = useMemo(() => {
    return (
      user?.uid ||
      inHouseSession?.driverId ||
      inHouseSession?.driverEmail ||
      activeLocationDocId ||
      ''
    );
  }, [user?.uid, inHouseSession?.driverId, inHouseSession?.driverEmail, activeLocationDocId]);

  const matchesCurrentDriver = useCallback(
    (idVal?: string | null, emailVal?: string | null) => {
      if (user?.uid && idVal === user.uid) return true;
      if (activeLocationDocId && idVal === activeLocationDocId) return true;
      if (inHouseSession) {
        if (idVal && (idVal === inHouseSession.driverId || idVal === inHouseSession.driverEmail)) return true;
        if (emailVal && emailVal.toLowerCase() === inHouseSession.driverEmail.toLowerCase()) return true;
      }
      return false;
    },
    [user?.uid, activeLocationDocId, inHouseSession]
  );

  const activeOffer = useMemo(() => {
    const activeDriverEmail = inHouseSession?.driverEmail || user?.email || profile?.email;
    const restrictToCrave = isOwnerAccount236(activeDriverEmail);
    return orders.find(o => {
      const isPickupOffer = o.status === 'preparing' || o.status === 'ready_for_collection';
      const isBreakdownRescueOffer =
        o.status === 'out_for_delivery' &&
        o.handoffType === 'mechanical_breakdown' &&
        o.handoffStatus === 'searching';
      if (
        (!isPickupOffer && !isBreakdownRescueOffer) ||
        o.isCollection ||
        o.orderType === 'collection' ||
        o.assignmentStatus !== 'offered'
      ) {
        return false;
      }
      if (isBreakdownRescueOffer && matchesCurrentDriver(o.handoffFromDriverId, o.handoffFromDriverEmail)) {
        return false;
      }
      if (inHouseSession) {
        if (o.restaurantId !== inHouseSession.restaurantId) return false;
        if (!isBreakdownRescueOffer && (o.dispatchedToPlatformDriver || o.driverType === 'platform_fleet')) return false;
        const ihEmail = inHouseSession.driverEmail.toLowerCase();
        if (o.assignmentCandidateEmail?.toLowerCase() === ihEmail) return true;
        if (
          (user?.uid && o.assignmentCandidateId === user.uid) ||
          (activeLocationDocId && o.assignmentCandidateId === activeLocationDocId) ||
          o.assignmentCandidateId === inHouseSession.driverEmail ||
          (inHouseSession.driverId && o.assignmentCandidateId === inHouseSession.driverId)
        ) {
          return true;
        }
        return false;
      }
      if (restrictToCrave && !isTheCraveRestaurant(o)) return false;
      if (user?.uid && o.assignmentCandidateId === user.uid) return true;
      if (activeLocationDocId && o.assignmentCandidateId === activeLocationDocId) return true;
      return false;
    });
  }, [orders, user?.uid, user?.email, profile?.email, activeLocationDocId, inHouseSession, matchesCurrentDriver]);

  useEffect(() => {
    if (activeOffer && (isOnline || trackingActive)) {
      const isRescue = activeOffer.handoffType === 'mechanical_breakdown' && activeOffer.handoffStatus === 'searching';
      playOrderAlarm(
        isRescue ? "ROADSIDE RESCUE PICKUP OFFER AVAILABLE!" : "NEW DELIVERY OFFER AVAILABLE!",
        "/driver",
        "driver-portal"
      );
    } else {
      stopOrderAlarm("driver-portal");
    }
    return () => {
      stopOrderAlarm("driver-portal");
    };
  }, [activeOffer, isOnline, trackingActive]);

  const buildDriverAuthHeadersAndPayload = async () => {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    let idToken = '';
    if (user) {
      try {
        idToken = await user.getIdToken();
        if (idToken) headers['X-Firebase-Auth'] = idToken;
      } catch {}
    }
    const extraBody: Record<string, any> = {};
    if (idToken) extraBody.firebaseIdToken = idToken;
    if (inHouseSession) {
      extraBody.isInHouseDriver = true;
      extraBody.inHouseRestaurantId = inHouseSession.restaurantId;
      extraBody.driverEmail = inHouseSession.driverEmail;
      extraBody.inHouseAccessCode = inHouseSession.accessCode;
    }
    return { headers, extraBody };
  };

  const respondToBreakdownOfferServer = async (order: Order, action: 'accept' | 'reject') => {
    const { headers, extraBody } = await buildDriverAuthHeadersAndPayload();
    const res = await fetch('/api/driver-offer/respond', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        orderId: order.id,
        action,
        actorType: 'driver',
        driverId: order.assignmentCandidateId || currentDriverKey,
        ...extraBody
      })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data?.error || `Failed to ${action} rescue offer`);
    }
    return data;
  };

  const handleAcceptOffer = async (orderId: string) => {
    // Synchronously unlock SpeechSynthesis & enable voice guidance on the tap gesture
    setVoiceNavEnabled(true);
    voiceNavEnabledRef.current = true;
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
        const primer = new SpeechSynthesisUtterance(' ');
        primer.volume = 0;
        window.speechSynthesis.speak(primer);
      } catch {}
    }

    try {
      const orderDoc = orders.find(o => o.id === orderId);
      if (
        orderDoc &&
        orderDoc.status === 'out_for_delivery' &&
        orderDoc.handoffType === 'mechanical_breakdown' &&
        orderDoc.handoffStatus === 'searching'
      ) {
        await respondToBreakdownOfferServer(orderDoc, 'accept');
        setRedDetourPreview(null);
        setMechanicalActionFeedback({
          type: 'success',
          text: `Rescue pickup accepted! Head to ${orderDoc.handoffPickupLocation?.address || 'the stranded driver’s GPS location'} to collect the order(s).`
        });
        setTimeout(() => setMechanicalActionFeedback(null), 7000);
        const rescueLoc = orderDoc.handoffPickupLocation;
        if (rescueLoc && typeof rescueLoc.lat === 'number' && typeof rescueLoc.lng === 'number') {
          skipNextAutoRerouteRef.current = true;
          void buildAndShowOsmGuide(
            'pickup',
            {
              id: orderDoc.handoffGroupId || orderDoc.id,
              name: `Rescue: ${orderDoc.handoffFromDriverName || 'Stranded Driver'}`,
              address: rescueLoc.address,
              lat: rescueLoc.lat,
              lng: rescueLoc.lng
            },
            { openFullScreen: true }
          );
        }
        return;
      }

      const effectiveVehicle = activeDriverVehicleType || 'motorcycle';
      const acceptedDriverId = user?.uid || inHouseSession?.driverId || inHouseSession?.driverEmail || activeLocationDocId || '';
      const acceptedDriverName = inHouseSession?.driverName || (profile?.firstName ? `${profile.firstName} ${profile.lastName || ''}`.trim() : user?.displayName) || 'Driver';
      const acceptedDriverEmail = inHouseSession?.driverEmail || user?.email || profile?.email || '';

      const groupField = orderDoc?.stackRunId ? 'stackRunId' : (orderDoc?.batchId ? 'batchId' : null);
      const groupValue = orderDoc?.stackRunId || orderDoc?.batchId || null;

      let incomingGroupOrders: Order[] = [];
      if (orderDoc && groupField && groupValue) {
        incomingGroupOrders = orders.filter(
          o =>
            (o as any)[groupField] === groupValue &&
            o.status !== 'cancelled' &&
            o.status !== 'delivered' &&
            !o.driverId
        );
      }
      if (orderDoc && !incomingGroupOrders.some(o => o.id === orderDoc.id)) {
        incomingGroupOrders.unshift(orderDoc);
      }
      incomingGroupOrders.sort((a, b) => {
        const tA = a.createdAt ? new Date(a.createdAt).getTime() : 0;
        const tB = b.createdAt ? new Date(b.createdAt).getTime() : 0;
        return tA - tB;
      });
      const incomingIdsSet = new Set(incomingGroupOrders.map(o => o.id));
      incomingIdsSet.add(orderId);

      const existingDriverOrders = orders.filter(o => {
        if (incomingIdsSet.has(o.id)) return false;
        if (o.isCollection || o.orderType === 'collection') return false;
        if (o.status !== 'preparing' && o.status !== 'ready_for_collection' && o.status !== 'out_for_delivery') return false;
        if (o.handoffType === 'mechanical_breakdown' && o.handoffStatus === 'searching') return false;
        return matchesCurrentDriver(o.driverId, o.driverEmail);
      });

      const maxAllowed = getMaxOrdersForVehicle(effectiveVehicle);
      const remainingSlots = Math.max(0, maxAllowed - existingDriverOrders.length);
      if (remainingSlots <= 0) {
        setMechanicalActionFeedback({
          type: 'error',
          text: `Vehicle limit reached (${maxAllowed} active orders max for ${effectiveVehicle}).`
        });
        setTimeout(() => setMechanicalActionFeedback(null), 6000);
        return;
      }

      const toAccept: Order[] = incomingGroupOrders.length > 0 ? incomingGroupOrders.slice(0, remainingSlots) : [];
      const toRemove: Order[] = incomingGroupOrders.length > remainingSlots ? incomingGroupOrders.slice(remainingSlots) : [];

      const totalOrdersInRun = existingDriverOrders.length + (toAccept.length > 0 ? toAccept.length : 1);
      const isBatchedRun = totalOrdersInRun >= 2;
      const restIdsInRun = new Set<string>(
        [...existingDriverOrders, ...toAccept]
          .map(o => String(o.restaurantId || '').trim())
          .filter(Boolean)
      );
      const isMultiRestaurantRun = restIdsInRun.size > 1;
      const sharedStackRunId = isBatchedRun
        ? (orderDoc?.stackRunId ||
            existingDriverOrders.find(o => o.stackRunId)?.stackRunId ||
            (!orderDoc?.batchId || isMultiRestaurantRun ? `stack_${Date.now()}_${orderId.slice(-4)}` : null))
        : null;

      const acceptedAtIso = new Date().toISOString();
      const targetIdsToWrite = toAccept.length > 0 ? toAccept.map(o => o.id) : [orderId];

      for (let idx = 0; idx < targetIdsToWrite.length; idx++) {
        const targetId = targetIdsToWrite[idx];
        await updateDoc(doc(db, 'orders', targetId), {
          driverId: acceptedDriverId,
          driverName: acceptedDriverName,
          ...(acceptedDriverEmail ? { driverEmail: acceptedDriverEmail } : {}),
          ...(!inHouseSession && profile?.phone ? { driverPhone: profile.phone } : {}),
          ...(!inHouseSession && profile?.driverHqId ? {
            driverHqId: profile.driverHqId,
            driverHqName: profile.driverHqName || '',
          } : {}),
          driverType: inHouseSession ? 'in_house' : 'platform_fleet',
          assignmentStatus: 'accepted',
          assignmentAcceptedAt: acceptedAtIso,
          driverVehicleType: effectiveVehicle,
          driverPrefOption1: profile?.prefOption1 || false,
          driverPrefOption2: profile?.prefOption2 || false,
          driverPrefOption3: profile?.prefOption3 || false,
          ...(isBatchedRun ? {
            is_batched: true,
            ...(sharedStackRunId ? { stackRunId: sharedStackRunId } : {}),
            ...(isMultiRestaurantRun ? { stackedFromMultiRestaurant: true } : {}),
            isFirstInBatch: existingDriverOrders.length === 0 && idx === 0,
            batchAddedOrder: existingDriverOrders.length > 0 || idx > 0
          } : {})
        });
      }

      // Retroactively apply is_batched + shared stackRunId across the driver's existing active orders so R5 split applies to every order in the run
      if (isBatchedRun && existingDriverOrders.length > 0) {
        await Promise.allSettled(
          existingDriverOrders.map(ex =>
            updateDoc(doc(db, 'orders', ex.id), {
              is_batched: true,
              ...(sharedStackRunId && !ex.stackRunId ? { stackRunId: sharedStackRunId } : {}),
              ...(isMultiRestaurantRun ? { stackedFromMultiRestaurant: true } : {})
            })
          )
        );
      }

      if (toRemove.length > 0) {
        let restaurantData: Restaurant | null = null;
        if (orderDoc?.restaurantId) {
          try {
            const restDoc = await getDoc(doc(db, 'restaurants', orderDoc.restaurantId));
            if (restDoc.exists()) {
              restaurantData = { id: restDoc.id, ...restDoc.data() } as Restaurant;
            }
          } catch (err) {
            console.error('Error fetching restaurant for auto-reassignment:', err);
          }
        }

        for (const bo of toRemove) {
          await updateDoc(doc(db, 'orders', bo.id), {
            batchId: null,
            stackRunId: null,
            stackedFromMultiRestaurant: null,
            is_batched: false,
            batchStatus: null,
            isFirstInBatch: null,
            batchAddedOrder: null,
            appliedCommissionPercentage: null,
            driverId: null,
            assignmentStatus: 'pending',
            splitFromThreeOrderBatchDueToNoCar: true
          });

          const boWithUpdates = {
            ...bo,
            batchId: null,
            stackRunId: null,
            stackedFromMultiRestaurant: null,
            is_batched: false,
            batchStatus: null,
            isFirstInBatch: null,
            batchAddedOrder: null,
            appliedCommissionPercentage: null,
            driverId: null,
            assignmentStatus: 'pending',
            splitFromThreeOrderBatchDueToNoCar: true
          } as Order;

          await findAndQueueDrivers(db, boWithUpdates, restaurantData);
        }
      }

      // Immediately open Full-Screen Driver Map with drawn green OSRM route, 1..N stops & voice activated
      const acceptedDocs: Order[] = (toAccept.length > 0 ? toAccept : (orderDoc ? [orderDoc] : [])).map((o) => ({
        ...o,
        driverId: acceptedDriverId,
        driverEmail: acceptedDriverEmail || o.driverEmail,
        assignmentStatus: 'accepted' as const,
      }));
      setRedDetourPreview(null);
      skipNextAutoRerouteRef.current = true;
      void buildAndShowOsmGuide('auto', undefined, {
        optimisticOrders: acceptedDocs,
        openFullScreen: true,
        isAutoReroute: existingDriverOrders.length > 0,
      });
    } catch (error: any) {
      console.error('Error accepting offer:', error);
      setMechanicalActionFeedback({
        type: 'error',
        text: error?.message || 'Could not accept delivery offer. Please try again.'
      });
    }
  };

  const handleRejectOffer = async (orderId: string) => {
    try {
      const orderToReject = orders.find(o => o.id === orderId);
      if (orderToReject) {
        if (
          orderToReject.status === 'out_for_delivery' &&
          orderToReject.handoffType === 'mechanical_breakdown' &&
          orderToReject.handoffStatus === 'searching'
        ) {
          await respondToBreakdownOfferServer(orderToReject, 'reject');
          return;
        }
        const rejectingDriverId =
          orderToReject.assignmentCandidateId || activeLocationDocId || user?.uid || '';
        await moveToNextDriver(db, orderToReject, {
          reason: 'declined',
          driverId: rejectingDriverId
        });
      }
    } catch (error) {
      console.error('Error rejecting offer:', error);
    }
  };

  const handledDeepLinkOfferRef = useRef<string | null>(null);
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const deepOrderId = params.get('orderId')?.trim();
    const deepAction = params.get('offerAction')?.trim().toLowerCase();
    if (!deepOrderId || (deepAction !== 'accept' && deepAction !== 'reject')) return;

    const actionKey = `${deepOrderId}:${deepAction}`;
    if (handledDeepLinkOfferRef.current === actionKey) return;

    const matchedOffer = activeOffer && activeOffer.id === deepOrderId ? activeOffer : null;
    if (!matchedOffer) return;

    handledDeepLinkOfferRef.current = actionKey;
    try {
      params.delete('offerAction');
      const nextSearch = params.toString();
      window.history.replaceState({}, '', `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ''}`);
    } catch {}

    if (deepAction === 'accept') {
      void handleAcceptOffer(deepOrderId);
    } else {
      void handleRejectOffer(deepOrderId);
    }
  }, [activeOffer, orders]);

  useEffect(() => {
    if (!activeOffer || !activeOffer.assignmentOfferTime) {
      setOfferRemainingSeconds(null);
      return;
    }

    const offerTime = new Date(activeOffer.assignmentOfferTime).getTime();
    const totalAllowedSeconds = activeOffer.assignmentOfferDurationSeconds || (activeOffer.assignmentCandidateHqId ? 120 : 60);
    let escalationTriggered = Boolean(activeOffer.assignmentHqReminderSent || activeOffer.assignmentHqReminderCheckedNoPeer);
    let timeoutTriggered = false;
    const isBreakdownRescueOffer =
      activeOffer.status === 'out_for_delivery' &&
      activeOffer.handoffType === 'mechanical_breakdown' &&
      activeOffer.handoffStatus === 'searching';
    const updateCountdown = () => {
      const elapsed = Math.floor((Date.now() - offerTime) / 1000);
      const remaining = Math.max(0, totalAllowedSeconds - elapsed);
      setOfferRemainingSeconds(remaining);
      if (elapsed >= 60 && activeOffer.assignmentCandidateHqId && !escalationTriggered && !isBreakdownRescueOffer) {
        escalationTriggered = true;
        void escalateHqOfferAtOneMinute(db, activeOffer);
      }
      if (remaining <= 0 && !timeoutTriggered) {
        timeoutTriggered = true;
        if (!isBreakdownRescueOffer) {
          void moveToNextDriver(db, activeOffer, { reason: 'timeout' });
        }
      }
    };

    updateCountdown();
    const interval = setInterval(updateCountdown, 1000);
    return () => clearInterval(interval);
  }, [activeOffer]);

  useEffect(() => {
    setIsMounted(true);
  }, []);

  const trackingActiveRef = useRef(trackingActive);
  useEffect(() => {
    trackingActiveRef.current = trackingActive;
  }, [trackingActive]);

  // Synchronize state if toggled from another context
  useEffect(() => {
    const handleSync = () => {
      try {
        const onlineStored = localStorage.getItem('driver_is_online');
        const onlineNow = onlineStored !== null ? onlineStored === 'true' : Boolean(window.__driverSessionState?.isOnline);
        const trackStored = localStorage.getItem('driver_tracking_active');
        const trackingNow = onlineNow && (trackStored !== null ? trackStored === 'true' : Boolean(window.__driverSessionState?.trackingActive));
        setIsOnline(onlineNow);
        setTrackingActive(trackingNow);
      } catch {}
    };

    window.addEventListener('driver_online_changed', handleSync);
    return () => {
      window.removeEventListener('driver_online_changed', handleSync);
    };
  }, []);

  const handleToggleOnline = () => {
    const nextOnline = !isOnline;
    // When going online, automatically start tracking; when going offline, stop tracking
    const nextTracking = nextOnline;
    setIsOnline(nextOnline);
    setTrackingActive(nextTracking);
    if (!nextOnline) {
      setCurrentPos(null);
    }
    try {
      localStorage.setItem('driver_is_online', String(nextOnline));
      localStorage.setItem('driver_tracking_active', String(nextTracking));
    } catch {}
    window.__driverSessionState = {
      isOnline: nextOnline,
      trackingActive: nextTracking
    };
    window.dispatchEvent(new Event('driver_online_changed'));
  };

  const handleToggleTracking = () => {
    if (!isOnline) return;
    const nextTracking = !trackingActive;
    setTrackingActive(nextTracking);
    if (!nextTracking) {
      setCurrentPos(null);
    }
    try {
      localStorage.setItem('driver_tracking_active', String(nextTracking));
    } catch {}
    window.__driverSessionState = {
      isOnline,
      trackingActive: nextTracking
    };
    window.dispatchEvent(new Event('driver_online_changed'));
  };

  // Screen Wake Lock when tracking is active
  useEffect(() => {
    if (!trackingActive || !isOnline) return;

    let wakeLock: any = null;
    const requestWakeLock = async () => {
      try {
        if ('wakeLock' in navigator) {
          wakeLock = await (navigator as any).wakeLock.request('screen');
        }
      } catch (err: any) {
        if (err.name === 'NotAllowedError') {
          console.warn('Wake Lock disallowed by policy. Ensure screen-wake-lock permission is granted.');
        } else {
          console.error('Wake Lock error:', err);
        }
      }
    };

    requestWakeLock();

    const handleVisibilityChange = () => {
      if (wakeLock !== null && document.visibilityState === 'visible') {
        requestWakeLock();
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      if (wakeLock) {
        try { wakeLock.release(); } catch (e) {}
      }
    };
  }, [trackingActive, isOnline]);

  // Keep DriverPortal live UI position synced with GlobalDriverListener & native location events
  useEffect(() => {
    if (!activeLocationDocId || !isOnline || !trackingActive) return;

    // Seed an immediate position once when tracking toggles ON and delegate persistence to GlobalDriverListener
    getCurrentDeviceLocation({ enableHighAccuracy: true, timeoutMs: 8000 })
      .then((res) => {
        if (!trackingActiveRef.current) return;
        if (res.source !== 'default' && res.lat !== 0 && res.lng !== 0) {
          setCurrentPos([res.lat, res.lng]);
          window.dispatchEvent(
            new CustomEvent('driver_seed_location', {
              detail: { lat: res.lat, lng: res.lng, heading: 0, speed: 0 }
            })
          );
        } else if (
          profile?.location?.lat &&
          profile?.location?.lng &&
          profile.location.lat !== 0 &&
          profile.location.lng !== 0
        ) {
          setCurrentPos([profile.location.lat, profile.location.lng]);
        }
      })
      .catch(() => {});

    const handleNativeLocationMsg = (event: MessageEvent) => {
      if (!trackingActiveRef.current) return;
      try {
        const data = typeof event.data === 'string' ? JSON.parse(event.data) : event.data;
        const lat = typeof data?.lat === 'number' ? data.lat : data?.latitude;
        const lng = typeof data?.lng === 'number' ? data.lng : data?.longitude;
        if (
          data &&
          (data.type === 'NATIVE_LOCATION' || data.type === 'BACKGROUND_LOCATION') &&
          typeof lat === 'number' &&
          typeof lng === 'number' &&
          lat !== 0 &&
          lng !== 0
        ) {
          setCurrentPos([lat, lng]);
        }
      } catch {}
    };
    window.addEventListener('message', handleNativeLocationMsg);

    const handleDriverLocationUpdate = (event: any) => {
      if (!trackingActiveRef.current) return;
      if (
        event.detail &&
        typeof event.detail.lat === 'number' &&
        typeof event.detail.lng === 'number' &&
        event.detail.lat !== 0 &&
        event.detail.lng !== 0
      ) {
        setCurrentPos([event.detail.lat, event.detail.lng]);
      }
    };
    window.addEventListener('driver_location_update', handleDriverLocationUpdate);

    return () => {
      window.removeEventListener('message', handleNativeLocationMsg);
      window.removeEventListener('driver_location_update', handleDriverLocationUpdate);
    };
  }, [activeLocationDocId, isOnline, trackingActive, profile?.location?.lat, profile?.location?.lng]);

  useEffect(() => {
    const qQueue = query(
      collection(db, 'orders'),
      where('status', 'in', ['preparing', 'ready_for_collection']),
      orderBy('createdAt', 'desc')
    );

    const unsubscribe = onSnapshot(qQueue,
      (snapshot) => {
        setQueueOrders(snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as Order)));
        setLoading(false);
      },
      (error) => {
        console.error('Orders queue snapshot error:', error);
        setLoading(false);
      }
    );

    const qRest = query(collection(db, 'restaurants'));
    const unsubRest = onSnapshot(qRest,
      (snapshot) => {
        setRestaurants(snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as Restaurant)));
      },
      (error) => handleFirestoreError(error, OperationType.LIST, 'restaurants')
    );

    const settingsPath = 'settings/business';
    const unsubSettings = onSnapshot(doc(db, settingsPath),
      (snapshot) => {
        if (snapshot.exists()) {
          setBusinessSettings(snapshot.data() as BusinessSettings);
        }
      },
      (error) => console.error('Settings snapshot error:', error)
    );

    return () => {
      unsubscribe();
      unsubRest();
      unsubSettings();
    };
  }, []);

  useEffect(() => {
    if (!user?.uid) {
      setDriverActiveOrders([]);
      setAllDriverCompletedOrders([]);
      return;
    }

    const qMyActive = query(
      collection(db, 'orders'),
      where('driverId', '==', user.uid),
      where('status', 'in', ['preparing', 'ready_for_collection', 'out_for_delivery'])
    );
    const unsubActive = onSnapshot(qMyActive,
      (snapshot) => {
        setDriverActiveOrders(snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as Order)));
      },
      (error) => console.error('Error fetching driver active orders:', error)
    );

    const qCompleted = query(
      collection(db, 'orders'),
      where('driverId', '==', user.uid),
      where('status', '==', 'delivered'),
      limit(250)
    );

    const unsubscribe = onSnapshot(qCompleted,
      (snapshot) => {
        const completedList = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as Order));
        if (!hasLoadedOlderDeliveries) {
          setAllDriverCompletedOrders(completedList);
        }
      },
      (error) => console.error('Error fetching driver completed orders:', error)
    );

    return () => {
      unsubActive();
      unsubscribe();
    };
  }, [user?.uid, hasLoadedOlderDeliveries]);

  // Calculate unique restaurants to visit for pickup
  const pickUpPoints = useMemo(() => {
    const ordersToPickUp = orders.filter(o => {
      if (o.isCollection || o.orderType === 'collection' || o.status === 'ready_for_pickup') {
        return false;
      }
      const isPreparingOrReady = (o.status === 'ready_for_collection' || o.status === 'preparing');
      if (inHouseSession) {
        if (!isPreparingOrReady || o.restaurantId !== inHouseSession.restaurantId) return false;
        const ihEmail = inHouseSession.driverEmail.toLowerCase();
        if (o.driverEmail && o.driverEmail.toLowerCase() === ihEmail) return true;
        if (o.driverId && (o.driverId === inHouseSession.driverId || o.driverId === inHouseSession.driverEmail || (user?.uid && o.driverId === user.uid))) {
          return true;
        }
        if (o.driverId || o.driverEmail) return false;
        if (o.dispatchedToPlatformDriver || o.driverType === 'platform_fleet') return false;
        if (o.assignmentStatus === 'offered' && o.assignmentCandidateId) {
          const matchesCandidate =
            o.assignmentCandidateId === inHouseSession.driverId ||
            o.assignmentCandidateId === inHouseSession.driverEmail ||
            o.assignmentCandidateId === activeLocationDocId ||
            o.assignmentCandidateEmail?.toLowerCase() === ihEmail;
          if (!matchesCandidate) return false;
        }
        if (normalizeVehicleType(inHouseSession.vehicleType) === 'bicycle') {
          const rest = restaurants.find(r => r.id === o.restaurantId);
          const restLoc = o.pickupLocation || { lat: rest?.lat || 0, lng: rest?.lng || 0 };
          if (getEffectiveDeliveryDistanceKm(o, restLoc) > 3) return false;
        }
        return true;
      }
      return isPreparingOrReady && o.driverId === user?.uid;
    });
    if (ordersToPickUp.length === 0) return [];
    
    const restaurantIds = [...new Set(ordersToPickUp.map(o => o.restaurantId))].filter(Boolean);
    return restaurantIds.map(id => {
      const rest = restaurants.find(r => r.id === id);
      const ordersAtRest = ordersToPickUp.filter(o => o.restaurantId === id);
      const profile = restaurantProfiles.find(p => p.restaurantId === id);
      
      // PRIORITIZE: Profile address first (what was captured during signup), 
      // then pickupLocation from order, then restaurant doc fallback
      const firstOrder = ordersAtRest[0];
      const address = profile?.location?.address || firstOrder?.pickupLocation?.address || rest?.address || 'Address not available';
      const lat = profile?.location?.lat || firstOrder?.pickupLocation?.lat || rest?.lat;
      const lng = profile?.location?.lng || firstOrder?.pickupLocation?.lng || rest?.lng;

      return {
        id,
        name: rest?.name || firstOrder.restaurantName || 'Unknown Restaurant',
        address,
        lat,
        lng,
        orderCount: ordersAtRest.length,
        readyCount: ordersAtRest.filter(o => o.status === 'ready_for_collection').length,
        orders: ordersAtRest
      };
    });
  }, [orders, restaurants, restaurantProfiles, user, inHouseSession]);

  // 20m Pickup Arrival Reminder Pop-up trigger (mall-safe queue across adjacent stores)
  useEffect(() => {
    if (!currentPos || pickUpPoints.length === 0) {
      if (pickupArrivalPrompt && !pickUpPoints.some(p => p.id === pickupArrivalPrompt.restaurantId)) {
        setPickupArrivalPrompt(null);
      }
      return;
    }

    const matchingPoints = pickUpPoints
      .map(point => {
        if (typeof point.lat !== 'number' || typeof point.lng !== 'number' || isNaN(point.lat) || isNaN(point.lng)) {
          return null;
        }
        const distMeters = Math.round(
          getHaversineDistance(
            { lat: currentPos[0], lng: currentPos[1] },
            { lat: point.lat, lng: point.lng }
          ) * 1000
        );
        if (distMeters > 20) return null;
        const stopKey = `${point.id}:${point.orders.map(o => o.id).sort().join(',')}`;
        if (dismissedArrivalStopKeysRef.current.has(stopKey)) return null;
        return { point, distMeters, stopKey };
      })
      .filter((item): item is { point: typeof pickUpPoints[number]; distMeters: number; stopKey: string } => item !== null)
      .sort((a, b) => a.distMeters - b.distMeters);

    if (matchingPoints.length === 0) {
      if (pickupArrivalPrompt && !pickUpPoints.some(p => p.id === pickupArrivalPrompt.restaurantId)) {
        setPickupArrivalPrompt(null);
      }
      return;
    }

    const currentStillValid = pickupArrivalPrompt
      ? matchingPoints.find(m => m.stopKey === pickupArrivalPrompt.stopKey)
      : undefined;
    const chosen = currentStillValid || matchingPoints[0];

    if (
      pickupArrivalPrompt?.stopKey !== chosen.stopKey ||
      (pickupArrivalPrompt?.nearbyStopsCount ?? 1) !== matchingPoints.length
    ) {
      setPickupArrivalPrompt({
        stopKey: chosen.stopKey,
        restaurantId: chosen.point.id,
        restaurantName: chosen.point.name,
        distanceMeters: chosen.distMeters,
        orders: chosen.point.orders,
        nearbyStopsCount: matchingPoints.length
      });
    }
  }, [currentPos, pickUpPoints, pickupArrivalPrompt]);

  // Orders currently undergoing roadside mechanical breakdown rescue handoff (owned by the stuck driver)
  const stuckBreakdownOrders = useMemo(() => {
    return orders.filter(o => {
      if (o.isCollection || o.orderType === 'collection') return false;
      if (o.status !== 'out_for_delivery' || o.handoffType !== 'mechanical_breakdown') return false;
      if (o.handoffStatus !== 'searching' && o.handoffStatus !== 'rescue_en_route') return false;
      return (
        matchesCurrentDriver(o.handoffFromDriverId, o.handoffFromDriverEmail) ||
        matchesCurrentDriver(o.driverId, o.driverEmail)
      );
    });
  }, [orders, matchesCurrentDriver]);

  // Roadside Rescue Pickups assigned to THIS driver to go collect from a broken-down driver
  const rescuePickupGroups = useMemo(() => {
    const rescueOrders = orders.filter(o => {
      if (o.isCollection || o.orderType === 'collection') return false;
      if (o.status !== 'out_for_delivery' || o.handoffType !== 'mechanical_breakdown') return false;
      if (o.handoffStatus !== 'rescue_en_route') return false;
      if (matchesCurrentDriver(o.handoffFromDriverId, o.handoffFromDriverEmail)) return false;
      return matchesCurrentDriver(o.rescueDriverId, o.rescueDriverEmail);
    });
    if (rescueOrders.length === 0) return [];

    const groups = new Map<string, Order[]>();
    rescueOrders.forEach(o => {
      const key = o.handoffGroupId || o.id;
      const existing = groups.get(key);
      if (existing) existing.push(o);
      else groups.set(key, [o]);
    });

    return Array.from(groups.entries()).map(([groupKey, grpOrders]) => {
      const primary = grpOrders[0];
      return {
        groupKey,
        orders: grpOrders,
        pickupLocation: primary.handoffPickupLocation || null,
        fromDriverName: primary.handoffFromDriverName || 'Stranded Driver',
        fromDriverPhone: primary.handoffFromDriverPhone || '',
        fromDriverEmail: primary.handoffFromDriverEmail || '',
        etaMinutes: primary.rescueEtaMinutes ?? null,
        distanceKm: primary.rescueDistanceKm ?? null
      };
    });
  }, [orders, matchesCurrentDriver]);

  // Active deliveries (already picked up & not stranded awaiting rescue)
  const activeDeliveries = useMemo(() => {
    return orders.filter(o => {
      if (o.isCollection || o.orderType === 'collection') {
        return false;
      }
      if (
        o.handoffType === 'mechanical_breakdown' &&
        (o.handoffStatus === 'searching' || o.handoffStatus === 'rescue_en_route')
      ) {
        return false;
      }
      if (inHouseSession) {
        if (o.status !== 'out_for_delivery' || o.restaurantId !== inHouseSession.restaurantId) return false;
        const ihEmail = inHouseSession.driverEmail.toLowerCase();
        if (o.driverEmail && o.driverEmail.toLowerCase() === ihEmail) return true;
        if (o.driverId && (o.driverId === inHouseSession.driverId || o.driverId === inHouseSession.driverEmail || (user?.uid && o.driverId === user.uid))) {
          return true;
        }
        return !o.driverId && !o.driverEmail;
      }
      return o.status === 'out_for_delivery' && o.driverId === user?.uid;
    });
  }, [orders, user, inHouseSession]);

  // Outbound batch stop sequence first, OSRM permutation sequence when available, else Nearest Neighbor
  const optimizedOrders = useMemo(() => {
    if (activeDeliveries.length === 0) return activeDeliveries;

    if (osrmOrderedStopIds && osrmOrderedStopIds.length > 0) {
      const rankMap = new Map<string, number>();
      osrmOrderedStopIds.forEach((id, idx) => rankMap.set(id, idx));
      const allRanked = activeDeliveries.every((o) => rankMap.has(o.id));
      if (allRanked) {
        return [...activeDeliveries].sort((a, b) => (rankMap.get(a.id) ?? 999) - (rankMap.get(b.id) ?? 999));
      }
    }

    if (!currentPos) {
      return [...activeDeliveries].sort((a, b) => (a.batchStopOrder ?? 999) - (b.batchStopOrder ?? 999));
    }

    const unvisited = [...activeDeliveries];
    const optimized: Order[] = [];
    let currentLat = currentPos[0];
    let currentLng = currentPos[1];

    while (unvisited.length > 0) {
      // Never route a later batchStopOrder before an unvisited earlier stop in the same batch
      const allowedCandidates = unvisited.filter((cand) => {
        if (!cand.batchId || typeof cand.batchStopOrder !== 'number') return true;
        return !unvisited.some(
          (other) =>
            other.batchId === cand.batchId &&
            typeof other.batchStopOrder === 'number' &&
            other.batchStopOrder < cand.batchStopOrder!
        );
      });
      const pool = allowedCandidates.length > 0 ? allowedCandidates : unvisited;

      let bestOrder = pool[0];
      let minDistance = Infinity;

      pool.forEach((order) => {
        const d = Math.sqrt(
          Math.pow(order.location.lat - currentLat, 2) +
          Math.pow(order.location.lng - currentLng, 2)
        );
        if (d < minDistance) {
          minDistance = d;
          bestOrder = order;
        }
      });

      const removeIdx = unvisited.findIndex((o) => o.id === bestOrder.id);
      const nextOrder = unvisited.splice(removeIdx >= 0 ? removeIdx : 0, 1)[0];
      optimized.push(nextOrder);
      currentLat = nextOrder.location.lat;
      currentLng = nextOrder.location.lng;
    }

    return optimized;
  }, [activeDeliveries, currentPos, osrmOrderedStopIds]);

  const driverActiveRunCount = useMemo(() => {
    return orders.filter(o => {
      if (o.isCollection || o.orderType === 'collection') return false;
      if (o.status !== 'preparing' && o.status !== 'ready_for_collection' && o.status !== 'out_for_delivery') return false;
      if (o.handoffType === 'mechanical_breakdown' && o.handoffStatus === 'searching') return false;
      return matchesCurrentDriver(o.driverId, o.driverEmail);
    }).length;
  }, [orders, matchesCurrentDriver]);

  const routeTimeline = useMemo(() => {
    type TimelineStep = {
      id: string;
      kind: 'rescue' | 'pickup' | 'dropoff';
      stepNum: number;
      title: string;
      subtitle: string;
      address: string;
      distanceKm: number | null;
      statusLabel: string;
      isReadyPickup?: boolean;
      readyOrderIds?: string[];
      orderIds: string[];
      lat?: number;
      lng?: number;
      order?: Order;
    };

    const steps: TimelineStep[] = [];
    const driverOrigin = currentPos ? { lat: currentPos[0], lng: currentPos[1] } : null;

    rescuePickupGroups.forEach(group => {
      const pLoc = group.pickupLocation;
      const distKm =
        driverOrigin && pLoc && typeof pLoc.lat === 'number' && typeof pLoc.lng === 'number'
          ? Number(getHaversineDistance(driverOrigin, { lat: pLoc.lat, lng: pLoc.lng }).toFixed(1))
          : null;
      steps.push({
        id: `rescue-${group.groupKey}`,
        kind: 'rescue',
        stepNum: steps.length + 1,
        title: `Rescue: ${group.fromDriverName}`,
        subtitle: group.orders.map(o => `#${o.id.slice(-6).toUpperCase()}`).join(', '),
        address: pLoc?.address || 'Breakdown GPS Location',
        distanceKm: distKm,
        statusLabel: 'Rescue Pickup',
        orderIds: group.orders.map(o => o.id),
        lat: pLoc?.lat,
        lng: pLoc?.lng
      });
    });

    const sortedPickups = [...pickUpPoints].sort((a, b) => {
      const aReady = a.readyCount > 0 ? 0 : 1;
      const bReady = b.readyCount > 0 ? 0 : 1;
      if (driverOrigin && typeof a.lat === 'number' && typeof a.lng === 'number' && typeof b.lat === 'number' && typeof b.lng === 'number') {
        const dA = getHaversineDistance(driverOrigin, { lat: a.lat, lng: a.lng });
        const dB = getHaversineDistance(driverOrigin, { lat: b.lat, lng: b.lng });
        if (Math.abs(dA - dB) > 0.2) return dA - dB;
      }
      return aReady - bReady;
    });

    sortedPickups.forEach(point => {
      const distKm =
        driverOrigin && typeof point.lat === 'number' && typeof point.lng === 'number'
          ? Number(getHaversineDistance(driverOrigin, { lat: point.lat, lng: point.lng }).toFixed(1))
          : null;
      const readyOrders = point.orders.filter(o => o.status === 'ready_for_collection');
      steps.push({
        id: `pickup-${point.id}`,
        kind: 'pickup',
        stepNum: steps.length + 1,
        title: point.name,
        subtitle: `${point.orders.map(o => `#${o.id.slice(-6).toUpperCase()}`).join(', ')} · ${point.orderCount} order${point.orderCount > 1 ? 's' : ''}`,
        address: point.address,
        distanceKm: distKm,
        statusLabel: readyOrders.length > 0 ? `${readyOrders.length} Ready` : 'Preparing',
        isReadyPickup: readyOrders.length > 0,
        readyOrderIds: readyOrders.map(o => o.id),
        orderIds: point.orders.map(o => o.id),
        lat: point.lat,
        lng: point.lng
      });
    });

    optimizedOrders.forEach(order => {
      const distKm =
        driverOrigin && order.location && typeof order.location.lat === 'number' && typeof order.location.lng === 'number'
          ? Number(getHaversineDistance(driverOrigin, { lat: order.location.lat, lng: order.location.lng }).toFixed(1))
          : null;
      steps.push({
        id: `dropoff-${order.id}`,
        kind: 'dropoff',
        stepNum: steps.length + 1,
        title: `${order.customerName} (#${order.id.slice(-6).toUpperCase()})`,
        subtitle: order.restaurantName || 'Delivery',
        address: order.location?.address || 'Customer Location',
        distanceKm: distKm,
        statusLabel: order.driverArrivedAt ? 'Outside' : 'Deliver',
        orderIds: [order.id],
        lat: order.location?.lat,
        lng: order.location?.lng,
        order
      });
    });

    return steps;
  }, [rescuePickupGroups, pickUpPoints, optimizedOrders, currentPos]);

  const currentLat = currentPos?.[0];
  const currentLng = currentPos?.[1];
  const firstOrderLat = orders[0]?.location?.lat;
  const firstOrderLng = orders[0]?.location?.lng;
  const hasRealMapCenter = Boolean(
    (typeof currentLat === 'number' && !isNaN(currentLat) && typeof currentLng === 'number' && !isNaN(currentLng)) ||
    (typeof firstOrderLat === 'number' && !isNaN(firstOrderLat) && typeof firstOrderLng === 'number' && !isNaN(firstOrderLng))
  );

  const mapCenter: [number, number] = useMemo(() => {
    if (typeof currentLat === 'number' && !isNaN(currentLat) && typeof currentLng === 'number' && !isNaN(currentLng)) {
      return [currentLat, currentLng];
    }
    if (typeof firstOrderLat === 'number' && !isNaN(firstOrderLat) && typeof firstOrderLng === 'number' && !isNaN(firstOrderLng)) {
      return [firstOrderLat, firstOrderLng];
    }
    return [-25.7479, 28.2293]; // Default to Pretoria/Gauteng region
  }, [currentLat, currentLng, firstOrderLat, firstOrderLng]);

  const buildAndShowOsmGuide = async (
    requestedMode: 'auto' | 'pickup' | 'delivery' | 'combined' = 'auto',
    specificPickup?: { id: string; name: string; address?: string; lat: number; lng: number },
    options?: {
      isAutoReroute?: boolean;
      optimisticOrders?: Order[];
      openFullScreen?: boolean;
      openDrawer?: boolean;
    }
  ) => {
    setOsmGuideError(null);
    setIsLoadingOsrmRoute(true);

    if (options?.openFullScreen) {
      setViewMode('map');
      setIsFullScreenMap(true);
    }

    // Unlock browser speechSynthesis synchronously on click gesture for iOS/Android Safari
    if (voiceNavEnabledRef.current && typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
        const primer = new SpeechSynthesisUtterance(' ');
        primer.volume = 0;
        window.speechSynthesis.speak(primer);
      } catch {}
    }

    try {
      const optimistic = options?.optimisticOrders || [];
      const optimisticIds = new Set(optimistic.map((o) => o.id));

      // Merge live pickUpPoints with any newly accepted optimisticOrders before Firestore snapshot arrives
      const mergedPickupPoints = [...pickUpPoints];
      if (optimistic.length > 0) {
        const unpickedOptimistic = optimistic.filter((o) => o.status !== 'out_for_delivery');
        for (const ord of unpickedOptimistic) {
          if (!ord.restaurantId) continue;
          const existingIdx = mergedPickupPoints.findIndex((p) => p.id === ord.restaurantId);
          if (existingIdx >= 0) {
            const existingOrdersAtRest = mergedPickupPoints[existingIdx].orders;
            if (!existingOrdersAtRest.some((ex) => ex.id === ord.id)) {
              mergedPickupPoints[existingIdx] = {
                ...mergedPickupPoints[existingIdx],
                orderCount: mergedPickupPoints[existingIdx].orderCount + 1,
                readyCount:
                  mergedPickupPoints[existingIdx].readyCount + (ord.status === 'ready_for_collection' ? 1 : 0),
                orders: [...existingOrdersAtRest, ord]
              };
            }
          } else {
            const rest = restaurants.find((r) => r.id === ord.restaurantId);
            const rProf = restaurantProfiles.find((p) => p.restaurantId === ord.restaurantId);
            const lat = rProf?.location?.lat ?? ord.pickupLocation?.lat ?? rest?.lat;
            const lng = rProf?.location?.lng ?? ord.pickupLocation?.lng ?? rest?.lng;
            mergedPickupPoints.push({
              id: ord.restaurantId,
              name: rest?.name || ord.restaurantName || 'Restaurant',
              address: rProf?.location?.address || ord.pickupLocation?.address || rest?.address || 'Restaurant pickup',
              lat,
              lng,
              orderCount: 1,
              readyCount: ord.status === 'ready_for_collection' ? 1 : 0,
              orders: [ord]
            });
          }
        }
      }

      // Include both already-picked-up deliveries AND uncollected run deliveries when building full 1..N trip
      const pendingPickupOrders = mergedPickupPoints.flatMap((p) => p.orders);
      const combinedDeliveryCandidatesMap = new Map<string, Order>();
      [...optimizedOrders, ...pendingPickupOrders, ...optimistic].forEach((o) => {
        if (o && o.id && o.location && typeof o.location.lat === 'number' && !isNaN(o.location.lat) && typeof o.location.lng === 'number' && !isNaN(o.location.lng)) {
          if (!combinedDeliveryCandidatesMap.has(o.id) || optimisticIds.has(o.id)) {
            combinedDeliveryCandidatesMap.set(o.id, o);
          }
        }
      });

      const activeDeliverySet = new Set(optimizedOrders.map((o) => o.id));
      const allRunDeliveries = Array.from(combinedDeliveryCandidatesMap.values());
      const alreadyPickedDeliveries = allRunDeliveries.filter(
        (o) => activeDeliverySet.has(o.id) || o.status === 'out_for_delivery'
      );

      // Gather valid pickup stops (including rescue pickups when active)
      const rawPickupStops: Array<OsmGuideStop & { pickupKey?: string }> = specificPickup
        ? [{
            id: specificPickup.id,
            kind: 'pickup',
            label: `Pickup: ${specificPickup.name}`,
            sublabel: specificPickup.address || 'Restaurant pickup point',
            lat: specificPickup.lat,
            lng: specificPickup.lng,
            pickupKey: specificPickup.id
          }]
        : [
            ...rescuePickupGroups
              .filter((g) => g.pickupLocation && typeof g.pickupLocation.lat === 'number' && !isNaN(g.pickupLocation.lat) && typeof g.pickupLocation.lng === 'number' && !isNaN(g.pickupLocation.lng))
              .map((g) => ({
                id: g.groupKey,
                kind: 'pickup' as const,
                label: `Rescue: ${g.fromDriverName}`,
                sublabel: `${g.orders.length} order${g.orders.length > 1 ? 's' : ''} · ${g.pickupLocation!.address}`,
                lat: g.pickupLocation!.lat,
                lng: g.pickupLocation!.lng,
                pickupKey: `rescue-${g.groupKey}`
              })),
            ...mergedPickupPoints
              .filter((p) => typeof p.lat === 'number' && !isNaN(p.lat) && typeof p.lng === 'number' && !isNaN(p.lng))
              .map((p) => ({
                id: p.id,
                kind: 'pickup' as const,
                label: `Pickup: ${p.name}`,
                sublabel: `${p.orderCount} order${p.orderCount > 1 ? 's' : ''} · ${p.address}`,
                lat: p.lat!,
                lng: p.lng!,
                pickupKey: p.id
              }))
          ];

      let mode: 'pickup' | 'delivery' | 'combined' = 'delivery';
      if (requestedMode === 'pickup') mode = 'pickup';
      else if (requestedMode === 'delivery') mode = 'delivery';
      else if (requestedMode === 'combined') mode = 'combined';
      else {
        if (rawPickupStops.length > 0 && allRunDeliveries.length > 0) mode = 'combined';
        else if (rawPickupStops.length > 0) mode = 'pickup';
        else mode = 'delivery';
      }

      const targetDeliveries =
        mode === 'pickup'
          ? []
          : mode === 'delivery'
            ? (alreadyPickedDeliveries.length > 0 ? alreadyPickedDeliveries : allRunDeliveries)
            : allRunDeliveries;

      // Resolve driver start position (use currentPos if live, otherwise quick device fix, else fallback)
      let startPos: [number, number] | null = currentPos && !isNaN(currentPos[0]) && !isNaN(currentPos[1]) ? currentPos : null;
      if (!startPos) {
        try {
          const loc = await getCurrentDeviceLocation({ enableHighAccuracy: true, timeoutMs: 3500 });
          if (loc && loc.source !== 'default' && loc.lat !== 0 && loc.lng !== 0) {
            startPos = [loc.lat, loc.lng];
            setCurrentPos(startPos);
          }
        } catch {}
      }

      const startCoords = startPos
        ? { lat: startPos[0], lng: startPos[1] }
        : hasRealMapCenter
          ? { lat: mapCenter[0], lng: mapCenter[1] }
          : rawPickupStops[0]
            ? { lat: rawPickupStops[0].lat, lng: rawPickupStops[0].lng }
            : targetDeliveries[0]
              ? { lat: targetDeliveries[0].location.lat, lng: targetDeliveries[0].location.lng }
              : { lat: -25.7479, lng: 28.2293 };

      let stops: OsmGuideStop[] = [];
      if (specificPickup) {
        stops = rawPickupStops;
      } else {
        const pickupStopCandidates: StopSequenceCandidate[] =
          mode === 'delivery'
            ? []
            : rawPickupStops.map((p) => ({
                id: p.id,
                kind: 'pickup',
                lat: p.lat,
                lng: p.lng,
                pickupKey: p.pickupKey || p.id
              }));

        const uncollectedPickupKeys = new Set(pickupStopCandidates.map((p) => p.pickupKey || p.id));
        const dropoffStopCandidates: StopSequenceCandidate[] = targetDeliveries.map((o) => ({
          id: o.id,
          kind: 'dropoff',
          lat: o.location.lat,
          lng: o.location.lng,
          pickupKey:
            o.handoffType === 'mechanical_breakdown' && o.handoffStatus === 'rescue_en_route'
              ? `rescue-${o.handoffGroupId || o.id}`
              : o.restaurantId && uncollectedPickupKeys.has(o.restaurantId)
                ? o.restaurantId
                : undefined,
          batchId: o.batchId || null,
          batchStopOrder: typeof o.batchStopOrder === 'number' ? o.batchStopOrder : null
        }));

        const osrmSeq = await optimizeStopsByOsrmDuration(startCoords, pickupStopCandidates, dropoffStopCandidates);

        const deliveryOrderIdsInSeq = osrmSeq.orderedStops
          .filter((s) => s.kind === 'dropoff')
          .map((s) => s.id);
        if (deliveryOrderIdsInSeq.length > 0) {
          setOsrmOrderedStopIds(deliveryOrderIdsInSeq);
        }

        const pickupMap = new Map(rawPickupStops.map((p) => [p.id, p]));
        const orderMap = new Map(targetDeliveries.map((o) => [o.id, o]));
        let dropCounter = 0;

        stops = osrmSeq.orderedStops
          .map((cand): OsmGuideStop | null => {
            if (cand.kind === 'pickup') {
              const p = pickupMap.get(cand.id);
              return p
                ? { id: p.id, kind: 'pickup', label: p.label, sublabel: p.sublabel, lat: p.lat, lng: p.lng }
                : null;
            }
            const o = orderMap.get(cand.id);
            if (!o) return null;
            dropCounter += 1;
            return {
              id: o.id,
              kind: 'delivery',
              label: `Drop-off #${dropCounter}: ${o.customerName}`,
              sublabel: o.location.address || o.location.postalCode || 'Customer destination',
              lat: o.location.lat,
              lng: o.location.lng
            };
          })
          .filter((s): s is OsmGuideStop => s !== null);
      }

      if (stops.length === 0) {
        setOsmGuideError('No pickup or delivery coordinates found for an active order yet.');
        setViewMode('map');
        return;
      }

      const originPoint: [number, number] = startPos || (hasRealMapCenter ? mapCenter : [stops[0].lat, stops[0].lng]);
      const waypoints: [number, number][] = startPos
        ? [originPoint, ...stops.map(s => [s.lat, s.lng] as [number, number])]
        : stops.length >= 2
          ? stops.map(s => [s.lat, s.lng] as [number, number])
          : [originPoint, [stops[0].lat, stops[0].lng]];

      // Deduplicate consecutive identical points so OSRM doesn't return 0-distance degenerate legs when start == stop
      const dedupedWaypoints = waypoints.filter((pt, idx) => {
        if (idx === 0) return true;
        const prev = waypoints[idx - 1];
        return Math.abs(pt[0] - prev[0]) > 0.00005 || Math.abs(pt[1] - prev[1]) > 0.00005;
      });

      const coordString = dedupedWaypoints.map(pt => `${pt[1]},${pt[0]}`).join(';');

      let routeData: any = null;
      if (dedupedWaypoints.length >= 2) {
        const osrmUrls = [
          `https://router.project-osrm.org/route/v1/driving/${coordString}?overview=full&geometries=geojson&steps=true`,
          `https://routing.openstreetmap.de/routed-car/route/v1/driving/${coordString}?overview=full&geometries=geojson&steps=true`
        ];
        for (const url of osrmUrls) {
          try {
            const resp = await fetch(url, { signal: AbortSignal.timeout(4000) });
            if (!resp.ok) continue;
            const json = await resp.json();
            if (json?.routes?.[0]?.geometry?.coordinates?.length) {
              routeData = json.routes[0];
              break;
            }
          } catch {}
        }
      }

      let coordinates: [number, number][] = [];
      let distanceKm = 0;
      let durationMins = 0;
      let steps: OsmGuideStep[] = [];
      let isStraightLineFallback = false;

      if (routeData) {
        coordinates = routeData.geometry.coordinates.map((pt: [number, number]) => [pt[1], pt[0]]);
        distanceKm = +(routeData.distance / 1000).toFixed(2);
        durationMins = Math.max(1, Math.round(routeData.duration / 60));

        const legs = Array.isArray(routeData.legs) ? routeData.legs : [];
        let stepCounter = 0;
        legs.forEach((leg: any, legIdx: number) => {
          const destStop = stops[startPos ? legIdx : Math.min(legIdx + 1, stops.length - 1)] || stops[stops.length - 1];
          const rawSteps = Array.isArray(leg.steps) ? leg.steps : [];
          rawSteps.forEach((s: any) => {
            const loc = Array.isArray(s?.maneuver?.location)
              ? ([s.maneuver.location[1], s.maneuver.location[0]] as [number, number])
              : [destStop.lat, destStop.lng] as [number, number];
            steps.push({
              index: stepCounter++,
              instruction: formatOsrmManeuver(s, destStop?.label),
              streetName: s?.name || '',
              distanceMeters: s?.distance || 0,
              durationSeconds: s?.duration || 0,
              maneuverType: s?.maneuver?.type || 'continue',
              maneuverModifier: s?.maneuver?.modifier,
              location: loc
            });
          });
        });
      } else {
        // Resilient straight-line OSM guide fallback if OSRM server is temporarily unreachable
        isStraightLineFallback = true;
        coordinates = dedupedWaypoints.length >= 2 ? dedupedWaypoints : [[stops[0].lat, stops[0].lng]];
        let totalMeters = 0;
        const fallbackSteps: OsmGuideStep[] = [];
        stops.forEach((s, idx) => {
          const prev = idx === 0 ? originPoint : [stops[idx - 1].lat, stops[idx - 1].lng];
          const segDistKm =
            L.latLng(prev[0], prev[1]).distanceTo(L.latLng(s.lat, s.lng)) / 1000;
          const segMeters = Math.round(segDistKm * 1000);
          totalMeters += segMeters;
          fallbackSteps.push({
            index: idx,
            instruction: `Head toward ${s.label}`,
            streetName: s.sublabel,
            distanceMeters: segMeters,
            durationSeconds: Math.round((segDistKm / 35) * 3600),
            maneuverType: idx === stops.length - 1 ? 'arrive' : 'continue',
            location: [s.lat, s.lng]
          });
        });
        distanceKm = +(totalMeters / 1000).toFixed(2);
        durationMins = Math.max(1, Math.round((distanceKm / 35) * 60));
        steps = fallbackSteps;
      }

      const pickupStopCount = stops.filter((s) => s.kind === 'pickup').length;
      const dropStopCount = stops.filter((s) => s.kind === 'delivery').length;

      const title = specificPickup
        ? `Pickup: ${specificPickup.name}`
        : mode === 'pickup'
          ? `OSM Pickup Guide (${stops.length} stop${stops.length > 1 ? 's' : ''})`
          : mode === 'combined'
            ? `OSM Full Trip (${pickupStopCount} Pickup → ${dropStopCount} Drop-off${dropStopCount > 1 ? 's' : ''})`
            : `OSM Delivery Guide (${stops.length} stop${stops.length > 1 ? 's' : ''})`;

      setActiveOsmGuide({
        mode,
        title,
        coordinates,
        distanceKm,
        durationMins,
        stops,
        steps,
        targetRestaurantId: specificPickup?.id || (stops[0]?.kind === 'pickup' ? stops[0].id : undefined),
        isStraightLineFallback
      });
      setActiveGuideStepIdx(0);
      setIsOsmGuideStepsOpen(true);
      if (options?.openDrawer) {
        setIsOsmDirectionsDrawerOpen(true);
      }
      setViewMode('map');
      spokenPreAlertStepRef.current = -1;
      spokenTurnStepRef.current = 0;

      if (voiceNavEnabledRef.current && steps.length > 0) {
        const firstStopLabel = stops[0]?.label || 'your next stop';
        const firstInstruction = steps[0]?.instruction || '';
        const nextInstruction = steps[1]?.instruction
          ? ` In ${formatSpokenDistance(steps[0].distanceMeters)}, ${steps[1].instruction}.`
          : '';
        const speechSummary = options?.isAutoReroute
          ? `Route updated. ${stops.length} stop${stops.length > 1 ? 's' : ''} remaining, ${distanceKm} kilometers, about ${durationMins} minutes. Next stop: ${firstStopLabel}. ${firstInstruction}.`
          : `Starting navigation to ${firstStopLabel}. ${distanceKm} kilometers, about ${durationMins} minutes. ${firstInstruction}.${nextInstruction}`;
        speakNavigationInstruction(speechSummary, true);
      }

      const allFocusPts: [number, number][] = [
        ...coordinates,
        ...stops.map(s => [s.lat, s.lng] as [number, number])
      ];
      setRouteFocusState(prev => ({ version: prev.version + 1, points: allFocusPts }));
    } catch (err) {
      console.error('In-app OSM guide error:', err);
      setOsmGuideError('Unable to build OSM route right now. Please check connection and try again.');
    } finally {
      setIsLoadingOsrmRoute(false);
    }
  };

  // Auto-reroute active trip & speak updated summary whenever stops change mid-trip (new add-on, pickup collected, delivery done)
  useEffect(() => {
    const activeRouteSig = [
      ...rescuePickupGroups.map((g) => `r:${g.groupKey}:${g.orders.length}`),
      ...pickUpPoints.map((p) => `p:${p.id}:${p.orderCount}`),
      ...activeDeliveries.map((o) => `d:${o.id}`)
    ]
      .sort()
      .join('|');

    const prevSig = prevActiveRouteSigRef.current;
    prevActiveRouteSigRef.current = activeRouteSig;

    if (!activeRouteSig) {
      setOsrmOrderedStopIds(null);
      if (prevSig && activeOsmGuide) {
        setActiveOsmGuide(null);
        setIsOsmDirectionsDrawerOpen(false);
      }
      return;
    }

    if (prevSig && prevSig !== activeRouteSig) {
      if (skipNextAutoRerouteRef.current) {
        skipNextAutoRerouteRef.current = false;
        return;
      }
      if (activeOsmGuide || isFullScreenMap) {
        void buildAndShowOsmGuide('auto', undefined, { isAutoReroute: true });
      }
    }
  }, [rescuePickupGroups, pickUpPoints, activeDeliveries, activeOsmGuide, isFullScreenMap]);

  // Red OSRM Detour Preview whenever an add-on order request arrives during an active run
  useEffect(() => {
    if (!activeOffer || driverActiveRunCount === 0) {
      setRedDetourPreview(null);
      return;
    }

    const isRescueOffer =
      activeOffer.status === 'out_for_delivery' &&
      activeOffer.handoffType === 'mechanical_breakdown' &&
      activeOffer.handoffStatus === 'searching';
    if (isRescueOffer) {
      setRedDetourPreview(null);
      return;
    }

    let cancelled = false;
    const computeRedDetour = async () => {
      try {
        const groupField = activeOffer.stackRunId ? 'stackRunId' : (activeOffer.batchId ? 'batchId' : null);
        const groupValue = activeOffer.stackRunId || activeOffer.batchId || null;
        let incomingList: Order[] = [];
        if (groupField && groupValue) {
          incomingList = orders.filter(
            (o) => (o as any)[groupField] === groupValue && o.status !== 'cancelled' && o.status !== 'delivered' && !o.driverId
          );
        }
        if (!incomingList.some((o) => o.id === activeOffer.id)) {
          incomingList.unshift(activeOffer);
        }
        const maxForVeh = getMaxOrdersForVehicle(activeDriverVehicleType || 'motorcycle');
        const slots = Math.max(1, maxForVeh - driverActiveRunCount);
        const cappedIncoming = incomingList.slice(0, slots);

        const originCoord = currentPos
          ? { lat: currentPos[0], lng: currentPos[1] }
          : { lat: mapCenter[0], lng: mapCenter[1] };

        // Baseline active stops
        const basePickups: StopSequenceCandidate[] = pickUpPoints
          .filter((p) => typeof p.lat === 'number' && !isNaN(p.lat) && typeof p.lng === 'number' && !isNaN(p.lng))
          .map((p) => ({
            id: p.id,
            kind: 'pickup',
            lat: p.lat!,
            lng: p.lng!,
            pickupKey: p.id
          }));

        const allExistingOrders = [...optimizedOrders, ...pickUpPoints.flatMap((p) => p.orders)];
        const existingDropsMap = new Map<string, Order>();
        allExistingOrders.forEach((o) => {
          if (o?.id && o.location && typeof o.location.lat === 'number' && !isNaN(o.location.lat)) {
            existingDropsMap.set(o.id, o);
          }
        });
        const basePickupKeys = new Set(basePickups.map((p) => p.pickupKey || p.id));
        const baseDrops: StopSequenceCandidate[] = Array.from(existingDropsMap.values()).map((o) => ({
          id: o.id,
          kind: 'dropoff',
          lat: o.location.lat,
          lng: o.location.lng,
          pickupKey: o.restaurantId && basePickupKeys.has(o.restaurantId) ? o.restaurantId : undefined,
          batchId: o.batchId || null,
          batchStopOrder: typeof o.batchStopOrder === 'number' ? o.batchStopOrder : null
        }));

        // Proposed combined stops (existing + incoming pickup(s) + incoming drop-off(s))
        const combinedPickups = [...basePickups];
        const targetStopPoints: Array<{ lat: number; lng: number; label: string }> = [];
        for (const inc of cappedIncoming) {
          if (inc.restaurantId && !combinedPickups.some((p) => p.id === inc.restaurantId)) {
            const rest = restaurants.find((r) => r.id === inc.restaurantId);
            const rProf = restaurantProfiles.find((p) => p.restaurantId === inc.restaurantId);
            const pLat = rProf?.location?.lat ?? inc.pickupLocation?.lat ?? rest?.lat;
            const pLng = rProf?.location?.lng ?? inc.pickupLocation?.lng ?? rest?.lng;
            if (typeof pLat === 'number' && !isNaN(pLat) && typeof pLng === 'number' && !isNaN(pLng)) {
              combinedPickups.push({
                id: inc.restaurantId,
                kind: 'pickup',
                lat: pLat,
                lng: pLng,
                pickupKey: inc.restaurantId
              });
              targetStopPoints.push({ lat: pLat, lng: pLng, label: `New Pickup: ${inc.restaurantName}` });
            }
          }
        }

        const combinedPickupKeys = new Set(combinedPickups.map((p) => p.pickupKey || p.id));
        const combinedDrops = [...baseDrops];
        for (const inc of cappedIncoming) {
          if (inc.location && typeof inc.location.lat === 'number' && !isNaN(inc.location.lat) && typeof inc.location.lng === 'number' && !isNaN(inc.location.lng)) {
            if (!combinedDrops.some((d) => d.id === inc.id)) {
              combinedDrops.push({
                id: inc.id,
                kind: 'dropoff',
                lat: inc.location.lat,
                lng: inc.location.lng,
                pickupKey: inc.restaurantId && combinedPickupKeys.has(inc.restaurantId) ? inc.restaurantId : undefined,
                batchId: inc.batchId || null,
                batchStopOrder: typeof inc.batchStopOrder === 'number' ? inc.batchStopOrder : null
              });
              targetStopPoints.push({ lat: inc.location.lat, lng: inc.location.lng, label: `New Drop: ${inc.customerName}` });
            }
          }
        }

        const [baseSeq, propSeq] = await Promise.all([
          optimizeStopsByOsrmDuration(originCoord, basePickups, baseDrops),
          optimizeStopsByOsrmDuration(originCoord, combinedPickups, combinedDrops)
        ]);

        const dedupPts = (pts: Array<{ lat: number; lng: number }>) =>
          pts.filter((pt, idx) => idx === 0 || Math.abs(pt.lat - pts[idx - 1].lat) > 0.00005 || Math.abs(pt.lng - pts[idx - 1].lng) > 0.00005);

        const basePts = dedupPts(baseSeq.orderedPoints);
        const propPts = dedupPts(propSeq.orderedPoints);
        if (propPts.length < 2) {
          if (!cancelled) setRedDetourPreview(null);
          return;
        }

        const fetchRoute = async (pts: Array<{ lat: number; lng: number }>, fullGeo: boolean) => {
          if (pts.length < 2) return { distanceMeters: 0, durationSec: 0, coords: [] as [number, number][] };
          const coordStr = pts.map((p) => `${p.lng},${p.lat}`).join(';');
          const urls = [
            `https://router.project-osrm.org/route/v1/driving/${coordStr}?overview=${fullGeo ? 'full&geometries=geojson' : 'false'}`,
            `https://routing.openstreetmap.de/routed-car/route/v1/driving/${coordStr}?overview=${fullGeo ? 'full&geometries=geojson' : 'false'}`
          ];
          for (const u of urls) {
            try {
              const r = await fetch(u, { signal: AbortSignal.timeout(3500) });
              if (!r.ok) continue;
              const j = await r.json();
              const rt = j?.routes?.[0];
              if (rt && typeof rt.distance === 'number') {
                return {
                  distanceMeters: rt.distance,
                  durationSec: typeof rt.duration === 'number' ? rt.duration : (rt.distance / 1000 / 30) * 3600,
                  coords: Array.isArray(rt.geometry?.coordinates)
                    ? rt.geometry.coordinates.map((c: [number, number]) => [c[1], c[0]] as [number, number])
                    : pts.map((p) => [p.lat, p.lng] as [number, number])
                };
              }
            } catch {}
          }
          // Fallback Haversine
          let havKm = 0;
          for (let i = 0; i < pts.length - 1; i++) havKm += getHaversineDistance(pts[i], pts[i + 1]);
          const estKm = havKm * 1.3;
          return {
            distanceMeters: estKm * 1000,
            durationSec: (estKm / 30) * 3600,
            coords: pts.map((p) => [p.lat, p.lng] as [number, number])
          };
        };

        const [baseRt, propRt] = await Promise.all([
          fetchRoute(basePts, false),
          fetchRoute(propPts, true)
        ]);

        if (cancelled) return;
        const extraKm = Math.max(0, +((propRt.distanceMeters - baseRt.distanceMeters) / 1000).toFixed(2));
        const extraMinutes = Math.max(0, Math.round((propRt.durationSec - baseRt.durationSec) / 60));

        setRedDetourPreview({
          offerId: activeOffer.id,
          coordinates: propRt.coords,
          extraKm,
          extraMinutes,
          targetStopPoints
        });
      } catch {
        if (!cancelled) setRedDetourPreview(null);
      }
    };

    void computeRedDetour();
    return () => {
      cancelled = true;
    };
  }, [activeOffer, driverActiveRunCount, orders, pickUpPoints, optimizedOrders, currentPos, mapCenter, restaurants, restaurantProfiles, activeDriverVehicleType]);

  // Continuous 1..N stop numbering shared across Pickups, Rescue, Deliveries, Timeline & Map Pins
  const stopNumberMap = useMemo(() => {
    const map = new Map<string, number>();
    if (activeOsmGuide?.stops && activeOsmGuide.stops.length > 0) {
      activeOsmGuide.stops.forEach((s, idx) => {
        const prefix = s.kind === 'pickup' ? 'pickup:' : 'drop:';
        map.set(`${prefix}${s.id}`, idx + 1);
      });
    } else {
      routeTimeline.forEach((step) => {
        if (step.kind === 'pickup') {
          const restId = step.id.replace(/^pickup-/, '');
          map.set(`pickup:${restId}`, step.stepNum);
        } else if (step.kind === 'rescue') {
          const grpKey = step.id.replace(/^rescue-/, '');
          map.set(`rescue:${grpKey}`, step.stepNum);
        } else if (step.order) {
          map.set(`drop:${step.order.id}`, step.stepNum);
        }
      });
    }
    return map;
  }, [activeOsmGuide, routeTimeline]);

  // Live GPS Turn-by-Turn Voice Guidance Loop (auto-advances turns and calls out maneuvers)
  useEffect(() => {
    if (!activeOsmGuide || !currentPos || activeOsmGuide.steps.length === 0) return;

    const steps = activeOsmGuide.steps;
    const idx = Math.min(activeGuideStepIdx, steps.length - 1);
    const currStep = steps[idx];
    if (!currStep) return;

    const driverLatLng = L.latLng(currentPos[0], currentPos[1]);

    // Move off the initial "depart" step once the driver starts moving or nears step 1
    if (idx === 0 && currStep.maneuverType === 'depart' && steps.length > 1) {
      const distFromOrigin = driverLatLng.distanceTo(L.latLng(currStep.location[0], currStep.location[1]));
      const distToTurn1 = driverLatLng.distanceTo(L.latLng(steps[1].location[0], steps[1].location[1]));
      if (distFromOrigin > 30 || distToTurn1 <= 260) {
        setActiveGuideStepIdx(1);
        if (voiceNavEnabledRef.current && spokenPreAlertStepRef.current !== 1 && distToTurn1 > 55) {
          spokenPreAlertStepRef.current = 1;
          speakNavigationInstruction(
            `In ${formatSpokenDistance(distToTurn1)}, ${steps[1].instruction}`,
            true
          );
        }
      }
      return;
    }

    const distToStep = driverLatLng.distanceTo(L.latLng(currStep.location[0], currStep.location[1]));

    // Pre-alert voice callout ~250m before upcoming turn
    if (
      distToStep <= 250 &&
      distToStep > 60 &&
      spokenPreAlertStepRef.current !== idx &&
      currStep.maneuverType !== 'depart'
    ) {
      spokenPreAlertStepRef.current = idx;
      if (voiceNavEnabledRef.current) {
        speakNavigationInstruction(
          `In ${formatSpokenDistance(distToStep)}, ${currStep.instruction}`,
          true
        );
      }
    }

    // Immediate maneuver callout within ~55m of turn or arrival
    if (distToStep <= 55 && spokenTurnStepRef.current !== idx) {
      spokenTurnStepRef.current = idx;
      if (voiceNavEnabledRef.current) {
        const prompt = currStep.maneuverType === 'arrive'
          ? currStep.instruction
          : `${currStep.instruction} now`;
        speakNavigationInstruction(prompt, true);
      }
    }

    // Completed maneuver (<28m): advance to next step and announce distance to next turn
    if (distToStep <= 28 && idx < steps.length - 1) {
      const nextIdx = idx + 1;
      const nextStep = steps[nextIdx];
      setActiveGuideStepIdx(nextIdx);
      if (voiceNavEnabledRef.current && nextStep) {
        const distToNext = driverLatLng.distanceTo(L.latLng(nextStep.location[0], nextStep.location[1]));
        if (distToNext > 70 && spokenPreAlertStepRef.current !== nextIdx) {
          spokenPreAlertStepRef.current = nextIdx;
          speakNavigationInstruction(
            `In ${formatSpokenDistance(distToNext)}, ${nextStep.instruction}`,
            true
          );
        }
      }
    }
  }, [currentPos, activeOsmGuide, activeGuideStepIdx, voiceNavEnabled]);

  const handleOpenDirections = () => {
    void buildAndShowOsmGuide('auto', undefined, { openDrawer: false });
  };

  const handleOpenInAppOsmDirections = () => {
    if (activeOsmGuide) {
      setIsOsmDirectionsDrawerOpen(prev => !prev);
      return;
    }
    void buildAndShowOsmGuide('auto', undefined, { openDrawer: true });
  };

  const handleOpenGoogleMaps = () => {
    const hasDeliveries = optimizedOrders.length > 0;
    const hasPickups = pickUpPoints.some(p => p.lat && p.lng);
    if (!hasDeliveries && !hasPickups) return;

    const origin = currentPos ? `${currentPos[0]},${currentPos[1]}` : '';
    const targets = hasDeliveries
      ? optimizedOrders.map(o => ({ lat: o.location.lat, lng: o.location.lng }))
      : pickUpPoints.filter(p => p.lat && p.lng).map(p => ({ lat: p.lat!, lng: p.lng! }));

    const lastTarget = targets[targets.length - 1];
    const waypoints = targets.slice(0, -1).map(t => `${t.lat},${t.lng}`).join('|');

    const url = `https://www.google.com/maps/dir/?api=1&origin=${origin}&destination=${lastTarget.lat},${lastTarget.lng}${waypoints ? `&waypoints=${waypoints}` : ''}&travelmode=driving`;
    window.open(url, '_blank');
  };

  const handleOpenSingleDestination = (lat: number, lng: number) => {
    const url = `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}&travelmode=driving`;
    window.open(url, '_blank');
  };

  const handleFetchAndShowOsrmRoute = useCallback((restLat: number, restLng: number, restName: string, restId: string) => {
    void buildAndShowOsmGuide('pickup', { id: restId, name: restName, lat: restLat, lng: restLng });
  }, [currentPos, pickUpPoints, optimizedOrders, mapCenter, hasRealMapCenter]);

  const handleStoreMarkerNavigateOsrm = useCallback((rest: Restaurant) => {
    if (rest.lat && rest.lng) {
      void buildAndShowOsmGuide('pickup', {
        id: rest.id,
        name: rest.name,
        address: rest.address,
        lat: rest.lat,
        lng: rest.lng
      });
    }
  }, [currentPos, pickUpPoints, optimizedOrders, mapCenter, hasRealMapCenter]);

  const handleMarkAsPickedUp = async (orderId: string) => {
    try {
      const orderToPickUp = orders.find(o => o.id === orderId);
      const updateData: any = {
        status: 'out_for_delivery'
      };
      if (inHouseSession) {
        updateData.driverId = orderToPickUp?.driverId || inHouseSession.driverId || inHouseSession.driverEmail;
        updateData.driverEmail = orderToPickUp?.driverEmail || inHouseSession.driverEmail;
        updateData.driverName = orderToPickUp?.driverName || inHouseSession.driverName;
        updateData.driverVehicleType = orderToPickUp?.driverVehicleType || activeDriverVehicleType;
        updateData.driverType = 'in_house';
      }

      if (orderToPickUp && orderToPickUp.splitFromThreeOrderBatchDueToNoCar === true && !orderToPickUp.batchId) {
        // Calculate the 3% discount return debt to the restaurant's ledger (no flat R5 clawback penalty)
        const subtotal = orderToPickUp.items.reduce((s, item) => s + (item.price * item.quantity), 0);
        const threePercentDebt = (subtotal * 3) / 100;
        const penaltyAmount = threePercentDebt;

        try {
          const restDoc = await getDoc(doc(db, 'restaurants', orderToPickUp.restaurantId));
          if (restDoc.exists()) {
            const restData = restDoc.data();
            const currentPenaltyDebt = restData.penaltyDebt ?? 0;
            const newPenaltyDebt = currentPenaltyDebt + penaltyAmount;
            
            await updateDoc(doc(db, 'restaurants', orderToPickUp.restaurantId), {
              penaltyDebt: newPenaltyDebt
            });
          }
        } catch (err) {
          console.error('Error updating restaurant penaltyDebt on pickup:', err);
        }

        updateData.splitFromThreeOrderBatchDueToNoCar = false;
      }

      await updateDoc(doc(db, 'orders', orderId), updateData);
    } catch (error) {
      console.error('Error marking as picked up:', error);
    }
  };

  const inspectingPackageOrder = useMemo(
    () => (inspectingPackageOrderId ? orders.find(o => o.id === inspectingPackageOrderId) || null : null),
    [inspectingPackageOrderId, orders]
  );

  const handleTogglePackageVerified = async (order: Order) => {
    setPackageVerifyFeedback(null);
    setVerifyingPackageOrderId(order.id);
    const nextVerified = !order.packageVerifiedByDriver;
    const verifierId = user?.uid || inHouseSession?.driverId || inHouseSession?.driverEmail || profile?.uid || 'driver';
    const verifierName =
      inHouseSession?.driverName ||
      (profile?.firstName ? `${profile.firstName} ${profile.lastName || ''}`.trim() : user?.displayName) ||
      'Driver';

    try {
      await updateDoc(doc(db, 'orders', order.id), nextVerified ? {
        packageVerifiedByDriver: true,
        packageVerifiedAt: new Date().toISOString(),
        packageVerifiedByDriverId: verifierId,
        packageVerifiedByDriverName: verifierName
      } : {
        packageVerifiedByDriver: false,
        packageVerifiedAt: deleteField(),
        packageVerifiedByDriverId: deleteField(),
        packageVerifiedByDriverName: deleteField()
      });
    } catch (error) {
      console.error('Error updating driver package verification:', error);
      setPackageVerifyFeedback({
        orderId: order.id,
        type: 'error',
        text: 'Could not save package verification. Please try again.'
      });
    } finally {
      setVerifyingPackageOrderId(null);
    }
  };

  const handleConfirmDelivery = async () => {
    if (!confirmingOrderId) return;

    const orderToConfirm = orders.find(o => o.id === confirmingOrderId);
    const expectedPin = orderToConfirm?.deliveryPin || '1234';

    if (confirmInput.trim() !== expectedPin) {
      appToast("Invalid Delivery PIN! Please ask the customer for the correct 4-digit verification PIN.");
      return;
    }

    try {
      const deliveryUpdate: Record<string, any> = {
        deliveredAt: new Date().toISOString()
      };
      if (inHouseSession) {
        deliveryUpdate.driverId = orderToConfirm?.driverId || inHouseSession.driverId || inHouseSession.driverEmail;
        deliveryUpdate.driverEmail = orderToConfirm?.driverEmail || inHouseSession.driverEmail;
        deliveryUpdate.driverName = orderToConfirm?.driverName || inHouseSession.driverName;
        deliveryUpdate.driverVehicleType = orderToConfirm?.driverVehicleType || activeDriverVehicleType;
        deliveryUpdate.driverType = 'in_house';
      }
      await completeOrderDeliveryWithCodSettlement(db, confirmingOrderId, deliveryUpdate);

      setConfirmingOrderId(null);
      setConfirmInput('');
    } catch (error) {
      console.error('Error confirming delivery:', error);
    }
  };

  const openWhatsApp = (phone: string, name: string) => {
    // Clean phone number and ensure it has the SA country code (27)
    let cleanPhone = phone.replace(/\D/g, '');
    if (cleanPhone.startsWith('0')) {
      cleanPhone = '27' + cleanPhone.substring(1);
    } else if (!cleanPhone.startsWith('27') && cleanPhone.length === 9) {
      cleanPhone = '27' + cleanPhone;
    }
    
    const message = encodeURIComponent(`Hi ${name}, I'm from The Crave. I'm on my way with your order!`);
    window.open(`https://wa.me/${cleanPhone}?text=${message}`, '_blank');
  };

  const callCustomer = (phone: string) => {
    window.location.href = `tel:${phone}`;
  };

  const handleDriverArrived = async (order: Order) => {
    if (arrivedNotifyingIds.includes(order.id)) return;
    setArrivedNotifyingIds(prev => [...prev, order.id]);

    try {
      const driverDisplayName = inHouseSession?.driverName || profile?.fullName || user?.displayName || 'Your Crave Driver';
      const driverContact = inHouseSession?.driverPhone || profile?.phoneNumber || profile?.phone || '';
      const nowIso = new Date().toISOString();

      await updateDoc(doc(db, 'orders', order.id), {
        driverArrivedAt: nowIso,
        driverArrivedNotified: true,
        driverArrivedCount: (order.driverArrivedCount || 0) + 1,
        driverName: driverDisplayName,
        ...(driverContact ? { driverPhone: driverContact } : {})
      });

      // Dispatch high-priority Expo push notification to the customer's lock screen
      dispatchDriverArrivedPush({
        orderId: order.id,
        customerId: order.customerId,
        customerName: order.customerName,
        driverName: driverDisplayName,
        deliveryPin: order.deliveryPin,
        restaurantName: order.restaurantName
      }).catch(err => console.warn('Driver arrival push notice:', err));

      setArrivalSuccessBanner(`Arrival alert sent! Customer ${order.customerName} has been notified on their phone.`);
      setTimeout(() => {
        setArrivalSuccessBanner(null);
      }, 6000);
    } catch (error) {
      console.error('Error notifying arrival:', error);
      appToast('Could not send arrival push notification. Please WhatsApp or call customer directly.');
    } finally {
      setArrivedNotifyingIds(prev => prev.filter(id => id !== order.id));
    }
  };

  const sendArrivalWhatsApp = (phone: string, name: string, orderId: string, deliveryPin?: string) => {
    let cleanPhone = phone.replace(/\D/g, '');
    if (cleanPhone.startsWith('0')) {
      cleanPhone = '27' + cleanPhone.substring(1);
    } else if (!cleanPhone.startsWith('27') && cleanPhone.length === 9) {
      cleanPhone = '27' + cleanPhone;
    }
    
    const pinSnippet = deliveryPin ? `\n\n🔑 *Your 4-Digit Delivery PIN:* ${deliveryPin}` : '';
    const message = encodeURIComponent(`🚗 *Hi ${name}! I'm outside with your Crave order #${orderId.slice(-6).toUpperCase()}!* 🍽️\n\nPlease come outside to meet me.${pinSnippet}`);
    window.open(`https://wa.me/${cleanPhone}?text=${message}`, '_blank');
  };

  const openMechanicalCancelPrompt = (params: {
    title: string;
    subtitle: string;
    orders: Order[];
    allScopeOrders?: Order[];
    isPostPickup: boolean;
  }) => {
    setMechanicalActionFeedback(null);
    setMechanicalIncludeAllVehicleOrders(true);
    setMechanicalGoOffline(true);
    setMechanicalCancelModal(params);
  };

  const handleConfirmMechanicalCancel = async () => {
    if (!mechanicalCancelModal) return;
    const targetOrders =
      mechanicalCancelModal.isPostPickup &&
      mechanicalCancelModal.allScopeOrders &&
      mechanicalCancelModal.allScopeOrders.length > 1 &&
      mechanicalIncludeAllVehicleOrders
        ? mechanicalCancelModal.allScopeOrders
        : mechanicalCancelModal.orders;

    if (targetOrders.length === 0) {
      setMechanicalCancelModal(null);
      return;
    }

    setIsSubmittingMechanicalCancel(true);
    setMechanicalActionFeedback(null);

    try {
      const { headers, extraBody } = await buildDriverAuthHeadersAndPayload();
      let resolvedLat = currentPos?.[0];
      let resolvedLng = currentPos?.[1];
      if (typeof resolvedLat !== 'number' || typeof resolvedLng !== 'number' || isNaN(resolvedLat) || isNaN(resolvedLng)) {
        try {
          const freshLoc = await getCurrentDeviceLocation({ enableHighAccuracy: true, timeoutMs: 4000 });
          if (freshLoc && freshLoc.source !== 'default' && freshLoc.lat !== 0 && freshLoc.lng !== 0) {
            resolvedLat = freshLoc.lat;
            resolvedLng = freshLoc.lng;
          }
        } catch {}
      }

      const res = await fetch('/api/driver/mechanical-cancel', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          driverId: currentDriverKey,
          orderIds: targetOrders.map(o => o.id),
          goOffline: mechanicalGoOffline,
          ...(typeof resolvedLat === 'number' && typeof resolvedLng === 'number' && !isNaN(resolvedLat) && !isNaN(resolvedLng)
            ? {
                lat: resolvedLat,
                lng: resolvedLng,
                address: `Breakdown Spot (${resolvedLat.toFixed(5)}, ${resolvedLng.toFixed(5)})`
              }
            : {}),
          ...extraBody
        })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data?.error || 'Could not cancel orders for mechanical breakdown.');
      }

      if (mechanicalGoOffline) {
        setIsOnline(false);
        setTrackingActive(false);
        setCurrentPos(null);
        try {
          localStorage.setItem('driver_is_online', 'false');
          localStorage.setItem('driver_tracking_active', 'false');
        } catch {}
        window.__driverSessionState = { isOnline: false, trackingActive: false };
        window.dispatchEvent(new Event('driver_online_changed'));
      }

      const hasPost = Array.isArray(data.postPickupHandoffIds) && data.postPickupHandoffIds.length > 0;
      const hasPre = Array.isArray(data.prePickupCancelledIds) && data.prePickupCancelledIds.length > 0;

      if (hasPost) {
        setMechanicalActionFeedback({
          type: 'success',
          text: data.nextDriverName
            ? `Rescue pickup assigned to ${data.nextDriverName}. Track their live ETA above.`
            : 'Searching for a nearby driver to pick up your order(s). Admins have been alerted.'
        });
      } else if (hasPre) {
        setMechanicalActionFeedback({
          type: 'success',
          text: `Pickup order(s) cancelled and re-queued for another driver${mechanicalGoOffline ? '. You are now offline.' : '.'}`
        });
      }
      setMechanicalCancelModal(null);
    } catch (err: any) {
      setMechanicalActionFeedback({
        type: 'error',
        text: err?.message || 'Failed to submit breakdown cancellation.'
      });
    } finally {
      setIsSubmittingMechanicalCancel(false);
    }
  };

  const handleConfirmRescuePickup = async (group: { groupKey: string; orders: Order[] }) => {
    if (!group || group.orders.length === 0) return;
    setConfirmingRescueGroupKey(group.groupKey);
    setMechanicalActionFeedback(null);
    try {
      const { headers, extraBody } = await buildDriverAuthHeadersAndPayload();
      const res = await fetch('/api/driver/rescue-pickup', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          rescueDriverId: currentDriverKey,
          orderIds: group.orders.map(o => o.id),
          ...extraBody
        })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data?.error || 'Could not confirm rescue pickup.');
      }
      setMechanicalActionFeedback({
        type: 'success',
        text: `Rescue pickup confirmed! ${group.orders.length} order${group.orders.length > 1 ? 's are' : ' is'} now in your Active Deliveries and delivery fees transferred to your account.`
      });
      setTimeout(() => setMechanicalActionFeedback(null), 8000);
    } catch (err: any) {
      setMechanicalActionFeedback({
        type: 'error',
        text: err?.message || 'Failed to confirm rescue pickup.'
      });
    } finally {
      setConfirmingRescueGroupKey(null);
    }
  };

  if (loading) return <div className="flex justify-center items-center h-screen bg-[#0a0a0a] text-white"><Loader2 className="animate-spin text-primary" size={40} /></div>;

  const isAgreementAccepted = Boolean(profile?.driverAgreementAccepted || hasLocallyAcceptedAgreement);

  if (!inHouseSession && profile && !isAgreementAccepted) {
    return (
      <div className="relative min-h-screen text-white font-sans overflow-x-hidden bg-[#0a0a0a] flex flex-col justify-center py-12 px-4 sm:px-6 lg:px-8">
        {/* Background Layer */}
        <div className="fixed inset-0 z-0 bg-[#0a0a0a] pointer-events-none">
          <div 
            className="absolute inset-0 bg-cover bg-center bg-no-repeat opacity-25"
            style={{ backgroundImage: `url('https://images.unsplash.com/photo-1555396273-367ea4eb4db5?auto=format&fit=crop&q=80&w=2074')` }}
          />
          <div className="absolute inset-0 bg-gradient-to-b from-black/75 via-stone-950/85 to-black/95" />
        </div>

        <div className="relative z-10 sm:mx-auto sm:w-full sm:max-w-4xl">
          <div className="text-center mb-8">
            <div className="inline-flex p-3 bg-primary/10 text-primary rounded-2xl border border-primary/20 mb-4">
              <Shield size={36} />
            </div>
            <h2 className="text-3xl font-black uppercase italic tracking-tight text-white">Terms of Service &amp; Data Protection</h2>
            <p className="mt-2 text-sm text-white/50 font-semibold tracking-wider uppercase">
              Action Required: Review &amp; Sign Driver Agreement
            </p>
          </div>

          <motion.div 
            initial={{ opacity: 0, y: 15 }}
            animate={{ opacity: 1, y: 0 }}
            className="card bg-white/5 border border-white/10 backdrop-blur-md rounded-2xl shadow-xl overflow-hidden"
          >
            {/* Header */}
            <div className="border-b border-white/10 p-6 bg-white/[0.02] flex items-center gap-3">
              <FileText className="text-primary shrink-0" size={24} />
              <div>
                <h3 className="font-extrabold text-base text-white">Independent Logistics Contractor Agreement</h3>
                <p className="text-xs text-white/40">POPI Act Compliance Policy &amp; Platform Guidelines</p>
              </div>
            </div>

            {/* Scrollable Agreement Text */}
            <div className="p-6 md:p-8 max-h-[420px] overflow-y-auto border-b border-white/10 space-y-6 text-white/70 text-sm leading-relaxed scrollbar-thin scrollbar-thumb-white/10 scrollbar-track-transparent">
              <div className="text-center border-b border-white/5 pb-4">
                <h4 className="font-black text-white text-base tracking-wide">
                  THE CRAVE — INDEPENDENT LOGISTICS CONTRACTOR SERVICES AGREEMENT
                </h4>
                <p className="text-[11px] text-white/40 mt-1 uppercase tracking-widest font-bold">With Integrated POPI Act Compliance &amp; Platform Standards</p>
              </div>

              <div>
                <h5 className="font-bold text-white uppercase tracking-wider text-xs mb-1">PARTIES TO THIS AGREEMENT:</h5>
                <p className="font-medium text-white/90">1. THE PLATFORM OPERATOR: <span className="text-primary font-bold">The Crave (PTY) LTD</span>, a private company duly incorporated in accordance with the laws of the Republic of South Africa <span className="text-white/40">(hereinafter referred to as "The Platform").</span></p>
                <p className="font-medium text-white/90 mt-2">2. THE INDEPENDENT CONTRACTOR: <span className="text-primary font-bold">The Driver</span>, being the individual registering and digitally signing this Agreement <span className="text-white/40">(hereinafter referred to as "The Driver").</span></p>
              </div>

              <div className="space-y-6">
                <div>
                  <h5 className="font-black text-white uppercase tracking-wider text-xs mb-2 border-b border-white/5 pb-1">1. LEGAL STATUS AND NATURE OF THE RELATIONSHIP</h5>
                  <ul className="list-disc pl-5 space-y-2">
                    <li><strong className="text-white">Independent Contractor Status:</strong> The Parties explicitly acknowledge and agree that this Agreement does not create an employer-employee relationship, partnership, joint venture, or agency relationship between The Platform and The Driver. The Driver is engaged strictly as an independent logistics service provider (independent contractor) in terms of South African labor laws, including the Basic Conditions of Employment Act and the Labour Relations Act.</li>
                    <li><strong className="text-white">No Control Over Hours:</strong> The Driver has full autonomy and sole discretion to determine their own working hours, shift duration, start/end times, and when they wish to log on or off the Platform. There is no minimum hour requirement or mandatory shift scheduling.</li>
                    <li><strong className="text-white">Provision of Vehicle &amp; Tools:</strong> The Driver is solely responsible for providing, operating, and maintaining all tools and equipment necessary to perform the delivery services. This includes a licensed, roadworthy vehicle (motorcycle, scooter, or car), a functional smartphone with internet connectivity, GPS, sufficient data, and a clean insulated thermal food delivery bag.</li>
                    <li><strong className="text-white">Tax Obligations:</strong> As an independent contractor, the Driver is solely responsible for their own tax obligations, including registering for and paying personal Income Tax to the South African Revenue Service (SARS). The Platform will not deduct PAYE or UIF.</li>
                  </ul>
                </div>

                <div>
                  <h5 className="font-black text-white uppercase tracking-wider text-xs mb-2 border-b border-white/5 pb-1">2. COMPENSATION, PAYOUT STRUCTURE, AND LOGISTICS FEES</h5>
                  <ul className="list-disc pl-5 space-y-2">
                    <li><strong className="text-white">Configured Trip Fees:</strong> The Driver is compensated per completed delivery based on the Platform's Owner Portal Delivery &amp; Logistical Pricing Configuration: a base fee of <span className="text-primary font-bold">R{effectiveDriverRates.baseFee.toFixed(2)}</span> for distances ≤ 3.0 km (or <span className="text-primary font-bold">R{effectiveDriverRates.fallbackFee.toFixed(2)}</span> fallback flat fee if distance cannot be loaded).</li>
                    <li><strong className="text-white">Extra Distance Surcharge:</strong> Beyond the 3.0-kilometer baseline, the Driver earns <span className="text-primary font-bold">R{effectiveDriverRates.perKmRate.toFixed(2)}/km</span> (3–8 km), <span className="text-primary font-bold">R{(effectiveDriverRates.perKmRate + 1).toFixed(2)}/km</span> (8–15 km, +R1/km), and <span className="text-primary font-bold">R{(effectiveDriverRates.perKmRate + 2).toFixed(2)}/km</span> (&gt;15 km, +R2/km) calculated proportionally across each bracket.</li>
                    <li><strong className="text-white">95% Delivery Share (5% Platform Fee) &amp; 85% Tips:</strong> The Platform deducts a <span className="text-amber-400 font-bold">5% platform commission</span> from the Driver's configured delivery earnings (you keep <span className="text-emerald-400 font-bold">95%</span> of delivery fees) plus 85% of customer tips (subject to a 15% platform tip processing fee). For completed Cash on Delivery (COD) orders, the 5% platform fee is deducted from what the Platform owes the Driver for online deliveries.</li>
                    <li><strong className="text-white">Payout Settlement:</strong> Completed digital delivery earnings and digital tips are settled weekly via the Thursday ERP/CSV bank EFT batch process.</li>
                    <li><strong className="text-white">Cash On Delivery (COD) Protocols:</strong> The Driver agrees to handle cash collections with absolute integrity. Collected cash balances owed to the platform or partner restaurants must be settled at designated cut-off times. Any outstanding cash balances exceeding the daily limit of R500.00 will result in temporary suspension of the Driver's portal access.</li>
                  </ul>
                </div>

                <div className="p-4 bg-primary/5 border border-primary/20 rounded-xl space-y-3">
                  <h5 className="font-black text-primary uppercase tracking-widest text-xs flex items-center gap-2">
                    <Shield size={14} /> 3. STRICT POPI ACT COMPLIANCE &amp; CUSTOMER DATA PROTECTION RULES
                  </h5>
                  <p className="text-xs text-white/80 font-medium">
                    The Driver acknowledges that during deliveries, they will have temporary, highly sensitive access to the customer's personal data (including names, precise GPS coordinates, landmark details, and cellular numbers). In terms of the Protection of Personal Information Act (POPI Act) No. 4 of 2013, the Driver strictly agrees to the following statutory conditions:
                  </p>
                  <ul className="list-decimal pl-5 space-y-2 text-xs text-white/80">
                    <li><strong className="text-white">Single-Use Access Only:</strong> Customer phone numbers and addresses may ONLY be used for navigating to and communicating about an active, live delivery order.</li>
                    <li><strong className="text-white">No Record-Keeping or Retention:</strong> The Driver is strictly prohibited from storing, recording, writing down, saving, or keeping any records of customer names, phone numbers, or addresses. The Driver MUST NOT save customer contact numbers to their personal phone contacts, nor are they allowed to take screenshots of customer details.</li>
                    <li><strong className="text-white">No Private or After-Hours Contact:</strong> Contacting a customer via telephone call, SMS, WhatsApp, social media, or in-person in a personal capacity—whether during the delivery or after the delivery has been completed—is completely prohibited.</li>
                  </ul>
                  <div className="pt-2 border-t border-primary/20 mt-2">
                    <p className="text-[11px] text-red-400 font-extrabold uppercase tracking-wider">
                      ⚠️ Zero-Tolerance Privacy Policy:
                    </p>
                    <p className="text-[11px] text-white/70 leading-relaxed mt-1">
                      Any attempt to message, stalk, harass, or contact a customer for non-delivery reasons will result in:
                    </p>
                    <ul className="list-disc pl-5 mt-1 text-[11px] text-white/70 space-y-0.5">
                      <li>Immediate and permanent deactivation from The Crave Platform.</li>
                      <li>Full forfeiture of outstanding platform bonuses and reward tiers.</li>
                      <li>Immediate referral of verified identity, ID number, and GPS log history to the South African Police Service (SAPS) and the POPI Information Regulator for criminal prosecution and civil liability.</li>
                    </ul>
                  </div>
                </div>

                <div>
                  <h5 className="font-black text-white uppercase tracking-wider text-xs mb-2 border-b border-white/5 pb-1">4. PROFESSIONAL CONDUCT, HYGIENE, AND ROAD SAFETY</h5>
                  <ul className="list-disc pl-5 space-y-2">
                    <li><strong className="text-white">Vehicle and Road Safety:</strong> The Driver warrants that they hold a valid driver's license or professional driving permit (PrDP) appropriate for their vehicle type. The Driver agrees to operate their vehicle safely, wear a helmet and protective gear, and strictly obey all national and local traffic regulations, including speed limits, across Soshanguve blocks.</li>
                    <li><strong className="text-white">Food Hygiene and Integrity:</strong> Cooked food must be kept securely inside a clean, closed, insulated thermal bag at all times during transit. Food seals and tamper-evident packaging applied by the restaurant must remain completely unbroken to ensure food safety and prevent contamination.</li>
                    <li><strong className="text-white">Professional Representation:</strong> The Driver must conduct themselves with utmost professionalism, courtesy, and integrity when interacting with customers, restaurant staff, and platform support personnel.</li>
                  </ul>
                </div>

                <div>
                  <h5 className="font-black text-white uppercase tracking-wider text-xs mb-2 border-b border-white/5 pb-1">5. INDEMNIFICATION, LIABILITY, AND INSURANCE</h5>
                  <ul className="list-disc pl-5 space-y-2">
                    <li><strong className="text-white">Assumption of Risk:</strong> The Driver accepts all risks associated with performing delivery services, including road accidents, personal injury, theft, or property damage.</li>
                    <li><strong className="text-white">Indemnification:</strong> The Driver hereby agrees to indemnify and hold harmless The Platform, its affiliates, directors, and agents from any and all claims, losses, civil lawsuits, damages, traffic fines, liabilities, or legal costs arising from any traffic collision, personal injury, or negligent act caused by the Driver.</li>
                    <li><strong className="text-white">Third-Party Insurance:</strong> The Driver must maintain adequate third-party liability insurance covering their vehicle as required by South African law.</li>
                    <li><strong className="text-white">Limitation of Liability:</strong> To the maximum extent permitted by law, The Platform shall not be liable to the Driver for any indirect, incidental, or consequential damages related to the use of the platform.</li>
                  </ul>
                </div>

                <div>
                  <h5 className="font-black text-white uppercase tracking-wider text-xs mb-2 border-b border-white/5 pb-1">6. TERMINATION AND SUSPENSION</h5>
                  <p>
                    Either Party may terminate this Agreement for convenience at any time, with or without cause. The Platform reserves the right to suspend or block the Driver's access to the Driver Portal instantly and without notice if the Driver is suspected of violating POPI Act rules, fraudulent activities (such as spoofing GPS location), late deliveries, or failing to reconcile cash-on-delivery balances.
                  </p>
                </div>

                <div>
                  <h5 className="font-black text-white uppercase tracking-wider text-xs mb-2 border-b border-white/5 pb-1">7. GOVERNING LAW AND DISPUTE RESOLUTION</h5>
                  <p>
                    This Agreement shall be governed by, interpreted, and construed in accordance with the laws of the Republic of South Africa. Any dispute arising out of or in connection with this Agreement shall first be referred to amicable mediation. If mediation fails, the dispute shall be referred to and finally resolved by arbitration in accordance with the Rules of the Arbitration Foundation of Southern Africa (AFSA).
                  </p>
                </div>

                <div className="border-t border-white/5 pt-4">
                  <h5 className="font-black text-white uppercase tracking-wider text-xs mb-1">8. CLICK-WRAP ACCEPTANCE AND ELECTRONIC SIGNATURES</h5>
                  <p className="text-xs text-white/50">
                    By checking the digital acceptance box and submitting this form, the Driver confirms they have read, understood, and agreed to be legally bound by all terms of this Agreement. In terms of the South African Electronic Communications and Transactions Act (ECT Act) No. 25 of 2002, this digital acceptance constitutes a valid, legally binding signature.
                  </p>
                </div>
              </div>
            </div>

            {/* Form Fields for digital acceptance */}
            <form onSubmit={handleSubmitAgreement} className="p-6 md:p-8 space-y-6">
              <h4 className="text-sm font-extrabold uppercase tracking-wider text-white border-b border-white/5 pb-2">
                Fill in the signing fields to complete acceptance
              </h4>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block text-[10px] font-bold uppercase tracking-wider text-white/50 mb-1.5">
                    Driver Full Name
                  </label>
                  <input
                    type="text"
                    required
                    value={agreementName}
                    onChange={(e) => setAgreementName(e.target.value)}
                    placeholder="e.g. John Doe"
                    className="w-full px-4 py-3 rounded-xl bg-white/5 border border-white/10 text-white focus:border-primary focus:outline-none transition-all font-semibold"
                  />
                </div>

                <div>
                  <label className="block text-[10px] font-bold uppercase tracking-wider text-white/50 mb-1.5">
                    South African ID / Passport Number
                  </label>
                  <input
                    type="text"
                    required
                    value={agreementIdNumber}
                    onChange={(e) => setAgreementIdNumber(e.target.value)}
                    placeholder="Enter ID or Passport Number"
                    className="w-full px-4 py-3 rounded-xl bg-white/5 border border-white/10 text-white focus:border-primary focus:outline-none transition-all font-semibold"
                  />
                </div>

                <div>
                  <label className="block text-[10px] font-bold uppercase tracking-wider text-white/50 mb-1.5">
                    Cell Phone Number
                  </label>
                  <input
                    type="tel"
                    required
                    value={agreementPhone}
                    onChange={(e) => setAgreementPhone(e.target.value)}
                    placeholder="e.g. +27 82 123 4567"
                    className="w-full px-4 py-3 rounded-xl bg-white/5 border border-white/10 text-white focus:border-primary focus:outline-none transition-all font-semibold"
                  />
                </div>

                <div>
                  <label className="block text-[10px] font-bold uppercase tracking-wider text-white/50 mb-1.5">
                    Date of Digital Acceptance
                  </label>
                  <input
                    type="text"
                    disabled
                    value={new Date().toLocaleDateString('en-ZA')}
                    className="w-full px-4 py-3 rounded-xl bg-white/[0.02] border border-white/5 text-white/50 cursor-not-allowed font-semibold"
                  />
                </div>
              </div>

              {agreementError && (
                <div className="p-4 bg-red-500/10 border border-red-500/20 rounded-xl flex items-center gap-2 text-red-400 text-xs font-bold uppercase tracking-wider">
                  <span className="w-2 h-2 rounded-full bg-red-400 shrink-0" />
                  {agreementError}
                </div>
              )}

              <div className="flex flex-col gap-4 pt-2">
                <label className="flex items-start gap-3 cursor-pointer group">
                  <div className="relative flex items-center shrink-0 mt-0.5">
                    <input
                      type="checkbox"
                      required
                      checked={agreementChecked}
                      onChange={(e) => setAgreementChecked(e.target.checked)}
                      className="peer h-5 w-5 rounded border-white/20 bg-white/5 text-primary focus:ring-offset-0 focus:ring-0"
                    />
                  </div>
                  <span className="text-xs text-white/70 font-semibold group-hover:text-white transition-colors">
                    I accept the Driver Agreement and POPI Act Compliance Policy.
                  </span>
                </label>

                <button
                  type="submit"
                  disabled={submittingAgreement}
                  className="w-full btn-primary py-4 rounded-xl flex items-center justify-center gap-2 text-white font-extrabold uppercase tracking-widest text-xs hover:scale-[1.02] active:scale-[0.98] transition-all disabled:opacity-50 disabled:pointer-events-none"
                >
                  {submittingAgreement ? (
                    <>
                      <Loader2 className="animate-spin" size={18} />
                      Processing Electronic Sign-Off...
                    </>
                  ) : (
                    <>
                      <Check size={18} />
                      Sign &amp; Accept Agreement
                    </>
                  )}
                </button>
              </div>
            </form>
          </motion.div>
        </div>
      </div>
    );
  }

  return (
    <div className="relative min-h-screen text-white font-sans overflow-x-hidden bg-[#0a0a0a]">
      {/* Background Layer */}
      <div className="fixed inset-0 z-0 bg-[#0a0a0a] pointer-events-none">
        <div 
          className="absolute inset-0 bg-cover bg-center bg-no-repeat opacity-25"
          style={{ backgroundImage: `url('https://images.unsplash.com/photo-1555396273-367ea4eb4db5?auto=format&fit=crop&q=80&w=2074')` }}
        />
        <div className="absolute inset-0 bg-gradient-to-b from-black/75 via-stone-950/85 to-black/95" />
      </div>

      <div className="relative z-10 max-w-6xl mx-auto px-4 py-8">
        {inHouseSession ? (
          <div className="bg-amber-500/10 border border-amber-500/30 p-4 rounded-2xl mb-6 flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <div className="p-2.5 bg-amber-500 text-stone-950 rounded-xl font-black shrink-0">
                <Bike size={22} />
              </div>
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="font-extrabold text-white text-base">{inHouseSession.restaurantName}</span>
                  <span className="px-2 py-0.5 bg-amber-500/20 text-amber-300 border border-amber-500/30 rounded text-[10px] font-black uppercase">
                    In-House Driver
                  </span>
                  <span className="px-2 py-0.5 bg-white/10 text-white/70 rounded text-[10px] font-mono font-bold uppercase">
                    {inHouseSession.vehicleType === 'bicycle' && '🚲 Bicycle'}
                    {inHouseSession.vehicleType === 'scooter' && '🛵 Scooter'}
                    {(inHouseSession.vehicleType === 'motorbike' || inHouseSession.vehicleType === 'motorcycle') && '🏍️ Motorbike'}
                    {inHouseSession.vehicleType === 'car' && '🚗 Car'}
                  </span>
                </div>
                <div className="text-xs text-white/60 font-medium mt-0.5">
                  Logged in as <strong className="text-white">{inHouseSession.driverName}</strong> ({inHouseSession.driverEmail}) • Viewing store orders only
                </div>
              </div>
            </div>

            {isAdmin ? (
              <button
                onClick={handleInHouseLogout}
                className="px-4 py-2 bg-white/10 hover:bg-red-500/20 hover:text-red-300 border border-white/10 rounded-xl text-xs font-bold text-white/80 transition-all cursor-pointer flex items-center gap-2"
              >
                <LogOut size={14} />
                Exit Test Session
              </button>
            ) : (
              <div className="px-3.5 py-2 bg-amber-500/15 border border-amber-500/30 rounded-xl text-[11px] font-black uppercase tracking-wider text-amber-300 flex items-center gap-2">
                <Shield size={13} />
                Locked to In-House Portal (Paid by Store)
              </div>
            )}
          </div>
        ) : (
          <div className="flex justify-end mb-6">
            <button
              onClick={() => setShowInHouseLoginModal(true)}
              className="px-4 py-2 bg-amber-500/10 hover:bg-amber-500/20 text-amber-300 border border-amber-500/30 rounded-xl text-xs font-black uppercase tracking-wider transition-all flex items-center gap-2 cursor-pointer shadow-sm"
            >
              <Bike size={16} />
              In-House Driver Access Code Login
            </button>
          </div>
        )}

        <div className="flex flex-col lg:flex-row justify-between items-start lg:items-center mb-10 gap-4">
          <div className="flex items-center gap-4">
            <div className="p-3 bg-primary text-white rounded-xl shadow-lg shadow-primary/20 shrink-0">
              <Truck size={32} />
            </div>
            <div>
              <div className="flex items-center gap-2.5 flex-wrap">
                <h1 className="text-2xl sm:text-3xl font-black text-white uppercase italic tracking-tight">Driver Portal</h1>
                {!inHouseSession && profile?.driverHqId && !profile?.isDriverHq && (
                  <span className="px-2.5 py-1 bg-amber-500/15 border border-amber-500/30 text-amber-300 text-[10px] font-black uppercase tracking-wider rounded-full">
                    HQ Fleet: {hqBankInfo?.name || profile.driverHqName || 'Company Driver'}
                  </span>
                )}
              </div>
              <p className="text-white/40 text-[10px] font-bold uppercase tracking-widest mt-0.5">Active deliveries for today</p>
            </div>
          </div>
          
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 w-full lg:w-auto">
            <div className="flex bg-white/5 border border-white/10 p-1 rounded-xl shadow-sm justify-around sm:justify-start">
              <button 
                onClick={() => setViewMode('list')}
                className={`flex-1 sm:flex-none p-2 rounded-lg transition-all flex items-center justify-center ${viewMode === 'list' ? 'bg-primary text-white shadow-md' : 'text-white/65 hover:text-white'}`}
                title="List View"
              >
                <List size={20} />
              </button>
              <button 
                onClick={() => setViewMode('map')}
                className={`flex-1 sm:flex-none p-2 rounded-lg transition-all flex items-center justify-center ${viewMode === 'map' ? 'bg-primary text-white shadow-md' : 'text-white/65 hover:text-white'}`}
                title="Map View"
              >
                <MapIcon size={20} />
              </button>
              {!inHouseSession && (
                <>
                  <button 
                    onClick={() => setViewMode('earnings')}
                    className={`flex-1 sm:flex-none p-2 rounded-lg transition-all flex items-center justify-center ${viewMode === 'earnings' ? 'bg-primary text-white shadow-md' : 'text-white/65 hover:text-white'}`}
                    title="Earnings & Payouts"
                  >
                    <CreditCard size={20} />
                  </button>
                  <button 
                    onClick={() => setViewMode('profile')}
                    className={`flex-1 sm:flex-none p-2 rounded-lg transition-all flex items-center justify-center ${viewMode === 'profile' ? 'bg-primary text-white shadow-md' : 'text-white/65 hover:text-white'}`}
                    title="Banking & Profile Details"
                  >
                    <User size={20} />
                  </button>
                </>
              )}
            </div>

            {/* Online/Offline Button and Start Tracking Button stacked vertically for mobile & desktop */}
            <div className="flex flex-col gap-2 w-full sm:w-auto min-w-[170px]">
              <button
                onClick={handleToggleOnline}
                className={`flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl font-bold text-sm transition-all shadow-lg w-full ${
                  isOnline 
                  ? 'bg-green-600 text-white shadow-green-900/40' 
                  : 'bg-white/5 border border-white/10 text-white/60 hover:text-white'
                }`}
              >
                <div className={`w-2 h-2 rounded-full ${isOnline ? 'bg-white animate-pulse' : 'bg-white/40'}`} />
                <span>{isOnline ? 'Online' : 'Offline'}</span>
              </button>

              <button
                onClick={handleToggleTracking}
                disabled={!isOnline}
                className={`flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl font-bold text-sm transition-all shadow-lg w-full ${
                  trackingActive 
                  ? 'bg-secondary text-white shadow-secondary/20' 
                  : 'bg-white/5 border border-white/10 text-white/60 hover:text-white'
                } ${!isOnline ? 'opacity-40 cursor-not-allowed' : ''}`}
              >
                <Navigation size={16} className={trackingActive ? 'animate-pulse' : ''} />
                <span>{trackingActive ? 'Tracking Active' : 'Start Tracking'}</span>
              </button>
            </div>
          </div>
        </div>

        <AnimatePresence>
          {arrivalSuccessBanner && (
            <motion.div
              initial={{ opacity: 0, y: -10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
              className="mb-6 bg-emerald-600/90 border border-emerald-400/40 text-white px-5 py-3.5 rounded-2xl flex items-center justify-between shadow-xl backdrop-blur-md"
            >
              <div className="flex items-center gap-3">
                <div className="w-8 h-8 rounded-full bg-white/20 flex items-center justify-center shrink-0">
                  <CheckCircle2 size={18} className="text-white" />
                </div>
                <div>
                  <div className="font-extrabold text-sm">{arrivalSuccessBanner}</div>
                  <div className="text-[11px] text-white/80 font-medium">Customer's device buzzed and received arrival notification with their delivery PIN.</div>
                </div>
              </div>
              <button 
                onClick={() => setArrivalSuccessBanner(null)} 
                className="text-white/60 hover:text-white p-1 rounded-lg cursor-pointer"
              >
                <X size={16} />
              </button>
            </motion.div>
          )}
        </AnimatePresence>

        <AnimatePresence>
          {mechanicalActionFeedback && (
            <motion.div
              initial={{ opacity: 0, y: -10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
              className={cn(
                "mb-6 px-5 py-3.5 rounded-2xl flex items-center justify-between shadow-xl border backdrop-blur-md",
                mechanicalActionFeedback.type === 'success'
                  ? "bg-emerald-600/90 border-emerald-400/40 text-white"
                  : "bg-red-600/90 border-red-400/40 text-white"
              )}
            >
              <div className="flex items-center gap-3">
                <AlertCircle size={18} className="shrink-0" />
                <span className="text-xs sm:text-sm font-bold">{mechanicalActionFeedback.text}</span>
              </div>
              <button
                type="button"
                onClick={() => setMechanicalActionFeedback(null)}
                className="text-white/70 hover:text-white p-1 rounded-lg cursor-pointer"
              >
                <X size={16} />
              </button>
            </motion.div>
          )}
        </AnimatePresence>

        <AnimatePresence>
          {activeOffer && (
            <motion.div
              initial={{ opacity: 0, y: -20, scale: 0.95 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="mb-10 bg-gradient-to-r from-amber-500/20 via-amber-600/10 to-transparent border-2 border-amber-500/30 rounded-[2.5rem] p-8 shadow-xl relative overflow-hidden"
            >
              {/* Decorative radial background light */}
              <div className="absolute top-0 right-0 w-64 h-64 bg-amber-500/10 rounded-full blur-3xl pointer-events-none" />

              <div className="flex flex-col md:flex-row gap-6 justify-between items-start md:items-center relative z-10 font-sans w-full">
                {(() => {
                  const isBreakdownRescueOffer =
                    activeOffer.status === 'out_for_delivery' &&
                    activeOffer.handoffType === 'mechanical_breakdown' &&
                    activeOffer.handoffStatus === 'searching';

                  if (isBreakdownRescueOffer) {
                    const rescueGroupOrders = orders.filter(
                      o =>
                        o.id === activeOffer.id ||
                        (activeOffer.handoffGroupId && o.handoffGroupId === activeOffer.handoffGroupId)
                    );
                    const totalFeeTransfer = rescueGroupOrders.reduce(
                      (sum, o) => sum + Number(o.deliveryFee || 0),
                      0
                    );
                    return (
                      <div className="space-y-4 w-full">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="px-3 py-1 bg-rose-500 text-white text-[9px] font-black uppercase tracking-widest rounded-full animate-pulse flex items-center gap-1.5">
                            <LifeBuoy size={12} /> ROADSIDE RESCUE PICKUP ({rescueGroupOrders.length} Order{rescueGroupOrders.length > 1 ? 's' : ''})
                          </span>
                          <span className="px-2.5 py-0.5 bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 text-[9px] font-black uppercase tracking-wider rounded-md">
                            Delivery Fee Transfers to You: {formatCurrency(totalFeeTransfer)}
                          </span>
                          <span className="text-[10px] text-white/50 font-bold uppercase tracking-wider tabular-nums">
                            Expires in {offerRemainingSeconds ?? (activeOffer.assignmentOfferDurationSeconds || 45)}s
                          </span>
                        </div>

                        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 w-full">
                          <div className="space-y-3">
                            <h2 className="text-2xl font-black text-white italic uppercase tracking-tight">
                              Collect from {activeOffer.handoffFromDriverName || 'Stranded Driver'}
                            </h2>
                            <p className="text-amber-300 text-xs font-bold flex items-start gap-1.5">
                              <MapPin size={14} className="shrink-0 mt-0.5 text-rose-400" />
                              <span>
                                Pickup Spot (Breakdown GPS): {activeOffer.handoffPickupLocation?.address || 'Roadside Coordinates Ready'}
                              </span>
                            </p>
                            <div className="space-y-2 bg-white/5 border border-white/10 p-3.5 rounded-2xl">
                              <span className="text-[9px] font-black uppercase text-white/40 tracking-widest block">
                                Orders to Collect &amp; Deliver:
                              </span>
                              {rescueGroupOrders.map((ro) => (
                                <div key={ro.id} className="p-2.5 bg-white/5 border border-white/10 rounded-xl text-xs">
                                  <div className="flex items-center justify-between gap-2 font-bold text-white">
                                    <span>#{ro.id.slice(-6).toUpperCase()} · {ro.customerName}</span>
                                    <span className="text-emerald-300 tabular-nums">+{formatCurrency(ro.deliveryFee || 0)}</span>
                                  </div>
                                  <div className="text-[11px] text-white/55 mt-0.5 truncate">
                                    Drop-off: {ro.location?.address || 'Customer Location'}
                                  </div>
                                </div>
                              ))}
                            </div>
                          </div>

                          <div className="flex flex-col justify-end gap-3">
                            <div className="p-3.5 bg-emerald-500/10 border border-emerald-500/25 rounded-2xl text-xs text-emerald-200 font-semibold">
                              Once you accept, navigate to the stranded driver&apos;s location above, collect the parcel(s), and tap <strong className="text-white">Confirm Rescue Pickup</strong> to transfer ownership and full delivery fees to you.
                            </div>
                            <div className="flex gap-3 w-full">
                              <button
                                type="button"
                                onClick={() => handleRejectOffer(activeOffer.id)}
                                className="flex-1 min-h-[48px] py-3.5 bg-white/5 border border-white/10 hover:bg-white/10 text-white font-bold text-xs uppercase tracking-widest rounded-2xl transition-all cursor-pointer"
                              >
                                Decline
                              </button>
                              <button
                                type="button"
                                onClick={() => handleAcceptOffer(activeOffer.id)}
                                className="flex-1 min-h-[48px] py-3.5 bg-emerald-500 hover:bg-emerald-400 text-stone-950 font-black text-xs uppercase tracking-widest rounded-2xl transition-all shadow-lg shadow-emerald-500/20 cursor-pointer"
                              >
                                Accept Rescue Pickup
                              </button>
                            </div>
                          </div>
                        </div>
                      </div>
                    );
                  }

                  if (activeOffer.batchId || activeOffer.stackRunId) {
                    const groupField = activeOffer.stackRunId ? 'stackRunId' : 'batchId';
                    const groupValue = activeOffer.stackRunId || activeOffer.batchId;
                    const batchOrders = orders
                      .filter(o => (o as any)[groupField] === groupValue && o.status !== 'cancelled' && o.status !== 'delivered' && !o.driverId)
                      .sort((a, b) => {
                        const sA = typeof a.batchStopOrder === 'number' ? a.batchStopOrder : 999;
                        const sB = typeof b.batchStopOrder === 'number' ? b.batchStopOrder : 999;
                        if (sA !== sB) return sA - sB;
                        const tA = a.createdAt ? new Date(a.createdAt).getTime() : 0;
                        const tB = b.createdAt ? new Date(b.createdAt).getTime() : 0;
                        return tA - tB;
                      });
                    const displayBatchOrders = batchOrders.length > 0 ? batchOrders : [activeOffer];
                    const resolvedVehicle = activeDriverVehicleType || 'motorcycle';
                    const normalizedVeh = normalizeVehicleType(resolvedVehicle);
                    const maxAllowed = getMaxOrdersForVehicle(resolvedVehicle);
                    const remainingSlots = Math.max(0, maxAllowed - driverActiveRunCount);
                    const shownOrders = displayBatchOrders.slice(0, remainingSlots);
                    const overflowCount = Math.max(0, displayBatchOrders.length - remainingSlots);
                    const uniqueRestaurants = Array.from(new Set(displayBatchOrders.map(o => o.restaurantName).filter(Boolean)));
                    const isMultiRestaurant = uniqueRestaurants.length > 1;
                    const vehicleLimitLabel =
                      normalizedVeh === 'car'
                        ? 'Car Limit: Max 4'
                        : normalizedVeh === 'bicycle'
                          ? 'Bicycle Limit: Max 2'
                          : 'Scooter/Moto Limit: Max 3';

                    return (
                      <div className="space-y-4 w-full">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="px-3 py-1 bg-amber-500 text-stone-950 text-[9px] font-black uppercase tracking-widest rounded-full animate-pulse flex items-center gap-1">
                            <Clock size={11} className="animate-spin" />
                            {isMultiRestaurant ? `MULTI-STORE STACK (${displayBatchOrders.length} Orders)` : `NEW BATCH REQUEST (${displayBatchOrders.length} Orders)`}
                          </span>
                          <span className={cn(
                            "px-2.5 py-0.5 text-[9px] font-black uppercase tracking-wider rounded-md border",
                            activeOffer.status === 'preparing'
                              ? "bg-orange-500/20 text-orange-300 border-orange-500/30"
                              : "bg-emerald-500/20 text-emerald-300 border-emerald-500/30"
                          )}>
                            {activeOffer.status === 'preparing' ? 'Kitchen Preparing' : 'Ready for Collection'}
                          </span>
                          <span className="text-[10px] text-white/50 font-bold uppercase tracking-wider tabular-nums">
                            Expires in {offerRemainingSeconds ?? (activeOffer.assignmentOfferDurationSeconds || (activeOffer.assignmentCandidateHqId ? 120 : 60))}s · {vehicleLimitLabel}
                            {driverActiveRunCount > 0 ? ` · Run Load ${driverActiveRunCount}/${maxAllowed}` : ''}
                          </span>
                        </div>

                        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 w-full">
                          <div>
                            <h2 className="text-2xl font-black text-white italic uppercase tracking-tight">
                              {isMultiRestaurant ? uniqueRestaurants.join(' + ') : activeOffer.restaurantName}
                            </h2>
                            <p className="text-white/50 text-[11px] font-semibold mt-1 tabular-nums">
                              {isMultiRestaurant
                                ? `OSRM time-efficient route across ${uniqueRestaurants.length} nearby stores · Batched R20 base + distance pay`
                                : 'Pick up multiple orders at this restaurant · Batched R20 base + distance pay'}
                              {driverActiveRunCount > 0 && redDetourPreview && redDetourPreview.offerId === activeOffer.id
                                ? ` · Red Detour: +${redDetourPreview.extraKm} km · +${redDetourPreview.extraMinutes} min`
                                : ''}
                            </p>
                            <div className="mt-4 space-y-3 bg-white/5 border border-white/10 p-4 rounded-2xl">
                              <span className="text-[9px] font-black uppercase text-white/40 tracking-widest block mb-1">
                                {overflowCount > 0
                                  ? `Delivery Drop-offs (Capacity Limit: ${remainingSlots} slot${remainingSlots === 1 ? '' : 's'} remaining)`
                                  : 'Delivery Drop-offs:'}
                              </span>
                              {displayBatchOrders.map((bo, idx) => {
                                const isOverage = idx >= remainingSlots;
                                const orderTime = bo.createdAt
                                  ? new Date(bo.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
                                  : 'N/A';

                                return (
                                  <div
                                    key={bo.id}
                                    className={cn(
                                      "text-xs font-semibold p-3 rounded-xl transition-all",
                                      isOverage
                                        ? "bg-red-500/10 border border-dashed border-red-500/30 text-white/40"
                                        : "bg-white/5 border border-white/5 text-white/85"
                                    )}
                                  >
                                    <div className="flex items-start gap-2">
                                      <span className={cn(
                                        "w-5 h-5 rounded-md flex items-center justify-center font-mono text-[10px] shrink-0 mt-0.5 tabular-nums",
                                        isOverage
                                          ? "bg-red-500/20 text-red-400 border border-red-500/25"
                                          : "bg-amber-500/20 text-amber-400 border border-amber-500/25"
                                      )}>
                                        {idx + 1}
                                      </span>
                                      <div className="flex-1 min-w-0">
                                        <div className="flex items-center justify-between gap-2">
                                          <span className={cn("font-bold truncate", isOverage ? "text-red-400/80 line-through" : "text-white")}>
                                            #{bo.id.slice(-6).toUpperCase()} · {bo.customerName}
                                          </span>
                                          <span className="text-[9px] font-mono opacity-60 shrink-0 tabular-nums">
                                            {orderTime}
                                          </span>
                                        </div>
                                        {isMultiRestaurant && (
                                          <div className="text-[10px] font-bold text-amber-300 mt-0.5">
                                            Pickup: {bo.restaurantName}
                                          </div>
                                        )}
                                        <div className="text-white/50 text-[10px] mt-0.5 truncate">{bo.location?.address || 'Standard Location'}</div>
                                        {isOverage && (
                                          <div className="text-[9px] font-black uppercase tracking-wider text-red-400 mt-1">
                                            Auto-requeued due to vehicle capacity ({maxAllowed} max)
                                          </div>
                                        )}
                                      </div>
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          </div>

                          <div className="flex flex-col justify-between h-full space-y-4">
                            <div className="space-y-2">
                              <span className="text-[9px] font-black uppercase text-white/40 tracking-widest block mb-1">Combined Items list:</span>
                              <div className="flex flex-wrap gap-2 max-h-32 overflow-y-auto pr-1">
                                {shownOrders.flatMap(bo => bo.items).map((item, idx) => (
                                  <span key={idx} className="text-[10px] font-bold text-white/80 bg-white/5 border border-white/10 px-2.5 py-1 rounded-lg">
                                    {item.name} (x{item.quantity})
                                  </span>
                                ))}
                              </div>
                              <div className="pt-2">
                                <span className="text-xs font-bold text-amber-400 bg-amber-400/10 border border-amber-400/20 px-3 py-1.5 rounded-xl inline-block tabular-nums">
                                  Order Value: {formatCurrency(shownOrders.reduce((sum, bo) => sum + Number(bo.totalAmount || 0), 0))}
                                </span>
                              </div>
                            </div>

                            <div className="flex gap-3 w-full">
                              {driverActiveRunCount > 0 && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setViewMode('map');
                                    setIsFullScreenMap(true);
                                  }}
                                  className="min-h-[48px] px-4 py-3.5 bg-red-500/20 border border-red-500/40 hover:bg-red-500/30 text-red-200 font-black text-xs uppercase tracking-wider rounded-2xl transition-all cursor-pointer whitespace-nowrap shrink-0 flex items-center gap-1.5"
                                >
                                  <MapIcon size={14} />
                                  <span>View Red Detour</span>
                                </button>
                              )}
                              <button
                                onClick={() => handleRejectOffer(activeOffer.id)}
                                className="flex-1 min-h-[48px] py-3.5 bg-white/5 border border-white/10 hover:bg-white/10 text-white font-bold text-xs uppercase tracking-widest rounded-2xl transition-all cursor-pointer whitespace-nowrap"
                              >
                                Decline
                              </button>
                              <button
                                onClick={() => handleAcceptOffer(activeOffer.id)}
                                disabled={remainingSlots <= 0}
                                className="flex-1 min-h-[48px] py-3.5 bg-amber-500 hover:bg-amber-400 disabled:opacity-40 text-stone-950 font-black text-xs uppercase tracking-widest rounded-2xl transition-all shadow-lg shadow-amber-500/20 cursor-pointer whitespace-nowrap"
                              >
                                {overflowCount > 0
                                  ? `Accept ${remainingSlots} Prioritised`
                                  : isMultiRestaurant
                                    ? 'Accept Stacked Run'
                                    : 'Accept Batch'}
                              </button>
                            </div>
                          </div>
                        </div>
                      </div>
                    );
                  }

                  const singleMaxAllowed = getMaxOrdersForVehicle(activeDriverVehicleType || 'motorcycle');
                  const isAddingToActiveRun = driverActiveRunCount > 0;

                  // Non-batch standard single order request layout (or adding 1 order onto an active run)
                  return (
                    <>
                      <div className="space-y-3 flex-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="px-3 py-1 bg-amber-500 text-stone-950 text-[9px] font-black uppercase tracking-widest rounded-full animate-pulse flex items-center gap-1">
                            <Clock size={11} className="animate-spin" />
                            {isAddingToActiveRun ? `STACK ADD-ON (${driverActiveRunCount + 1}/${singleMaxAllowed})` : 'NEW ORDER REQUEST'}
                          </span>
                          <span className={cn(
                            "px-2.5 py-0.5 text-[9px] font-black uppercase tracking-wider rounded-md border",
                            activeOffer.status === 'preparing'
                              ? "bg-orange-500/20 text-orange-300 border-orange-500/30"
                              : "bg-emerald-500/20 text-emerald-300 border-emerald-500/30"
                          )}>
                            {activeOffer.status === 'preparing' ? 'Kitchen Preparing' : 'Ready for Collection'}
                          </span>
                          <span className="text-[10px] text-white/40 font-bold uppercase tracking-wider tabular-nums">
                            Expires in {offerRemainingSeconds ?? (activeOffer.assignmentOfferDurationSeconds || (activeOffer.assignmentCandidateHqId ? 120 : 60))}s
                          </span>
                        </div>

                        <div>
                          <h2 className="text-2xl font-black text-white italic uppercase tracking-tight">
                            {activeOffer.restaurantName}
                          </h2>
                          <p className="text-white/60 text-xs font-semibold flex items-center gap-1 mt-1">
                            <MapPin size={12} className="text-amber-400 shrink-0" />
                            <span>Delivery to: {activeOffer.location.address}</span>
                          </p>
                          {isAddingToActiveRun && (
                            <p className="text-amber-300 text-[11px] font-semibold mt-1 tabular-nums">
                              On your active OSRM corridor
                              {redDetourPreview && redDetourPreview.offerId === activeOffer.id
                                ? ` · Red Detour: +${redDetourPreview.extraKm} km · +${redDetourPreview.extraMinutes} min`
                                : ' · Checking red OSRM detour...'}
                              {' · Run converts to batched payout (R20 base + distance)'}
                            </p>
                          )}
                        </div>

                        <div className="flex flex-wrap gap-3 pt-1">
                          {activeOffer.items.map((item, idx) => (
                            <span key={idx} className="text-[10px] font-bold text-white/80 bg-white/5 border border-white/10 px-2.5 py-1 rounded-lg">
                              {item.name} (x{item.quantity})
                            </span>
                          ))}
                          <span className="text-[10px] font-black text-amber-400 bg-amber-400/10 border border-amber-400/20 px-2.5 py-1 rounded-lg tabular-nums">
                            Value: {formatCurrency(activeOffer.totalAmount)}
                          </span>
                        </div>
                      </div>

                      <div className="flex gap-3 w-full md:w-auto self-end md:self-center">
                        {isAddingToActiveRun && (
                          <button
                            type="button"
                            onClick={() => {
                              setViewMode('map');
                              setIsFullScreenMap(true);
                            }}
                            className="min-h-[48px] px-4 py-3.5 bg-red-500/20 border border-red-500/40 hover:bg-red-500/30 text-red-200 font-black text-xs uppercase tracking-wider rounded-2xl transition-all cursor-pointer whitespace-nowrap shrink-0 flex items-center gap-1.5"
                          >
                            <MapIcon size={14} />
                            <span>View Red Detour</span>
                          </button>
                        )}
                        <button
                          onClick={() => handleRejectOffer(activeOffer.id)}
                          className="flex-1 md:px-6 min-h-[48px] py-3.5 bg-white/5 border border-white/10 hover:bg-white/10 text-white font-bold text-xs uppercase tracking-widest rounded-2xl transition-all cursor-pointer whitespace-nowrap"
                        >
                          Decline
                        </button>
                        <button
                          onClick={() => handleAcceptOffer(activeOffer.id)}
                          className="flex-1 md:px-10 min-h-[48px] py-3.5 bg-amber-500 hover:bg-amber-400 text-stone-950 font-black text-xs uppercase tracking-widest rounded-2xl transition-all shadow-lg shadow-amber-500/20 cursor-pointer whitespace-nowrap"
                        >
                          {isAddingToActiveRun ? 'Add to Run' : 'Accept & Assign'}
                        </button>
                      </div>
                    </>
                  );
                })()}
              </div>

              {/* Progress bar matching countdown */}
              {(() => {
                const totalSecs = activeOffer.assignmentOfferDurationSeconds || (activeOffer.assignmentCandidateHqId ? 120 : 60);
                const pct = Math.min(100, Math.max(0, ((offerRemainingSeconds ?? totalSecs) / totalSecs) * 100));
                return (
                  <div className="absolute bottom-0 left-0 right-0 h-1.5 bg-white/5">
                    <motion.div
                      initial={{ width: "100%" }}
                      animate={{ width: `${pct}%` }}
                      transition={{ duration: 1, ease: "linear" }}
                      className="bg-amber-500 h-full"
                    />
                  </div>
                );
              })()}
            </motion.div>
          )}
        </AnimatePresence>

        {/* Unified Multi-Stop Next Step Timeline */}
        {routeTimeline.length > 0 && (viewMode === 'list' || viewMode === 'map') && (() => {
          const nextStep = routeTimeline[0];
          const remainingSteps = routeTimeline.slice(1);
          const maxForVeh = getMaxOrdersForVehicle(activeDriverVehicleType || 'motorcycle');
          const primaryTagColor =
            nextStep.kind === 'rescue'
              ? 'bg-rose-500 text-white'
              : nextStep.kind === 'pickup'
                ? 'bg-amber-500 text-stone-950'
                : 'bg-emerald-500 text-stone-950';

          return (
            <div className="mb-6 bg-white/5 border border-white/10 rounded-2xl p-4 sm:p-5 text-white">
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className={cn("px-2.5 py-0.5 rounded-md text-[10px] font-black uppercase tracking-wider whitespace-nowrap shrink-0", primaryTagColor)}>
                      {nextStep.kind === 'rescue' ? 'Next: Rescue Pickup' : nextStep.kind === 'pickup' ? 'Next: Restaurant Pickup' : 'Next: Customer Drop-off'}
                    </span>
                    <span className="text-xs font-semibold text-white/60 tabular-nums">
                      Step 1 of {routeTimeline.length}
                      {nextStep.distanceKm !== null ? ` · ${nextStep.distanceKm} km away` : ''}
                      {` · ${nextStep.statusLabel}`}
                      {` · Load ${driverActiveRunCount}/${maxForVeh}`}
                    </span>
                  </div>
                  <h3 className="text-base sm:text-lg font-extrabold text-white truncate">
                    {nextStep.title}
                  </h3>
                  <p className="text-xs text-white/65 truncate">
                    {nextStep.subtitle} · {nextStep.address}
                  </p>
                </div>

                <div className="flex items-center gap-2 shrink-0 flex-wrap">
                  {typeof nextStep.lat === 'number' && typeof nextStep.lng === 'number' && (
                    <button
                      type="button"
                      onClick={() => {
                        if (nextStep.kind === 'dropoff') {
                          void buildAndShowOsmGuide('delivery');
                        } else {
                          handleFetchAndShowOsrmRoute(nextStep.lat!, nextStep.lng!, nextStep.title, nextStep.id);
                        }
                      }}
                      className="min-h-[44px] px-4 py-2.5 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl text-xs font-black uppercase tracking-wider flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <Navigation size={14} />
                      <span>OSRM Route</span>
                    </button>
                  )}
                  {nextStep.kind === 'pickup' && nextStep.isReadyPickup && nextStep.readyOrderIds && nextStep.readyOrderIds.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        nextStep.readyOrderIds?.forEach(id => void handleMarkAsPickedUp(id));
                      }}
                      className="min-h-[44px] px-4 py-2.5 bg-primary hover:opacity-90 text-white rounded-xl text-xs font-black uppercase tracking-wider flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <CheckCircle2 size={14} />
                      <span>{nextStep.readyOrderIds.length > 1 ? `Pick Up (${nextStep.readyOrderIds.length})` : 'Pick Up'}</span>
                    </button>
                  )}
                  {nextStep.kind === 'dropoff' && nextStep.order && (
                    <>
                      <button
                        type="button"
                        onClick={() => handleDriverArrived(nextStep.order!)}
                        disabled={arrivedNotifyingIds.includes(nextStep.order.id)}
                        className={cn(
                          "min-h-[44px] px-3.5 py-2.5 rounded-xl text-xs font-black uppercase tracking-wider flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer",
                          nextStep.order.driverArrivedAt
                            ? "bg-white/10 border border-white/15 text-emerald-300"
                            : "bg-amber-500 hover:bg-amber-400 text-stone-950"
                        )}
                      >
                        <BellRing size={14} />
                        <span>{nextStep.order.driverArrivedAt ? 'Outside' : "I'm Here"}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmingOrderId(nextStep.order!.id)}
                        className="min-h-[44px] px-3.5 py-2.5 bg-primary hover:opacity-90 text-white rounded-xl text-xs font-black uppercase tracking-wider flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <CheckCircle size={14} />
                        <span>PIN &amp; Deliver</span>
                      </button>
                    </>
                  )}
                </div>
              </div>

              {remainingSteps.length > 0 && (
                <div className="mt-3 pt-3 border-t border-white/10 flex items-center gap-2 overflow-x-auto pb-0.5">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-white/45 shrink-0">
                    Up Next:
                  </span>
                  {remainingSteps.map(step => (
                    <button
                      key={step.id}
                      type="button"
                      onClick={() => {
                        if (typeof step.lat === 'number' && typeof step.lng === 'number') {
                          if (step.kind === 'dropoff') void buildAndShowOsmGuide('delivery');
                          else handleFetchAndShowOsrmRoute(step.lat, step.lng, step.title, step.id);
                        }
                      }}
                      className="min-h-[36px] px-3 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-left flex items-center gap-2 shrink-0 cursor-pointer"
                    >
                      <span className="text-[11px] font-black text-amber-400 tabular-nums">{step.stepNum}.</span>
                      <span className="text-xs font-semibold text-white whitespace-nowrap">{step.title}</span>
                      <span className="text-[11px] text-white/50 whitespace-nowrap tabular-nums">
                        · {step.kind === 'pickup' ? 'Pickup' : step.kind === 'rescue' ? 'Rescue' : 'Drop'}
                        {step.distanceKm !== null ? ` · ${step.distanceKm} km` : ''}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          );
        })()}

        {viewMode === 'map' ? (() => {
          const safeAreaTopCalc = 'calc(max(env(safe-area-inset-top, 0px), var(--admin-top-padding, 0px)) + 12px)';
          const safeAreaSubTopCalc = 'calc(max(env(safe-area-inset-top, 0px), var(--admin-top-padding, 0px)) + 68px)';

          const directionsHeaderControls = activeOsmGuide ? (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  const next = !voiceNavEnabled;
                  setVoiceNavEnabled(next);
                  if (next && activeOsmGuide.steps[activeGuideStepIdx]) {
                    speakNavigationInstruction(activeOsmGuide.steps[activeGuideStepIdx].instruction, true);
                  }
                }}
                className={`min-h-[36px] px-3 py-1.5 rounded-xl text-[10px] font-black uppercase tracking-wider border flex items-center gap-1.5 transition-all cursor-pointer ${
                  voiceNavEnabled
                    ? 'bg-emerald-500/20 text-emerald-300 border-emerald-400/50'
                    : 'bg-white/5 text-white/60 border-white/10 hover:bg-white/10'
                }`}
              >
                {voiceNavEnabled ? <Volume2 size={13} /> : <VolumeX size={13} />}
                <span>{voiceNavEnabled ? 'Voice On' : 'Voice Muted'}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  const prevIdx = Math.max(0, activeGuideStepIdx - 1);
                  const step = activeOsmGuide.steps[prevIdx];
                  if (!step) return;
                  setActiveGuideStepIdx(prevIdx);
                  setStepFocusTarget({ lat: step.location[0], lng: step.location[1], seq: Date.now() });
                  if (voiceNavEnabled) speakNavigationInstruction(step.instruction, true);
                }}
                disabled={activeGuideStepIdx <= 0}
                className="min-h-[36px] min-w-[36px] p-1.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-white disabled:opacity-30 transition-all flex items-center justify-center cursor-pointer"
                title="Previous Turn"
              >
                <SkipBack size={13} />
              </button>
              <button
                type="button"
                onClick={() => {
                  const step = activeOsmGuide.steps[activeGuideStepIdx];
                  if (step) speakNavigationInstruction(step.instruction, true);
                }}
                className="min-h-[36px] px-2.5 py-1.5 rounded-xl bg-white/10 hover:bg-white/15 text-[10px] font-black uppercase tracking-wider text-emerald-300 flex items-center gap-1 transition-all cursor-pointer"
                title="Speak Current Step"
              >
                <Volume2 size={12} />
                <span>Speak</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  const nextIdx = Math.min(activeOsmGuide.steps.length - 1, activeGuideStepIdx + 1);
                  const step = activeOsmGuide.steps[nextIdx];
                  if (!step) return;
                  setActiveGuideStepIdx(nextIdx);
                  setStepFocusTarget({ lat: step.location[0], lng: step.location[1], seq: Date.now() });
                  if (voiceNavEnabled) speakNavigationInstruction(step.instruction, true);
                }}
                disabled={activeGuideStepIdx >= activeOsmGuide.steps.length - 1}
                className="min-h-[36px] min-w-[36px] p-1.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-white disabled:opacity-30 transition-all flex items-center justify-center cursor-pointer"
                title="Next Turn"
              >
                <SkipForward size={13} />
              </button>
              {pickUpPoints.length > 0 && (
                <button
                  type="button"
                  onClick={() => void buildAndShowOsmGuide('pickup', undefined, { openDrawer: true })}
                  className={`min-h-[36px] px-3 py-1.5 rounded-xl text-[10px] font-black uppercase tracking-wider border transition-all cursor-pointer ${
                    activeOsmGuide.mode === 'pickup'
                      ? 'bg-amber-500 text-stone-950 border-amber-400'
                      : 'bg-white/5 text-white/75 border-white/10 hover:bg-white/10'
                  }`}
                >
                  Pickup Route
                </button>
              )}
              {optimizedOrders.length > 0 && (
                <button
                  type="button"
                  onClick={() => void buildAndShowOsmGuide('delivery', undefined, { openDrawer: true })}
                  className={`min-h-[36px] px-3 py-1.5 rounded-xl text-[10px] font-black uppercase tracking-wider border transition-all cursor-pointer ${
                    activeOsmGuide.mode === 'delivery'
                      ? 'bg-emerald-500 text-stone-950 border-emerald-400'
                      : 'bg-white/5 text-white/75 border-white/10 hover:bg-white/10'
                  }`}
                >
                  Delivery Route
                </button>
              )}
              {pickUpPoints.length > 0 && optimizedOrders.length > 0 && (
                <button
                  type="button"
                  onClick={() => void buildAndShowOsmGuide('combined', undefined, { openDrawer: true })}
                  className={`min-h-[36px] px-3 py-1.5 rounded-xl text-[10px] font-black uppercase tracking-wider border transition-all cursor-pointer ${
                    activeOsmGuide.mode === 'combined'
                      ? 'bg-primary text-white border-primary'
                      : 'bg-white/5 text-white/75 border-white/10 hover:bg-white/10'
                  }`}
                >
                  Full Trip
                </button>
              )}
              <button
                type="button"
                onClick={() => setIsOsmGuideStepsOpen(prev => !prev)}
                className="min-h-[36px] px-3 py-1.5 rounded-xl text-[10px] font-black uppercase tracking-wider bg-white/10 hover:bg-white/15 text-white flex items-center gap-1 cursor-pointer"
              >
                {isOsmGuideStepsOpen ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
                <span>{isOsmGuideStepsOpen ? 'Hide Steps' : 'Show Steps'}</span>
              </button>
            </div>
          ) : null;

          const directionsDrawerBody = activeOsmGuide ? (
            <>
              {/* Ordered Stops Summary */}
              <div className="flex flex-wrap gap-2 py-3 border-b border-white/10">
                {activeOsmGuide.stops.map((stop, idx) => (
                  <button
                    key={`${stop.kind}-${stop.id}`}
                    type="button"
                    onClick={() => setStepFocusTarget({ lat: stop.lat, lng: stop.lng, seq: Date.now() })}
                    className={`px-3 py-1.5 rounded-xl text-left border text-[11px] flex items-center gap-2 transition-all cursor-pointer ${
                      stop.kind === 'pickup'
                        ? 'bg-amber-500/10 border-amber-500/30 text-amber-200 hover:bg-amber-500/20'
                        : 'bg-emerald-500/10 border-emerald-500/30 text-emerald-200 hover:bg-emerald-500/20'
                    }`}
                  >
                    <span className="font-black tabular-nums">{idx + 1}.</span>
                    <span className="font-bold truncate max-w-[180px]">{stop.label}</span>
                  </button>
                ))}
              </div>

              {/* Scrollable Step-by-Step Turn-by-Turn Instructions */}
              {isOsmGuideStepsOpen && (
                <div className="mt-3 space-y-2 max-h-64 sm:max-h-72 overflow-y-auto pr-1 custom-scrollbar">
                  {activeOsmGuide.steps.map((step, idx) => {
                    const isSelected = idx === activeGuideStepIdx;
                    return (
                      <button
                        key={`osm-step-${idx}`}
                        type="button"
                        onClick={() => {
                          setActiveGuideStepIdx(idx);
                          setStepFocusTarget({ lat: step.location[0], lng: step.location[1], seq: Date.now() + idx });
                          if (voiceNavEnabled) {
                            speakNavigationInstruction(step.instruction, true);
                          }
                        }}
                        className={`w-full text-left p-3 rounded-xl border transition-all flex items-center gap-3 cursor-pointer ${
                          isSelected
                            ? 'bg-emerald-500/20 border-emerald-400/60 text-white'
                            : 'bg-white/5 border-white/10 text-white/80 hover:bg-white/10'
                        }`}
                      >
                        <div className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 ${
                          isSelected ? 'bg-emerald-500 text-stone-950' : 'bg-white/10 text-emerald-400'
                        }`}>
                          {step.maneuverModifier?.includes('left') ? (
                            <CornerUpLeft size={16} />
                          ) : step.maneuverModifier?.includes('right') ? (
                            <CornerUpRight size={16} />
                          ) : step.maneuverType === 'arrive' ? (
                            <Flag size={15} />
                          ) : (
                            <ArrowUp size={16} />
                          )}
                        </div>
                        <div className="flex-1 min-w-0">
                          <div className="text-xs font-extrabold leading-snug">{step.instruction}</div>
                          {step.streetName && (
                            <div className="text-[10px] text-white/45 truncate mt-0.5">{step.streetName}</div>
                          )}
                        </div>
                        <div className="text-right shrink-0 tabular-nums">
                          <div className="text-xs font-black text-emerald-400">{formatStepDistance(step.distanceMeters)}</div>
                          {step.durationSeconds > 0 && (
                            <div className="text-[10px] text-white/40">{Math.max(1, Math.round(step.durationSeconds / 60))}m</div>
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </>
          ) : null;

          const mapShellNode = (
            <div className={isFullScreenMap ? "driver-fullscreen-map fixed inset-0 z-[9999] w-screen h-[100dvh] bg-[#0a0a0a] flex flex-col overflow-hidden" : "space-y-4"}>
              <div className={isFullScreenMap
                ? "relative flex-1 w-full h-full overflow-hidden"
                : "bg-white/5 border border-white/10 rounded-[2rem] p-0 overflow-hidden relative h-[540px] sm:h-[620px]"
              }>
                {isMounted ? (
                  <MapContainer
                    center={mapCenter}
                    zoom={13}
                    zoomSnap={0.25}
                    zoomDelta={0.5}
                    wheelPxPerZoomLevel={120}
                    bounceAtZoomLimits={false}
                    touchZoom={true}
                    doubleClickZoom={true}
                    scrollWheelZoom={true}
                    style={{ height: '100%', width: '100%', touchAction: 'none' }}
                  >
                    <TileLayer
                      url={getMapTileConfig().url}
                      attribution={getMapTileConfig().attribution}
                      maxZoom={19}
                    />
                    {currentPos && (
                      <Marker position={currentPos} icon={driverIcon} zIndexOffset={1000}>
                        <Popup>Your Current Location</Popup>
                      </Marker>
                    )}

                  {/* All Signed Store Partners (compact tap-to-reveal pins) */}
                  <SignedStoreMarkers
                    restaurants={restaurants}
                    highlightId={activeOsmGuide?.targetRestaurantId}
                    onNavigateOsrm={handleStoreMarkerNavigateOsrm}
                  />

                  {/* Highlighted In-App OSM / OSRM Route Polyline */}
                  {activeOsmGuide && activeOsmGuide.coordinates.length > 0 && (
                    <>
                      <Polyline
                        positions={activeOsmGuide.coordinates}
                        color="#022c22"
                        weight={10}
                        opacity={0.75}
                      />
                      <Polyline
                        positions={activeOsmGuide.coordinates}
                        color="#10b981"
                        weight={5}
                        opacity={1}
                      />
                      {activeOsmGuide.steps[activeGuideStepIdx] && (
                        <Marker
                          position={activeOsmGuide.steps[activeGuideStepIdx].location}
                          icon={turnFocusIcon}
                        >
                          <Popup>
                            <div className="p-1.5 text-stone-900 font-sans min-w-[160px]">
                              <div className="text-[10px] font-black uppercase text-emerald-700 mb-0.5">
                                Step {activeGuideStepIdx + 1} of {activeOsmGuide.steps.length}
                              </div>
                              <div className="text-xs font-bold leading-snug">
                                {activeOsmGuide.steps[activeGuideStepIdx].instruction}
                              </div>
                              <div className="text-[10px] text-stone-500 mt-1">
                                {formatStepDistance(activeOsmGuide.steps[activeGuideStepIdx].distanceMeters)}
                              </div>
                            </div>
                          </Popup>
                        </Marker>
                      )}
                    </>
                  )}

                  {/* Red OSRM Detour Preview Line when an add-on order offer arrives during an active run */}
                  {redDetourPreview && redDetourPreview.coordinates.length > 1 && (
                    <>
                      <Polyline
                        positions={redDetourPreview.coordinates}
                        color="#7f1d1d"
                        weight={10}
                        opacity={0.55}
                      />
                      <Polyline
                        positions={redDetourPreview.coordinates}
                        color="#ef4444"
                        weight={5}
                        dashArray="10, 8"
                        opacity={1}
                      />
                      {redDetourPreview.targetStopPoints.map((tp, tIdx) => (
                        <Marker
                          key={`detour-pt-${tIdx}`}
                          position={[tp.lat, tp.lng]}
                          icon={detourStopIcon}
                        >
                          <Popup>
                            <div className="p-1 text-stone-900 font-sans text-xs font-bold">
                              {tp.label}
                            </div>
                          </Popup>
                        </Marker>
                      ))}
                    </>
                  )}

                  {/* Pickup Point Markers numbered continuously 1..N */}
                  {pickUpPoints.map((point, pIdx) => {
                    const stepNum = stopNumberMap.get(`pickup:${point.id}`) ?? (pIdx + 1);
                    return point.lat && point.lng ? (
                      <Marker
                        key={`pickup-${point.id}`}
                        position={[point.lat, point.lng]}
                        icon={getPickupStopIcon(stepNum, 'pickup')}
                        zIndexOffset={600}
                      >
                        <Popup>
                          <div className="p-2.5 min-w-[180px] text-stone-900 font-sans">
                            <div className="text-[10px] font-black uppercase text-amber-600 mb-0.5">
                              Stop #{stepNum} · Pickup
                            </div>
                            <div className="font-extrabold text-xs text-stone-950 uppercase mb-1">{point.name}</div>
                            <div className="text-[10px] text-stone-500 mb-3">{point.address}</div>
                            <div className="flex flex-col gap-1 mb-3 bg-stone-100 p-2 rounded-lg">
                              <div className="flex justify-between items-center text-[10px] font-bold">
                                <span className="text-stone-500">TOTAL ORDERS:</span>
                                <span className="text-stone-900">{point.orderCount}</span>
                              </div>
                              <div className="flex justify-between items-center text-[10px] font-bold">
                                <span className="text-stone-500">READY FOR PICKUP:</span>
                                <span className="text-emerald-600 font-black">{point.readyCount}</span>
                              </div>
                            </div>
                            <div className="flex flex-col gap-1.5">
                              <button
                                onClick={() => handleFetchAndShowOsrmRoute(point.lat!, point.lng!, point.name, point.id)}
                                className="w-full py-2 bg-emerald-600 text-white rounded-lg text-[9px] font-black uppercase tracking-widest hover:bg-emerald-500 transition-all flex items-center justify-center gap-1.5 shadow-sm"
                              >
                                <Navigation size={10} />
                                Show In-App OSM Guide
                              </button>
                              <button
                                onClick={() => handleOpenSingleDestination(point.lat!, point.lng!)}
                                className="w-full py-1.5 bg-stone-900 text-white rounded-lg text-[9px] font-bold uppercase tracking-widest hover:bg-stone-800 transition-all flex items-center justify-center gap-1.5"
                              >
                                <ExternalLink size={10} />
                                Google Maps
                              </button>
                            </div>
                          </div>
                        </Popup>
                      </Marker>
                    ) : null;
                  })}

                  {/* Roadside Rescue Pickup Markers numbered continuously */}
                  {rescuePickupGroups.map((group, gIdx) => {
                    const stepNum = stopNumberMap.get(`rescue:${group.groupKey}`) ?? (gIdx + 1);
                    return group.pickupLocation && typeof group.pickupLocation.lat === 'number' && typeof group.pickupLocation.lng === 'number' ? (
                      <Marker
                        key={`rescue-pickup-${group.groupKey}`}
                        position={[group.pickupLocation.lat, group.pickupLocation.lng]}
                        icon={getPickupStopIcon(stepNum, 'rescue')}
                        zIndexOffset={650}
                      >
                        <Popup>
                          <div className="p-2.5 min-w-[200px] text-stone-900 font-sans">
                            <div className="font-black text-xs text-rose-700 uppercase mb-1">Stop #{stepNum} · Rescue Pickup</div>
                            <div className="text-[11px] font-bold text-stone-900">{group.fromDriverName}</div>
                            <div className="text-[10px] text-stone-600 mb-2">{group.pickupLocation.address}</div>
                            <button
                              type="button"
                              onClick={() => handleFetchAndShowOsrmRoute(group.pickupLocation!.lat, group.pickupLocation!.lng, `Rescue Pickup (${group.fromDriverName})`, group.groupKey)}
                              className="w-full py-2 bg-emerald-600 text-white rounded-lg text-[9px] font-black uppercase tracking-widest hover:bg-emerald-500 transition-all flex items-center justify-center gap-1.5 shadow-sm"
                            >
                              <Navigation size={10} />
                              OSRM Route to Stranded Driver
                            </button>
                          </div>
                        </Popup>
                      </Marker>
                    ) : null;
                  })}

                  {optimizedOrders.map((order, idx) => {
                    const stepNum = stopNumberMap.get(`drop:${order.id}`) ?? (pickUpPoints.length + idx + 1);
                    return (
                    <Marker
                      key={order.id}
                      position={[order.location.lat, order.location.lng]}
                      icon={getOrderIcon(stepNum - 1)}
                      zIndexOffset={550}
                    >
                      <Popup>
                        <div className="p-2 text-stone-900 min-w-[200px]">
                          <div className="text-[10px] font-black uppercase text-teal-700 mb-0.5">
                            Stop #{stepNum} · Drop-off
                          </div>
                          <div className="font-extrabold text-sm mb-0.5">{order.customerName}</div>
                          <div className="text-[10px] text-stone-500 mb-2 leading-tight">{order.location.address}</div>

                          <button
                            onClick={() => handleDriverArrived(order)}
                            disabled={arrivedNotifyingIds.includes(order.id)}
                            className={`w-full py-1.5 px-2 rounded-lg text-[10px] font-black uppercase tracking-wider mb-2 flex items-center justify-center gap-1.5 shadow-sm transition-all cursor-pointer ${
                              order.driverArrivedAt
                                ? 'bg-emerald-600 text-white'
                                : 'bg-amber-500 hover:bg-amber-600 text-white animate-pulse'
                            }`}
                          >
                            <BellRing size={12} />
                            <span>{order.driverArrivedAt ? "✓ Outside (Notified)" : "📍 I'm Here (Notify Phone)"}</span>
                          </button>

                          <div className="flex gap-2">
                            <button
                              onClick={() => sendArrivalWhatsApp(order.customerPhone, order.customerName, order.id, order.deliveryPin)}
                              className="flex-1 py-1.5 bg-[#25D366] text-white rounded-lg text-[10px] font-bold flex items-center justify-center gap-1 hover:opacity-90"
                              title="WhatsApp Chat"
                            >
                              <MessageSquare size={13} />
                              WhatsApp
                            </button>
                            <button
                              onClick={() => callCustomer(order.customerPhone)}
                              className="flex-1 py-1.5 bg-primary text-white rounded-lg text-[10px] font-bold flex items-center justify-center gap-1 hover:opacity-90"
                              title="Call Customer"
                            >
                              <Phone size={13} />
                              Call
                            </button>
                          </div>
                        </div>
                      </Popup>
                    </Marker>
                    );
                  })}

                  {/* Dashed preview line for active deliveries when full OSM guide hasn't been opened yet */}
                  {!activeOsmGuide && currentPos && optimizedOrders.length > 0 && (
                    <Polyline
                      positions={[
                        currentPos,
                        ...optimizedOrders
                          .filter(o => o.location && typeof o.location.lat === 'number' && !isNaN(o.location.lat))
                          .map(o => [o.location.lat, o.location.lng] as [number, number])
                      ].filter(p => p && typeof p[0] === 'number' && !isNaN(p[0]))}
                      color="#005f73"
                      weight={3}
                      dashArray="10, 10"
                      opacity={0.6}
                    />
                  )}

                  <MapStabilityController
                    center={mapCenter}
                    zoom={13}
                    isDefaultCenter={!hasRealMapCenter}
                    focusVersion={routeFocusState.version}
                    focusPoints={routeFocusState.points}
                    stepFocusTarget={stepFocusTarget}
                    isFullScreenMap={isFullScreenMap}
                    savedViewportRef={lastMapViewportRef}
                  />
                </MapContainer>
              ) : (
                <div className="flex flex-col items-center justify-center h-full gap-2 text-white/40">
                  <Loader2 className="animate-spin text-primary" size={40} />
                  <span className="text-[10px] font-bold uppercase tracking-widest">Loading Map...</span>
                </div>
              )}

              {/* Full-Screen Close Button / Expand Map Control */}
              <div
                onTouchStart={(e) => e.stopPropagation()}
                onWheel={(e) => e.stopPropagation()}
                style={isFullScreenMap ? { top: safeAreaTopCalc } : undefined}
                className="absolute top-3 right-3 z-[1050] flex items-center gap-2"
              >
                {isFullScreenMap ? (
                  <button
                    type="button"
                    onClick={() => setIsFullScreenMap(false)}
                    className="min-h-[44px] px-4 py-2 rounded-2xl bg-stone-950/95 hover:bg-stone-900 border border-white/25 text-white font-black text-xs uppercase tracking-wider flex items-center gap-1.5 shadow-2xl cursor-pointer whitespace-nowrap shrink-0"
                    title="Close Full-Screen Map"
                  >
                    <X size={16} />
                    <span>Close</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => setIsFullScreenMap(true)}
                    className="min-h-[44px] px-3.5 py-2 rounded-xl bg-stone-950/90 hover:bg-stone-900 border border-white/15 text-white font-bold text-[11px] uppercase tracking-wider flex items-center gap-1.5 shadow-xl cursor-pointer whitespace-nowrap shrink-0"
                    title="Open Full-Screen Map"
                  >
                    <Maximize2 size={14} />
                    <span>Full Screen</span>
                  </button>
                )}
              </div>

              {/* Compact Next-Turn OSM HUD Banner when an In-App OSM Guide is active */}
              {activeOsmGuide && (
                <div
                  onTouchStart={(e) => e.stopPropagation()}
                  onWheel={(e) => e.stopPropagation()}
                  style={isFullScreenMap ? { top: safeAreaTopCalc } : undefined}
                  className={cn(
                    "absolute top-3 left-14 z-[1000] bg-stone-950/95 text-white border border-emerald-500/50 px-3.5 py-2.5 rounded-2xl shadow-2xl backdrop-blur-md",
                    isFullScreenMap ? "right-28 sm:right-auto sm:max-w-md" : "right-32 sm:right-auto sm:max-w-md"
                  )}
                >
                  <div className="flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        const stepText = activeOsmGuide.steps[activeGuideStepIdx]?.instruction || activeOsmGuide.title;
                        speakNavigationInstruction(stepText, true);
                      }}
                      className="flex items-center gap-2 min-w-0 flex-1 text-left"
                      title="Tap to speak direction aloud"
                    >
                      <div className="w-7 h-7 rounded-xl bg-emerald-500 text-stone-950 flex items-center justify-center shrink-0">
                        {activeOsmGuide.steps[activeGuideStepIdx]?.maneuverModifier?.includes('left') ? (
                          <CornerUpLeft size={16} />
                        ) : activeOsmGuide.steps[activeGuideStepIdx]?.maneuverModifier?.includes('right') ? (
                          <CornerUpRight size={16} />
                        ) : activeOsmGuide.steps[activeGuideStepIdx]?.maneuverType === 'arrive' ? (
                          <Flag size={15} />
                        ) : (
                          <ArrowUp size={16} />
                        )}
                      </div>
                      <div className="min-w-0">
                        <div className="text-[10px] font-black uppercase tracking-wider text-emerald-400 truncate tabular-nums">
                          {activeOsmGuide.distanceKm} km · ~{activeOsmGuide.durationMins} mins · {activeOsmGuide.stops.length} stop{activeOsmGuide.stops.length > 1 ? 's' : ''}
                        </div>
                        <div className="text-xs font-extrabold text-white truncate">
                          {activeOsmGuide.steps[activeGuideStepIdx]?.instruction || activeOsmGuide.title}
                        </div>
                      </div>
                    </button>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          const next = !voiceNavEnabled;
                          setVoiceNavEnabled(next);
                          if (next && activeOsmGuide.steps[activeGuideStepIdx]) {
                            speakNavigationInstruction(activeOsmGuide.steps[activeGuideStepIdx].instruction, true);
                          }
                        }}
                        className={`p-1.5 rounded-lg transition-all ${
                          voiceNavEnabled
                            ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-400/40'
                            : 'bg-white/10 text-white/50 hover:text-white'
                        }`}
                        title={voiceNavEnabled ? 'Mute Voice Guidance' : 'Enable Voice Guidance'}
                      >
                        {voiceNavEnabled ? <Volume2 size={14} /> : <VolumeX size={14} />}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const pts: [number, number][] = [
                            ...activeOsmGuide.coordinates,
                            ...activeOsmGuide.stops.map(s => [s.lat, s.lng] as [number, number])
                          ];
                          setRouteFocusState(prev => ({ version: prev.version + 1, points: pts }));
                        }}
                        className="p-1.5 bg-white/10 hover:bg-white/20 rounded-lg text-emerald-300 transition-all"
                        title="Fit Full Route"
                      >
                        <Crosshair size={14} />
                      </button>
                      {!isFullScreenMap && (
                        <button
                          type="button"
                          onClick={() => {
                            stopVoiceGuidance();
                            setActiveOsmGuide(null);
                            setIsOsmDirectionsDrawerOpen(false);
                          }}
                          className="p-1.5 bg-white/10 hover:bg-white/20 rounded-lg text-white/70 hover:text-white transition-all"
                          title="Clear OSM Guide"
                        >
                          <X size={14} />
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              )}

              {isLoadingOsrmRoute && (
                <div
                  style={isFullScreenMap ? { top: safeAreaSubTopCalc } : undefined}
                  className="absolute top-16 right-3 z-[1000] bg-stone-950/90 text-white border border-emerald-500/30 px-4 py-2.5 rounded-2xl shadow-xl backdrop-blur-md flex items-center gap-2.5"
                >
                  <Loader2 className="animate-spin text-emerald-400" size={16} />
                  <span className="text-[11px] font-bold text-stone-200 uppercase tracking-wider">Updating OSRM Route...</span>
                </div>
              )}

              {osmGuideError && (
                <div
                  style={isFullScreenMap ? { top: safeAreaSubTopCalc } : undefined}
                  className="absolute top-16 right-3 z-[1000] bg-rose-950/95 text-rose-100 border border-rose-500/40 px-3.5 py-2.5 rounded-xl shadow-xl max-w-xs text-xs font-semibold flex items-center gap-2"
                >
                  <AlertCircle size={15} className="text-rose-400 shrink-0" />
                  <span className="flex-1">{osmGuideError}</span>
                  <button type="button" onClick={() => setOsmGuideError(null)} className="text-rose-300 hover:text-white">
                    <X size={14} />
                  </button>
                </div>
              )}

              {/* Fuel-Efficient Route Overlay Card (shown when OSM Guide isn't drawn yet) */}
              {!activeOsmGuide && (
                <div
                  onTouchStart={(e) => e.stopPropagation()}
                  onWheel={(e) => e.stopPropagation()}
                  style={isFullScreenMap ? { top: safeAreaSubTopCalc } : undefined}
                  className="absolute top-16 right-3 z-[1000] bg-[#141414]/92 backdrop-blur-md p-3 sm:p-4 rounded-2xl shadow-xl border border-white/10 w-56 sm:w-72 text-white"
                >
                  <button
                    type="button"
                    onClick={() => setIsRoutePanelCollapsed(prev => !prev)}
                    className="w-full flex items-center justify-between gap-2 text-left"
                  >
                    <span className="text-xs sm:text-sm font-extrabold text-white flex items-center gap-1.5">
                      <RouteIcon size={15} className="text-primary shrink-0" />
                      <span className="truncate">Stops ({pickUpPoints.length + optimizedOrders.length})</span>
                    </span>
                    <span className="text-white/60 shrink-0">
                      {isRoutePanelCollapsed ? <ChevronDown size={15} /> : <ChevronUp size={15} />}
                    </span>
                  </button>

                  {!isRoutePanelCollapsed && (
                    <div className="mt-2.5">
                      <div className="space-y-1.5 max-h-36 overflow-y-auto pr-1 custom-scrollbar">
                        {pickUpPoints.map((point, pIdx) => {
                          const sNum = stopNumberMap.get(`pickup:${point.id}`) ?? (pIdx + 1);
                          return (
                            <div key={`hud-pickup-${point.id}`} className="flex items-center gap-2 p-2 bg-amber-500/10 rounded-lg border border-amber-500/25">
                              <div className="w-5 h-5 bg-amber-600 text-white rounded-md flex items-center justify-center text-[10px] font-black shrink-0 tabular-nums">
                                {sNum}
                              </div>
                              <div className="flex-1 min-w-0">
                                <div className="text-[10px] font-bold text-amber-200 truncate">{point.name}</div>
                                <div className="text-[9px] text-white/50 truncate">{point.orderCount} pickup order{point.orderCount > 1 ? 's' : ''}</div>
                              </div>
                            </div>
                          );
                        })}
                        {optimizedOrders.map((order, idx) => {
                          const sNum = stopNumberMap.get(`drop:${order.id}`) ?? (pickUpPoints.length + idx + 1);
                          return (
                            <div key={order.id} className="flex items-center gap-2 p-2 bg-white/5 rounded-lg border border-white/10">
                              <div className="w-5 h-5 bg-primary text-white rounded-full flex items-center justify-center text-[10px] font-bold shrink-0 tabular-nums">
                                {sNum}
                              </div>
                              <div className="flex-1 min-w-0">
                                <div id={`driver-seq-name-${order.id}`} className="text-[10px] sm:text-[11px] font-bold text-white truncate">#{order.id.slice(-6).toUpperCase()} - {order.customerName}</div>
                                <div className="text-[9px] text-white/40 truncate">{order.location.postalCode}</div>
                              </div>
                            </div>
                          );
                        })}
                        {pickUpPoints.length === 0 && optimizedOrders.length === 0 && (
                          <p className="text-[10px] text-white/45 py-1">No active pickup or delivery stops yet.</p>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Compact Floating Add-On Offer Bar inside Full-Screen Map with Red Detour Metrics */}
              {isFullScreenMap && activeOffer && (() => {
                const totalSecs = activeOffer.assignmentOfferDurationSeconds || (activeOffer.assignmentCandidateHqId ? 120 : 60);
                const countdown = offerRemainingSeconds ?? totalSecs;
                const detourInfo = redDetourPreview && redDetourPreview.offerId === activeOffer.id
                  ? `+${redDetourPreview.extraKm} km · +${redDetourPreview.extraMinutes} min red detour`
                  : (driverActiveRunCount > 0 ? 'Calculating red OSRM detour...' : 'Ready for immediate route launch');
                return (
                  <div
                    onTouchStart={(e) => e.stopPropagation()}
                    onWheel={(e) => e.stopPropagation()}
                    className="absolute bottom-3 left-3 right-3 sm:left-1/2 sm:-translate-x-1/2 sm:max-w-xl z-[1060] bg-stone-950/95 border border-red-500/50 backdrop-blur-md rounded-2xl p-3 text-white shadow-2xl"
                  >
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2 text-[10px] font-black uppercase tracking-wider text-red-400 tabular-nums">
                          <span>{driverActiveRunCount > 0 ? 'Add-On Request · Red Line' : 'New Request'}</span>
                          <span className="text-white/40">·</span>
                          <span className="text-amber-300">{countdown}s</span>
                          <span className="text-white/40">·</span>
                          <span className="text-emerald-400">{formatCurrency(activeOffer.totalAmount)}</span>
                        </div>
                        <div className="text-sm font-black text-white truncate mt-0.5">
                          {activeOffer.restaurantName} → {activeOffer.location?.address || 'Customer'}
                        </div>
                        <div className="text-[11px] font-bold text-red-300 truncate tabular-nums">
                          {detourInfo}
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleRejectOffer(activeOffer.id)}
                          className="min-h-[44px] px-4 py-2 bg-white/10 hover:bg-white/15 border border-white/15 text-white text-xs font-bold uppercase tracking-wider rounded-xl cursor-pointer whitespace-nowrap"
                        >
                          Decline
                        </button>
                        <button
                          type="button"
                          onClick={() => handleAcceptOffer(activeOffer.id)}
                          className="min-h-[44px] px-5 py-2 bg-amber-500 hover:bg-amber-400 text-stone-950 text-xs font-black uppercase tracking-wider rounded-xl shadow-lg cursor-pointer whitespace-nowrap"
                        >
                          {driverActiveRunCount > 0 ? 'Add to Run' : 'Accept'}
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })()}

              {/* Bottom Map Action Buttons (hidden when floating offer bar or directions drawer occupies full-screen bottom) */}
              {!(isFullScreenMap && activeOffer) && !(isFullScreenMap && activeOsmGuide && isOsmDirectionsDrawerOpen) && (
                <div
                  onTouchStart={(e) => e.stopPropagation()}
                  onWheel={(e) => e.stopPropagation()}
                  style={isFullScreenMap ? { bottom: 'calc(env(safe-area-inset-bottom, 0px) + 12px)' } : undefined}
                  className="absolute bottom-3 left-3 right-3 sm:left-auto sm:bottom-5 sm:right-5 z-[1000] flex flex-row sm:flex-col gap-2"
                >
                  <button
                    type="button"
                    onClick={handleOpenInAppOsmDirections}
                    disabled={(optimizedOrders.length === 0 && pickUpPoints.length === 0 && !activeOsmGuide) || isLoadingOsrmRoute}
                    className={cn(
                      "flex-1 sm:flex-none min-h-[44px] flex items-center justify-center gap-2 px-3 sm:px-5 py-3 rounded-xl sm:rounded-2xl font-black text-[10px] sm:text-xs uppercase tracking-wider shadow-2xl disabled:opacity-40 transition-all cursor-pointer",
                      isOsmDirectionsDrawerOpen && activeOsmGuide
                        ? "bg-emerald-500 text-stone-950 border border-emerald-400"
                        : "bg-[#141414]/95 border border-emerald-500/45 text-emerald-300 hover:bg-emerald-500/15"
                    )}
                  >
                    <Navigation size={15} className="shrink-0" />
                    <span className="truncate whitespace-nowrap">IN-APP OSM OPTIMIZED DIRECTIONS</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleOpenDirections}
                    disabled={(optimizedOrders.length === 0 && pickUpPoints.length === 0) || isLoadingOsrmRoute}
                    className="flex-1 sm:flex-none min-h-[44px] bg-emerald-600 hover:bg-emerald-500 text-white flex items-center justify-center gap-2 px-3 sm:px-5 py-3 rounded-xl sm:rounded-2xl font-black text-[10px] sm:text-xs uppercase tracking-wider shadow-2xl shadow-emerald-950/50 disabled:opacity-40 transition-all cursor-pointer"
                  >
                    {isLoadingOsrmRoute ? <Loader2 size={16} className="animate-spin shrink-0" /> : <RouteIcon size={16} className="shrink-0" />}
                    <span className="truncate whitespace-nowrap">OSM Optimized Route</span>
                  </button>
                </div>
              )}

              {/* Full-Screen Bottom Slide-Up Directions Drawer (appears ONLY when IN-APP OSM OPTIMIZED DIRECTIONS is pressed) */}
              {isFullScreenMap && activeOsmGuide && isOsmDirectionsDrawerOpen && (
                <div
                  onTouchStart={(e) => e.stopPropagation()}
                  onWheel={(e) => e.stopPropagation()}
                  className="absolute inset-x-0 bottom-0 z-[1080] max-h-[68vh] flex flex-col bg-[#141414]/98 backdrop-blur-xl border-t border-emerald-500/40 rounded-t-3xl text-white shadow-2xl"
                >
                  <div className="pt-2.5 pb-1 flex justify-center shrink-0">
                    <div className="w-10 h-1.5 rounded-full bg-white/25" />
                  </div>
                  <div className="px-4 sm:px-5 pb-3 border-b border-white/10 flex flex-col gap-3 shrink-0">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 text-emerald-400 text-[10px] font-black uppercase tracking-widest mb-1">
                          <Navigation size={13} />
                          <span>In-App OSM Optimized Directions</span>
                          {activeOsmGuide.isStraightLineFallback && (
                            <span className="px-2 py-0.5 bg-amber-500/20 text-amber-300 rounded text-[9px]">Direct Bearing</span>
                          )}
                        </div>
                        <h3 className="text-base font-black text-white truncate">{activeOsmGuide.title}</h3>
                        <div className="flex flex-wrap items-center gap-2.5 text-xs text-white/70 font-bold mt-1 tabular-nums">
                          <span className="text-emerald-400">{activeOsmGuide.distanceKm} km total</span>
                          <span className="text-white/30">•</span>
                          <span>~{activeOsmGuide.durationMins} mins drive</span>
                          <span className="text-white/30">•</span>
                          <span>{activeOsmGuide.stops.length} stop{activeOsmGuide.stops.length > 1 ? 's' : ''}</span>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setIsOsmDirectionsDrawerOpen(false)}
                        className="min-h-[44px] px-3.5 py-2 rounded-2xl bg-white/10 hover:bg-white/20 border border-white/15 text-white font-black text-xs uppercase tracking-wider flex items-center gap-1.5 shrink-0 cursor-pointer"
                        title="Close Directions Drawer"
                      >
                        <X size={15} />
                        <span>Close</span>
                      </button>
                    </div>
                    {directionsHeaderControls}
                  </div>
                  <div className="px-4 sm:px-5 pb-[calc(1rem+env(safe-area-inset-bottom,0px))] overflow-y-auto custom-scrollbar">
                    {directionsDrawerBody}
                  </div>
                </div>
              )}
            </div>

            {/* Embedded In-App OSM Route Guide Panel (appears ONLY when IN-APP OSM OPTIMIZED DIRECTIONS is pressed) */}
            {!isFullScreenMap && activeOsmGuide && isOsmDirectionsDrawerOpen && (
              <div className="bg-[#141414] border border-emerald-500/30 rounded-[2rem] p-5 text-white shadow-2xl">
                <div className="flex flex-col gap-3 pb-4 border-b border-white/10">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 text-emerald-400 text-[10px] font-black uppercase tracking-widest mb-1">
                        <Navigation size={13} />
                        <span>In-App OSM Optimized Directions</span>
                        {activeOsmGuide.isStraightLineFallback && (
                          <span className="px-2 py-0.5 bg-amber-500/20 text-amber-300 rounded text-[9px]">Direct Bearing</span>
                        )}
                      </div>
                      <h3 className="text-base sm:text-lg font-black text-white">{activeOsmGuide.title}</h3>
                      <div className="flex flex-wrap items-center gap-3 text-xs text-white/70 font-bold mt-1 tabular-nums">
                        <span className="text-emerald-400">{activeOsmGuide.distanceKm} km total</span>
                        <span className="text-white/30">•</span>
                        <span>~{activeOsmGuide.durationMins} mins drive</span>
                        <span className="text-white/30">•</span>
                        <span>{activeOsmGuide.stops.length} stop{activeOsmGuide.stops.length > 1 ? 's' : ''}</span>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setIsOsmDirectionsDrawerOpen(false)}
                      className="min-h-[44px] px-3.5 py-2 rounded-xl bg-white/10 hover:bg-white/20 border border-white/15 text-white font-black text-xs uppercase tracking-wider flex items-center gap-1.5 shrink-0 cursor-pointer"
                      title="Close Directions Section"
                    >
                      <X size={15} />
                      <span>Close</span>
                    </button>
                  </div>
                  {directionsHeaderControls}
                </div>
                {directionsDrawerBody}
              </div>
            )}
          </div>
          );

          return isFullScreenMap && typeof document !== 'undefined'
            ? createPortal(mapShellNode, document.body)
            : mapShellNode;
        })() : viewMode === 'earnings' ? (
          <motion.div
            initial={{ opacity: 0, y: 15 }}
            animate={{ opacity: 1, y: 0 }}
            className="space-y-8 animate-in duration-300"
          >
            {/* Header / Stats Grid */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
              <div className="bg-gradient-to-br from-primary/30 to-transparent border border-primary/20 p-8 rounded-[2rem] relative overflow-hidden">
                <div className="absolute top-0 right-0 w-32 h-32 bg-primary/10 rounded-full blur-2xl pointer-events-none" />
                <span className="text-[10px] font-black uppercase tracking-widest text-primary block mb-2">Total Amount Due</span>
                <h2 className="text-4xl font-black italic tracking-tight text-white mb-1">
                  {formatCurrency(earningsInfo.totalDue)}
                </h2>
                <p className="text-white/40 text-[10px] font-bold uppercase tracking-wider">
                  Payout Method: Thursday Weekly ERP / CSV EFT Batch
                </p>
                {earningsInfo.totalCodDeductionDue > 0 && (
                  <p className="text-amber-300 text-[10px] font-bold mt-1.5">
                    Includes -{formatCurrency(earningsInfo.totalCodDeductionDue)} COD 5% platform fee offset
                    {earningsInfo.carriedCodDebtBalance > 0
                      ? ` (${formatCurrency(earningsInfo.carriedCodDebtBalance)} carried to next online payouts)`
                      : ''}
                  </p>
                )}
              </div>

              <div className="bg-white/5 border border-white/10 p-8 rounded-[2rem] relative overflow-hidden">
                <span className="text-[10px] font-black uppercase tracking-widest text-stone-400 block mb-2">Unpaid Runs / Deliveries</span>
                <h2 className="text-4xl font-black italic tracking-tight text-white mb-1">
                  {earningsInfo.unpaidRunsCount}
                </h2>
                <p className="text-white/40 text-[10px] font-bold uppercase tracking-wider">
                  {earningsInfo.unpaidOrdersCount} orders total
                </p>
              </div>

              <div className="bg-white/5 border border-white/10 p-8 rounded-[2rem] flex flex-col justify-between">
                <div>
                  <h3 className="text-xs font-black text-white uppercase tracking-wider mb-2 flex items-center gap-1.5">
                    <Info size={13} className="text-primary" /> Payout Structure (Pricing Config)
                  </h3>
                  <ul className="space-y-1 text-[11px] font-semibold text-white/60">
                    <li className="flex justify-between">
                      <span>Single Order Base (≤ 3 km):</span>
                      <span className="text-white font-bold">{formatCurrency(effectiveDriverRates.baseFee)} / order</span>
                    </li>
                    <li className="flex justify-between">
                      <span>Batched Order Base (≤ 3 km):</span>
                      <span className="text-amber-300 font-bold">{formatCurrency(Math.min(effectiveDriverRates.baseFee, 20))} / order</span>
                    </li>
                    <li className="flex justify-between gap-2">
                      <span>Per KM Tiers (&gt; 3 km):</span>
                      <span className="text-white font-bold text-right tabular-nums">
                        +{formatCurrency(effectiveDriverRates.perKmRate)}/km (3–8) · +{formatCurrency(effectiveDriverRates.perKmRate + 1)}/km (8–15) · +{formatCurrency(effectiveDriverRates.perKmRate + 2)}/km (&gt;15)
                      </span>
                    </li>
                    <li className="flex justify-between">
                      <span>Platform Share:</span>
                      <span className="text-amber-400 font-bold">5% (You keep 95% + 85% tips)</span>
                    </li>
                  </ul>
                </div>
                <div className="pt-4 border-t border-white/5 text-[9px] text-white/30 font-bold uppercase tracking-wider">
                  Fallback flat fee: {formatCurrency(effectiveDriverRates.fallbackFee)} (when GPS distance unavailable)
                </div>
              </div>
            </div>

            {/* Unpaid Runs */}
            <div>
              <div className="flex items-center gap-2 mb-6">
                <div className="p-2 bg-primary text-white rounded-lg shadow-sm">
                  <Clock size={18} />
                </div>
                <div>
                  <h2 className="text-lg font-black text-white uppercase tracking-tight italic">Pending Deliveries</h2>
                  <p className="text-[10px] text-white/40 font-bold uppercase tracking-widest">Awaiting transfer from owner</p>
                </div>
                <div className="h-px flex-1 bg-white/10 ml-2" />
              </div>

              {earningsInfo.unpaidRuns.length === 0 ? (
                <div className="text-center py-16 bg-white/5 border border-dashed border-white/10 rounded-[2rem]">
                  <div className="w-16 h-16 bg-white/5 border border-white/10 rounded-full flex items-center justify-center mx-auto mb-4">
                    <Award size={32} className="text-white/20" />
                  </div>
                  <h3 className="text-md font-bold text-white mb-1 uppercase tracking-tight">All Caught Up!</h3>
                  <p className="text-white/40 text-xs max-w-xs mx-auto">You have no unpaid completed deliveries right now.</p>
                </div>
              ) : (
                <div className="space-y-4">
                  {earningsInfo.unpaidRuns.map((run, runIdx) => (
                    <div key={run.id} className="bg-white/5 border border-white/10 rounded-[2rem] p-6 hover:border-white/15 transition-all">
                      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 pb-4 border-b border-white/5 mb-4">
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="text-xs font-black text-primary uppercase tracking-widest">
                              Delivery Run #{earningsInfo.unpaidRuns.length - runIdx}
                            </span>
                            <span className="px-2 py-0.5 bg-amber-500/10 border border-amber-500/20 text-amber-500 text-[8px] font-black uppercase rounded-md">
                              Pending payout
                            </span>
                          </div>
                          <span className="text-[11px] font-semibold text-white/50 block mt-1">
                            Completed: {new Date(run.timeEnd).toLocaleString('en-ZA', { dateStyle: 'medium', timeStyle: 'short' })}
                          </span>
                        </div>
                        <div className="text-right">
                          <span className={cn(
                            'text-2xl font-black block',
                            run.payout < 0 ? 'text-amber-400' : 'text-white'
                          )}>
                            {run.payout < 0 ? `-${formatCurrency(Math.abs(run.payout))}` : formatCurrency(run.payout)}
                          </span>
                          <span className="text-[9px] text-white/40 font-bold uppercase tracking-widest block">
                            {run.orders.length} order{run.orders.length > 1 ? 's' : ''} in batch
                          </span>
                          {run.codOrdersCount > 0 && run.onlineOrdersCount === 0 ? (
                            <span className="text-[9px] text-amber-400 font-extrabold uppercase tracking-widest block mt-0.5">
                              💵 COD Delivery • 5% Platform Offset
                            </span>
                          ) : run.orders.some(o => (o as any).driverVehicleType === 'car') ? (
                            <div className="text-[9px] text-emerald-400 font-extrabold uppercase mt-0.5">
                              🚗 Car Delivery • Pricing Config (95% net)
                            </div>
                          ) : (
                            <span className="text-[9px] text-white/30 font-bold uppercase tracking-widest block mt-0.5">
                              🛵 Delivery Pricing Config (95% net)
                            </span>
                          )}
                        </div>
                      </div>

                      {/* Detailed Pricing Transparency Breakdown */}
                      <div className="bg-white/[0.02] border border-white/5 rounded-2xl p-4 mb-4 grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs font-semibold text-white/70">
                        <div className="space-y-1.5">
                          <span className="text-[9px] font-black uppercase text-white/40 tracking-widest block mb-1">Fee Breakdown</span>
                          <div className="flex justify-between">
                            <span className="text-white/50">
                              {run.orders.length > 1 || (run.batchBasePlatformShare ?? 0) > 0
                                ? 'Batched Base Fee (R20 max/order ≤ 3km):'
                                : 'OSM Base Fee (First 3km):'}
                            </span>
                            <span className="text-white font-bold">{formatCurrency(run.basePayout)}</span>
                          </div>
                          {(run.batchBasePlatformShare ?? 0) > 0 && (
                            <div className="flex justify-between text-amber-400/90">
                              <span>Platform Batch Base Retention (R5/order):</span>
                              <span className="font-bold">{formatCurrency(run.batchBasePlatformShare || 0)}</span>
                            </div>
                          )}
                          <div className="flex justify-between">
                            <span className="text-white/50">Extra Distance (&gt; 3km):</span>
                            <span className="text-emerald-400 font-bold">+{formatCurrency(run.extraDistancePayout)}</span>
                          </div>
                          <div className="flex justify-between border-t border-white/5 pt-1">
                            <span className="text-white/60">Gross Delivery Earnings:</span>
                            <span className="text-white font-bold">{formatCurrency(run.grossDeliveryEarnings)}</span>
                          </div>
                          <div className="flex justify-between text-amber-400">
                            <span>Platform Share (5%):</span>
                            <span className="font-bold">-{formatCurrency(run.platformFee)}</span>
                          </div>
                          <div className="flex justify-between text-emerald-400">
                            <span>Your Net Delivery Share (95%):</span>
                            <span className="font-bold">{formatCurrency(run.netDeliveryEarnings)}</span>
                          </div>
                          {run.customerTips !== undefined && run.customerTips > 0 && (
                            <div className="flex justify-between text-amber-400">
                              <span>Customer Tip (85% Driver Share):</span>
                              <span className="font-bold">+{formatCurrency(run.customerTips)}</span>
                            </div>
                          )}
                          {run.codPlatformDeduction > 0 && (
                            <div className="flex justify-between text-amber-400 border-t border-white/5 pt-1">
                              <span>COD Platform Deduction ({run.codOrdersCount} COD):</span>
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
                                <span>Your share of Paystack fee:</span>
                                <span className="font-extrabold">R0.00 (Excluded)</span>
                              </div>
                            </>
                          )}
                        </div>
                      </div>

                      <div className="space-y-3">
                        {run.orders.map((order) => (
                          <div key={order.id} className="p-3 bg-white/5 border border-white/5 rounded-xl flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3">
                            <div>
                              <div className="flex items-center gap-2">
                                <span className="text-[10px] font-bold text-white/80">#{order.id.slice(-6).toUpperCase()}</span>
                                <span className="text-[9px] font-black text-primary bg-primary/10 border border-primary/20 px-1.5 py-0.5 rounded">
                                  {order.restaurantName}
                                </span>
                              </div>
                              <p className="text-xs font-bold text-white mt-1">Customer: {order.customerName}</p>
                              <p className="text-[10px] text-white/40 mt-0.5">{order.location.address}</p>
                            </div>
                            <span className="text-[10px] font-bold text-white/60">
                              Delivered at: {order.deliveredAt ? new Date(order.deliveredAt).toLocaleTimeString('en-ZA', { hour: '2-digit', minute: '2-digit' }) : 'N/A'}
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
            {earningsInfo.paidRuns.length > 0 && (
              <div>
                <div className="flex items-center gap-2 mb-6">
                  <div className="p-2 bg-emerald-600 text-white rounded-lg shadow-sm">
                    <CheckCircle size={18} />
                  </div>
                  <div>
                    <h2 className="text-lg font-black text-white uppercase tracking-tight italic">Payment History</h2>
                    <p className="text-[10px] text-white/40 font-bold uppercase tracking-widest">Wiring complete for these runs</p>
                  </div>
                  <div className="h-px flex-1 bg-white/10 ml-2" />
                </div>

                <div className="space-y-3">
                  {earningsInfo.paidRuns.map((run, runIdx) => (
                    <div key={run.id} className="bg-white/5 border border-white/5 rounded-[2rem] p-5 opacity-60 hover:opacity-100 transition-opacity">
                      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-2">
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="text-xs font-black text-white/70 uppercase tracking-widest">
                              Payout #{earningsInfo.paidRuns.length - runIdx}
                            </span>
                            <span className="px-2 py-0.5 bg-emerald-500/10 border border-emerald-500/20 text-emerald-400 text-[8px] font-black uppercase rounded-md">
                              Paid
                            </span>
                          </div>
                          <span className="text-[10px] font-semibold text-white/40 block mt-0.5">
                            Transferred: {new Date(run.timeEnd).toLocaleDateString('en-ZA', { dateStyle: 'medium' })}
                          </span>
                        </div>
                        <div className="text-right sm:text-right">
                          <span className={cn(
                            'text-lg font-black block',
                            run.payout < 0 ? 'text-amber-400' : 'text-emerald-400'
                          )}>
                            {run.payout < 0 ? `-${formatCurrency(Math.abs(run.payout))}` : formatCurrency(run.payout)}
                          </span>
                          <span className="text-[9px] text-white/30 font-bold uppercase tracking-widest block">
                            {run.orders.length} order{run.orders.length > 1 ? 's' : ''} batched
                          </span>
                          {run.codOrdersCount > 0 && run.onlineOrdersCount === 0 ? (
                            <span className="text-[9px] text-amber-400 font-extrabold uppercase tracking-widest block mt-0.5">
                              💵 COD Delivery • 5% Settled
                            </span>
                          ) : run.orders.some(o => (o as any).driverVehicleType === 'car') ? (
                            <div className="text-[9px] text-emerald-400 font-extrabold uppercase mt-0.5">
                              🚗 Car Delivery • Pricing Config (95% net)
                            </div>
                          ) : (
                            <span className="text-[9px] text-white/30 font-bold uppercase tracking-widest block mt-0.5">
                              🛵 Delivery Pricing Config (95% net)
                            </span>
                          )}
                        </div>
                      </div>

                      {/* Detailed Pricing Transparency Breakdown */}
                      <div className="bg-white/[0.02] border border-white/5 rounded-2xl p-4 mt-3 grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs font-semibold text-white/50">
                        <div className="space-y-1.5">
                          <span className="text-[9px] font-black uppercase text-white/30 tracking-widest block mb-1">Fee Breakdown</span>
                          <div className="flex justify-between">
                            <span>
                              {run.orders.length > 1 || (run.batchBasePlatformShare ?? 0) > 0
                                ? 'Batched Base Fee (R20 max/order ≤ 3km):'
                                : 'OSM Base Fee (First 3km):'}
                            </span>
                            <span className="text-white/70 font-bold">{formatCurrency(run.basePayout)}</span>
                          </div>
                          {(run.batchBasePlatformShare ?? 0) > 0 && (
                            <div className="flex justify-between text-amber-400/80">
                              <span>Platform Batch Base Retention (R5/order):</span>
                              <span className="font-bold">{formatCurrency(run.batchBasePlatformShare || 0)}</span>
                            </div>
                          )}
                          <div className="flex justify-between">
                            <span>Extra Distance (&gt; 3km):</span>
                            <span className="text-emerald-400/80 font-bold">+{formatCurrency(run.extraDistancePayout)}</span>
                          </div>
                          <div className="flex justify-between border-t border-white/5 pt-1">
                            <span>Gross Delivery Earnings:</span>
                            <span className="text-white/70 font-bold">{formatCurrency(run.grossDeliveryEarnings)}</span>
                          </div>
                          <div className="flex justify-between text-amber-400/80">
                            <span>Platform Share (5%):</span>
                            <span className="font-bold">-{formatCurrency(run.platformFee)}</span>
                          </div>
                          <div className="flex justify-between text-emerald-400/80">
                            <span>Your Net Delivery Share (95%):</span>
                            <span className="font-bold">{formatCurrency(run.netDeliveryEarnings)}</span>
                          </div>
                          {run.customerTips !== undefined && run.customerTips > 0 && (
                            <div className="flex justify-between text-amber-400/80">
                              <span>Customer Tip (85% Driver Share):</span>
                              <span className="font-bold">+{formatCurrency(run.customerTips)}</span>
                            </div>
                          )}
                          {run.codPlatformDeduction > 0 && (
                            <div className="flex justify-between text-amber-400/80 border-t border-white/5 pt-1">
                              <span>COD Platform Deduction ({run.codOrdersCount} COD):</span>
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
                                <span>Your share of Paystack fee:</span>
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

            <div className="flex justify-center pt-2">
              {!hasLoadedOlderDeliveries ? (
                <button
                  type="button"
                  disabled={loadingOlderDeliveries}
                  onClick={async () => {
                    if (!user?.uid || loadingOlderDeliveries) return;
                    setLoadingOlderDeliveries(true);
                    try {
                      const snap = await getDocs(
                        query(
                          collection(db, 'orders'),
                          where('driverId', '==', user.uid),
                          where('status', '==', 'delivered'),
                          limit(1000)
                        )
                      );
                      setAllDriverCompletedOrders(snap.docs.map(d => ({ id: d.id, ...d.data() } as Order)));
                      setHasLoadedOlderDeliveries(true);
                    } catch (err) {
                      console.warn('Could not load full delivery history:', err);
                    } finally {
                      setLoadingOlderDeliveries(false);
                    }
                  }}
                  className="px-4 py-2 bg-white/10 hover:bg-white/15 border border-white/15 rounded-xl text-xs font-bold text-white transition-all flex items-center gap-2 whitespace-nowrap cursor-pointer disabled:opacity-60"
                >
                  {loadingOlderDeliveries ? <Loader2 size={14} className="animate-spin" /> : <Clock size={14} />}
                  {loadingOlderDeliveries ? 'Loading Full Delivery History...' : 'Load Older Deliveries (>250)'}
                </button>
              ) : (
                <span className="text-xs font-bold text-emerald-400">
                  Full Delivery Archive Loaded ({allDriverCompletedOrders.length} deliveries)
                </span>
              )}
            </div>
          </motion.div>
        ) : viewMode === 'profile' ? (
          <motion.div
            initial={{ opacity: 0, y: 15 }}
            animate={{ opacity: 1, y: 0 }}
            className="space-y-8 animate-in duration-300 max-w-2xl mx-auto"
          >
            {/* Header */}
            <div>
              <h2 className="text-2xl font-black text-white uppercase italic tracking-tight">Banking & Profile Settings</h2>
              <p className="text-white/45 text-xs font-semibold uppercase tracking-wider mt-1">
                Keep your phone number and banking details updated so the owner can wire your payouts accurately.
              </p>
            </div>

            <form onSubmit={handleSaveProfile} className="bg-white/5 border border-white/10 rounded-[2rem] p-8 space-y-6">
              {saveSuccess && (
                <div className="bg-emerald-500/10 border border-emerald-500/20 text-emerald-400 p-4 rounded-xl flex items-center gap-3 text-sm font-bold animate-pulse">
                  <CheckCircle size={18} />
                  <span>Your details have been saved successfully! Owners can see this immediately.</span>
                </div>
              )}

              {/* Personal details / phone number */}
              <div className="space-y-4">
                <h3 className="text-xs font-black text-white uppercase tracking-wider border-b border-white/5 pb-2 flex items-center gap-2">
                  <User size={14} className="text-primary" /> Personal Information
                </h3>
                
                <div>
                  <label className="text-[10px] font-black uppercase tracking-widest text-white/40 block mb-2">
                    Phone Number (WhatsApp Preferred)
                  </label>
                  <input
                    type="tel"
                    required
                    placeholder="e.g. +27 82 123 4567"
                    value={phoneInput}
                    onChange={(e) => setPhoneInput(e.target.value)}
                    className="w-full bg-white/5 border border-white/10 rounded-xl px-4 py-3.5 text-sm text-white focus:outline-none focus:border-primary transition-colors font-semibold"
                  />
                  <p className="text-[9px] text-white/30 font-semibold mt-1.5 uppercase">
                    Used by restaurants and customers to contact you.
                  </p>
                </div>
              </div>

              {/* Vehicle & Delivery Preferences */}
              <div className="space-y-4 pt-4 border-t border-white/5">
                <h3 className="text-xs font-black text-white uppercase tracking-wider border-b border-white/5 pb-2 flex items-center gap-2">
                  <Truck size={14} className="text-primary" /> Vehicle & Delivery Preferences
                </h3>

                <div>
                  <label className="text-[10px] font-black uppercase tracking-widest text-white/40 block mb-3">
                    What type of vehicle do you use for deliveries?
                  </label>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    <button
                      type="button"
                      onClick={() => handleVehicleTypeChange('bicycle')}
                      className={`px-3 py-3.5 rounded-xl border font-bold text-xs uppercase tracking-wider flex items-center justify-center gap-2 transition-all cursor-pointer ${
                        vehicleType === 'bicycle'
                          ? 'bg-primary/20 border-primary text-primary shadow-lg shadow-primary/5'
                          : 'bg-white/5 border-white/10 text-white/60 hover:text-white hover:bg-white/10'
                      }`}
                    >
                      🚲 Bicycle
                    </button>
                    <button
                      type="button"
                      onClick={() => handleVehicleTypeChange('scooter')}
                      className={`px-3 py-3.5 rounded-xl border font-bold text-xs uppercase tracking-wider flex items-center justify-center gap-2 transition-all cursor-pointer ${
                        vehicleType === 'scooter'
                          ? 'bg-primary/20 border-primary text-primary shadow-lg shadow-primary/5'
                          : 'bg-white/5 border-white/10 text-white/60 hover:text-white hover:bg-white/10'
                      }`}
                    >
                      🛵 Scooter
                    </button>
                    <button
                      type="button"
                      onClick={() => handleVehicleTypeChange('motorcycle')}
                      className={`px-3 py-3.5 rounded-xl border font-bold text-xs uppercase tracking-wider flex items-center justify-center gap-2 transition-all cursor-pointer ${
                        (vehicleType === 'motorcycle' || vehicleType === 'motorbike')
                          ? 'bg-primary/20 border-primary text-primary shadow-lg shadow-primary/5'
                          : 'bg-white/5 border-white/10 text-white/60 hover:text-white hover:bg-white/10'
                      }`}
                    >
                      🏍️ Motorcycle
                    </button>
                    <button
                      type="button"
                      onClick={() => handleVehicleTypeChange('car')}
                      className={`px-3 py-3.5 rounded-xl border font-bold text-xs uppercase tracking-wider flex items-center justify-center gap-2 transition-all cursor-pointer ${
                        vehicleType === 'car'
                          ? 'bg-primary/20 border-primary text-primary shadow-lg shadow-primary/5'
                          : 'bg-white/5 border-white/10 text-white/60 hover:text-white hover:bg-white/10'
                      }`}
                    >
                      🚗 Car
                    </button>
                  </div>
                </div>

                {vehicleType === 'car' && (
                  <div className="bg-white/5 border border-white/10 rounded-2xl p-5 space-y-4 mt-3 animate-fadeIn">
                    <div className="flex items-start gap-2.5">
                      <Info size={16} className="text-primary mt-0.5 shrink-0" />
                      <div>
                        <h4 className="text-xs font-bold text-white uppercase tracking-wider">Select Delivery Preference Options</h4>
                        <p className="text-[10px] text-white/50 font-medium mt-0.5">Choose your delivery type preference below. Toggling certain options automatically configures dependent selections as required.</p>
                      </div>
                    </div>

                    <div className="space-y-3.5 pt-2">
                      {/* Option 1 */}
                      <label className="flex items-start gap-3 p-3 bg-white/5 rounded-xl border border-white/5 hover:bg-white/10 transition-colors cursor-pointer">
                        <input
                          type="checkbox"
                          checked={prefOption1}
                          onChange={(e) => handleToggleOption1(e.target.checked)}
                          className="w-4 h-4 rounded border-white/10 text-primary focus:ring-primary focus:ring-offset-0 accent-primary mt-0.5"
                        />
                        <div className="text-xs">
                          <span className="font-extrabold text-white block uppercase tracking-wide text-[10px] text-primary">Option 1 (Receive All Delivery Types)</span>
                          <span className="text-white/70 font-semibold mt-1 block leading-normal">
                            I accept all package sizes paid using the configured Owner Portal rate (<span className="text-primary font-bold">R{effectiveDriverRates.baseFee.toFixed(2)} single base ≤ 3km</span>, <span className="text-amber-300 font-bold">R{Math.min(effectiveDriverRates.baseFee, 20).toFixed(2)}/order batched base</span> + <span className="text-primary font-bold">R{effectiveDriverRates.perKmRate.toFixed(2)}/km (3–8) · R{(effectiveDriverRates.perKmRate + 1).toFixed(2)}/km (8–15) · R{(effectiveDriverRates.perKmRate + 2).toFixed(2)}/km (&gt;15)</span>, 95% net driver payout after 5% platform fee).
                          </span>
                        </div>
                      </label>

                      {/* Option 2 */}
                      <label className="flex items-start gap-3 p-3 bg-white/5 rounded-xl border border-white/5 hover:bg-white/10 transition-colors cursor-pointer">
                        <input
                          type="checkbox"
                          checked={prefOption2}
                          onChange={(e) => handleToggleOption2(e.target.checked)}
                          className="w-4 h-4 rounded border-white/10 text-primary focus:ring-primary focus:ring-offset-0 accent-primary mt-0.5"
                        />
                        <div className="text-xs">
                          <span className="font-extrabold text-white block uppercase tracking-wide text-[10px] text-primary">Option 2 (Normal Delivery Packages)</span>
                          <span className="text-white/70 font-semibold mt-1 block leading-normal">
                            I prefer standard packages paid from the Owner Portal delivery rate (<span className="text-primary font-bold">R{effectiveDriverRates.baseFee.toFixed(2)} single base ≤ 3km</span>, <span className="text-amber-300 font-bold">R{Math.min(effectiveDriverRates.baseFee, 20).toFixed(2)}/order batched base</span> + <span className="text-primary font-bold">R{effectiveDriverRates.perKmRate.toFixed(2)}/km (3–8) · R{(effectiveDriverRates.perKmRate + 1).toFixed(2)}/km (8–15) · R{(effectiveDriverRates.perKmRate + 2).toFixed(2)}/km (&gt;15)</span>, less 5% platform share).
                          </span>
                          <span className="text-white/40 text-[9px] font-medium block mt-1">
                            * Note: Eligible for single orders with subtotal R150+ or batched orders where orders are R150+.
                          </span>
                        </div>
                      </label>

                      {/* Option 3 */}
                      <label className="flex items-start gap-3 p-3 bg-white/5 rounded-xl border border-white/5 hover:bg-white/10 transition-colors cursor-pointer">
                        <input
                          type="checkbox"
                          checked={prefOption3}
                          onChange={(e) => handleToggleOption3(e.target.checked)}
                          className="w-4 h-4 rounded border-white/10 text-primary focus:ring-primary focus:ring-offset-0 accent-primary mt-0.5"
                        />
                        <div className="text-xs">
                          <span className="font-extrabold text-white block uppercase tracking-wide text-[10px] text-primary">Option 3 (Batch Deliveries Only)</span>
                          <span className="text-white/70 font-semibold mt-1 block leading-normal">
                            I prefer batched deliveries paid per order from the Owner Portal batched rate (<span className="text-amber-300 font-bold">R{Math.min(effectiveDriverRates.baseFee, 20).toFixed(2)}/order base + R{effectiveDriverRates.perKmRate.toFixed(2)}/km (3–8) · R{(effectiveDriverRates.perKmRate + 1).toFixed(2)}/km (8–15) · R{(effectiveDriverRates.perKmRate + 2).toFixed(2)}/km (&gt;15)</span>, 95% net driver payout after 5% platform fee).
                          </span>
                          <span className="text-white/40 text-[9px] font-medium block mt-1">
                            * Note: The drop-off (customer destination) locations of the orders within the batch must be within OSM 2.5 km of each other to prevent overlapping drops.
                          </span>
                        </div>
                      </label>
                    </div>
                  </div>
                )}
              </div>

              {/* Banking Details */}
              {(() => {
                const isHqManagedBank = Boolean(profile?.driverHqId && !profile?.isDriverHq);
                const displayedBankName = isHqManagedBank ? (hqBankInfo?.bankName || bankNameInput) : bankNameInput;
                const displayedAccountHolder = isHqManagedBank ? (hqBankInfo?.accountHolder || accountHolderInput) : accountHolderInput;
                const displayedAccountNumber = isHqManagedBank ? (hqBankInfo?.accountNumber || accountNumberInput) : accountNumberInput;
                const displayedBranchCode = isHqManagedBank ? (hqBankInfo?.branchCode ?? branchCodeInput) : branchCodeInput;

                return (
                  <div className="space-y-4 pt-4">
                    <h3 className="text-xs font-black text-white uppercase tracking-wider border-b border-white/5 pb-2 flex items-center gap-2">
                      <Landmark size={14} className="text-primary" /> Payout Banking Details
                    </h3>

                    {isHqManagedBank ? (
                      <div className="p-3.5 rounded-xl border text-xs flex flex-col gap-1 bg-indigo-500/10 border-indigo-500/30 text-indigo-200">
                        <span className="text-[10px] font-black uppercase tracking-wider block text-indigo-300">
                          Managed by {hqBankInfo?.name || profile?.driverHqName || 'Transport HQ'}
                        </span>
                        <span className="text-[11px] opacity-85">
                          Your Thursday ERP / CSV payouts use the shared banking details configured on your HQ Driver Portal. Only your HQ admin can edit these fields.
                        </span>
                      </div>
                    ) : (
                      <div className="p-3.5 rounded-xl border text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2 bg-amber-500/10 border-amber-500/30 text-amber-200">
                        <div>
                          <span className="text-[10px] font-black uppercase tracking-wider block">
                            Payout Mode: Thursday ERP / CSV Weekly Payout
                          </span>
                          <span className="text-[11px] opacity-80">
                            Compiled every Thursday at 23:59 CAT into the weekly EFT payout batch (less 5% platform fee on online &amp; COD deliveries).
                          </span>
                        </div>
                      </div>
                    )}

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div>
                        <label className="text-[10px] font-black uppercase tracking-widest text-white/40 block mb-2">
                          Bank Name
                        </label>
                        <input
                          type="text"
                          required={!isHqManagedBank}
                          disabled={isHqManagedBank}
                          placeholder={isHqManagedBank ? 'Set on HQ Portal' : 'e.g. Standard Bank, FNB'}
                          value={displayedBankName}
                          onChange={(e) => setBankNameInput(e.target.value)}
                          className={cn(
                            "w-full border rounded-xl px-4 py-3.5 text-sm font-semibold focus:outline-none transition-colors",
                            isHqManagedBank
                              ? "bg-white/[0.02] border-white/5 text-white/60 cursor-not-allowed"
                              : "bg-white/5 border-white/10 text-white focus:border-primary"
                          )}
                        />
                      </div>

                      <div>
                        <label className="text-[10px] font-black uppercase tracking-widest text-white/40 block mb-2">
                          Account Holder Name
                        </label>
                        <input
                          type="text"
                          required={!isHqManagedBank}
                          disabled={isHqManagedBank}
                          placeholder={isHqManagedBank ? 'Set on HQ Portal' : 'e.g. John Doe'}
                          value={displayedAccountHolder}
                          onChange={(e) => setAccountHolderInput(e.target.value)}
                          className={cn(
                            "w-full border rounded-xl px-4 py-3.5 text-sm font-semibold focus:outline-none transition-colors",
                            isHqManagedBank
                              ? "bg-white/[0.02] border-white/5 text-white/60 cursor-not-allowed"
                              : "bg-white/5 border-white/10 text-white focus:border-primary"
                          )}
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div>
                        <label className="text-[10px] font-black uppercase tracking-widest text-white/40 block mb-2">
                          Account Number
                        </label>
                        <input
                          type="text"
                          required={!isHqManagedBank}
                          disabled={isHqManagedBank}
                          placeholder={isHqManagedBank ? 'Set on HQ Portal' : 'e.g. 123456789'}
                          value={displayedAccountNumber}
                          onChange={(e) => setAccountNumberInput(e.target.value)}
                          className={cn(
                            "w-full border rounded-xl px-4 py-3.5 text-sm font-semibold focus:outline-none transition-colors",
                            isHqManagedBank
                              ? "bg-white/[0.02] border-white/5 text-white/60 cursor-not-allowed"
                              : "bg-white/5 border-white/10 text-white focus:border-primary"
                          )}
                        />
                      </div>

                      <div>
                        <label className="text-[10px] font-black uppercase tracking-widest text-white/40 block mb-2">
                          Branch Code (Optional)
                        </label>
                        <input
                          type="text"
                          disabled={isHqManagedBank}
                          placeholder={isHqManagedBank ? 'Set on HQ Portal' : 'e.g. 250655'}
                          value={displayedBranchCode}
                          onChange={(e) => setBranchCodeInput(e.target.value)}
                          className={cn(
                            "w-full border rounded-xl px-4 py-3.5 text-sm font-semibold focus:outline-none transition-colors",
                            isHqManagedBank
                              ? "bg-white/[0.02] border-white/5 text-white/60 cursor-not-allowed"
                              : "bg-white/5 border-white/10 text-white focus:border-primary"
                          )}
                        />
                      </div>
                    </div>
                  </div>
                );
              })()}

              {/* Submit button */}
              <div className="pt-4 border-t border-white/5">
                <button
                  type="submit"
                  disabled={isSavingProfile}
                  className="w-full bg-primary disabled:opacity-50 text-white rounded-xl py-4 font-black text-xs uppercase tracking-widest hover:opacity-95 transition-all flex items-center justify-center gap-2 shadow-lg shadow-primary/20"
                >
                  {isSavingProfile ? (
                    <>
                      <RefreshCw className="animate-spin" size={14} />
                      Saving details...
                    </>
                  ) : (
                    <>
                      Save Details
                    </>
                  )}
                </button>
              </div>
            </form>
          </motion.div>
        ) : (
          <>
            {trackingActive && isOnline && (
              <div className="mb-8 bg-white/5 border border-white/10 rounded-[2rem] p-6 overflow-hidden">
                <div className="flex items-center justify-between mb-4">
                  <div className="flex items-center gap-2 text-primary">
                    <div className="w-2 h-2 bg-primary rounded-full animate-ping" />
                    <span className="text-xs font-bold uppercase tracking-widest">Live GPS Broadcast</span>
                  </div>
                  <div className="flex items-center gap-2">
                     <div className="px-2 py-0.5 bg-emerald-500/20 border border-emerald-500/30 text-emerald-400 text-[9px] font-black uppercase rounded-md flex items-center gap-1">
                        <CheckCircle size={10} /> Background Active
                     </div>
                     <span className="text-[10px] text-white/40 font-bold uppercase">Admins tracking</span>
                  </div>
                </div>
                <div className="h-40 bg-white/5 rounded-lg flex items-center justify-center relative border border-white/15">
                  <div className="absolute inset-0 opacity-10 bg-[radial-gradient(#ffffff_1px,transparent_1px)] [background-size:24px_24px]"></div>
                  <div className="z-10 flex flex-col items-center gap-2">
                    <div className="p-3 bg-[#111] border border-white/10 rounded-full shadow-md text-primary">
                      <Navigation size={24} className="transform rotate-45" />
                    </div>
                    <span className="text-[11px] font-bold text-white/85">
                      {currentPos && typeof currentPos[0] === 'number' && typeof currentPos[1] === 'number' ? `${currentPos[0].toFixed(4)}, ${currentPos[1].toFixed(4)}` : 'Broadcasting Coordinates...'}
                    </span>
                  </div>
                </div>
              </div>
            )}

            {stuckBreakdownOrders.length > 0 && (
              <div className="mb-10 bg-amber-500/10 border border-amber-500/35 rounded-[2rem] p-6 text-white shadow-xl">
                {(() => {
                  const primary = stuckBreakdownOrders[0];
                  const isEnRoute = primary.handoffStatus === 'rescue_en_route';
                  const hasEta = typeof primary.rescueEtaMinutes === 'number' && !isNaN(primary.rescueEtaMinutes);
                  return (
                    <div className="space-y-4">
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="flex items-center gap-3">
                          <div className="w-11 h-11 rounded-2xl bg-amber-500/20 border border-amber-500/35 flex items-center justify-center text-amber-300 shrink-0">
                            <LifeBuoy size={22} />
                          </div>
                          <div>
                            <span className="text-[10px] font-black uppercase tracking-widest text-amber-300 block">
                              Mechanical Breakdown Rescue Handoff
                            </span>
                            <h2 className="text-lg sm:text-xl font-black uppercase italic tracking-tight text-white">
                              {isEnRoute
                                ? `Rescue Driver En Route (${primary.rescueDriverName || 'Driver'})`
                                : 'Searching for Nearby Rescue Driver...'}
                            </h2>
                          </div>
                        </div>

                        {isEnRoute ? (
                          <div className="px-4 py-2 rounded-2xl bg-emerald-500/20 border border-emerald-500/40 text-emerald-200 text-right tabular-nums">
                            <span className="text-[10px] font-black uppercase tracking-wider block text-emerald-300">
                              Estimated Arrival
                            </span>
                            <span className="text-lg font-black text-white">
                              {hasEta ? `~${primary.rescueEtaMinutes} min` : 'Calculating ETA...'}
                              {typeof primary.rescueDistanceKm === 'number' ? ` · ${primary.rescueDistanceKm.toFixed(1)} km` : ''}
                            </span>
                          </div>
                        ) : (
                          <span className="px-3 py-1.5 rounded-xl bg-amber-500/20 border border-amber-500/35 text-amber-200 text-xs font-bold flex items-center gap-2">
                            <Loader2 size={14} className="animate-spin" />
                            Auto-searching · Admins notified
                          </span>
                        )}
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                        <div className="p-3.5 rounded-2xl bg-black/35 border border-white/10 space-y-1.5">
                          <span className="text-[10px] font-black uppercase tracking-wider text-white/45 block">
                            Orders Waiting for Transfer ({stuckBreakdownOrders.length})
                          </span>
                          <div className="flex flex-wrap gap-2">
                            {stuckBreakdownOrders.map(so => (
                              <span key={so.id} className="px-2.5 py-1 rounded-lg bg-white/10 border border-white/15 font-bold text-white tabular-nums">
                                #{so.id.slice(-6).toUpperCase()} · {so.customerName}
                              </span>
                            ))}
                          </div>
                          <p className="text-[11px] text-white/60 pt-1">
                            Pickup spot shared: {primary.handoffPickupLocation?.address || 'Your breakdown GPS location'}
                          </p>
                        </div>

                        <div className="p-3.5 rounded-2xl bg-black/35 border border-white/10 flex flex-col justify-between gap-2">
                          {isEnRoute ? (
                            <>
                              <div>
                                <span className="text-[10px] font-black uppercase tracking-wider text-emerald-300 block">
                                  Incoming Driver Details
                                </span>
                                <p className="text-sm font-bold text-white mt-0.5">
                                  {primary.rescueDriverName || 'Rescue Driver'}
                                  {primary.rescueDriverVehicleType ? ` · ${primary.rescueDriverVehicleType}` : ''}
                                </p>
                                <p className="text-[11px] text-white/60 mt-0.5">
                                  Wait at your breakdown spot. Delivery fees transfer automatically once they press Confirm Rescue Pickup.
                                </p>
                              </div>
                              {primary.rescueDriverPhone && (
                                <button
                                  type="button"
                                  onClick={() => callCustomer(primary.rescueDriverPhone!)}
                                  className="min-h-[44px] w-full sm:w-auto px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-black uppercase tracking-wider flex items-center justify-center gap-2 cursor-pointer"
                                >
                                  <Phone size={15} />
                                  Call {primary.rescueDriverName || 'Rescue Driver'}
                                </button>
                              )}
                            </>
                          ) : (
                            <p className="text-xs text-white/70 leading-relaxed">
                              Stay parked safely with the order(s). Our system keeps searching every few seconds and admins have already been alerted to assist if no driver is close by.
                            </p>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })()}
              </div>
            )}

            {rescuePickupGroups.length > 0 && (
              <div className="mb-10 animate-in fade-in slide-in-from-top-4 duration-500">
                <div className="flex items-center gap-2 mb-4">
                  <div className="p-2 bg-rose-600 text-white rounded-lg shadow-sm">
                    <LifeBuoy size={18} />
                  </div>
                  <div>
                    <h2 className="text-lg font-black text-white uppercase tracking-tight italic">Roadside Rescue Pickups</h2>
                    <p className="text-[10px] text-white/45 font-bold uppercase tracking-widest">Collect orders from broken-down driver to earn their delivery fee</p>
                  </div>
                  <div className="h-px flex-1 bg-white/10 ml-2" />
                  <span className="text-[10px] font-black text-white bg-rose-600 px-2.5 py-0.5 rounded-full">
                    {rescuePickupGroups.length} HANDOFF{rescuePickupGroups.length > 1 ? 'S' : ''}
                  </span>
                </div>

                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                  {rescuePickupGroups.map((group) => {
                    const totalFeeTransfer = group.orders.reduce((s, o) => s + Number(o.deliveryFee || 0), 0);
                    const isConfirming = confirmingRescueGroupKey === group.groupKey;
                    const pLoc = group.pickupLocation;
                    return (
                      <div key={group.groupKey} className="bg-rose-500/10 border border-rose-500/35 p-5 sm:p-6 rounded-[2rem] flex flex-col justify-between gap-4 text-white">
                        <div className="space-y-3">
                          <div className="flex items-start justify-between gap-3 flex-wrap">
                            <div>
                              <span className="text-[10px] font-black uppercase tracking-wider text-rose-300 block">
                                Collect From Stranded Driver
                              </span>
                              <h3 className="text-xl font-black text-white uppercase italic">
                                {group.fromDriverName}
                              </h3>
                            </div>
                            <span className="px-3 py-1 rounded-xl bg-emerald-500/20 border border-emerald-500/35 text-emerald-300 text-xs font-black tabular-nums">
                              +{formatCurrency(totalFeeTransfer)} Delivery Fee
                            </span>
                          </div>

                          <div className="flex items-start gap-2 text-white/80 text-xs">
                            <MapPin size={15} className="mt-0.5 shrink-0 text-rose-400" />
                            <span>{pLoc?.address || 'Breakdown GPS Coordinates Attached'}</span>
                          </div>

                          <div className="space-y-2">
                            {group.orders.map(order => (
                              <div key={order.id} className="p-2.5 bg-black/35 border border-white/10 rounded-xl flex items-center justify-between gap-2 text-xs">
                                <div className="min-w-0">
                                  <p className="font-bold text-white truncate">
                                    #{order.id.slice(-6).toUpperCase()} · {order.customerName}
                                  </p>
                                  <p className="text-[11px] text-white/55 truncate">
                                    {order.restaurantName} → {order.location?.address}
                                  </p>
                                </div>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setPackageVerifyFeedback(null);
                                    setInspectingPackageOrderId(order.id);
                                  }}
                                  className="min-h-[40px] px-3 rounded-lg bg-white/10 hover:bg-white/20 border border-white/15 text-white font-bold text-[11px] flex items-center gap-1 shrink-0 cursor-pointer"
                                >
                                  <Info size={14} />
                                  <span>Items</span>
                                </button>
                              </div>
                            ))}
                          </div>
                        </div>

                        <div className="space-y-2.5">
                          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                            {pLoc && typeof pLoc.lat === 'number' && typeof pLoc.lng === 'number' && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => handleFetchAndShowOsrmRoute(pLoc.lat, pLoc.lng, `Rescue Pickup (${group.fromDriverName})`, group.groupKey)}
                                  className="min-h-[44px] py-2.5 px-3 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl text-[11px] font-black uppercase tracking-wider flex items-center justify-center gap-1.5 cursor-pointer"
                                >
                                  <Navigation size={14} />
                                  OSRM Route
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleOpenSingleDestination(pLoc.lat, pLoc.lng)}
                                  className="min-h-[44px] py-2.5 px-3 bg-white/10 hover:bg-white/20 border border-white/15 text-white rounded-xl text-[11px] font-bold uppercase tracking-wider flex items-center justify-center gap-1.5 cursor-pointer"
                                >
                                  <ExternalLink size={14} />
                                  Google Maps
                                </button>
                              </>
                            )}
                            {group.fromDriverPhone && (
                              <button
                                type="button"
                                onClick={() => callCustomer(group.fromDriverPhone)}
                                className="col-span-2 sm:col-span-1 min-h-[44px] py-2.5 px-3 bg-white/10 hover:bg-white/20 border border-white/15 text-white rounded-xl text-[11px] font-bold uppercase tracking-wider flex items-center justify-center gap-1.5 cursor-pointer"
                              >
                                <Phone size={14} />
                                Call Driver
                              </button>
                            )}
                          </div>

                          <button
                            type="button"
                            disabled={isConfirming}
                            onClick={() => handleConfirmRescuePickup(group)}
                            className="w-full min-h-[48px] py-3.5 px-4 bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-stone-950 rounded-2xl text-xs font-black uppercase tracking-widest flex items-center justify-center gap-2 shadow-lg shadow-emerald-950/40 cursor-pointer"
                          >
                            {isConfirming ? (
                              <>
                                <Loader2 size={16} className="animate-spin" />
                                <span>Transferring Orders &amp; Delivery Fee...</span>
                              </>
                            ) : (
                              <>
                                <CheckCircle2 size={17} />
                                <span>Confirm Rescue Pickup ({group.orders.length} Order{group.orders.length > 1 ? 's' : ''})</span>
                              </>
                            )}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {pickUpPoints.length > 0 && (
              <div className="mb-10 animate-in fade-in slide-in-from-top-4 duration-500">
                <div className="flex items-center gap-2 mb-4">
                  <div className="p-2 bg-primary text-white rounded-lg shadow-sm">
                    <Store size={18} />
                  </div>
                  <div>
                    <h2 className="text-lg font-black text-white uppercase tracking-tight italic">Restaurant Pickups</h2>
                    <p className="text-[10px] text-white/40 font-bold uppercase tracking-widest">Collect these orders first</p>
                  </div>
                  <div className="h-px flex-1 bg-white/10 ml-2" />
                  <span className="text-[10px] font-black text-white bg-primary px-2.5 py-0.5 rounded-full">
                    {pickUpPoints.length} LOCATION{pickUpPoints.length > 1 ? 'S' : ''}
                  </span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                  {pickUpPoints.map((point) => (
                    <div key={point.id} className="bg-white/5 border border-white/10 p-5 rounded-[2rem] hover:border-white/20 transition-all flex flex-col justify-between text-white">
                      <div>
                        <div className="flex justify-between items-start mb-3">
                          <h3 className="font-extrabold text-white leading-tight">{point.name}</h3>
                          <div className="flex flex-col items-end gap-1">
                            <span className="bg-primary/20 text-primary px-2 py-0.5 rounded text-[9px] font-black uppercase border border-primary/30">
                              {point.orderCount} Total
                            </span>
                            {point.readyCount > 0 && (
                              <span className="bg-green-500/20 text-green-400 px-2 py-0.5 rounded text-[9px] font-black uppercase border border-green-500/30">
                                {point.readyCount} Ready
                              </span>
                            )}
                          </div>
                        </div>
                        <div className="flex items-start gap-2 text-white/60 mb-4">
                          <MapPin size={14} className="mt-0.5 shrink-0 text-primary" />
                          <p className="text-[11px] font-medium leading-relaxed">{point.address}</p>
                        </div>

                        <div className="space-y-2 mb-4">
                          {point.orders.map(order => {
                            const totalItemUnits = order.items.reduce((sum, item) => sum + (item.quantity || 1), 0);
                            return (
                              <div key={order.id} id={`driver-pickup-order-card-${order.id}`} className="p-2.5 bg-white/5 border border-white/10 rounded-xl flex items-center justify-between gap-2">
                                <div className="min-w-0 flex-1">
                                  <p id={`driver-pickup-cust-${order.id}`} className="text-[11px] font-bold text-white/90 truncate">
                                    #{order.id.slice(-6).toUpperCase()} - {order.customerName}
                                  </p>
                                  <div className="flex items-center gap-1.5 mt-0.5 flex-wrap">
                                    <span className="text-[9px] text-primary uppercase font-black">
                                      {order.status.replace(/_/g, ' ')}
                                    </span>
                                    <span className="text-[9px] text-white/40 font-semibold tabular-nums">
                                      · {totalItemUnits} item{totalItemUnits === 1 ? '' : 's'}
                                    </span>
                                    {order.packageVerifiedByDriver && (
                                      <span className="inline-flex items-center gap-1 text-[9px] font-bold text-emerald-400">
                                        · <CheckCircle2 size={10} className="shrink-0" /> Verified
                                      </span>
                                    )}
                                  </div>
                                </div>
                                <div className="flex items-center gap-1.5 shrink-0">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setPackageVerifyFeedback(null);
                                      setInspectingPackageOrderId(order.id);
                                    }}
                                    aria-label={`Inspect package items for order ${order.id.slice(-6).toUpperCase()}`}
                                    title="Confirm items in package"
                                    className={cn(
                                      "min-h-[40px] min-w-[40px] px-2.5 rounded-lg border flex items-center justify-center gap-1 transition-all cursor-pointer whitespace-nowrap",
                                      order.packageVerifiedByDriver
                                        ? "bg-emerald-500/15 border-emerald-500/35 text-emerald-300 hover:bg-emerald-500/25"
                                        : "bg-white/10 border-white/15 text-white/85 hover:bg-white/20 hover:text-white"
                                    )}
                                  >
                                    <Info size={14} className="shrink-0" />
                                    <span className="text-[10px] font-bold">Info</span>
                                  </button>
                                  {order.status === 'ready_for_collection' && (
                                    <button
                                      type="button"
                                      onClick={() => handleMarkAsPickedUp(order.id)}
                                      className="min-h-[40px] px-3 py-1.5 bg-primary text-white text-[10px] font-black uppercase rounded-lg hover:opacity-90 transition-colors shadow-sm cursor-pointer whitespace-nowrap"
                                    >
                                      Pick Up
                                    </button>
                                  )}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                      <div className="space-y-2 mt-2">
                        <div className="grid grid-cols-2 gap-2">
                          <button
                            onClick={() => {
                              if (point.lat && point.lng) {
                                handleFetchAndShowOsrmRoute(point.lat, point.lng, point.name, point.id);
                              } else {
                                appToast("Store GPS coordinates missing for OSRM route calculation.");
                              }
                            }}
                            className="min-h-[44px] py-2.5 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl text-[10px] font-black uppercase tracking-wider transition-all flex items-center justify-center gap-1.5 shadow-md shadow-emerald-600/20"
                          >
                            <Navigation size={12} />
                            OSRM Route
                          </button>
                          <button
                            onClick={() => {
                              if (point.lat && point.lng) {
                                 handleOpenSingleDestination(point.lat, point.lng);
                              } else {
                                 window.open(`https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(point.address)}&travelmode=driving`, '_blank');
                              }
                            }}
                            className="min-h-[44px] py-2.5 bg-white/10 hover:bg-white/20 text-white rounded-xl text-[10px] font-bold uppercase tracking-wider transition-all flex items-center justify-center gap-1.5 border border-white/10"
                          >
                            <ExternalLink size={12} />
                            Google Maps
                          </button>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            openMechanicalCancelPrompt({
                              title: `Cancel Pickup at ${point.name}?`,
                              subtitle: `We will re-assign ${point.orders.length} pre-pickup order${point.orders.length > 1 ? 's' : ''} to another driver immediately.`,
                              orders: point.orders,
                              isPostPickup: false
                            })
                          }
                          className="w-full min-h-[44px] py-2.5 px-3 bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/35 text-rose-200 rounded-xl text-[11px] font-black uppercase tracking-wider transition-all flex items-center justify-center gap-1.5 cursor-pointer"
                        >
                          <Wrench size={13} />
                          <span>Cancel (Mechanical Issue)</span>
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="my-12 flex items-center gap-4">
              <div className="h-px flex-1 bg-gradient-to-r from-transparent to-white/10" />
              <div className="px-4 py-1.5 bg-white/5 border border-white/10 rounded-full text-[10px] font-black text-white/40 uppercase tracking-[0.2em]">
                Delivery Logistics
              </div>
              <div className="h-px flex-1 bg-gradient-to-l from-transparent to-white/10" />
            </div>

            {activeDeliveries.length === 0 ? (
              <div className="text-center py-20 bg-white/5 border border-dashed border-white/10 rounded-[2rem] mb-10">
                <div className="w-20 h-20 bg-white/5 border border-white/10 rounded-full flex items-center justify-center mx-auto mb-6">
                  <CheckCircle size={40} className="text-white/20 animate-pulse" />
                </div>
                <h2 className="text-xl font-bold text-white mb-2 uppercase italic tracking-tight">No active orders to deliver!</h2>
                <p className="text-white/40 text-sm max-w-xs mx-auto">Either you've cleared your route, or you need to pick up items from restaurants first.</p>
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-6">
                <div className="flex items-center gap-2 mb-2">
                  <div className="p-2 bg-secondary text-white rounded-lg shadow-sm">
                    <Truck size={18} />
                  </div>
                  <div>
                    <h2 className="text-lg font-black text-white uppercase tracking-tight italic">Active Deliveries</h2>
                    <p className="text-[10px] text-white/40 font-bold uppercase tracking-widest">Orders currently in your vehicle</p>
                  </div>
                  <div className="h-px flex-1 bg-white/10 ml-2" />
                  <span className="text-[10px] font-black text-white bg-secondary px-2.5 py-0.5 rounded-full">
                    {activeDeliveries.length} PARCEL{activeDeliveries.length > 1 ? 'S' : ''}
                  </span>
                </div>
                <AnimatePresence>
                  {optimizedOrders.map((order) => (
                    <motion.div
                      layout
                      initial={{ opacity: 0, x: -20 }}
                      animate={{ opacity: 1, x: 0 }}
                      exit={{ opacity: 0, scale: 0.95 }}
                      key={order.id}
                      className="bg-white/5 border border-white/10 rounded-[2rem] p-6 flex flex-col md:flex-row gap-6 items-start md:items-center text-white"
                    >
                      <div className="flex-1 space-y-4">
                        <div className="flex items-start justify-between gap-3 flex-wrap">
                          <div className="min-w-0">
                            <div className="flex items-center gap-2 flex-wrap mb-1">
                              <span id={`driver-order-no-${order.id}`} className="text-xs font-black text-primary uppercase tracking-wider">
                                Order #{order.id.slice(-6).toUpperCase()}
                              </span>
                              {order.packageVerifiedByDriver && (
                                <span className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-400">
                                  <CheckCircle2 size={13} className="shrink-0" />
                                  Items Verified
                                </span>
                              )}
                            </div>
                            <h3 id={`driver-cust-name-${order.id}`} className="text-xl font-black text-white uppercase italic">{order.customerName}</h3>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <button
                              type="button"
                              onClick={() => {
                                setPackageVerifyFeedback(null);
                                setInspectingPackageOrderId(order.id);
                              }}
                              aria-label={`Inspect package items for order ${order.id.slice(-6).toUpperCase()}`}
                              title="Confirm items in package"
                              className={cn(
                                "min-h-[44px] px-3.5 py-2 rounded-xl border text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer whitespace-nowrap",
                                order.packageVerifiedByDriver
                                  ? "bg-emerald-500/15 border-emerald-500/35 text-emerald-300 hover:bg-emerald-500/25"
                                  : "bg-white/10 border-white/15 text-white hover:bg-white/20"
                              )}
                            >
                              <Info size={16} className={order.packageVerifiedByDriver ? "text-emerald-400 shrink-0" : "text-primary shrink-0"} />
                              <span>Package Info</span>
                            </button>
                            <span id={`driver-postal-code-${order.id}`} className="bg-white/10 border border-white/15 px-3 py-1.5 rounded-full text-[11px] font-bold text-white uppercase">
                              {order.location.postalCode}
                            </span>
                          </div>
                        </div>
                        
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                          <div className="flex items-start gap-3 text-white/60">
                            <MapPin className="mt-1 flex-shrink-0 text-primary" size={16} />
                            <span className="text-xs font-medium">{order.location.address}</span>
                          </div>
                          <div className="flex items-center gap-3 text-white/60">
                            <Phone size={16} className="text-primary" />
                            <span className="text-xs font-medium">{order.customerPhone}</span>
                          </div>
                        </div>

                        {(order.specialInstructions || order.allergiesAndSpecialRequests) && (
                          <div className="bg-amber-500/10 border border-amber-500/30 p-2.5 rounded-xl flex items-center gap-2 text-amber-300 text-xs font-bold my-1">
                            <AlertCircle size={15} className="text-amber-400 shrink-0" />
                            <span>Special Request / Allergy: {order.specialInstructions || order.allergiesAndSpecialRequests}</span>
                          </div>
                        )}

                        <div className="flex flex-wrap gap-4 pt-2">
                          {order.items.map((item, idx) => (
                            <div key={idx} className="flex items-center gap-2">
                               <span className="text-xs font-bold text-primary bg-primary/15 border border-primary/20 px-2 py-0.5 rounded-md">{item.name} (x{item.quantity})</span>
                            </div>
                          ))}
                        </div>

                        {/* Cash on Delivery (COD) Collection & Restaurant Handover Panel for Driver */}
                        {(order.paymentMethod === 'cod' || order.isCod) && (
                          <div className="bg-emerald-500/10 border border-emerald-500/30 p-4 rounded-2xl space-y-3 my-3">
                            <div className="flex items-center justify-between border-b border-emerald-500/20 pb-2">
                              <div className="flex items-center gap-2">
                                <Banknote className="text-emerald-400" size={20} />
                                <span className="text-xs font-black uppercase text-emerald-300 tracking-wider">
                                  Cash on Delivery Order
                                </span>
                              </div>
                              <span className="text-sm font-black text-emerald-300 font-mono">
                                Collect R{order.totalAmount.toFixed(2)}
                              </span>
                            </div>

                            {/* Fleet Driver Financial Breakdown */}
                            <div className="grid grid-cols-2 gap-2 text-xs bg-black/40 p-3 rounded-xl border border-white/5">
                              {(() => {
                                const isInHouse = order.driverType === 'in_house';
                                const fallbackDelShare = Number(order.deliveryFee || 0);
                                const computedDriverKeep =
                                  order.driverPayShare ??
                                  Math.round((fallbackDelShare + calculateDriverTipShare(order.tipAmount || 0)) * 100) / 100;
                                const computedHandover =
                                  order.restaurantCashCollectShare ??
                                  Math.round((Number(order.totalAmount || 0) - computedDriverKeep) * 100) / 100;
                                return (
                                  <>
                                    <div>
                                      <span className="text-[9px] font-black uppercase text-white/40 tracking-widest block">Driver Pay Kept</span>
                                      <span className="text-sm font-black text-amber-400 font-mono">
                                        R{computedDriverKeep.toFixed(2)}
                                      </span>
                                      <span className="text-[8px] text-white/40 block mt-0.5">
                                        {isInHouse
                                          ? 'Delivery fee + 85% tips'
                                          : 'Delivery fee + 85% tips (5% offset on Thu EFT)'}
                                      </span>
                                    </div>

                                    <div>
                                      <span className="text-[9px] font-black uppercase text-white/40 tracking-widest block">Hand Over To Store</span>
                                      <span className="text-sm font-black text-emerald-400 font-mono">
                                        R{computedHandover.toFixed(2)}
                                      </span>
                                      <span className="text-[8px] text-white/40 block mt-0.5">Turn in to restaurant</span>
                                    </div>
                                  </>
                                );
                              })()}
                            </div>

                            {/* Restaurant Handover PIN Verification */}
                            <div className="pt-2">
                              {order.cashHandedOver ? (
                                <div className="p-3 bg-emerald-500/20 border border-emerald-500/40 rounded-xl text-center flex items-center justify-center gap-2 text-emerald-300 text-xs font-black uppercase tracking-wider">
                                  <CheckCircle size={16} />
                                  <span>✓ Cash Handover Confirmed with Restaurant</span>
                                </div>
                              ) : (
                                <div className="bg-black/30 p-3 rounded-xl border border-white/10 space-y-2">
                                  <div className="flex justify-between items-center text-xs">
                                    <span className="font-bold text-white flex items-center gap-1.5">
                                      <Key size={14} className="text-amber-400" /> Enter Restaurant Handover PIN
                                    </span>
                                    <span className="text-[9px] text-white/50">Ask store staff for 4-digit PIN</span>
                                  </div>
                                  <div className="flex gap-2">
                                    <input
                                      type="text"
                                      pattern="[0-9]*"
                                      maxLength={4}
                                      value={codHandoverPins[order.id] || ''}
                                      onChange={e => setCodHandoverPins(prev => ({ ...prev, [order.id]: e.target.value.replace(/\D/g, '') }))}
                                      placeholder="e.g. 4829"
                                      className="w-28 px-3 py-2 bg-black border border-white/20 rounded-xl text-center font-mono font-black text-sm text-amber-300 outline-none focus:border-amber-400"
                                    />
                                    <button
                                      type="button"
                                      onClick={() => handleConfirmCashHandover(order)}
                                      disabled={verifyingCodOrderId === order.id}
                                      className="flex-1 px-4 py-2 bg-amber-500 hover:bg-amber-400 text-stone-950 font-black text-xs uppercase rounded-xl transition-all cursor-pointer flex items-center justify-center gap-1.5"
                                    >
                                      {verifyingCodOrderId === order.id ? <Loader2 size={14} className="animate-spin" /> : 'Confirm Handover'}
                                    </button>
                                  </div>
                                </div>
                              )}
                            </div>
                          </div>
                        )}
                      </div>

                      <div className="flex flex-row md:flex-col gap-3 w-full md:w-auto">
                        <div className="grid grid-cols-2 gap-2 flex-1 md:w-56">
                          {/* "I'm Here" Customer Notification Button */}
                          <div className="col-span-2">
                            <button
                              onClick={() => handleDriverArrived(order)}
                              disabled={arrivedNotifyingIds.includes(order.id)}
                              className={`w-full py-3 px-3 rounded-xl font-black text-xs uppercase tracking-wider transition-all flex items-center justify-center gap-2 shadow-lg cursor-pointer ${
                                order.driverArrivedAt
                                  ? 'bg-emerald-600 hover:bg-emerald-500 text-white shadow-emerald-950/40 border border-emerald-400/30'
                                  : 'bg-gradient-to-r from-amber-500 via-[#f58220] to-amber-600 hover:brightness-110 text-white shadow-[#f58220]/30 animate-pulse'
                              }`}
                            >
                              {arrivedNotifyingIds.includes(order.id) ? (
                                <>
                                  <Loader2 size={16} className="animate-spin text-white" />
                                  <span>Sending Alert...</span>
                                </>
                              ) : order.driverArrivedAt ? (
                                <>
                                  <CheckCircle2 size={16} className="text-white shrink-0" />
                                  <span>
                                    {order.driverArrivedCount && order.driverArrivedCount > 1 
                                      ? `Arrived (${order.driverArrivedCount}x Sent)` 
                                      : 'Outside • Notified'}
                                  </span>
                                </>
                              ) : (
                                <>
                                  <BellRing size={16} className="text-white shrink-0" />
                                  <span>📍 I'M HERE (Notify Phone)</span>
                                </>
                              )}
                            </button>
                            {order.driverArrivedAt && (
                              <div className="flex items-center justify-between mt-1 px-1 text-[10px] text-white/50">
                                <span className="font-semibold text-emerald-400">✓ Customer alerted outside</span>
                                <button
                                  onClick={() => handleDriverArrived(order)}
                                  disabled={arrivedNotifyingIds.includes(order.id)}
                                  className="text-primary hover:underline font-bold cursor-pointer"
                                >
                                  Ping Again
                                </button>
                              </div>
                            )}
                          </div>

                          <button
                            onClick={() => handleOpenSingleDestination(order.location.lat, order.location.lng)}
                            className="flex items-center justify-center gap-1.5 py-2.5 bg-white/5 border border-white/10 text-white rounded-xl font-bold text-[11px] hover:bg-white/10 transition-all cursor-pointer"
                            title="Open in Google Maps"
                          >
                            <img src="https://www.google.com/s2/favicons?domain=maps.google.com&sz=32" className="w-3.5 h-3.5" alt="" />
                            Maps
                          </button>
                          <button
                            onClick={() => sendArrivalWhatsApp(order.customerPhone, order.customerName, order.id, order.deliveryPin)}
                            className="flex items-center justify-center gap-1.5 py-2.5 bg-[#25D366] text-white rounded-xl font-bold text-[11px] hover:opacity-90 transition-all shadow-sm cursor-pointer"
                            title="WhatsApp Arrival Alert"
                          >
                            <MessageSquare size={15} />
                            WhatsApp
                          </button>
                          <button
                            onClick={() => callCustomer(order.customerPhone)}
                            className="col-span-2 flex items-center justify-center gap-2 py-2.5 bg-white/10 hover:bg-white/15 border border-white/10 text-white rounded-xl font-bold text-xs transition-all cursor-pointer"
                            title="Direct Call"
                          >
                            <Phone size={15} className="text-primary" />
                            Call Customer
                          </button>
                        </div>
                        <button
                          onClick={() => setConfirmingOrderId(order.id)}
                          className="flex-1 md:w-56 bg-primary/10 hover:bg-primary/20 border-2 border-primary/40 text-primary hover:text-white rounded-xl py-3.5 text-xs font-black uppercase tracking-wider flex items-center justify-center gap-2 transition-all cursor-pointer shadow-md"
                        >
                          <CheckCircle size={18} className="text-primary" />
                          Confirm PIN & Deliver
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            openMechanicalCancelPrompt({
                              title: 'Mechanical Breakdown Rescue Handoff',
                              subtitle: `A rescue driver will be dispatched to your breakdown spot to collect ${optimizedOrders.length > 1 ? 'your order(s)' : `Order #${order.id.slice(-6).toUpperCase()}`} and complete delivery.`,
                              orders: [order],
                              allScopeOrders: optimizedOrders,
                              isPostPickup: true
                            })
                          }
                          className="min-h-[44px] md:w-56 py-2.5 px-3 bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/35 text-rose-200 rounded-xl text-[11px] font-black uppercase tracking-wider flex items-center justify-center gap-1.5 transition-all cursor-pointer"
                        >
                          <Wrench size={14} />
                          <span>Cancel (Mechanical Issue)</span>
                        </button>
                      </div>
                    </motion.div>
                  ))}
                </AnimatePresence>
              </div>
            )}
          </>
        )}
      </div>

      <AnimatePresence>
        {confirmingOrderId && (
          <div className="fixed inset-0 z-[2000] flex items-center justify-center p-4 bg-black/80 backdrop-blur-md">
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 20 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 20 }}
              className="max-w-sm w-full bg-[#141414] border border-white/10 rounded-3xl p-8 shadow-2xl text-white animate-in"
            >
              <div className="w-16 h-16 bg-primary/20 border border-primary/30 text-primary rounded-full flex items-center justify-center mx-auto mb-6">
                <CheckCircle size={32} />
              </div>
              <h3 className="text-xl font-black text-white text-center mb-2 uppercase italic">Confirm Delivery</h3>
              <p className="text-white/40 text-center text-xs mb-6 font-bold uppercase tracking-wider">
                Please enter the customer's <span className="font-bold text-white">4-digit Delivery PIN</span> to confirm and record this delivery.
              </p>
              
              <input
                type="text"
                pattern="[0-9]*"
                maxLength={4}
                value={confirmInput}
                onChange={(e) => setConfirmInput(e.target.value.replace(/\D/g, ''))}
                placeholder="e.g. 1234"
                className="w-full px-4 py-3 bg-[#0c0c0c] border border-white/10 rounded-xl text-center font-mono text-2xl tracking-widest font-black text-white focus:border-primary outline-none focus:ring-2 focus:ring-primary/20 mb-6"
              />

              <div className="flex gap-3">
                <button
                  onClick={() => {
                    setConfirmingOrderId(null);
                    setConfirmInput('');
                  }}
                  className="flex-1 py-3 text-xs font-bold text-white/40 hover:text-white uppercase tracking-wider transition-colors"
                >
                  Cancel
                </button>
                <button
                  onClick={handleConfirmDelivery}
                  disabled={confirmInput.trim().length !== 4}
                  className="flex-1 py-3 bg-primary text-white rounded-xl font-black text-xs uppercase tracking-widest hover:opacity-90 disabled:opacity-50 transition-all"
                >
                  Complete Order
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {inspectingPackageOrder && (
          <div
            className="fixed inset-0 z-[2000] flex items-center justify-center p-4 bg-black/80 backdrop-blur-md"
            onClick={() => setInspectingPackageOrderId(null)}
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.96, y: 16 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 16 }}
              transition={{ duration: 0.18 }}
              onClick={(e) => e.stopPropagation()}
              className="max-w-md w-full bg-[#141414] border border-white/10 rounded-3xl p-6 sm:p-7 shadow-2xl text-white flex flex-col max-h-[85vh]"
            >
              <div className="flex items-start justify-between gap-3 pb-4 border-b border-white/10">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 text-xs font-bold text-primary uppercase tracking-wider mb-1">
                    <Info size={14} className="shrink-0" />
                    <span>Package Contents · Order #{inspectingPackageOrder.id.slice(-6).toUpperCase()}</span>
                  </div>
                  <h3 className="text-lg font-black text-white leading-snug truncate">
                    {inspectingPackageOrder.restaurantName || 'Restaurant Order'}
                  </h3>
                  <p className="text-xs text-white/55 font-medium mt-0.5 tabular-nums">
                    For {inspectingPackageOrder.customerName} · {inspectingPackageOrder.items.reduce((sum, i) => sum + (i.quantity || 1), 0)} item{inspectingPackageOrder.items.reduce((sum, i) => sum + (i.quantity || 1), 0) === 1 ? '' : 's'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setInspectingPackageOrderId(null)}
                  aria-label="Close package info"
                  className="min-w-[44px] min-h-[44px] rounded-full text-white/50 hover:text-white hover:bg-white/10 flex items-center justify-center transition-colors cursor-pointer shrink-0"
                >
                  <X size={20} />
                </button>
              </div>

              {(inspectingPackageOrder.specialInstructions || inspectingPackageOrder.allergiesAndSpecialRequests) && (
                <div className="mt-4 bg-amber-500/10 border border-amber-500/30 p-3 rounded-2xl flex items-start gap-2.5 text-amber-300 text-xs font-semibold">
                  <AlertCircle size={16} className="text-amber-400 shrink-0 mt-0.5" />
                  <div>
                    <span className="font-black uppercase tracking-wider block text-[10px] text-amber-400 mb-0.5">
                      Special Request / Allergy Note
                    </span>
                    <span>{inspectingPackageOrder.specialInstructions || inspectingPackageOrder.allergiesAndSpecialRequests}</span>
                  </div>
                </div>
              )}

              <div className="mt-4 flex-1 overflow-y-auto pr-1 divide-y divide-white/10">
                {inspectingPackageOrder.items.map((item, idx) => (
                  <div key={`${item.productId || idx}-${idx}`} className="py-3 first:pt-1 last:pb-1">
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-start gap-2.5 min-w-0">
                        <span className="text-sm font-black text-primary tabular-nums shrink-0">
                          {item.quantity}x
                        </span>
                        <div className="min-w-0">
                          <p className="text-sm font-bold text-white leading-snug">
                            {item.name}
                          </p>
                          {item.optionsText && (
                            <p className="text-xs text-white/60 mt-0.5 leading-relaxed">
                              {item.optionsText}
                            </p>
                          )}
                          {Array.isArray(item.selectedAddOns) && item.selectedAddOns.length > 0 && (
                            <p className="text-xs text-white/60 mt-0.5 leading-relaxed">
                              Add-ons: {item.selectedAddOns.join(', ')}
                            </p>
                          )}
                          {Array.isArray(item.selectedExtras) && item.selectedExtras.length > 0 && (
                            <p className="text-xs text-white/60 mt-0.5 leading-relaxed">
                              Extras: {item.selectedExtras.map(ex => (ex.quantity && ex.quantity > 1 ? `${ex.quantity}x ${ex.name}` : ex.name)).join(', ')}
                            </p>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>
                ))}
              </div>

              <div className="pt-4 mt-4 border-t border-white/10 space-y-3">
                {packageVerifyFeedback?.orderId === inspectingPackageOrder.id && (
                  <div className="p-2.5 bg-red-500/15 border border-red-500/30 rounded-xl text-xs font-semibold text-red-300 flex items-center gap-2">
                    <AlertCircle size={15} className="shrink-0" />
                    <span>{packageVerifyFeedback.text}</span>
                  </div>
                )}

                {inspectingPackageOrder.packageVerifiedByDriver && (
                  <div className="p-3 bg-emerald-500/15 border border-emerald-500/35 rounded-2xl flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2 text-emerald-300 min-w-0">
                      <CheckCircle2 size={18} className="shrink-0 text-emerald-400" />
                      <div className="min-w-0">
                        <p className="text-xs font-black uppercase tracking-wider">Package Verified</p>
                        <p className="text-[11px] text-emerald-200/75 truncate">
                          {inspectingPackageOrder.packageVerifiedByDriverName ? `By ${inspectingPackageOrder.packageVerifiedByDriverName}` : 'Confirmed'}
                          {inspectingPackageOrder.packageVerifiedAt
                            ? ` · ${new Date(inspectingPackageOrder.packageVerifiedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
                            : ''}
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={verifyingPackageOrderId === inspectingPackageOrder.id}
                      onClick={() => handleTogglePackageVerified(inspectingPackageOrder)}
                      className="min-h-[36px] px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white/80 hover:text-white text-[11px] font-bold transition-colors cursor-pointer shrink-0 whitespace-nowrap"
                    >
                      {verifyingPackageOrderId === inspectingPackageOrder.id ? 'Updating...' : 'Undo'}
                    </button>
                  </div>
                )}

                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => setInspectingPackageOrderId(null)}
                    className="min-h-[48px] px-5 py-3 rounded-xl bg-white/10 hover:bg-white/15 text-white text-xs font-bold uppercase tracking-wider transition-colors cursor-pointer"
                  >
                    Close
                  </button>
                  {!inspectingPackageOrder.packageVerifiedByDriver && (
                    <button
                      type="button"
                      disabled={verifyingPackageOrderId === inspectingPackageOrder.id}
                      onClick={() => handleTogglePackageVerified(inspectingPackageOrder)}
                      className="flex-1 min-h-[48px] px-5 py-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-black uppercase tracking-wider flex items-center justify-center gap-2 transition-all shadow-lg shadow-emerald-950/40 cursor-pointer whitespace-nowrap"
                    >
                      {verifyingPackageOrderId === inspectingPackageOrder.id ? (
                        <>
                          <Loader2 size={16} className="animate-spin" />
                          <span>Saving...</span>
                        </>
                      ) : (
                        <>
                          <CheckCircle2 size={16} />
                          <span>Confirm All Items Packed</span>
                        </>
                      )}
                    </button>
                  )}
                </div>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {showInHouseLoginModal && (
          <div className="fixed inset-0 z-[2000] flex items-center justify-center p-4 bg-black/80 backdrop-blur-md">
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 20 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 20 }}
              className="max-w-md w-full bg-[#141414] border border-white/10 rounded-3xl p-8 shadow-2xl text-white relative"
            >
              <button
                type="button"
                onClick={() => setShowInHouseLoginModal(false)}
                className="absolute top-4 right-4 p-2 text-white/40 hover:text-white rounded-full hover:bg-white/10 cursor-pointer"
              >
                <X size={18} />
              </button>

              <div className="w-14 h-14 bg-amber-500/20 border border-amber-500/30 text-amber-400 rounded-2xl flex items-center justify-center mx-auto mb-4">
                <Bike size={28} />
              </div>

              <h3 className="text-xl font-black text-white text-center mb-1 uppercase italic tracking-tight">
                In-House Driver Sign In
              </h3>
              <p className="text-white/50 text-center text-xs mb-6 font-medium">
                Enter your assigned email address and access code provided by your restaurant manager.
              </p>

              <form onSubmit={handleInHouseLogin} className="space-y-4">
                <div>
                  <label className="block text-[10px] font-black uppercase text-white/40 tracking-widest mb-1">
                    Driver Email
                  </label>
                  <input
                    type="email"
                    required
                    placeholder="e.g. driver@spot.co.za"
                    value={inHouseLoginEmail}
                    onChange={(e) => setInHouseLoginEmail(e.target.value)}
                    className="w-full bg-white/5 border border-white/10 rounded-xl px-4 py-3 text-xs text-white placeholder-white/20 focus:outline-none focus:border-amber-400 font-medium"
                  />
                </div>

                <div>
                  <label className="block text-[10px] font-black uppercase text-white/40 tracking-widest mb-1">
                    Access Code
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. 582104"
                    value={inHouseLoginCode}
                    onChange={(e) => setInHouseLoginCode(e.target.value)}
                    className="w-full bg-white/5 border border-white/10 rounded-xl px-4 py-3 font-mono text-center text-lg tracking-widest font-black text-amber-300 focus:outline-none focus:border-amber-400"
                  />
                </div>

                {inHouseLoginError && (
                  <div className="p-3 bg-red-500/10 border border-red-500/20 rounded-xl text-red-400 text-xs font-bold flex items-center gap-2">
                    <Info size={14} />
                    <span>{inHouseLoginError}</span>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={isLoggingInInHouse}
                  className="w-full py-3.5 bg-amber-500 hover:bg-amber-400 text-stone-950 rounded-xl font-black text-xs uppercase tracking-wider transition-all flex items-center justify-center gap-2 shadow-lg shadow-amber-500/20 cursor-pointer"
                >
                  {isLoggingInInHouse ? <Loader2 size={16} className="animate-spin" /> : <Key size={16} />}
                  Log In to Restaurant Driver Portal
                </button>
              </form>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* 20m Pickup Arrival Reminder Pop-Up Modal (mall-safe multi-store queue) */}
      <AnimatePresence>
        {pickupArrivalPrompt && (
          <div className="fixed inset-0 z-[2050] flex items-center justify-center p-4 bg-black/80 backdrop-blur-md">
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 16 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 16 }}
              className="max-w-md w-full bg-[#141414] border border-amber-500/40 rounded-3xl p-6 sm:p-7 shadow-2xl text-white"
            >
              <div className="flex items-start justify-between gap-3 mb-4">
                <div className="flex items-center gap-3">
                  <div className="w-12 h-12 rounded-2xl bg-amber-500/20 border border-amber-500/35 text-amber-400 flex items-center justify-center shrink-0">
                    <BellRing size={24} />
                  </div>
                  <div>
                    <span className="text-[10px] font-black uppercase tracking-widest text-amber-400 block tabular-nums">
                      Arrived at Pickup ({pickupArrivalPrompt.distanceMeters} m)
                      {(pickupArrivalPrompt.nearbyStopsCount ?? 1) > 1
                        ? ` · Store 1 of ${pickupArrivalPrompt.nearbyStopsCount} Nearby`
                        : ''}
                    </span>
                    <h3 className="text-lg font-black text-white leading-tight">
                      {pickupArrivalPrompt.restaurantName}
                    </h3>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    dismissedArrivalStopKeysRef.current.add(pickupArrivalPrompt.stopKey);
                    setPickupArrivalPrompt(null);
                  }}
                  aria-label="Close pickup reminder"
                  className="min-w-[44px] min-h-[44px] rounded-full text-white/50 hover:text-white hover:bg-white/10 flex items-center justify-center cursor-pointer"
                >
                  <X size={20} />
                </button>
              </div>

              <div className="p-4 rounded-2xl bg-amber-500/15 border border-amber-500/35 text-sm font-bold text-amber-100 leading-relaxed mb-4">
                Don’t forget to press &quot;Pick up&quot;, check order number and check if all the items are packaged.
              </div>

              {(pickupArrivalPrompt.nearbyStopsCount ?? 1) > 1 && (
                <p className="text-xs font-semibold text-amber-300/90 mb-3 tabular-nums">
                  {pickupArrivalPrompt.nearbyStopsCount! - 1} other nearby store pickup{pickupArrivalPrompt.nearbyStopsCount! - 1 > 1 ? 's' : ''} within 20 m will prompt right after this store.
                </p>
              )}

              <div className="space-y-2 max-h-52 overflow-y-auto pr-1 mb-5">
                {pickupArrivalPrompt.orders.map(order => {
                  const totalUnits = order.items.reduce((s, i) => s + (i.quantity || 1), 0);
                  return (
                    <div key={order.id} className="p-3 rounded-xl bg-white/5 border border-white/10 flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-xs font-black text-white truncate tabular-nums">
                          #{order.id.slice(-6).toUpperCase()} · {order.customerName}
                        </p>
                        <p className="text-[11px] text-white/60 tabular-nums">
                          {pickupArrivalPrompt.restaurantName} · {totalUnits} item{totalUnits === 1 ? '' : 's'} · {order.status.replace(/_/g, ' ')}
                        </p>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            setPackageVerifyFeedback(null);
                            setInspectingPackageOrderId(order.id);
                          }}
                          className="min-h-[44px] px-3 rounded-lg bg-white/10 hover:bg-white/20 border border-white/15 text-xs font-bold text-white cursor-pointer whitespace-nowrap"
                        >
                          Check Items
                        </button>
                        {order.status === 'ready_for_collection' && (
                          <button
                            type="button"
                            onClick={() => {
                              dismissedArrivalStopKeysRef.current.add(pickupArrivalPrompt.stopKey);
                              setPickupArrivalPrompt(null);
                              void handleMarkAsPickedUp(order.id);
                            }}
                            className="min-h-[44px] px-3 rounded-lg bg-primary text-white text-xs font-black uppercase cursor-pointer whitespace-nowrap"
                          >
                            Pick Up
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              <button
                type="button"
                onClick={() => {
                  dismissedArrivalStopKeysRef.current.add(pickupArrivalPrompt.stopKey);
                  setPickupArrivalPrompt(null);
                }}
                className="w-full min-h-[48px] py-3 bg-amber-500 hover:bg-amber-400 text-stone-950 font-black text-xs uppercase tracking-widest rounded-2xl transition-all cursor-pointer"
              >
                {(pickupArrivalPrompt.nearbyStopsCount ?? 1) > 1 ? 'Next Nearby Store' : 'Got It'}
              </button>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Mechanical Breakdown Cancellation & Offline Confirmation Modal */}
      <AnimatePresence>
        {mechanicalCancelModal && (
          <div className="fixed inset-0 z-[2060] flex items-center justify-center p-4 bg-black/80 backdrop-blur-md">
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 16 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 16 }}
              className="max-w-md w-full bg-[#141414] border border-rose-500/40 rounded-3xl p-6 sm:p-7 shadow-2xl text-white"
            >
              <div className="flex items-start justify-between gap-3 mb-4">
                <div className="flex items-center gap-3">
                  <div className="w-12 h-12 rounded-2xl bg-rose-500/20 border border-rose-500/35 text-rose-300 flex items-center justify-center shrink-0">
                    <Wrench size={22} />
                  </div>
                  <div>
                    <span className="text-[10px] font-black uppercase tracking-widest text-rose-300 block">
                      Mechanical Issue Confirmation
                    </span>
                    <h3 className="text-lg font-black text-white leading-tight">
                      {mechanicalCancelModal.title}
                    </h3>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={isSubmittingMechanicalCancel}
                  onClick={() => setMechanicalCancelModal(null)}
                  className="min-w-[44px] min-h-[44px] rounded-full text-white/50 hover:text-white hover:bg-white/10 flex items-center justify-center cursor-pointer"
                >
                  <X size={20} />
                </button>
              </div>

              <p className="text-xs sm:text-sm text-white/75 leading-relaxed mb-4">
                {mechanicalCancelModal.subtitle}
              </p>

              {mechanicalCancelModal.isPostPickup &&
                mechanicalCancelModal.allScopeOrders &&
                mechanicalCancelModal.allScopeOrders.length > 1 && (
                  <div className="mb-4 p-3.5 rounded-2xl bg-white/5 border border-white/10 space-y-2">
                    <span className="text-[10px] font-black uppercase tracking-wider text-white/50 block">
                      You currently have {mechanicalCancelModal.allScopeOrders.length} active deliveries
                    </span>
                    <label className="flex items-center gap-2.5 text-xs font-semibold text-white cursor-pointer">
                      <input
                        type="checkbox"
                        checked={mechanicalIncludeAllVehicleOrders}
                        onChange={(e) => setMechanicalIncludeAllVehicleOrders(e.target.checked)}
                        className="w-4 h-4 accent-rose-500 rounded"
                      />
                      <span>Hand off all {mechanicalCancelModal.allScopeOrders.length} orders in my vehicle together</span>
                    </label>
                  </div>
                )}

              <div className="mb-5 p-4 rounded-2xl bg-white/5 border border-white/10 space-y-3">
                <span className="text-xs font-bold text-white block">
                  Do you want to temporarily go offline?
                </span>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setMechanicalGoOffline(true)}
                    className={cn(
                      "min-h-[44px] py-2.5 px-3 rounded-xl text-xs font-black uppercase tracking-wider border transition-all cursor-pointer",
                      mechanicalGoOffline
                        ? "bg-amber-500 text-stone-950 border-amber-400"
                        : "bg-white/5 text-white/70 border-white/10 hover:bg-white/10"
                    )}
                  >
                    Yes, Go Offline
                  </button>
                  <button
                    type="button"
                    onClick={() => setMechanicalGoOffline(false)}
                    className={cn(
                      "min-h-[44px] py-2.5 px-3 rounded-xl text-xs font-black uppercase tracking-wider border transition-all cursor-pointer",
                      !mechanicalGoOffline
                        ? "bg-white/20 text-white border-white/30"
                        : "bg-white/5 text-white/70 border-white/10 hover:bg-white/10"
                    )}
                  >
                    Stay Online
                  </button>
                </div>
              </div>

              {mechanicalCancelModal.isPostPickup && (
                <div className="mb-5 p-3 rounded-xl bg-amber-500/10 border border-amber-500/25 text-[11px] text-amber-200 font-semibold leading-relaxed">
                  Your live GPS coordinates will be set as the pickup point for the incoming driver. Delivery fee(s) will transfer to the driver who picks up and delivers the parcel(s).
                </div>
              )}

              <div className="flex gap-3">
                <button
                  type="button"
                  disabled={isSubmittingMechanicalCancel}
                  onClick={() => setMechanicalCancelModal(null)}
                  className="flex-1 min-h-[48px] py-3 bg-white/10 hover:bg-white/15 rounded-2xl text-xs font-bold uppercase tracking-wider text-white cursor-pointer"
                >
                  Back
                </button>
                <button
                  type="button"
                  disabled={isSubmittingMechanicalCancel}
                  onClick={handleConfirmMechanicalCancel}
                  className="flex-1 min-h-[48px] py-3 bg-rose-600 hover:bg-rose-500 disabled:opacity-50 rounded-2xl text-xs font-black uppercase tracking-wider text-white flex items-center justify-center gap-2 cursor-pointer"
                >
                  {isSubmittingMechanicalCancel ? (
                    <>
                      <Loader2 size={15} className="animate-spin" />
                      <span>Processing...</span>
                    </>
                  ) : (
                    <span>Confirm Cancel</span>
                  )}
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
}
