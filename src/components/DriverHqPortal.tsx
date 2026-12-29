import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  collection,
  query,
  where,
  onSnapshot,
  doc,
  setDoc,
  updateDoc,
  deleteDoc,
  getDoc,
  getDocs,
  limit
} from 'firebase/firestore';
import { db, useAuth, handleFirestoreError, OperationType } from '../firebase';
import {
  Order,
  Restaurant,
  UserProfile,
  BusinessSettings,
  DriverHq,
  DriverHqDriver,
  VehicleType,
  AuthorizedUser
} from '../types';
import {
  moveToNextDriver,
  escalateHqOfferAtOneMinute,
  findAndQueueDrivers,
  normalizeVehicleType,
  getHaversineDistance
} from '../utils/assignment';
import {
  calculateDriverDue,
  calculateDriverTipShare,
  calculateOrderDeliveryEarningsFromPricing,
  DeliveryPricingConfig
} from '../lib/payouts';
import { formatCurrency, cn } from '../lib/utils';
import { playOrderAlarm, stopOrderAlarm } from '../lib/sound';
import { getMapTileConfig } from '../utils/mapConfig';
import { isValidCoordinates } from '../utils/locationService';
import { MapContainer, TileLayer, Marker, Popup, Polyline, useMap } from 'react-leaflet';
import L from 'leaflet';
import SmoothDriverMarker from './SmoothDriverMarker';
import {
  Truck,
  MapPin,
  Phone,
  Mail,
  Users,
  Map as MapIcon,
  List,
  CreditCard,
  Landmark,
  Clock,
  CheckCircle,
  CheckCircle2,
  XCircle,
  Key,
  Copy,
  Check,
  Plus,
  Edit2,
  Trash2,
  Shield,
  Calendar,
  RefreshCw,
  Loader2,
  Bike,
  Car,
  Navigation,
  AlertCircle,
  ChevronDown,
  ChevronUp,
  Ban,
  PlayCircle
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';

type HqTab = 'requests' | 'map' | 'drivers' | 'earnings' | 'bank';

const MAP_DEFAULT_CENTER: [number, number] = [-26.2041, 28.0473];

const createFleetDriverIcon = (
  status: 'online_idle' | 'online_busy' | 'offline',
  labelInitials: string,
  isMoving = false
) => {
  const bg =
    status === 'online_busy'
      ? '#f58220'
      : status === 'online_idle'
        ? '#10b981'
        : '#64748b';
  const ring =
    status === 'online_busy'
      ? 'rgba(245, 130, 32, 0.38)'
      : status === 'online_idle'
        ? isMoving
          ? 'rgba(16, 185, 129, 0.48)'
          : 'rgba(16, 185, 129, 0.25)'
        : 'rgba(100, 116, 139, 0.2)';

  return L.divIcon({
    className: 'custom-div-icon',
    html: `<div style="background:${bg};color:#fff;width:38px;height:38px;border-radius:9999px;border:3px solid #fff;box-shadow:0 0 0 ${isMoving ? '7px' : '5px'} ${ring},0 4px 12px rgba(0,0,0,0.45);display:flex;align-items:center;justify-content:center;font-weight:900;font-size:11px;letter-spacing:0.03em;">${labelInitials}</div>`,
    iconSize: [38, 38],
    iconAnchor: [19, 19]
  });
};

const hqPickupPinIcon = L.divIcon({
  className: 'custom-div-icon',
  html: `<div style="background-color:#bb3e03;color:white;width:30px;height:30px;border-radius:10px;display:flex;align-items:center;justify-content:center;border:2px solid white;box-shadow:0 4px 10px rgba(0,0,0,0.45);font-weight:900;font-size:12px;">R</div>`,
  iconSize: [30, 30],
  iconAnchor: [15, 15]
});

const hqCustomerPinIcon = L.divIcon({
  className: 'custom-div-icon',
  html: `<div style="background-color:#ef4444;color:white;width:28px;height:28px;border-radius:9999px;display:flex;align-items:center;justify-content:center;border:2px solid white;box-shadow:0 4px 10px rgba(0,0,0,0.45);font-weight:900;font-size:11px;">C</div>`,
  iconSize: [28, 28],
  iconAnchor: [14, 14]
});

function HqMapAutoFocus({
  focusPos,
  focusNonce,
  fitPoints,
  fitAllNonce
}: {
  focusPos: [number, number] | null;
  focusNonce: number;
  fitPoints: [number, number][];
  fitAllNonce: number;
}) {
  const map = useMap();
  const hasAutoFittedRef = useRef(false);
  const lastFitAllNonceRef = useRef(0);
  const lastFocusNonceRef = useRef(0);

  useEffect(() => {
    const t = setTimeout(() => {
      map.invalidateSize();
    }, 150);
    return () => clearTimeout(t);
  }, [map]);

  useEffect(() => {
    if (focusPos && isValidCoordinates(focusPos[0], focusPos[1]) && focusNonce !== lastFocusNonceRef.current) {
      lastFocusNonceRef.current = focusNonce;
      map.flyTo(focusPos, 15, { duration: 0.7 });
      setTimeout(() => map.invalidateSize(), 150);
    }
  }, [focusPos, focusNonce, map]);

  useEffect(() => {
    const manualFitTriggered = fitAllNonce > lastFitAllNonceRef.current;
    if (!hasAutoFittedRef.current && fitPoints.length > 0) {
      hasAutoFittedRef.current = true;
    } else if (!manualFitTriggered) {
      return;
    }
    lastFitAllNonceRef.current = fitAllNonce;
    if (fitPoints.length >= 2) {
      const bounds = L.latLngBounds(fitPoints);
      map.fitBounds(bounds, { padding: [50, 50], maxZoom: 15 });
    } else if (fitPoints.length === 1) {
      map.setView(fitPoints[0], 14);
    }
    setTimeout(() => map.invalidateSize(), 150);
  }, [fitPoints, fitAllNonce, map]);

  return null;
}

function getVehicleBadgeLabel(vehicleType?: string) {
  const norm = normalizeVehicleType(vehicleType);
  if (norm === 'car') return '🚗 Car';
  if (norm === 'bicycle') return '🚲 Bicycle';
  if (norm === 'scooter') return '🛵 Scooter';
  return '🏍️ Motorbike';
}

function generateSixDigitCode() {
  return Math.floor(100000 + Math.random() * 900000).toString();
}

export default function DriverHqPortal() {
  const { user, profile, isAdmin } = useAuth();
  const [activeTab, setActiveTab] = useState<HqTab>('requests');

  // Support admin/owner switching between registered HQs, while HQ accounts use their assigned driverHqId
  const [allHqs, setAllHqs] = useState<DriverHq[]>([]);
  const [selectedAdminHqId, setSelectedAdminHqId] = useState<string>('');
  const effectiveHqId = profile?.driverHqId || selectedAdminHqId || '';

  const [hqDoc, setHqDoc] = useState<DriverHq | null>(null);
  const [registeredDrivers, setRegisteredDrivers] = useState<DriverHqDriver[]>([]);
  const [hqUsers, setHqUsers] = useState<UserProfile[]>([]);
  const [driverLocations, setDriverLocations] = useState<any[]>([]);
  const [orders, setOrders] = useState<Order[]>([]);
  const [restaurants, setRestaurants] = useState<Restaurant[]>([]);
  const [businessSettings, setBusinessSettings] = useState<BusinessSettings | null>(null);

  const [offerTick, setOfferTick] = useState(0);
  const [processingOrderId, setProcessingOrderId] = useState<string | null>(null);
  const [actionFeedback, setActionFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const lastEscalatedOfferRef = useRef<Record<string, string>>({});
  const lastOneMinCheckRef = useRef<Record<string, string>>({});
  const lastAlarmKeyRef = useRef<string | null>(null);

  // Driver registration / edit form state
  const [showDriverForm, setShowDriverForm] = useState(false);
  const [editingDriverRecord, setEditingDriverRecord] = useState<DriverHqDriver | null>(null);
  const [driverForm, setDriverForm] = useState<{
    firstName: string;
    lastName: string;
    email: string;
    phone: string;
    vehicleType: VehicleType;
    accessCode: string;
  }>({
    firstName: '',
    lastName: '',
    email: '',
    phone: '',
    vehicleType: 'motorcycle',
    accessCode: generateSixDigitCode()
  });
  const [savingDriver, setSavingDriver] = useState(false);
  const [copiedCodeEmail, setCopiedCodeEmail] = useState<string | null>(null);

  // Fleet map focus, auto-fit, freshness tick, and coordinate-delta movement history
  const [mapFocusPos, setMapFocusPos] = useState<[number, number] | null>(null);
  const [mapFocusNonce, setMapFocusNonce] = useState(0);
  const [fitAllNonce, setFitAllNonce] = useState(0);
  const [mapFilter, setMapFilter] = useState<'all' | 'online' | 'offline'>('all');
  const [mapFreshnessTick, setMapFreshnessTick] = useState(0);
  const driverMovementHistoryRef = useRef<Record<string, { lat: number; lng: number; movedAtMs: number }>>({});

  useEffect(() => {
    if (activeTab !== 'map') return;
    const timer = setInterval(() => {
      setMapFreshnessTick((t) => t + 1);
    }, 5000);
    return () => clearInterval(timer);
  }, [activeTab]);

  // Earnings & Deliveries date filter (defaults to last 30 days through today)
  const [fromDate, setFromDate] = useState<string>(() => {
    const d = new Date();
    d.setDate(d.getDate() - 30);
    return d.toISOString().split('T')[0];
  });
  const [toDate, setToDate] = useState<string>(() => new Date().toISOString().split('T')[0]);
  const [expandedDriverKey, setExpandedDriverKey] = useState<string | null>(null);
  const [hasLoadedOlderHqOrders, setHasLoadedOlderHqOrders] = useState(false);
  const [loadingOlderHqOrders, setLoadingOlderHqOrders] = useState(false);
  const [hqArchivedOrders, setHqArchivedOrders] = useState<Order[]>([]);

  // Shared HQ Bank Details form state
  const [bankNameInput, setBankNameInput] = useState('');
  const [accountHolderInput, setAccountHolderInput] = useState('');
  const [accountNumberInput, setAccountNumberInput] = useState('');
  const [branchCodeInput, setBranchCodeInput] = useState('');
  const [savingBank, setSavingBank] = useState(false);

  const mapTileConfig = useMemo(() => getMapTileConfig(), []);

  // Load list of all HQs if signed-in user is system admin without a fixed driverHqId
  useEffect(() => {
    if (!isAdmin || profile?.driverHqId) return;
    const unsub = onSnapshot(
      collection(db, 'driver_hqs'),
      (snap) => {
        const list = snap.docs.map(d => ({ id: d.id, ...d.data() } as DriverHq));
        setAllHqs(list);
        if (!selectedAdminHqId && list.length > 0) {
          setSelectedAdminHqId(list[0].id);
        }
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'driver_hqs')
    );
    return () => unsub();
  }, [isAdmin, profile?.driverHqId, selectedAdminHqId]);

  // Subscribe to selected HQ doc
  useEffect(() => {
    if (!effectiveHqId) {
      setHqDoc(null);
      return;
    }
    const unsub = onSnapshot(
      doc(db, 'driver_hqs', effectiveHqId),
      (snap) => {
        if (snap.exists()) {
          const data = { id: snap.id, ...snap.data() } as DriverHq;
          setHqDoc(data);
          setBankNameInput(data.bankName || '');
          setAccountHolderInput(data.accountHolder || '');
          setAccountNumberInput(data.accountNumber || '');
          setBranchCodeInput(data.branchCode || '');
        } else {
          setHqDoc(null);
        }
      },
      (err) => handleFirestoreError(err, OperationType.GET, `driver_hqs/${effectiveHqId}`)
    );
    return () => unsub();
  }, [effectiveHqId]);

  // Subscribe to HQ registered drivers, linked user profiles, driver_locations, restaurants, orders & pricing settings
  useEffect(() => {
    if (!effectiveHqId) return;

    const unsubRoster = onSnapshot(
      query(collection(db, 'driver_hq_drivers'), where('hqId', '==', effectiveHqId)),
      (snap) => {
        setRegisteredDrivers(snap.docs.map(d => ({ id: d.id, ...d.data() } as DriverHqDriver)));
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'driver_hq_drivers')
    );

    const unsubUsers = onSnapshot(
      query(collection(db, 'users'), where('driverHqId', '==', effectiveHqId)),
      (snap) => {
        const list = snap.docs
          .map(d => ({ uid: d.id, ...d.data() } as UserProfile))
          .filter(u => !u.isDriverHq);
        setHqUsers(list);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'users')
    );

    const unsubLocations = onSnapshot(
      collection(db, 'driver_locations'),
      (snap) => {
        setDriverLocations(snap.docs.map(d => ({ driverId: d.id, ...d.data() })));
      },
      (err) => console.warn('Driver locations subscription notice:', err)
    );

    let hqRecentList: Order[] = [];
    let activeQueueList: Order[] = [];
    const syncCombinedOrders = () => {
      const map = new Map<string, Order>();
      hqRecentList.forEach(o => map.set(o.id, o));
      activeQueueList.forEach(o => map.set(o.id, o));
      setOrders(Array.from(map.values()));
    };

    const unsubHqOrders = onSnapshot(
      query(
        collection(db, 'orders'),
        where('driverHqId', '==', effectiveHqId),
        limit(250)
      ),
      (snap) => {
        hqRecentList = snap.docs
          .map(d => ({ id: d.id, ...d.data() } as Order))
          .filter(o => !o.isTestOrder);
        syncCombinedOrders();
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'orders')
    );

    const unsubQueueOrders = onSnapshot(
      query(
        collection(db, 'orders'),
        where('status', 'in', ['pending', 'confirmed', 'cooking', 'preparing', 'ready', 'ready_for_collection', 'ready_for_pickup', 'paid'])
      ),
      (snap) => {
        activeQueueList = snap.docs
          .map(d => ({ id: d.id, ...d.data() } as Order))
          .filter(o => !o.isTestOrder);
        syncCombinedOrders();
      },
      (err) => console.warn('Active queue orders listener notice:', err)
    );

    const unsubRestaurants = onSnapshot(
      collection(db, 'restaurants'),
      (snap) => {
        setRestaurants(snap.docs.map(d => ({ id: d.id, ...d.data() } as Restaurant)));
      },
      (err) => console.warn('Restaurants subscription notice:', err)
    );

    const unsubSettings = onSnapshot(
      doc(db, 'settings', 'business'),
      (snap) => {
        if (snap.exists()) setBusinessSettings(snap.data() as BusinessSettings);
      },
      (err) => console.warn('Settings subscription notice:', err)
    );

    return () => {
      unsubRoster();
      unsubUsers();
      unsubLocations();
      unsubHqOrders();
      unsubQueueOrders();
      unsubRestaurants();
      unsubSettings();
    };
  }, [effectiveHqId]);

  const effectiveOrders = useMemo(() => {
    if (hqArchivedOrders.length === 0) return orders;
    const map = new Map<string, Order>();
    hqArchivedOrders.forEach(o => map.set(o.id, o));
    orders.forEach(o => map.set(o.id, o));
    return Array.from(map.values());
  }, [orders, hqArchivedOrders]);

  const handleLoadOlderHqOrders = async () => {
    if (!effectiveHqId || loadingOlderHqOrders) return;
    setLoadingOlderHqOrders(true);
    try {
      const snap = await getDocs(
        query(collection(db, 'orders'), where('driverHqId', '==', effectiveHqId), limit(1000))
      );
      setHqArchivedOrders(
        snap.docs.map(d => ({ id: d.id, ...d.data() } as Order)).filter(o => !o.isTestOrder)
      );
      setHasLoadedOlderHqOrders(true);
    } catch (err) {
      console.warn('Could not load older HQ orders:', err);
    } finally {
      setLoadingOlderHqOrders(false);
    }
  };

  // Unified fleet roster merging driver_hq_drivers + linked users + live driver_locations
  const fleetDrivers = useMemo(() => {
    const usersByEmail = new Map<string, UserProfile>();
    const usersByUid = new Map<string, UserProfile>();
    hqUsers.forEach(u => {
      if (u.email) usersByEmail.set(u.email.toLowerCase(), u);
      if (u.uid) usersByUid.set(u.uid, u);
    });

    const locByUid = new Map<string, any>();
    const locByEmail = new Map<string, any>();
    driverLocations.forEach(dl => {
      if (dl.driverId) locByUid.set(dl.driverId, dl);
      if (typeof dl.driverEmail === 'string' && dl.driverEmail) {
        locByEmail.set(dl.driverEmail.toLowerCase(), dl);
      }
    });

    const combinedMap = new Map<string, {
      key: string;
      rosterId?: string;
      uid?: string;
      email: string;
      firstName: string;
      lastName: string;
      fullName: string;
      phone: string;
      vehicleType: VehicleType;
      accessCode?: string;
      suspended: boolean;
      isOnline: boolean;
      trackingActive: boolean;
      isMoving: boolean;
      speedMs: number;
      lat: number;
      lng: number;
      lastUpdatedMs: number;
      activeDeliveries: Order[];
    }>();

    const addOrUpdate = (base: {
      roster?: DriverHqDriver;
      userProf?: UserProfile;
    }) => {
      const email = (base.roster?.email || base.userProf?.email || '').trim().toLowerCase();
      if (!email) return;
      const matchedUser = base.userProf || usersByEmail.get(email);
      const uid = base.roster?.uid || matchedUser?.uid;
      const loc = (uid && locByUid.get(uid)) || locByEmail.get(email);

      const locTsMs = (() => {
        if (!loc) return 0;
        const a =
          typeof loc.locationUpdatedAt?.toMillis === 'function'
            ? loc.locationUpdatedAt.toMillis()
            : typeof loc.locationUpdatedIso === 'string'
              ? Date.parse(loc.locationUpdatedIso)
              : Date.parse(loc.locationUpdatedAt || '');
        const b =
          typeof loc.lastUpdated?.toMillis === 'function'
            ? loc.lastUpdated.toMillis()
            : typeof loc.lastPingIso === 'string'
              ? Date.parse(loc.lastPingIso)
              : Date.parse(loc.lastUpdated || '');
        return Math.max(Number.isFinite(a) ? a : 0, Number.isFinite(b) ? b : 0);
      })();

      // Keep toggled-online drivers marked online until manually toggled off
      const isOnline = Boolean(loc && loc.status === 'online');
      const trackingActive = Boolean(isOnline && loc?.trackingActive !== false);
      const speedMs = typeof loc?.speed === 'number' && Number.isFinite(loc.speed) ? loc.speed : 0;

      const lat = isValidCoordinates(loc?.lat, loc?.lng)
        ? Number(loc.lat)
        : isValidCoordinates(matchedUser?.location?.lat, matchedUser?.location?.lng)
          ? Number(matchedUser!.location.lat)
          : 0;
      const lng = isValidCoordinates(loc?.lat, loc?.lng)
        ? Number(loc.lng)
        : isValidCoordinates(matchedUser?.location?.lat, matchedUser?.location?.lng)
          ? Number(matchedUser!.location.lng)
          : 0;

      // Detect active movement from both GPS speed AND coordinate displacement (>= 8m)
      let recentlyDisplaced = false;
      if (isOnline && isValidCoordinates(lat, lng)) {
        const prevHist = driverMovementHistoryRef.current[email];
        const nowMs = Date.now();
        if (!prevHist) {
          driverMovementHistoryRef.current[email] = { lat, lng, movedAtMs: 0 };
        } else {
          const movedKm = getHaversineDistance({ lat: prevHist.lat, lng: prevHist.lng }, { lat, lng });
          if (movedKm * 1000 >= 8) {
            driverMovementHistoryRef.current[email] = { lat, lng, movedAtMs: nowMs };
            recentlyDisplaced = true;
          } else if (prevHist.movedAtMs > 0 && nowMs - prevHist.movedAtMs <= 45000) {
            recentlyDisplaced = true;
          }
        }
      } else {
        delete driverMovementHistoryRef.current[email];
      }

      const isMoving = isOnline && (speedMs > 1.0 || recentlyDisplaced);

      const firstName = (matchedUser?.firstName || base.roster?.firstName || '').trim();
      const lastName = (matchedUser?.lastName || base.roster?.lastName || '').trim();
      const fullName = [firstName, lastName].filter(Boolean).join(' ').trim() || email.split('@')[0];

      const activeDeliveries = orders.filter(
        o =>
          (o.status === 'preparing' || o.status === 'ready_for_collection' || o.status === 'out_for_delivery') &&
          ((uid && o.driverId === uid) || o.driverEmail?.toLowerCase() === email)
      );

      combinedMap.set(email, {
        key: uid || email,
        rosterId: base.roster?.id,
        uid,
        email,
        firstName,
        lastName,
        fullName,
        phone: matchedUser?.phone || base.roster?.phone || '',
        vehicleType: normalizeVehicleType(matchedUser?.vehicleType || loc?.vehicleType || base.roster?.vehicleType),
        accessCode: base.roster?.accessCode,
        suspended: Boolean(base.roster?.suspended || matchedUser?.driverHqSuspended),
        isOnline,
        trackingActive,
        isMoving,
        speedMs,
        lat,
        lng,
        lastUpdatedMs: locTsMs,
        activeDeliveries
      });
    };

    registeredDrivers.forEach(r => addOrUpdate({ roster: r }));
    hqUsers.forEach(u => {
      if (u.email && !combinedMap.has(u.email.toLowerCase())) {
        addOrUpdate({ userProf: u });
      }
    });

    return Array.from(combinedMap.values()).sort((a, b) => {
      if (a.isOnline !== b.isOnline) return a.isOnline ? -1 : 1;
      return a.fullName.localeCompare(b.fullName);
    });
  }, [registeredDrivers, hqUsers, driverLocations, orders]);

  const fleetUidSet = useMemo(() => {
    const s = new Set<string>();
    fleetDrivers.forEach(d => {
      if (d.uid) s.add(d.uid);
    });
    return s;
  }, [fleetDrivers]);

  const fleetEmailSet = useMemo(() => {
    const s = new Set<string>();
    fleetDrivers.forEach(d => s.add(d.email));
    return s;
  }, [fleetDrivers]);

  // Incoming delivery offers for any driver registered under this HQ
  const incomingOffers = useMemo(() => {
    return orders
      .filter(o => {
        if (o.driverId || o.assignmentStatus !== 'offered') return false;
        if (o.status !== 'preparing' && o.status !== 'ready_for_collection') return false;
        if (o.assignmentCandidateHqId && effectiveHqId && o.assignmentCandidateHqId === effectiveHqId) {
          return true;
        }
        if (o.assignmentCandidateId && fleetUidSet.has(o.assignmentCandidateId)) return true;
        if (o.assignmentCandidateEmail && fleetEmailSet.has(o.assignmentCandidateEmail.toLowerCase())) return true;
        return false;
      })
      .sort((a, b) => {
        const ta = a.assignmentOfferTime ? new Date(a.assignmentOfferTime).getTime() : 0;
        const tb = b.assignmentOfferTime ? new Date(b.assignmentOfferTime).getTime() : 0;
        return tb - ta;
      });
  }, [orders, effectiveHqId, fleetUidSet, fleetEmailSet]);

  // Active deliveries currently accepted/in-progress by HQ drivers
  const activeHqDeliveries = useMemo(() => {
    return orders
      .filter(o => {
        if (!o.driverId) return false;
        if (o.status !== 'preparing' && o.status !== 'ready_for_collection' && o.status !== 'out_for_delivery') {
          return false;
        }
        return (
          o.driverHqId === effectiveHqId ||
          fleetUidSet.has(o.driverId) ||
          (o.driverEmail && fleetEmailSet.has(o.driverEmail.toLowerCase()))
        );
      })
      .sort((a, b) => {
        const ta = new Date(a.assignmentAcceptedAt || a.createdAt || 0).getTime();
        const tb = new Date(b.assignmentAcceptedAt || b.createdAt || 0).getTime();
        return tb - ta;
      });
  }, [orders, effectiveHqId, fleetUidSet, fleetEmailSet]);

  // Alarm sound whenever an incoming offer exists
  useEffect(() => {
    const topOffer = incomingOffers[0];
    if (!topOffer) {
      lastAlarmKeyRef.current = null;
      stopOrderAlarm();
      return;
    }
    const key = `${topOffer.id}:${topOffer.assignmentOfferTime || ''}`;
    if (lastAlarmKeyRef.current !== key) {
      lastAlarmKeyRef.current = key;
      playOrderAlarm(
        `New HQ delivery request for ${topOffer.assignmentCandidateName || 'driver'}`,
        '/driver-hq',
        'hq-offer'
      );
    }
  }, [incomingOffers]);

  // Live 1s countdown & 60s escalation + expiry sweep for HQ offers
  useEffect(() => {
    if (incomingOffers.length === 0) return;

    const tick = () => {
      setOfferTick(t => t + 1);
      incomingOffers.forEach(offer => {
        if (!offer.assignmentOfferTime) return;
        const offerMs = new Date(offer.assignmentOfferTime).getTime();
        const elapsed = Math.floor((Date.now() - offerMs) / 1000);
        const offerKey = `${offer.id}:${offer.assignmentOfferTime}`;
        const totalDuration = offer.assignmentOfferDurationSeconds || 120;

        if (
          elapsed >= 60 &&
          !offer.assignmentHqReminderSent &&
          !offer.assignmentHqReminderCheckedNoPeer &&
          lastOneMinCheckRef.current[offer.id] !== offerKey
        ) {
          lastOneMinCheckRef.current[offer.id] = offerKey;
          void escalateHqOfferAtOneMinute(db, offer);
        }

        if (elapsed >= totalDuration && lastEscalatedOfferRef.current[offer.id] !== offerKey) {
          lastEscalatedOfferRef.current[offer.id] = offerKey;
          void moveToNextDriver(db, offer, { reason: 'timeout' });
        }
      });
    };

    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [incomingOffers]);

  const handleHqAcceptOffer = async (offer: Order) => {
    if (!offer?.id || processingOrderId) return;
    setProcessingOrderId(offer.id);
    setActionFeedback(null);

    try {
      stopOrderAlarm();
      const candId = offer.assignmentCandidateId || '';
      const candEmail = (offer.assignmentCandidateEmail || '').toLowerCase();
      const matchedDriver =
        fleetDrivers.find(d => (candId && d.uid === candId) || (candEmail && d.email === candEmail)) || null;

      const resolvedDriverId = candId || matchedDriver?.uid || matchedDriver?.email || '';
      if (!resolvedDriverId) {
        setActionFeedback({ type: 'error', text: 'Could not resolve candidate driver account.' });
        return;
      }

      const resolvedDriverName = matchedDriver?.fullName || offer.assignmentCandidateName || 'HQ Driver';
      const resolvedDriverEmail = matchedDriver?.email || candEmail;
      const resolvedVehicle = normalizeVehicleType(matchedDriver?.vehicleType || offer.assignmentCandidateVehicleType);
      const effectiveHqName = hqDoc?.name || profile?.driverHqName || 'Transport HQ';

      if (offer.batchId) {
        const batchOrders = orders
          .filter(o => o.batchId === offer.batchId && o.status !== 'cancelled' && o.status !== 'delivered')
          .sort((a, b) => new Date(a.createdAt || 0).getTime() - new Date(b.createdAt || 0).getTime());

        const maxAllowed = resolvedVehicle === 'car' ? 3 : 2;
        const toAccept = batchOrders.slice(0, maxAllowed);
        const toRemove = batchOrders.slice(maxAllowed);

        for (let idx = 0; idx < toAccept.length; idx++) {
          const bo = toAccept[idx];
          await updateDoc(doc(db, 'orders', bo.id), {
            driverId: resolvedDriverId,
            driverName: resolvedDriverName,
            ...(resolvedDriverEmail ? { driverEmail: resolvedDriverEmail } : {}),
            driverType: 'platform_fleet',
            driverVehicleType: resolvedVehicle,
            driverHqId: effectiveHqId,
            driverHqName: effectiveHqName,
            assignmentStatus: 'accepted',
            assignmentAcceptedAt: new Date().toISOString(),
            assignmentAcceptedByHq: true,
            isFirstInBatch: idx === 0,
            batchAddedOrder: idx > 0
          });
        }

        let restData: Restaurant | null = null;
        if (toRemove.length > 0 && offer.restaurantId) {
          try {
            const rs = await getDoc(doc(db, 'restaurants', offer.restaurantId));
            if (rs.exists()) restData = { id: rs.id, ...rs.data() } as Restaurant;
          } catch {}
        }
        for (const bo of toRemove) {
          await updateDoc(doc(db, 'orders', bo.id), {
            batchId: null,
            batchStatus: null,
            isFirstInBatch: null,
            batchAddedOrder: null,
            appliedCommissionPercentage: null,
            driverId: null,
            assignmentStatus: 'pending',
            splitFromThreeOrderBatchDueToNoCar: true
          });
          await findAndQueueDrivers(db, { ...bo, batchId: null, driverId: undefined, assignmentStatus: 'pending' } as Order, restData);
        }
      } else {
        await updateDoc(doc(db, 'orders', offer.id), {
          driverId: resolvedDriverId,
          driverName: resolvedDriverName,
          ...(resolvedDriverEmail ? { driverEmail: resolvedDriverEmail } : {}),
          driverType: 'platform_fleet',
          driverVehicleType: resolvedVehicle,
          driverHqId: effectiveHqId,
          driverHqName: effectiveHqName,
          assignmentStatus: 'accepted',
          assignmentAcceptedAt: new Date().toISOString(),
          assignmentAcceptedByHq: true
        });
      }

      setActionFeedback({
        type: 'success',
        text: `Accepted Order #${offer.id.slice(-6).toUpperCase()} for ${resolvedDriverName}. Call ${matchedDriver?.phone || offer.assignmentCandidatePhone || 'the driver'} to dispatch immediately.`
      });
    } catch (err: any) {
      console.error('HQ accept order failed:', err);
      setActionFeedback({ type: 'error', text: err?.message || 'Failed to accept order.' });
    } finally {
      setProcessingOrderId(null);
    }
  };

  const handleHqDeclineOffer = async (offer: Order) => {
    if (!offer?.id || processingOrderId) return;
    setProcessingOrderId(offer.id);
    setActionFeedback(null);
    try {
      stopOrderAlarm();
      await moveToNextDriver(db, offer, {
        reason: 'declined',
        driverId: offer.assignmentCandidateId || ''
      });
      setActionFeedback({
        type: 'success',
        text: `Declined request #${offer.id.slice(-6).toUpperCase()}. Dispatching to the next closest driver.`
      });
    } catch (err: any) {
      setActionFeedback({ type: 'error', text: err?.message || 'Failed to decline offer.' });
    } finally {
      setProcessingOrderId(null);
    }
  };

  const handledHqDeepLinkRef = useRef<string | null>(null);
  useEffect(() => {
    if (typeof window === 'undefined' || processingOrderId) return;
    const params = new URLSearchParams(window.location.search);
    const deepOrderId = params.get('orderId')?.trim();
    const deepAction = params.get('offerAction')?.trim().toLowerCase();
    if (!deepOrderId || (deepAction !== 'accept' && deepAction !== 'reject')) return;

    const actionKey = `${deepOrderId}:${deepAction}`;
    if (handledHqDeepLinkRef.current === actionKey) return;

    const targetOffer = incomingOffers.find(o => o.id === deepOrderId);
    if (!targetOffer) return;

    handledHqDeepLinkRef.current = actionKey;
    try {
      params.delete('offerAction');
      const nextSearch = params.toString();
      window.history.replaceState({}, '', `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ''}`);
    } catch {}

    if (deepAction === 'accept') {
      void handleHqAcceptOffer(targetOffer);
    } else {
      void handleHqDeclineOffer(targetOffer);
    }
  }, [incomingOffers, processingOrderId]);

  // Register or update an HQ driver
  const handleSaveDriver = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!effectiveHqId || savingDriver) return;

    const cleanEmail = driverForm.email.trim().toLowerCase();
    if (!cleanEmail || !driverForm.firstName.trim()) {
      setActionFeedback({ type: 'error', text: 'Driver first name and Google email are required.' });
      return;
    }

    setSavingDriver(true);
    setActionFeedback(null);

    try {
      const hqName = hqDoc?.name || profile?.driverHqName || 'Transport HQ';
      const hqEmail = (hqDoc?.adminEmail || profile?.driverHqEmail || profile?.email || user?.email || '').toLowerCase();
      const accessCode = driverForm.accessCode.trim() || generateSixDigitCode();

      // 1. Check if this email already has a signed-in user document
      const uQuery = query(collection(db, 'users'), where('email', '==', cleanEmail));
      const uSnap = await getDocs(uQuery);
      let linkedUid = editingDriverRecord?.uid || '';
      if (!uSnap.empty) {
        linkedUid = uSnap.docs[0].id;
      }

      // 2. Write authorized_users/{cleanEmail} -> normal driver role linked to this HQ
      const authPayload: AuthorizedUser = {
        email: cleanEmail,
        role: 'driver',
        accessCode,
        driverPayoutMode: 'thursday_erp_csv',
        isDriverHq: false,
        driverHqId: effectiveHqId,
        driverHqName: hqName,
        driverHqEmail: hqEmail
      };
      await setDoc(doc(db, 'authorized_users', cleanEmail), authPayload, { merge: true });

      // 3. Write driver_hq_drivers/{docId}
      const rosterDocId = editingDriverRecord?.id || `${effectiveHqId}_${cleanEmail.replace(/[^a-z0-9]/g, '_')}`;
      const rosterPayload: DriverHqDriver = {
        id: rosterDocId,
        hqId: effectiveHqId,
        hqName,
        hqEmail,
        ...(linkedUid ? { uid: linkedUid } : {}),
        email: cleanEmail,
        firstName: driverForm.firstName.trim(),
        lastName: driverForm.lastName.trim(),
        phone: driverForm.phone.trim(),
        vehicleType: driverForm.vehicleType,
        accessCode,
        status: editingDriverRecord?.suspended ? 'suspended' : 'active',
        suspended: editingDriverRecord?.suspended || false,
        createdAt: editingDriverRecord?.createdAt || new Date().toISOString(),
        updatedAt: new Date().toISOString()
      };
      await setDoc(doc(db, 'driver_hq_drivers', rosterDocId), rosterPayload, { merge: true });

      // 4. Sync existing user profile(s) + shared HQ banking details immediately
      await Promise.all(
        uSnap.docs.map(async (ds) => {
          await updateDoc(ds.ref, {
            role: 'driver',
            firstName: driverForm.firstName.trim(),
            lastName: driverForm.lastName.trim(),
            phone: driverForm.phone.trim(),
            vehicleType: driverForm.vehicleType,
            driverPayoutMode: 'thursday_erp_csv',
            isDriverHq: false,
            driverHqId: effectiveHqId,
            driverHqName: hqName,
            driverHqEmail: hqEmail,
            bankName: hqDoc?.bankName || bankNameInput || '',
            accountHolder: hqDoc?.accountHolder || accountHolderInput || '',
            accountNumber: hqDoc?.accountNumber || accountNumberInput || '',
            branchCode: hqDoc?.branchCode || branchCodeInput || ''
          });
        })
      );

      setActionFeedback({
        type: 'success',
        text: editingDriverRecord
          ? `Updated ${driverForm.firstName} ${driverForm.lastName}. They use the normal Driver Portal (/driver).`
          : `Registered ${driverForm.firstName} ${driverForm.lastName}! Access Code: ${accessCode}. When they sign in, they get a normal Driver Portal.`
      });
      setShowDriverForm(false);
      setEditingDriverRecord(null);
      setDriverForm({
        firstName: '',
        lastName: '',
        email: '',
        phone: '',
        vehicleType: 'motorcycle',
        accessCode: generateSixDigitCode()
      });
    } catch (err: any) {
      console.error('Error saving HQ driver:', err);
      setActionFeedback({ type: 'error', text: err?.message || 'Failed to register driver.' });
    } finally {
      setSavingDriver(false);
    }
  };

  const handleToggleSuspendDriver = async (drv: typeof fleetDrivers[number]) => {
    try {
      const nextSuspended = !drv.suspended;
      if (drv.rosterId) {
        await updateDoc(doc(db, 'driver_hq_drivers', drv.rosterId), {
          status: nextSuspended ? 'suspended' : 'active',
          suspended: nextSuspended,
          updatedAt: new Date().toISOString()
        });
      }
      if (drv.uid) {
        await updateDoc(doc(db, 'users', drv.uid), { driverHqSuspended: nextSuspended });
      }
      setActionFeedback({
        type: 'success',
        text: `${drv.fullName} is now ${nextSuspended ? 'suspended from receiving HQ dispatches' : 'active'}.`
      });
    } catch (err: any) {
      setActionFeedback({ type: 'error', text: err?.message || 'Failed to update driver status.' });
    }
  };

  const handleDeleteDriver = async (drv: typeof fleetDrivers[number]) => {
    try {
      if (drv.rosterId) {
        await deleteDoc(doc(db, 'driver_hq_drivers', drv.rosterId));
      }
      await deleteDoc(doc(db, 'authorized_users', drv.email.toLowerCase())).catch(() => {});
      if (drv.uid) {
        await updateDoc(doc(db, 'users', drv.uid), {
          role: 'customer',
          driverHqId: null,
          driverHqName: null,
          driverHqEmail: null,
          driverHqSuspended: false
        }).catch(() => {});
      }
      setActionFeedback({ type: 'success', text: `Removed ${drv.fullName} from HQ fleet.` });
    } catch (err: any) {
      setActionFeedback({ type: 'error', text: err?.message || 'Failed to remove driver.' });
    }
  };

  // Save Shared HQ Bank Details and cascade to all HQ drivers' user docs
  const handleSaveHqBankDetails = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!effectiveHqId || savingBank) return;
    setSavingBank(true);
    setActionFeedback(null);

    try {
      const cleanBank = {
        bankName: bankNameInput.trim(),
        accountHolder: accountHolderInput.trim(),
        accountNumber: accountNumberInput.trim(),
        branchCode: branchCodeInput.trim(),
        updatedAt: new Date().toISOString()
      };

      await setDoc(doc(db, 'driver_hqs', effectiveHqId), cleanBank, { merge: true });

      if (profile?.uid && profile?.driverHqId === effectiveHqId) {
        await updateDoc(doc(db, 'users', profile.uid), cleanBank).catch(() => {});
      }

      // Sync shared HQ bank account across all signed-in HQ drivers
      await Promise.all(
        hqUsers.map(u =>
          updateDoc(doc(db, 'users', u.uid), {
            bankName: cleanBank.bankName,
            accountHolder: cleanBank.accountHolder,
            accountNumber: cleanBank.accountNumber,
            branchCode: cleanBank.branchCode
          }).catch(() => {})
        )
      );

      setActionFeedback({
        type: 'success',
        text: `Saved shared HQ bank details (${cleanBank.bankName}). All ${fleetDrivers.length} fleet driver(s) will use this bank account for Thursday ERP / CSV payouts.`
      });
    } catch (err: any) {
      setActionFeedback({ type: 'error', text: err?.message || 'Failed to save HQ bank details.' });
    } finally {
      setSavingBank(false);
    }
  };

  // Date-filtered deliveries & earnings computation across all HQ drivers
  const deliveryPricingConfig: DeliveryPricingConfig = useMemo(() => ({
    deliveryBaseFee: businessSettings?.deliveryBaseFee,
    deliveryPerKmRate: businessSettings?.deliveryPerKmRate,
    deliveryFee: businessSettings?.deliveryFee
  }), [businessSettings]);

  const dateFilteredDeliveriesAndEarnings = useMemo(() => {
    const startMs = fromDate ? new Date(`${fromDate}T00:00:00`).getTime() : 0;
    const endMs = toDate ? new Date(`${toDate}T23:59:59.999`).getTime() : Infinity;

    const deliveredOrders = effectiveOrders.filter(o => {
      if (o.status !== 'delivered' || o.driverType === 'in_house') return false;
      const dt = new Date(o.deliveredAt || o.createdAt || 0).getTime();
      if (!Number.isFinite(dt)) return false;
      return dt >= startMs && dt <= endMs;
    });

    const perDriver = fleetDrivers.map(drv => {
      const driverKey = drv.uid || drv.email;
      const driverOrders = deliveredOrders
        .filter(o => (drv.uid && o.driverId === drv.uid) || o.driverEmail?.toLowerCase() === drv.email)
        .sort((a, b) => new Date(b.deliveredAt || b.createdAt || 0).getTime() - new Date(a.deliveredAt || a.createdAt || 0).getTime());

      let grossDelivery = 0;
      let platformFee = 0;
      let netDelivery = 0;
      let tips85 = 0;
      let codOffset = 0;
      let totalMade = 0;

      const orderRows = driverOrders.map(ord => {
        const rawCalc = calculateOrderDeliveryEarningsFromPricing(ord, deliveryPricingConfig);
        const isCodOrder = ord.paymentMethod === 'cod' || ord.isCod === true;
        const driverTipShare = isCodOrder ? 0 : calculateDriverTipShare(Number(ord.tipAmount) || 0);
        const codPlatformFeeDeduction = isCodOrder ? rawCalc.platformFee : 0;
        const netDriverDeliveryPay = isCodOrder ? 0 : rawCalc.netDelivery;
        const finalDriverNet = isCodOrder
          ? -codPlatformFeeDeduction
          : Math.round((netDriverDeliveryPay + driverTipShare) * 100) / 100;

        grossDelivery += isCodOrder ? 0 : rawCalc.grossDelivery;
        platformFee += rawCalc.platformFee;
        netDelivery += netDriverDeliveryPay;
        tips85 += driverTipShare;
        codOffset += codPlatformFeeDeduction;
        totalMade += finalDriverNet;

        return {
          order: ord,
          calc: {
            ...rawCalc,
            grossDeliveryEarnings: rawCalc.grossDelivery,
            platformDeliveryFee: rawCalc.platformFee,
            netDriverDeliveryPay,
            driverTipShare,
            codPlatformFeeDeduction,
            finalDriverNet
          }
        };
      });

      // Overall unpaid Thursday ERP balance across all time (from calculateDriverDue)
      const dueAllTime = calculateDriverDue(orders, driverKey, deliveryPricingConfig);

      return {
        driver: drv,
        deliveriesCount: driverOrders.length,
        grossDelivery: Math.round(grossDelivery * 100) / 100,
        platformFee: Math.round(platformFee * 100) / 100,
        netDelivery: Math.round(netDelivery * 100) / 100,
        tips85: Math.round(tips85 * 100) / 100,
        codOffset: Math.round(codOffset * 100) / 100,
        totalMade: Math.round(totalMade * 100) / 100,
        unpaidDue: dueAllTime.totalDue,
        unpaidOrdersCount: dueAllTime.unpaidOrdersCount,
        orderRows
      };
    });

    const summary = perDriver.reduce(
      (acc, row) => ({
        totalDeliveries: acc.totalDeliveries + row.deliveriesCount,
        totalGross: acc.totalGross + row.grossDelivery,
        totalTips: acc.totalTips + row.tips85,
        totalMade: acc.totalMade + row.totalMade,
        totalUnpaid: acc.totalUnpaid + row.unpaidDue
      }),
      { totalDeliveries: 0, totalGross: 0, totalTips: 0, totalMade: 0, totalUnpaid: 0 }
    );

    return { perDriver, summary };
  }, [orders, fleetDrivers, fromDate, toDate, deliveryPricingConfig]);

  const onlineDriversCount = fleetDrivers.filter(d => d.isOnline).length;
  const offlineDriversCount = fleetDrivers.length - onlineDriversCount;
  const hasSharedBank = Boolean((hqDoc?.bankName || bankNameInput) && (hqDoc?.accountNumber || accountNumberInput));

  const mapDriversFiltered = useMemo(() => {
    return fleetDrivers.filter(d => {
      if (!isValidCoordinates(d.lat, d.lng)) return false;
      if (mapFilter === 'online') return d.isOnline;
      if (mapFilter === 'offline') return !d.isOnline;
      return true;
    });
  }, [fleetDrivers, mapFilter]);

  const initialMapCenter = useMemo<[number, number]>(() => {
    const firstWithGps = fleetDrivers.find(d => isValidCoordinates(d.lat, d.lng));
    if (firstWithGps) return [firstWithGps.lat, firstWithGps.lng];
    return MAP_DEFAULT_CENTER;
  }, [fleetDrivers]);

  if (!effectiveHqId && isAdmin) {
    return (
      <div className="relative min-h-screen text-white font-sans bg-[#0a0a0a] flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-white/5 border border-white/10 rounded-[2rem] p-8 text-center space-y-4">
          <div className="w-16 h-16 bg-primary/20 text-primary rounded-2xl flex items-center justify-center mx-auto border border-primary/30">
            <Truck size={30} />
          </div>
          <h1 className="text-xl font-black uppercase italic">No HQ Driver Portals Created Yet</h1>
          <p className="text-xs text-white/60 leading-relaxed">
            Go to Owner Portal &rarr; Team Management, assign an email as <strong>Driver</strong>, and toggle on <strong>Activate HQ Driver Portal</strong>.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="relative min-h-screen text-white font-sans overflow-x-hidden bg-[#0a0a0a]">
      {/* Dark atmospheric background identical to DriverPortal */}
      <div className="fixed inset-0 z-0 bg-[#0a0a0a] pointer-events-none">
        <div
          className="absolute inset-0 bg-cover bg-center bg-no-repeat opacity-25"
          style={{ backgroundImage: `url('https://images.unsplash.com/photo-1555396273-367ea4eb4db5?auto=format&fit=crop&q=80&w=2074')` }}
        />
        <div className="absolute inset-0 bg-gradient-to-b from-black/75 via-stone-950/85 to-black/95" />
      </div>

      <div className="relative z-10 max-w-6xl mx-auto px-4 py-8">
        {/* Top HQ Selector for Admin Inspection */}
        {isAdmin && !profile?.driverHqId && allHqs.length > 0 && (
          <div className="mb-6 bg-amber-500/10 border border-amber-500/30 p-4 rounded-2xl flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <Shield size={18} className="text-amber-400 shrink-0" />
              <div>
                <span className="text-[10px] font-black uppercase tracking-widest text-amber-300 block">Owner / Admin HQ Inspector</span>
                <span className="text-xs text-white/70">Viewing HQ Driver Portal for selected fleet company</span>
              </div>
            </div>
            <select
              value={effectiveHqId}
              onChange={(e) => setSelectedAdminHqId(e.target.value)}
              className="bg-black/60 border border-amber-500/40 rounded-xl px-4 py-2 text-sm font-bold text-white outline-none"
            >
              {allHqs.map(hq => (
                <option key={hq.id} value={hq.id}>{hq.name} ({hq.adminEmail})</option>
              ))}
            </select>
          </div>
        )}

        {/* Header Row matching DriverPortal */}
        <div className="flex flex-col lg:flex-row justify-between items-start lg:items-center mb-8 gap-4">
          <div className="flex items-center gap-4">
            <div className="p-3 bg-primary text-white rounded-xl shadow-lg shadow-primary/20 shrink-0">
              <Truck size={32} />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-2xl sm:text-3xl font-black text-white uppercase italic tracking-tight">
                  HQ Driver Portal
                </h1>
                <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase bg-amber-500/20 border border-amber-500/40 text-amber-300">
                  {hqDoc?.name || profile?.driverHqName || 'Fleet HQ'}
                </span>
              </div>
              <p className="text-white/40 text-[10px] font-bold uppercase tracking-widest mt-0.5">
                Multi-Driver Dispatch • {onlineDriversCount} Online / {fleetDrivers.length} Registered
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 w-full lg:w-auto">
            <div className="flex bg-white/5 border border-white/10 p-1 rounded-xl shadow-sm w-full sm:w-auto overflow-x-auto">
              {[
                { id: 'requests', icon: List, label: 'Requests', badge: incomingOffers.length },
                { id: 'map', icon: MapIcon, label: 'Fleet Map' },
                { id: 'drivers', icon: Users, label: 'Drivers', badge: fleetDrivers.length },
                { id: 'earnings', icon: CreditCard, label: 'Earnings' },
                { id: 'bank', icon: Landmark, label: 'HQ Bank' }
              ].map((tab) => {
                const Icon = tab.icon;
                const active = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    onClick={() => setActiveTab(tab.id as HqTab)}
                    className={cn(
                      'flex-1 sm:flex-none px-3.5 py-2 rounded-lg transition-all flex items-center justify-center gap-1.5 text-xs font-black uppercase tracking-wider whitespace-nowrap cursor-pointer',
                      active ? 'bg-primary text-white shadow-md' : 'text-white/65 hover:text-white'
                    )}
                  >
                    <Icon size={16} />
                    <span>{tab.label}</span>
                    {typeof tab.badge === 'number' && tab.badge > 0 && (
                      <span className={cn(
                        'px-1.5 py-0.5 rounded-full text-[9px] font-black',
                        tab.id === 'requests' ? 'bg-amber-400 text-stone-950 animate-pulse' : 'bg-white/15 text-white'
                      )}>
                        {tab.badge}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Missing Shared Bank Details Reminder */}
        {!hasSharedBank && (
          <div className="mb-6 p-4 rounded-2xl bg-amber-500/10 border border-amber-500/30 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-3 text-xs text-amber-200 font-semibold">
              <AlertCircle size={18} className="text-amber-400 shrink-0" />
              <span>
                Add your shared <strong>HQ Bank Details</strong> so all drivers registered under this HQ receive Thursday ERP / CSV payouts seamlessly.
              </span>
            </div>
            <button
              onClick={() => setActiveTab('bank')}
              className="px-4 py-2 bg-amber-500 text-stone-950 rounded-xl font-black text-[10px] uppercase tracking-widest shrink-0 cursor-pointer"
            >
              Set HQ Bank Details
            </button>
          </div>
        )}

        {actionFeedback && (
          <div
            className={cn(
              'mb-6 px-5 py-3.5 rounded-2xl border flex items-center justify-between text-xs font-bold',
              actionFeedback.type === 'success'
                ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300'
                : 'bg-red-500/15 border-red-500/30 text-red-300'
            )}
          >
            <span>{actionFeedback.text}</span>
            <button onClick={() => setActionFeedback(null)} className="text-white/50 hover:text-white ml-4 cursor-pointer">
              ✕
            </button>
          </div>
        )}

        {/* INCOMING HQ DELIVERY OFFERS BANNER (ALWAYS VISIBLE ABOVE TABS) */}
        <AnimatePresence>
          {incomingOffers.length > 0 && (
            <motion.div
              initial={{ opacity: 0, y: -16 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -16 }}
              className="space-y-4 mb-10"
            >
              {incomingOffers.map((offer) => {
                void offerTick;
                const candDriver = fleetDrivers.find(
                  d =>
                    (offer.assignmentCandidateId && d.uid === offer.assignmentCandidateId) ||
                    (offer.assignmentCandidateEmail && d.email === offer.assignmentCandidateEmail.toLowerCase())
                );
                const candName = candDriver?.fullName || offer.assignmentCandidateName || 'HQ Driver';
                const candPhone = candDriver?.phone || offer.assignmentCandidatePhone || '';
                const candEmail = candDriver?.email || offer.assignmentCandidateEmail || '';
                const candVehicle = candDriver?.vehicleType || offer.assignmentCandidateVehicleType || 'motorcycle';

                const offerAllowedSecs = offer.assignmentOfferDurationSeconds || 120;
                const elapsed = offer.assignmentOfferTime
                  ? Math.max(0, Math.floor((Date.now() - new Date(offer.assignmentOfferTime).getTime()) / 1000))
                  : 0;
                const remaining = Math.max(0, offerAllowedSecs - elapsed);
                const progressPct = Math.min(100, (remaining / offerAllowedSecs) * 100);
                const earnings = calculateOrderDeliveryEarningsFromPricing(offer, deliveryPricingConfig);
                const offerIsCod = offer.paymentMethod === 'cod' || offer.isCod === true;
                const offerTipShare = offerIsCod ? 0 : calculateDriverTipShare(Number(offer.tipAmount) || 0);
                const offerFinalDriverNet = Math.round((earnings.netDelivery + offerTipShare) * 100) / 100;

                return (
                  <div
                    key={offer.id}
                    className="bg-gradient-to-r from-amber-500/20 via-amber-600/10 to-transparent border-2 border-amber-500/40 rounded-[2.5rem] p-6 sm:p-8 shadow-xl relative overflow-hidden"
                  >
                    <div className="flex flex-col lg:flex-row gap-6 justify-between items-start lg:items-center">
                      <div className="space-y-3 flex-1 w-full">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="px-3 py-1 bg-amber-500 text-stone-950 text-[10px] font-black uppercase tracking-widest rounded-full animate-pulse flex items-center gap-1.5">
                            <Clock size={12} className="animate-spin" />
                            HQ DELIVERY REQUEST #{offer.id.slice(-6).toUpperCase()}
                          </span>
                          <span className="px-2.5 py-1 bg-black/50 border border-amber-400/40 text-amber-200 rounded-full text-[10px] font-mono font-black">
                            Expires in {remaining}s / {offerAllowedSecs}s
                          </span>
                          {offer.assignmentHqReminderSent && (
                            <span className="px-2.5 py-1 bg-emerald-500/20 border border-emerald-400/40 text-emerald-300 rounded-full text-[10px] font-black uppercase">
                              60s Escalation Push Sent to {offer.assignmentHqReminderTargetDriverName || 'Peer Driver'}
                            </span>
                          )}
                        </div>

                        <div>
                          <h2 className="text-xl sm:text-2xl font-black text-white uppercase italic">
                            Pickup: {offer.restaurantName}
                          </h2>
                          <p className="text-xs text-white/70 font-medium mt-1">
                            Dropoff: {offer.location?.address || 'Customer Location'}
                            {typeof offer.assignmentCandidateDistanceKm === 'number' && (
                              <span className="ml-2 text-amber-300 font-bold">
                                • Driver {offer.assignmentCandidateDistanceKm.toFixed(2)} km from pickup
                              </span>
                            )}
                          </p>
                        </div>

                        {/* Matched HQ Candidate Driver Info Card (for immediate calling) */}
                        <div className="p-4 rounded-2xl bg-black/50 border border-white/10 grid grid-cols-1 sm:grid-cols-3 gap-4 items-center">
                          <div>
                            <span className="text-[9px] font-black uppercase tracking-widest text-amber-400 block">
                              Matched Fleet Driver
                            </span>
                            <span className="text-sm font-black text-white block mt-0.5">{candName}</span>
                            <span className="text-[11px] text-white/60 font-semibold">
                              {getVehicleBadgeLabel(candVehicle)} • {candEmail || 'N/A'}
                            </span>
                          </div>
                          <div>
                            <span className="text-[9px] font-black uppercase tracking-widest text-white/40 block">
                              Estimated Net Driver Pay
                            </span>
                            <span className="text-base font-black text-emerald-400 block mt-0.5">
                              {formatCurrency(offerFinalDriverNet)}
                            </span>
                            <span className="text-[10px] text-white/50">
                              {offer.paymentMethod === 'cod' || offer.isCod ? 'Cash on Delivery (COD)' : 'Paid Online'}
                            </span>
                          </div>
                          <div className="flex sm:justify-end">
                            {candPhone ? (
                              <a
                                href={`tel:${candPhone}`}
                                className="inline-flex items-center gap-2 px-4 py-2.5 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl text-xs font-black uppercase tracking-wider shadow-lg shadow-emerald-900/30"
                              >
                                <Phone size={14} />
                                Call {candPhone}
                              </a>
                            ) : (
                              <span className="text-[11px] text-white/40 italic">No phone saved</span>
                            )}
                          </div>
                        </div>

                        <div className="w-full h-1.5 bg-white/10 rounded-full overflow-hidden">
                          <div
                            className="h-full bg-amber-400 transition-all duration-1000"
                            style={{ width: `${progressPct}%` }}
                          />
                        </div>
                      </div>

                      <div className="flex sm:flex-row lg:flex-col gap-3 w-full lg:w-48 shrink-0">
                        <button
                          onClick={() => handleHqAcceptOffer(offer)}
                          disabled={processingOrderId === offer.id}
                          className="flex-1 py-4 px-5 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white rounded-2xl font-black text-xs uppercase tracking-widest transition-all flex items-center justify-center gap-2 shadow-lg shadow-emerald-900/30 cursor-pointer"
                        >
                          {processingOrderId === offer.id ? (
                            <Loader2 size={16} className="animate-spin" />
                          ) : (
                            <CheckCircle size={16} />
                          )}
                          Accept Request
                        </button>
                        <button
                          onClick={() => handleHqDeclineOffer(offer)}
                          disabled={processingOrderId === offer.id}
                          className="flex-1 py-3.5 px-5 bg-white/5 hover:bg-red-500/20 hover:text-red-300 border border-white/15 disabled:opacity-50 text-white/80 rounded-2xl font-black text-xs uppercase tracking-widest transition-all flex items-center justify-center gap-2 cursor-pointer"
                        >
                          <XCircle size={16} />
                          Decline
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </motion.div>
          )}
        </AnimatePresence>

        {/* TAB 1: REQUESTS & ACTIVE HQ DELIVERIES */}
        {activeTab === 'requests' && (
          <div className="space-y-8">
            {/* Summary Strip */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="bg-white/5 border border-white/10 p-5 rounded-3xl">
                <span className="text-[10px] font-black uppercase tracking-widest text-white/40 block">Incoming Requests</span>
                <span className="text-3xl font-black italic text-amber-400 mt-1 block">{incomingOffers.length}</span>
              </div>
              <div className="bg-white/5 border border-white/10 p-5 rounded-3xl">
                <span className="text-[10px] font-black uppercase tracking-widest text-white/40 block">Active HQ Deliveries</span>
                <span className="text-3xl font-black italic text-emerald-400 mt-1 block">{activeHqDeliveries.length}</span>
              </div>
              <div className="bg-white/5 border border-white/10 p-5 rounded-3xl">
                <span className="text-[10px] font-black uppercase tracking-widest text-white/40 block">Online Drivers</span>
                <span className="text-3xl font-black italic text-white mt-1 block">
                  {onlineDriversCount} <span className="text-sm text-white/40 font-bold">/ {fleetDrivers.length}</span>
                </span>
              </div>
              <div className="bg-white/5 border border-white/10 p-5 rounded-3xl">
                <span className="text-[10px] font-black uppercase tracking-widest text-white/40 block">Period Net Made</span>
                <span className="text-3xl font-black italic text-primary mt-1 block">
                  {formatCurrency(dateFilteredDeliveriesAndEarnings.summary.totalMade)}
                </span>
              </div>
            </div>

            {/* Active HQ Deliveries with Assigned Driver Info + Call Action */}
            <div className="bg-white/5 border border-white/10 rounded-[2.5rem] p-6 sm:p-8 space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 pb-4">
                <div>
                  <h2 className="text-xl font-black uppercase italic text-white flex items-center gap-2">
                    <Navigation size={20} className="text-primary" />
                    Active &amp; Accepted HQ Deliveries
                  </h2>
                  <p className="text-xs text-white/50 mt-0.5">
                    Assigned driver contact information appears immediately when accepted so HQ can call and dispatch the driver.
                  </p>
                </div>
              </div>

              {activeHqDeliveries.length === 0 ? (
                <div className="py-12 text-center border border-dashed border-white/10 rounded-3xl text-white/40 text-xs font-bold uppercase tracking-wider">
                  No active HQ deliveries right now. Online drivers will receive incoming requests above.
                </div>
              ) : (
                <div className="space-y-4">
                  {activeHqDeliveries.map((order) => {
                    const assignedDriver = fleetDrivers.find(
                      d => (order.driverId && d.uid === order.driverId) || (order.driverEmail && d.email === order.driverEmail.toLowerCase())
                    );
                    const driverName = assignedDriver?.fullName || order.driverName || 'Assigned Driver';
                    const driverPhone = assignedDriver?.phone || '';
                    const driverEmail = assignedDriver?.email || order.driverEmail || '';

                    return (
                      <div
                        key={order.id}
                        className="p-5 rounded-3xl bg-black/40 border border-white/10 flex flex-col lg:flex-row justify-between gap-5"
                      >
                        <div className="space-y-2 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="px-2.5 py-0.5 rounded-full bg-primary/20 border border-primary/40 text-primary text-[10px] font-black uppercase">
                              #{order.id.slice(-6).toUpperCase()}
                            </span>
                            <span className="px-2.5 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 text-[10px] font-black uppercase">
                              {order.status.replace(/_/g, ' ')}
                            </span>
                            {order.assignmentAcceptedByHq && (
                              <span className="px-2.5 py-0.5 rounded-full bg-amber-500/20 border border-amber-400/40 text-amber-300 text-[10px] font-black uppercase">
                                Accepted by HQ — Call Driver
                              </span>
                            )}
                          </div>
                          <h3 className="text-lg font-black text-white">
                            {order.restaurantName} &rarr; {order.customerName}
                          </h3>
                          <p className="text-xs text-white/60 flex items-center gap-1.5">
                            <MapPin size={13} className="text-primary shrink-0" />
                            <span>{order.location?.address || 'Customer address'}</span>
                          </p>
                        </div>

                        {/* Driver Info Card to Call Driver */}
                        <div className="p-4 rounded-2xl bg-white/5 border border-white/10 min-w-[280px] flex flex-col justify-between gap-3">
                          <div>
                            <span className="text-[9px] font-black uppercase tracking-widest text-amber-400 block">
                              Assigned Driver Information
                            </span>
                            <div className="text-sm font-black text-white mt-0.5">{driverName}</div>
                            <div className="text-[11px] text-white/60">
                              {getVehicleBadgeLabel(assignedDriver?.vehicleType || order.driverVehicleType)} • {driverEmail || 'N/A'}
                            </div>
                          </div>
                          <div className="flex flex-wrap items-center gap-2">
                            {driverPhone ? (
                              <a
                                href={`tel:${driverPhone}`}
                                className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl text-xs font-black uppercase tracking-wider"
                              >
                                <Phone size={14} />
                                Call {driverPhone}
                              </a>
                            ) : (
                              <span className="text-[11px] text-white/40 italic">Phone not set on driver profile</span>
                            )}
                            {assignedDriver && isValidCoordinates(assignedDriver.lat, assignedDriver.lng) && (
                              <button
                                onClick={() => {
                                  setMapFocusPos([assignedDriver.lat, assignedDriver.lng]);
                                  setMapFocusNonce((n) => n + 1);
                                  setActiveTab('map');
                                }}
                                className="px-3 py-2.5 bg-white/10 hover:bg-white/15 rounded-xl text-xs font-bold text-white cursor-pointer"
                                title="Locate Driver on Fleet Map"
                              >
                                <MapPin size={14} />
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}

        {/* TAB 2: LIVE FLEET MAP & ONLINE/OFFLINE STATUS */}
        {activeTab === 'map' && (() => {
          void mapFreshnessTick;
          const formatUpdatedAgo = (ms: number) => {
            if (!ms || ms <= 0) return 'No GPS yet';
            const sec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
            if (sec < 10) return 'Live now';
            if (sec < 60) return `Updated ${sec}s ago`;
            const min = Math.floor(sec / 60);
            if (min < 60) return `Updated ${min}m ago`;
            const hr = Math.floor(min / 60);
            return `Updated ${hr}h ago`;
          };

          const fleetFitPoints = mapDriversFiltered.map((d) => [d.lat, d.lng] as [number, number]);

          return (
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
              <div className="lg:col-span-2 bg-white/5 border border-white/10 rounded-[2.5rem] overflow-hidden shadow-2xl min-h-[500px] flex flex-col">
                <div className="p-4 border-b border-white/10 flex flex-wrap items-center justify-between gap-3 bg-black/40">
                  <div className="flex items-center gap-2">
                    <MapIcon size={18} className="text-primary" />
                    <span className="text-xs font-black uppercase tracking-wider text-white">Live Fleet Map</span>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {(['all', 'online', 'offline'] as const).map(f => (
                      <button
                        key={f}
                        onClick={() => setMapFilter(f)}
                        className={cn(
                          'min-h-[36px] px-3 py-1 rounded-lg text-[10px] font-black uppercase tracking-wider cursor-pointer transition-all whitespace-nowrap',
                          mapFilter === f ? 'bg-primary text-white' : 'bg-white/5 text-white/60 hover:text-white'
                        )}
                      >
                        {f === 'all'
                          ? `All (${fleetDrivers.length})`
                          : f === 'online'
                            ? `Online (${onlineDriversCount})`
                            : `Offline (${offlineDriversCount})`}
                      </button>
                    ))}
                    <button
                      type="button"
                      onClick={() => setFitAllNonce((n) => n + 1)}
                      className="min-h-[36px] px-3 py-1 rounded-lg text-[10px] font-black uppercase tracking-wider cursor-pointer bg-white/10 hover:bg-white/20 text-white border border-white/15 flex items-center gap-1 whitespace-nowrap"
                    >
                      <Navigation size={11} />
                      Auto-Fit Fleet
                    </button>
                  </div>
                </div>

                <div className="flex-1 min-h-[440px] relative">
                  <MapContainer
                    center={initialMapCenter}
                    zoom={12}
                    style={{ height: '100%', width: '100%', minHeight: '440px' }}
                    scrollWheelZoom={true}
                  >
                    <TileLayer url={mapTileConfig.url} attribution={mapTileConfig.attribution} />
                    <HqMapAutoFocus
                      focusPos={mapFocusPos}
                      focusNonce={mapFocusNonce}
                      fitPoints={fleetFitPoints}
                      fitAllNonce={fitAllNonce}
                    />

                    {mapDriversFiltered.map(drv => {
                      const initials = drv.fullName
                        .split(' ')
                        .map(p => p[0])
                        .join('')
                        .slice(0, 2)
                        .toUpperCase() || 'DR';
                      const pinStatus = !drv.isOnline
                        ? 'offline'
                        : drv.activeDeliveries.length > 0
                          ? 'online_busy'
                          : 'online_idle';

                      return (
                        <SmoothDriverMarker
                          key={drv.key}
                          position={[drv.lat, drv.lng]}
                          icon={createFleetDriverIcon(pinStatus, initials, drv.isMoving)}
                        >
                          <Popup>
                            <div className="text-stone-900 text-xs space-y-1 min-w-[180px]">
                              <div className="font-black text-sm">{drv.fullName}</div>
                              <div className="font-bold">
                                {drv.isOnline ? (
                                  <span className="text-emerald-700">
                                    ● Online {drv.activeDeliveries.length > 0 ? '(Delivering)' : drv.isMoving ? '(Moving)' : '(Stationary)'}
                                  </span>
                                ) : (
                                  <span className="text-stone-500">○ Offline</span>
                                )}
                              </div>
                              <div className="text-[11px] text-stone-600">
                                {getVehicleBadgeLabel(drv.vehicleType)} · {formatUpdatedAgo(drv.lastUpdatedMs)}
                              </div>
                              {drv.phone && (
                                <div>
                                  <a href={`tel:${drv.phone}`} className="text-blue-700 font-bold underline">
                                    Call {drv.phone}
                                  </a>
                                </div>
                              )}
                            </div>
                          </Popup>
                        </SmoothDriverMarker>
                      );
                    })}

                    {/* Active pickup & delivery route polylines for HQ drivers */}
                    {activeHqDeliveries.map(order => {
                      const rest = restaurants.find(r => r.id === order.restaurantId);
                      const pLat = order.pickupLocation?.lat || rest?.lat;
                      const pLng = order.pickupLocation?.lng || rest?.lng;
                      const hasPickup = isValidCoordinates(pLat, pLng);
                      const dLat = order.location?.lat;
                      const dLng = order.location?.lng;
                      const hasDropoff = isValidCoordinates(dLat, dLng);

                      const assignedDriver = fleetDrivers.find(
                        d =>
                          (order.driverId && d.uid === order.driverId) ||
                          (order.driverEmail && d.email === order.driverEmail.toLowerCase())
                      );
                      const hasDriverPos = Boolean(assignedDriver && isValidCoordinates(assignedDriver.lat, assignedDriver.lng));
                      const targetPos: [number, number] | null =
                        order.status === 'out_for_delivery' && hasDropoff
                          ? [Number(dLat), Number(dLng)]
                          : hasPickup
                            ? [Number(pLat), Number(pLng)]
                            : null;

                      return (
                        <React.Fragment key={`hq-route-${order.id}`}>
                          {hasPickup && (
                            <Marker
                              position={[Number(pLat), Number(pLng)]}
                              icon={hqPickupPinIcon}
                            >
                              <Popup>
                                <div className="text-stone-900 text-xs space-y-1">
                                  <div className="font-black">{order.restaurantName}</div>
                                  <div>Order #{order.id.slice(-6).toUpperCase()}</div>
                                  <div>Driver: {order.driverName}</div>
                                </div>
                              </Popup>
                            </Marker>
                          )}
                          {order.status === 'out_for_delivery' && hasDropoff && (
                            <Marker
                              position={[Number(dLat), Number(dLng)]}
                              icon={hqCustomerPinIcon}
                            >
                              <Popup>
                                <div className="text-stone-900 text-xs space-y-1">
                                  <div className="font-black">Dropoff: {order.customerName}</div>
                                  <div>{order.location?.address || 'Customer destination'}</div>
                                </div>
                              </Popup>
                            </Marker>
                          )}
                          {hasDriverPos && targetPos && assignedDriver && (
                            <Polyline
                              positions={[
                                [assignedDriver.lat, assignedDriver.lng],
                                targetPos
                              ]}
                              pathOptions={{ color: '#f59e0b', weight: 3.5, dashArray: '6, 6' }}
                            />
                          )}
                        </React.Fragment>
                      );
                    })}
                  </MapContainer>
                </div>
              </div>

              {/* Online / Offline Driver Status Sidebar */}
              <div className="bg-white/5 border border-white/10 rounded-[2.5rem] p-5 space-y-4 max-h-[540px] overflow-y-auto">
                <h3 className="text-sm font-black uppercase italic text-white border-b border-white/10 pb-3">
                  Fleet Online / Offline Status
                </h3>

                {fleetDrivers.length === 0 ? (
                  <p className="text-xs text-white/40 text-center py-8">Register drivers in the Drivers tab to monitor them here.</p>
                ) : (
                  <div className="space-y-2.5">
                    {fleetDrivers.map(drv => {
                      const hasCoords = isValidCoordinates(drv.lat, drv.lng);
                      return (
                        <div
                          key={drv.key}
                          onClick={() => {
                            if (hasCoords) {
                              setMapFocusPos([drv.lat, drv.lng]);
                              setMapFocusNonce((n) => n + 1);
                            }
                          }}
                          className={cn(
                            'p-3.5 rounded-2xl border transition-all',
                            hasCoords ? 'cursor-pointer hover:border-primary/50' : '',
                            drv.isOnline ? 'bg-emerald-500/10 border-emerald-500/30' : 'bg-black/40 border-white/10 opacity-75'
                          )}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="font-black text-sm text-white truncate">{drv.fullName}</div>
                            <span
                              className={cn(
                                'px-2 py-0.5 rounded-full text-[9px] font-black uppercase shrink-0',
                                drv.isOnline ? 'bg-emerald-500 text-stone-950' : 'bg-white/10 text-white/60'
                              )}
                            >
                              {drv.isOnline ? 'Online' : 'Offline'}
                            </span>
                          </div>
                          <div className="text-[11px] text-white/60 mt-1 flex flex-wrap items-center gap-2">
                            <span>{getVehicleBadgeLabel(drv.vehicleType)}</span>
                            {drv.isOnline && (
                              <span className="text-amber-300 font-bold">
                                {drv.activeDeliveries.length > 0
                                  ? `Delivering (${drv.activeDeliveries.length})`
                                  : drv.isMoving
                                    ? 'Moving'
                                    : 'Stationary (Idle)'}
                              </span>
                            )}
                          </div>
                          <div className="mt-2 flex items-center justify-between text-[10px] tabular-nums">
                            <span className="text-white/45">
                              {hasCoords ? `${formatUpdatedAgo(drv.lastUpdatedMs)} · ${drv.lat.toFixed(4)}, ${drv.lng.toFixed(4)}` : 'Waiting for GPS'}
                            </span>
                            {drv.phone && (
                              <a
                                href={`tel:${drv.phone}`}
                                onClick={(e) => e.stopPropagation()}
                                className="text-emerald-300 font-bold hover:underline flex items-center gap-1"
                              >
                                <Phone size={10} /> {drv.phone}
                              </a>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          );
        })()}

        {/* TAB 3: REGISTER & MANAGE UNLIMITED HQ DRIVERS */}
        {activeTab === 'drivers' && (
          <div className="space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <h2 className="text-xl font-black uppercase italic text-white">HQ Fleet Drivers ({fleetDrivers.length})</h2>
                <p className="text-xs text-white/50 mt-0.5">
                  Register as many drivers as needed. Every driver gets a normal Driver Portal (/driver) and inherits HQ bank details.
                </p>
              </div>
              <button
                onClick={() => {
                  setEditingDriverRecord(null);
                  setDriverForm({
                    firstName: '',
                    lastName: '',
                    email: '',
                    phone: '',
                    vehicleType: 'motorcycle',
                    accessCode: generateSixDigitCode()
                  });
                  setShowDriverForm(v => !v);
                }}
                className="px-5 py-3 bg-primary hover:opacity-95 text-white rounded-2xl font-black text-xs uppercase tracking-widest flex items-center gap-2 shadow-lg shadow-primary/20 cursor-pointer"
              >
                <Plus size={16} />
                {showDriverForm && !editingDriverRecord ? 'Close Form' : 'Register New Driver'}
              </button>
            </div>

            {showDriverForm && (
              <form
                onSubmit={handleSaveDriver}
                className="bg-white/5 border-2 border-primary/30 rounded-[2rem] p-6 sm:p-8 space-y-5"
              >
                <h3 className="text-sm font-black uppercase tracking-wider text-amber-300">
                  {editingDriverRecord ? `Edit Fleet Driver (${editingDriverRecord.email})` : 'Register New Fleet Driver'}
                </h3>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                  <div>
                    <label className="text-[10px] font-black uppercase tracking-widest text-white/40 block mb-1.5">
                      First Name *
                    </label>
                    <input
                      type="text"
                      required
                      value={driverForm.firstName}
                      onChange={e => setDriverForm({ ...driverForm, firstName: e.target.value })}
                      placeholder="e.g. Sipho"
                      className="w-full bg-black/50 border border-white/15 rounded-xl px-4 py-3 text-sm text-white focus:border-primary outline-none font-semibold"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] font-black uppercase tracking-widest text-white/40 block mb-1.5">
                      Last Name
                    </label>
                    <input
                      type="text"
                      value={driverForm.lastName}
                      onChange={e => setDriverForm({ ...driverForm, lastName: e.target.value })}
                      placeholder="e.g. Dlamini"
                      className="w-full bg-black/50 border border-white/15 rounded-xl px-4 py-3 text-sm text-white focus:border-primary outline-none font-semibold"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] font-black uppercase tracking-widest text-white/40 block mb-1.5">
                      Driver Google Email *
                    </label>
                    <input
                      type="email"
                      required
                      readOnly={Boolean(editingDriverRecord)}
                      value={driverForm.email}
                      onChange={e => setDriverForm({ ...driverForm, email: e.target.value })}
                      placeholder="driver@gmail.com"
                      className={cn(
                        'w-full bg-black/50 border border-white/15 rounded-xl px-4 py-3 text-sm text-white focus:border-primary outline-none font-semibold',
                        editingDriverRecord ? 'opacity-60 cursor-not-allowed' : ''
                      )}
                    />
                  </div>
                  <div>
                    <label className="text-[10px] font-black uppercase tracking-widest text-white/40 block mb-1.5">
                      Phone Number *
                    </label>
                    <input
                      type="tel"
                      required
                      value={driverForm.phone}
                      onChange={e => setDriverForm({ ...driverForm, phone: e.target.value })}
                      placeholder="e.g. 082 123 4567"
                      className="w-full bg-black/50 border border-white/15 rounded-xl px-4 py-3 text-sm text-white focus:border-primary outline-none font-semibold"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] font-black uppercase tracking-widest text-white/40 block mb-1.5">
                      Vehicle Type
                    </label>
                    <select
                      value={driverForm.vehicleType}
                      onChange={e => setDriverForm({ ...driverForm, vehicleType: e.target.value as VehicleType })}
                      className="w-full bg-black/50 border border-white/15 rounded-xl px-4 py-3 text-sm text-white focus:border-primary outline-none font-bold"
                    >
                      <option value="motorcycle">Motorbike</option>
                      <option value="scooter">Scooter</option>
                      <option value="car">Car</option>
                      <option value="bicycle">Bicycle (&lt;= 3 km)</option>
                    </select>
                  </div>
                  <div>
                    <label className="text-[10px] font-black uppercase tracking-widest text-white/40 block mb-1.5">
                      Driver Portal Access Code
                    </label>
                    <div className="flex gap-2">
                      <input
                        type="text"
                        required
                        value={driverForm.accessCode}
                        onChange={e => setDriverForm({ ...driverForm, accessCode: e.target.value })}
                        className="w-full bg-black/50 border border-white/15 rounded-xl px-4 py-3 text-sm text-amber-300 font-mono font-black focus:border-primary outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => setDriverForm({ ...driverForm, accessCode: generateSixDigitCode() })}
                        className="px-3 bg-white/10 hover:bg-white/15 rounded-xl text-white cursor-pointer"
                        title="Regenerate Access Code"
                      >
                        <Key size={16} />
                      </button>
                    </div>
                  </div>
                </div>

                <div className="flex justify-end gap-3 pt-2">
                  <button
                    type="button"
                    onClick={() => {
                      setShowDriverForm(false);
                      setEditingDriverRecord(null);
                    }}
                    className="px-5 py-2.5 bg-white/5 hover:bg-white/10 rounded-xl text-xs font-bold text-white/70 cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={savingDriver}
                    className="px-6 py-2.5 bg-primary hover:opacity-95 disabled:opacity-50 text-white rounded-xl font-black text-xs uppercase tracking-widest flex items-center gap-2 cursor-pointer"
                  >
                    {savingDriver ? <Loader2 size={15} className="animate-spin" /> : <Check size={15} />}
                    {editingDriverRecord ? 'Save Changes' : 'Register Driver'}
                  </button>
                </div>
              </form>
            )}

            {fleetDrivers.length === 0 ? (
              <div className="bg-white/5 border border-dashed border-white/15 rounded-[2rem] p-12 text-center text-white/50 text-sm">
                No drivers registered under this HQ yet. Click <strong>Register New Driver</strong> above to add your fleet.
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {fleetDrivers.map(drv => {
                  const rec = registeredDrivers.find(r => r.id === drv.rosterId || r.email.toLowerCase() === drv.email);
                  return (
                    <div
                      key={drv.key}
                      className="bg-white/5 border border-white/10 rounded-3xl p-5 space-y-4 hover:border-white/20 transition-all"
                    >
                      <div className="flex justify-between items-start gap-3">
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            <h3 className="text-lg font-black text-white">{drv.fullName}</h3>
                            <span
                              className={cn(
                                'px-2 py-0.5 rounded-full text-[9px] font-black uppercase',
                                drv.isOnline
                                  ? 'bg-emerald-500/20 border border-emerald-500/40 text-emerald-300'
                                  : 'bg-white/10 text-white/50'
                              )}
                            >
                              {drv.isOnline ? 'Online' : 'Offline'}
                            </span>
                            {drv.suspended && (
                              <span className="px-2 py-0.5 rounded-full text-[9px] font-black uppercase bg-red-500/20 border border-red-500/40 text-red-300">
                                Suspended
                              </span>
                            )}
                          </div>
                          <p className="text-xs text-white/60 mt-1 flex items-center gap-1.5">
                            <Mail size={12} /> {drv.email}
                          </p>
                          <p className="text-xs text-white/60 mt-0.5 flex items-center gap-1.5">
                            <Phone size={12} />
                            {drv.phone ? (
                              <a href={`tel:${drv.phone}`} className="text-emerald-300 hover:underline font-bold">
                                {drv.phone}
                              </a>
                            ) : (
                              'No phone'
                            )}
                          </p>
                        </div>

                        <div className="text-right">
                          <span className="px-2.5 py-1 rounded-lg bg-black/50 border border-white/10 text-[10px] font-bold text-white/80 block">
                            {getVehicleBadgeLabel(drv.vehicleType)}
                          </span>
                          <span className="text-[10px] text-white/40 block mt-1">
                            {drv.uid ? 'Account Linked' : 'Awaiting Sign-In'}
                          </span>
                        </div>
                      </div>

                      <div className="p-3 rounded-2xl bg-black/40 border border-white/10 flex flex-wrap items-center justify-between gap-2 text-xs">
                        <div>
                          <span className="text-[9px] uppercase font-black tracking-widest text-white/40 block">
                            Driver Portal Access Code
                          </span>
                          <span className="font-mono font-black text-amber-300 text-sm">
                            {drv.accessCode || 'Assigned'}
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5">
                          {drv.accessCode && (
                            <button
                              type="button"
                              onClick={() => {
                                navigator.clipboard?.writeText(drv.accessCode || '');
                                setCopiedCodeEmail(drv.email);
                                setTimeout(() => setCopiedCodeEmail(null), 2000);
                              }}
                              className="px-2.5 py-1.5 bg-white/10 hover:bg-white/15 rounded-lg text-[10px] font-black uppercase flex items-center gap-1 cursor-pointer"
                            >
                              {copiedCodeEmail === drv.email ? <Check size={12} className="text-emerald-400" /> : <Copy size={12} />}
                              {copiedCodeEmail === drv.email ? 'Copied' : 'Copy'}
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              setEditingDriverRecord(rec || {
                                id: `${effectiveHqId}_${drv.email.replace(/[^a-z0-9]/g, '_')}`,
                                hqId: effectiveHqId,
                                hqName: hqDoc?.name,
                                uid: drv.uid,
                                email: drv.email,
                                firstName: drv.firstName,
                                lastName: drv.lastName,
                                phone: drv.phone,
                                vehicleType: drv.vehicleType,
                                accessCode: drv.accessCode || generateSixDigitCode(),
                                suspended: drv.suspended,
                                createdAt: new Date().toISOString()
                              });
                              setDriverForm({
                                firstName: drv.firstName,
                                lastName: drv.lastName,
                                email: drv.email,
                                phone: drv.phone,
                                vehicleType: drv.vehicleType,
                                accessCode: drv.accessCode || generateSixDigitCode()
                              });
                              setShowDriverForm(true);
                            }}
                            className="p-1.5 bg-white/10 hover:bg-white/15 rounded-lg text-white/80 cursor-pointer"
                            title="Edit Driver"
                          >
                            <Edit2 size={14} />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleToggleSuspendDriver(drv)}
                            className="p-1.5 bg-white/10 hover:bg-amber-500/20 rounded-lg text-amber-300 cursor-pointer"
                            title={drv.suspended ? 'Reactivate Driver' : 'Suspend Driver'}
                          >
                            {drv.suspended ? <PlayCircle size={14} /> : <Ban size={14} />}
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteDriver(drv)}
                            className="p-1.5 bg-white/10 hover:bg-red-500/20 rounded-lg text-red-400 cursor-pointer"
                            title="Remove Driver"
                          >
                            <Trash2 size={14} />
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* TAB 4: DELIVERIES & EARNINGS WITH DATE FILTERING */}
        {activeTab === 'earnings' && (
          <div className="space-y-6">
            {/* Date Filter Controls */}
            <div className="bg-white/5 border border-white/10 rounded-[2rem] p-6 flex flex-col lg:flex-row lg:items-end justify-between gap-4">
              <div>
                <h2 className="text-xl font-black uppercase italic text-white flex items-center gap-2">
                  <Calendar size={20} className="text-primary" />
                  Deliveries &amp; Earnings by Driver
                </h2>
                <p className="text-xs text-white/50 mt-0.5">
                  Filter completed deliveries from any start date to end date to see each driver&apos;s delivery count and earnings.
                </p>
              </div>

              <div className="flex flex-wrap items-end gap-3">
                <div>
                  <label className="text-[10px] font-black uppercase tracking-widest text-white/40 block mb-1">From Date</label>
                  <input
                    type="date"
                    value={fromDate}
                    onChange={e => setFromDate(e.target.value)}
                    className="bg-black/60 border border-white/15 rounded-xl px-3.5 py-2 text-xs font-bold text-white outline-none focus:border-primary"
                  />
                </div>
                <div>
                  <label className="text-[10px] font-black uppercase tracking-widest text-white/40 block mb-1">To Date</label>
                  <input
                    type="date"
                    value={toDate}
                    onChange={e => setToDate(e.target.value)}
                    className="bg-black/60 border border-white/15 rounded-xl px-3.5 py-2 text-xs font-bold text-white outline-none focus:border-primary"
                  />
                </div>
                <div className="flex gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      const today = new Date().toISOString().split('T')[0];
                      setFromDate(today);
                      setToDate(today);
                    }}
                    className="px-3 py-2 bg-white/10 hover:bg-white/15 rounded-xl text-[10px] font-black uppercase cursor-pointer"
                  >
                    Today
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const end = new Date();
                      const start = new Date();
                      start.setDate(start.getDate() - 7);
                      setFromDate(start.toISOString().split('T')[0]);
                      setToDate(end.toISOString().split('T')[0]);
                    }}
                    className="px-3 py-2 bg-white/10 hover:bg-white/15 rounded-xl text-[10px] font-black uppercase cursor-pointer"
                  >
                    7 Days
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const end = new Date();
                      const start = new Date(end.getFullYear(), end.getMonth(), 1);
                      setFromDate(start.toISOString().split('T')[0]);
                      setToDate(end.toISOString().split('T')[0]);
                    }}
                    className="px-3 py-2 bg-white/10 hover:bg-white/15 rounded-xl text-[10px] font-black uppercase cursor-pointer"
                  >
                    This Month
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setFromDate('2020-01-01');
                      setToDate(new Date().toISOString().split('T')[0]);
                      if (!hasLoadedOlderHqOrders) {
                        handleLoadOlderHqOrders();
                      }
                    }}
                    className="px-3 py-2 bg-white/10 hover:bg-white/15 rounded-xl text-[10px] font-black uppercase cursor-pointer"
                  >
                    {loadingOlderHqOrders ? 'Loading...' : 'All Time'}
                  </button>
                </div>
              </div>
            </div>

            {/* Aggregate HQ Totals */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="bg-white/5 border border-white/10 p-5 rounded-3xl">
                <span className="text-[10px] font-black uppercase tracking-widest text-white/40 block">Completed Deliveries</span>
                <span className="text-3xl font-black italic text-white mt-1 block">
                  {dateFilteredDeliveriesAndEarnings.summary.totalDeliveries}
                </span>
              </div>
              <div className="bg-white/5 border border-white/10 p-5 rounded-3xl">
                <span className="text-[10px] font-black uppercase tracking-widest text-white/40 block">Total Net Made (Filtered)</span>
                <span className="text-3xl font-black italic text-emerald-400 mt-1 block">
                  {formatCurrency(dateFilteredDeliveriesAndEarnings.summary.totalMade)}
                </span>
              </div>
              <div className="bg-white/5 border border-white/10 p-5 rounded-3xl">
                <span className="text-[10px] font-black uppercase tracking-widest text-white/40 block">Driver Tips (85%)</span>
                <span className="text-3xl font-black italic text-amber-300 mt-1 block">
                  {formatCurrency(dateFilteredDeliveriesAndEarnings.summary.totalTips)}
                </span>
              </div>
              <div className="bg-white/5 border border-white/10 p-5 rounded-3xl">
                <span className="text-[10px] font-black uppercase tracking-widest text-white/40 block">Pending Thursday Payout</span>
                <span className="text-3xl font-black italic text-primary mt-1 block">
                  {formatCurrency(dateFilteredDeliveriesAndEarnings.summary.totalUnpaid)}
                </span>
              </div>
            </div>

            {/* Per-Driver Ledger */}
            <div className="space-y-4">
              {dateFilteredDeliveriesAndEarnings.perDriver.length === 0 ? (
                <div className="bg-white/5 border border-dashed border-white/15 rounded-3xl p-10 text-center text-white/40 text-sm">
                  No fleet drivers registered yet.
                </div>
              ) : (
                dateFilteredDeliveriesAndEarnings.perDriver.map(row => {
                  const isOpen = expandedDriverKey === row.driver.key;
                  return (
                    <div key={row.driver.key} className="bg-white/5 border border-white/10 rounded-3xl p-5 sm:p-6 space-y-4">
                      <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            <h3 className="text-lg font-black text-white">{row.driver.fullName}</h3>
                            <span className="px-2 py-0.5 rounded bg-white/10 text-[10px] font-bold text-white/70">
                              {getVehicleBadgeLabel(row.driver.vehicleType)}
                            </span>
                          </div>
                          <p className="text-xs text-white/50 mt-0.5">
                            {row.driver.email} • {row.driver.phone || 'No phone'}
                          </p>
                        </div>

                        <div className="flex flex-wrap items-center gap-6 w-full md:w-auto justify-between md:justify-end">
                          <div className="text-left md:text-right">
                            <span className="text-[10px] font-black uppercase tracking-widest text-white/40 block">Deliveries Done</span>
                            <span className="text-2xl font-black text-white">{row.deliveriesCount}</span>
                          </div>
                          <div className="text-left md:text-right">
                            <span className="text-[10px] font-black uppercase tracking-widest text-white/40 block">Net Made (Period)</span>
                            <span className="text-2xl font-black text-emerald-400">{formatCurrency(row.totalMade)}</span>
                          </div>
                          <div className="text-left md:text-right">
                            <span className="text-[10px] font-black uppercase tracking-widest text-white/40 block">Unpaid ERP Due</span>
                            <span className="text-xl font-black text-amber-300">{formatCurrency(row.unpaidDue)}</span>
                          </div>
                          <button
                            type="button"
                            onClick={() => setExpandedDriverKey(isOpen ? null : row.driver.key)}
                            className="px-4 py-2 bg-white/10 hover:bg-white/15 rounded-xl text-xs font-black uppercase flex items-center gap-1.5 cursor-pointer"
                          >
                            {isOpen ? 'Hide' : 'Breakdown'}
                            {isOpen ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                          </button>
                        </div>
                      </div>

                      {isOpen && (
                        <div className="pt-4 border-t border-white/10 space-y-3">
                          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 text-xs bg-black/40 p-4 rounded-2xl border border-white/5">
                            <div>
                              <span className="text-[9px] uppercase text-white/40 block font-bold">Gross Delivery</span>
                              <span className="font-black text-white">{formatCurrency(row.grossDelivery)}</span>
                            </div>
                            <div>
                              <span className="text-[9px] uppercase text-white/40 block font-bold">Platform 5%</span>
                              <span className="font-black text-amber-400">-{formatCurrency(row.platformFee)}</span>
                            </div>
                            <div>
                              <span className="text-[9px] uppercase text-white/40 block font-bold">Net Delivery (95%)</span>
                              <span className="font-black text-emerald-400">{formatCurrency(row.netDelivery)}</span>
                            </div>
                            <div>
                              <span className="text-[9px] uppercase text-white/40 block font-bold">Tips (85%)</span>
                              <span className="font-black text-emerald-300">+{formatCurrency(row.tips85)}</span>
                            </div>
                            <div>
                              <span className="text-[9px] uppercase text-white/40 block font-bold">COD 5% Offset</span>
                              <span className="font-black text-amber-300">-{formatCurrency(row.codOffset)}</span>
                            </div>
                          </div>

                          {row.orderRows.length === 0 ? (
                            <p className="text-xs text-white/40 italic text-center py-4">
                              No delivered orders found for this driver between {fromDate} and {toDate}.
                            </p>
                          ) : (
                            <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
                              {row.orderRows.map(({ order: o, calc }) => (
                                <div
                                  key={o.id}
                                  className="p-3 bg-black/40 border border-white/5 rounded-xl flex flex-wrap justify-between items-center gap-2 text-xs"
                                >
                                  <div>
                                    <span className="font-black text-white">#{o.id.slice(-6).toUpperCase()}</span>
                                    <span className="ml-2 text-primary font-bold">{o.restaurantName}</span>
                                    <span className="ml-2 text-white/50">&rarr; {o.customerName}</span>
                                    {(o.paymentMethod === 'cod' || o.isCod) && (
                                      <span className="ml-2 px-1.5 py-0.5 bg-amber-500/20 text-amber-300 rounded text-[9px] font-black uppercase">
                                        COD
                                      </span>
                                    )}
                                  </div>
                                  <div className="flex items-center gap-4">
                                    <span className="text-white/40 text-[10px]">
                                      {new Date(o.deliveredAt || o.createdAt).toLocaleString('en-ZA', {
                                        dateStyle: 'medium',
                                        timeStyle: 'short'
                                      })}
                                    </span>
                                    <span className="font-black text-emerald-400">{formatCurrency(calc.finalDriverNet)}</span>
                                    <span
                                      className={cn(
                                        'px-2 py-0.5 rounded text-[9px] font-black uppercase',
                                        o.driverPayoutStatus === 'paid'
                                          ? 'bg-emerald-500/20 text-emerald-300'
                                          : 'bg-amber-500/20 text-amber-300'
                                      )}
                                    >
                                      {o.driverPayoutStatus === 'paid' ? 'Paid' : 'Unpaid'}
                                    </span>
                                  </div>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </div>
        )}

        {/* TAB 5: SHARED HQ BANK DETAILS */}
        {activeTab === 'bank' && (
          <div className="max-w-2xl mx-auto bg-white/5 border border-white/10 rounded-[2.5rem] p-6 sm:p-8 space-y-6">
            <div>
              <h2 className="text-xl font-black uppercase italic text-white flex items-center gap-2">
                <Landmark size={20} className="text-primary" />
                Shared HQ Payout Bank Details
              </h2>
              <p className="text-xs text-white/60 mt-1">
                Every driver registered under <strong>{hqDoc?.name || 'this HQ'}</strong> automatically uses these banking details for Thursday 23:59 CAT ERP / Capitec CSV payouts.
              </p>
            </div>

            <form onSubmit={handleSaveHqBankDetails} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="text-[10px] font-black uppercase tracking-widest text-white/40 block mb-2">
                    Bank Name
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. Capitec Bank, FNB, Standard Bank"
                    value={bankNameInput}
                    onChange={e => setBankNameInput(e.target.value)}
                    className="w-full bg-white/5 border border-white/10 rounded-xl px-4 py-3.5 text-sm text-white focus:outline-none focus:border-primary font-semibold"
                  />
                </div>
                <div>
                  <label className="text-[10px] font-black uppercase tracking-widest text-white/40 block mb-2">
                    Account Holder Name
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. Transport Co (Pty) Ltd"
                    value={accountHolderInput}
                    onChange={e => setAccountHolderInput(e.target.value)}
                    className="w-full bg-white/5 border border-white/10 rounded-xl px-4 py-3.5 text-sm text-white focus:outline-none focus:border-primary font-semibold"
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
                    required
                    placeholder="e.g. 1234567890"
                    value={accountNumberInput}
                    onChange={e => setAccountNumberInput(e.target.value)}
                    className="w-full bg-white/5 border border-white/10 rounded-xl px-4 py-3.5 text-sm text-white focus:outline-none focus:border-primary font-mono font-semibold"
                  />
                </div>
                <div>
                  <label className="text-[10px] font-black uppercase tracking-widest text-white/40 block mb-2">
                    Branch Code (Optional)
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. 470010"
                    value={branchCodeInput}
                    onChange={e => setBranchCodeInput(e.target.value)}
                    className="w-full bg-white/5 border border-white/10 rounded-xl px-4 py-3.5 text-sm text-white focus:outline-none focus:border-primary font-mono font-semibold"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={savingBank}
                className="w-full bg-primary disabled:opacity-50 text-white rounded-xl py-4 font-black text-xs uppercase tracking-widest hover:opacity-95 transition-all flex items-center justify-center gap-2 shadow-lg shadow-primary/20 cursor-pointer"
              >
                {savingBank ? <RefreshCw className="animate-spin" size={16} /> : <CheckCircle2 size={16} />}
                Save HQ Bank Details for All Fleet Drivers
              </button>
            </form>
          </div>
        )}
      </div>
    </div>
  );
}
