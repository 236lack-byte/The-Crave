import { 
  collection, 
  query, 
  getDocs, 
  where, 
  updateDoc, 
  doc,
  getDoc
} from 'firebase/firestore';
import { Order, Restaurant } from '../types';
import { dispatchDriverOfferPush } from '../services/pushNotificationService';
import { isValidCoordinates } from './locationService';
import {
  normalizeVehicleType,
  hasInHouseDriverProgram,
  hasOnlyInHouseBicycleDrivers,
  shouldDispatchToPlatformDrivers,
  type NormalizedVehicleType
} from './restaurantUtils';
import { auth } from '../firebase';
import { isOwnerAccount236, isTheCraveRestaurant } from './ownerScoping';
import { getEmergencyCopy } from './emergency';

export { normalizeVehicleType, type NormalizedVehicleType, isValidCoordinates };

async function notifyOfferedDriver(orderId: string, driverId: string) {
  try {
    const user = auth.currentUser;
    const idToken = user ? await user.getIdToken() : '';
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (idToken) headers['X-Firebase-Auth'] = idToken;
    const response = await fetch('/api/notify-driver-offer', {
      method: 'POST',
      headers,
      body: JSON.stringify({ orderId, driverId, ...(idToken ? { firebaseIdToken: idToken } : {}) }),
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok || !result.success) {
      console.warn('[Driver Offer Push] Backend response notice:', response.status, result);
      // Fallback to client-side dispatch if backend returned error
      dispatchDriverOfferPush({ orderId, driverId });
    } else {
      console.log(`[Driver Offer Push] Offer push accepted for driver ${driverId}.`);
    }
  } catch (error) {
    console.warn('[Driver Offer Push] Could not send remote offer push, trying fallback:', error);
    dispatchDriverOfferPush({ orderId, driverId });
  }
}

// Calculates distance between two coordinates in kilometers (Haversine formula)
export function getHaversineDistance(
  coords1: { lat: number; lng: number }, 
  coords2: { lat: number; lng: number }
): number {
  const R = 6371; // Earth radius in km
  const dLat = (coords2.lat - coords1.lat) * Math.PI / 180;
  const dLng = (coords2.lng - coords1.lng) * Math.PI / 180;
  const a = 
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(coords1.lat * Math.PI / 180) * 
    Math.cos(coords2.lat * Math.PI / 180) * 
    Math.sin(dLng / 2) * Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

// Calculates the heading bearing from start to end coordinate (0 to 360 degrees)
export function getBearing(
  start: { lat: number; lng: number }, 
  end: { lat: number; lng: number }
): number {
  const startLat = start.lat * Math.PI / 180;
  const startLng = start.lng * Math.PI / 180;
  const endLat = end.lat * Math.PI / 180;
  const endLng = end.lng * Math.PI / 180;

  const dLng = endLng - startLng;
  const y = Math.sin(dLng) * Math.cos(endLat);
  const x = Math.cos(startLat) * Math.sin(endLat) -
            Math.sin(startLat) * Math.cos(endLat) * Math.cos(dLng);
  const bearing = Math.atan2(y, x) * 180 / Math.PI;
  return (bearing + 360) % 360;
}

// Calculates the minimum difference between two bearings in degrees
export function getBearingDifference(b1: number, b2: number): number {
  const diff = Math.abs(b1 - b2);
  return diff > 180 ? 360 - diff : diff;
}

export const MAX_RUN_ORDERS_CAR = 4;
export const MAX_RUN_ORDERS_TWO_WHEELER = 3; // scooters and motorcycles
export const MAX_RUN_ORDERS_BICYCLE = 2;
export const STACK_MAX_CONE_DEG = 45;
export const STACK_MAX_BYPASS_CONE_DEG = 85;
export const STACK_MAX_OSRM_DETOUR_KM = 2.5;
export const STACK_MAX_OSRM_DETOUR_MINUTES = 7;
export const STACK_FAST_BYPASS_DETOUR_MINUTES = 5;
export const STACK_MAX_STORE_GAP_KM = 1.0;
export const STACK_MAX_READY_GAP_MS = 5 * 60 * 1000;

export function getMaxOrdersForVehicle(vehicleType: NormalizedVehicleType | string | undefined): number {
  const normalized = normalizeVehicleType(vehicleType);
  if (normalized === 'car') return MAX_RUN_ORDERS_CAR;
  if (normalized === 'bicycle') return MAX_RUN_ORDERS_BICYCLE;
  return MAX_RUN_ORDERS_TWO_WHEELER;
}

export async function fetchOsrmMultiLegKm(
  waypoints: Array<{ lat: number; lng: number }>
): Promise<{ distanceKm: number; durationSeconds: number; usedOsrm: boolean }> {
  const cleanPoints = waypoints.filter((p) => isValidCoordinates(p.lat, p.lng));
  if (cleanPoints.length < 2) {
    return { distanceKm: 0, durationSeconds: 0, usedOsrm: false };
  }

  let haversineTotal = 0;
  for (let i = 0; i < cleanPoints.length - 1; i++) {
    haversineTotal += getHaversineDistance(cleanPoints[i], cleanPoints[i + 1]);
  }
  const fallbackKm = Math.round(haversineTotal * 1.3 * 100) / 100;
  const fallbackDuration = Math.round((fallbackKm / 30) * 3600);

  try {
    const coordsStr = cleanPoints.map((p) => `${p.lng},${p.lat}`).join(';');
    const resp = await fetch(
      `https://router.project-osrm.org/route/v1/driving/${coordsStr}?overview=false`,
      { signal: AbortSignal.timeout(2500) }
    );
    if (resp.ok) {
      const data = await resp.json();
      const route = data?.routes?.[0];
      if (data?.code === 'Ok' && route && typeof route.distance === 'number' && Number.isFinite(route.distance)) {
        return {
          distanceKm: Math.round((route.distance / 1000) * 100) / 100,
          durationSeconds: typeof route.duration === 'number' && Number.isFinite(route.duration) ? Math.round(route.duration) : fallbackDuration,
          usedOsrm: true,
        };
      }
    }
  } catch {
    // Fall back to 1.3x Haversine estimate when OSRM is unreachable
  }

  return { distanceKm: fallbackKm, durationSeconds: fallbackDuration, usedOsrm: false };
}

export async function fetchOsrmDurationMatrix(
  points: Array<{ lat: number; lng: number }>
): Promise<number[][]> {
  const n = points.length;
  const buildFallbackMatrix = () =>
    points.map((a, i) =>
      points.map((b, j) => {
        if (i === j) return 0;
        const distKm = getHaversineDistance(a, b) * 1.3;
        return Math.round((distKm / 30) * 3600);
      })
    );

  if (n < 2) return [[0]];

  try {
    const coordsStr = points.map((p) => `${p.lng},${p.lat}`).join(';');
    const resp = await fetch(
      `https://router.project-osrm.org/table/v1/driving/${coordsStr}?annotations=duration`,
      { signal: AbortSignal.timeout(2500) }
    );
    if (resp.ok) {
      const data = await resp.json();
      if (
        data?.code === 'Ok' &&
        Array.isArray(data.durations) &&
        data.durations.length === n
      ) {
        const fallback = buildFallbackMatrix();
        return data.durations.map((row: any[], i: number) =>
          Array.isArray(row) && row.length === n
            ? row.map((val, j) => (typeof val === 'number' && Number.isFinite(val) ? val : fallback[i][j]))
            : fallback[i]
        );
      }
    }
  } catch {
    // Fallback below
  }

  return buildFallbackMatrix();
}

export interface StopSequenceCandidate {
  id: string;
  kind: 'pickup' | 'dropoff';
  lat: number;
  lng: number;
  pickupKey?: string;
  batchId?: string | null;
  batchStopOrder?: number | null;
}

export async function optimizeStopsByOsrmDuration(
  startPos: { lat: number; lng: number },
  pickupStops: StopSequenceCandidate[],
  dropoffStops: StopSequenceCandidate[]
): Promise<{
  orderedStops: StopSequenceCandidate[];
  orderedPoints: Array<{ lat: number; lng: number }>;
  estimatedDurationSec: number;
}> {
  const allStops = [...pickupStops, ...dropoffStops];
  if (allStops.length === 0) {
    return { orderedStops: [], orderedPoints: [startPos], estimatedDurationSec: 0 };
  }

  const matrixPoints = [startPos, ...allStops.map((s) => ({ lat: s.lat, lng: s.lng }))];
  const durations = await fetchOsrmDurationMatrix(matrixPoints);
  const pickupKeySet = new Set(pickupStops.map((p) => p.pickupKey || p.id));

  const isStopUnlocked = (cand: StopSequenceCandidate, visitedIndices: Set<number>): boolean => {
    // Drop-off cannot happen before its restaurant's uncollected pickup stop
    if (cand.kind === 'dropoff' && cand.pickupKey && pickupKeySet.has(cand.pickupKey)) {
      const pickupIdx = allStops.findIndex(
        (s) => s.kind === 'pickup' && (s.pickupKey || s.id) === cand.pickupKey
      );
      if (pickupIdx >= 0 && !visitedIndices.has(pickupIdx)) return false;
    }
    // Preserve explicit batchStopOrder within the same same-store batch
    if (cand.kind === 'dropoff' && cand.batchId && typeof cand.batchStopOrder === 'number') {
      const earlierBlocked = allStops.some(
        (other, otherIdx) =>
          other.kind === 'dropoff' &&
          other.batchId === cand.batchId &&
          typeof other.batchStopOrder === 'number' &&
          other.batchStopOrder < cand.batchStopOrder! &&
          !visitedIndices.has(otherIdx)
      );
      if (earlierBlocked) return false;
    }
    return true;
  };

  // Exact constrained permutation search for <= 8 stops (up to 4 pickups + 4 drop-offs typical <= 6)
  if (allStops.length <= 7) {
    let bestCost = Infinity;
    let bestOrderIdx: number[] = [];
    const visited = new Set<number>();
    const path: number[] = [];

    const search = (prevMatrixIdx: number, accCost: number) => {
      if (accCost >= bestCost) return;
      if (path.length === allStops.length) {
        bestCost = accCost;
        bestOrderIdx = [...path];
        return;
      }
      for (let i = 0; i < allStops.length; i++) {
        if (visited.has(i)) continue;
        if (!isStopUnlocked(allStops[i], visited)) continue;
        visited.add(i);
        path.push(i);
        const legDur = durations[prevMatrixIdx]?.[i + 1] ?? 0;
        search(i + 1, accCost + legDur);
        path.pop();
        visited.delete(i);
      }
    };

    search(0, 0);

    if (bestOrderIdx.length === allStops.length) {
      const orderedStops = bestOrderIdx.map((i) => allStops[i]);
      return {
        orderedStops,
        orderedPoints: [startPos, ...orderedStops.map((s) => ({ lat: s.lat, lng: s.lng }))],
        estimatedDurationSec: Math.round(bestCost),
      };
    }
  }

  // Greedy OSRM-duration fallback if ever > 7 stops
  const visited = new Set<number>();
  const orderedStops: StopSequenceCandidate[] = [];
  let prevMatrixIdx = 0;
  let totalCost = 0;
  while (visited.size < allStops.length) {
    let bestIdx = -1;
    let bestLeg = Infinity;
    for (let i = 0; i < allStops.length; i++) {
      if (visited.has(i)) continue;
      if (!isStopUnlocked(allStops[i], visited)) continue;
      const d = durations[prevMatrixIdx]?.[i + 1] ?? Infinity;
      if (d < bestLeg) {
        bestLeg = d;
        bestIdx = i;
      }
    }
    if (bestIdx === -1) break;
    visited.add(bestIdx);
    orderedStops.push(allStops[bestIdx]);
    totalCost += Number.isFinite(bestLeg) ? bestLeg : 0;
    prevMatrixIdx = bestIdx + 1;
  }

  return {
    orderedStops,
    orderedPoints: [startPos, ...orderedStops.map((s) => ({ lat: s.lat, lng: s.lng }))],
    estimatedDurationSec: Math.round(totalCost),
  };
}

function getOrderOriginLoc(order: Pick<Order, 'pickupLocation' | 'location'>, fallback?: { lat: number; lng: number }): { lat: number; lng: number } | null {
  if (order.pickupLocation && isValidCoordinates(order.pickupLocation.lat, order.pickupLocation.lng)) {
    return { lat: order.pickupLocation.lat, lng: order.pickupLocation.lng };
  }
  if (fallback && isValidCoordinates(fallback.lat, fallback.lng)) {
    return fallback;
  }
  return null;
}

export async function evaluateMultiRestaurantStackOsrmFit(
  startPos: { lat: number; lng: number },
  existingOrders: Order[],
  incomingOrders: Order[],
  incomingRestaurantLoc: { lat: number; lng: number }
): Promise<{
  valid: boolean;
  detourKm: number;
  detourMinutes: number;
  maxBearingSpreadDeg: number;
  orderedOrderIds?: string[];
  reason?: string;
}> {
  const allOrders = [...existingOrders, ...incomingOrders];
  if (allOrders.length < 2) {
    return { valid: true, detourKm: 0, detourMinutes: 0, maxBearingSpreadDeg: 0 };
  }

  // 1. Measure heading spread; hard-block only true backtracking (> 85°).
  //    <= 45° uses 7 min / 2.5 km cap; 45°–85° uses fast-road exception (<= 5 min AND <= 2.5 km).
  const bearings: number[] = [];
  for (const o of allOrders) {
    if (!o.location || !isValidCoordinates(o.location.lat, o.location.lng)) {
      return { valid: false, detourKm: 99, detourMinutes: 99, maxBearingSpreadDeg: 180, reason: 'Missing drop-off coordinates' };
    }
    const origin = getOrderOriginLoc(o, incomingRestaurantLoc) || startPos;
    bearings.push(getBearing(origin, o.location));
  }
  let maxBearingSpreadDeg = 0;
  for (let i = 0; i < bearings.length; i++) {
    for (let j = i + 1; j < bearings.length; j++) {
      const diff = getBearingDifference(bearings[i], bearings[j]);
      if (diff > maxBearingSpreadDeg) maxBearingSpreadDeg = diff;
    }
  }
  if (maxBearingSpreadDeg > STACK_MAX_BYPASS_CONE_DEG) {
    return {
      valid: false,
      detourKm: 0,
      detourMinutes: 0,
      maxBearingSpreadDeg: Math.round(maxBearingSpreadDeg),
      reason: `Heading spread ${Math.round(maxBearingSpreadDeg)}° exceeds ${STACK_MAX_BYPASS_CONE_DEG}° backtracking limit`,
    };
  }

  // 2. Build constrained stops and optimize sequence by real OSRM road duration (pickups before drops)
  const pickupCandidates: StopSequenceCandidate[] = [];
  const seenPickupKeys = new Set<string>();
  const orderPickupKeys = new Map<string, string>();
  for (const o of allOrders) {
    const pLoc = o.status === 'out_for_delivery' ? null : getOrderOriginLoc(o, incomingRestaurantLoc);
    if (!pLoc) continue;
    const key = `${pLoc.lat.toFixed(4)},${pLoc.lng.toFixed(4)}`;
    orderPickupKeys.set(o.id, key);
    if (!seenPickupKeys.has(key)) {
      seenPickupKeys.add(key);
      pickupCandidates.push({
        id: `pickup-${key}`,
        kind: 'pickup',
        lat: pLoc.lat,
        lng: pLoc.lng,
        pickupKey: key,
      });
    }
  }

  const dropoffCandidates: StopSequenceCandidate[] = allOrders.map((o) => ({
    id: o.id,
    kind: 'dropoff',
    lat: o.location.lat,
    lng: o.location.lng,
    pickupKey: orderPickupKeys.get(o.id),
    batchId: o.batchId || null,
    batchStopOrder: typeof o.batchStopOrder === 'number' ? o.batchStopOrder : null,
  }));

  const optimizedSequence = await optimizeStopsByOsrmDuration(startPos, pickupCandidates, dropoffCandidates);
  const orderedOrderIds = optimizedSequence.orderedStops
    .filter((s) => s.kind === 'dropoff')
    .map((s) => s.id);

  // 3. Measure real combined OSRM route distance & time vs longest single-order OSRM baseline
  const [combinedRoute, ...singleBaselines] = await Promise.all([
    fetchOsrmMultiLegKm(optimizedSequence.orderedPoints),
    ...allOrders.map((o) => {
      const pLoc = o.status === 'out_for_delivery' ? null : getOrderOriginLoc(o, incomingRestaurantLoc);
      const pts = pLoc ? [startPos, pLoc, o.location] : [startPos, o.location];
      return fetchOsrmMultiLegKm(pts);
    }),
  ]);

  const longestDirectKm = Math.max(0, ...singleBaselines.map((b) => b.distanceKm));
  const longestDirectDurationSec = Math.max(0, ...singleBaselines.map((b) => b.durationSeconds));
  const detourKm = Math.max(0, Number((combinedRoute.distanceKm - longestDirectKm).toFixed(2)));
  const detourMinutes = Math.max(0, Number(((combinedRoute.durationSeconds - longestDirectDurationSec) / 60).toFixed(1)));

  if (detourKm > STACK_MAX_OSRM_DETOUR_KM) {
    return {
      valid: false,
      detourKm,
      detourMinutes,
      maxBearingSpreadDeg: Math.round(maxBearingSpreadDeg),
      orderedOrderIds,
      reason: `OSRM zig-zag detour ${detourKm.toFixed(2)} km exceeds ${STACK_MAX_OSRM_DETOUR_KM} km limit`,
    };
  }

  const maxAllowedMinutes =
    maxBearingSpreadDeg <= STACK_MAX_CONE_DEG
      ? STACK_MAX_OSRM_DETOUR_MINUTES
      : STACK_FAST_BYPASS_DETOUR_MINUTES;

  if (detourMinutes > maxAllowedMinutes) {
    return {
      valid: false,
      detourKm,
      detourMinutes,
      maxBearingSpreadDeg: Math.round(maxBearingSpreadDeg),
      orderedOrderIds,
      reason: `OSRM time detour ${detourMinutes.toFixed(1)} min exceeds ${maxAllowedMinutes} min freshness cap`,
    };
  }

  return {
    valid: true,
    detourKm,
    detourMinutes,
    maxBearingSpreadDeg: Math.round(maxBearingSpreadDeg),
    orderedOrderIds,
  };
}

export function getEffectiveDeliveryDistanceKm(
  order: Pick<Order, 'osmDistance' | 'location'>,
  restaurantLoc: { lat: number; lng: number }
): number {
  if (typeof order.osmDistance === 'number' && Number.isFinite(order.osmDistance) && order.osmDistance > 0) {
    return order.osmDistance;
  }
  if (order.location && isValidCoordinates(order.location.lat, order.location.lng) && isValidCoordinates(restaurantLoc.lat, restaurantLoc.lng)) {
    return getHaversineDistance(restaurantLoc, order.location);
  }
  return 0;
}

interface DriverCandidate {
  driverId: string;
  driverName: string;
  driverEmail?: string;
  driverPhone?: string;
  hqId?: string;
  hqName?: string;
  hqEmail?: string;
  vehicleType: NormalizedVehicleType;
  lat: number;
  lng: number;
  distance: number;
  durationSeconds?: number;
  isBusyDelivering?: boolean;
  inHouseDriverId?: string;
  isInHouse?: boolean;
}

const escalatingOrderIds = new Set<string>();
const hqOneMinuteCheckKeys = new Set<string>();

export async function escalateHqOfferAtOneMinute(
  db: any,
  order: Order
): Promise<{ checked: boolean; reminderSent?: boolean; shouldTimeoutNow?: boolean }> {
  if (
    !order?.id ||
    !order.assignmentCandidateHqId ||
    order.assignmentStatus !== 'offered' ||
    order.driverId ||
    order.assignmentHqReminderSent ||
    order.assignmentHqReminderCheckedNoPeer
  ) {
    return { checked: false };
  }

  const offerKey = `${order.id}:${order.assignmentOfferTime || ''}`;
  if (hqOneMinuteCheckKeys.has(offerKey)) {
    return { checked: false };
  }
  hqOneMinuteCheckKeys.add(offerKey);

  try {
    const user = auth.currentUser;
    const idToken = user ? await user.getIdToken() : '';
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (idToken) headers['X-Firebase-Auth'] = idToken;

    const resp = await fetch('/api/hq-driver-offer-escalation', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        orderId: order.id,
        ...(idToken ? { firebaseIdToken: idToken } : {})
      })
    });
    const data = await resp.json().catch(() => ({}));
    if (resp.ok && data?.success) {
      if (data.shouldTimeoutNow) {
        await moveToNextDriver(db, order, { reason: 'timeout' });
      }
      return {
        checked: true,
        reminderSent: Boolean(data.reminderSent),
        shouldTimeoutNow: Boolean(data.shouldTimeoutNow)
      };
    }
    return { checked: true };
  } catch (err) {
    console.warn('[HQ 60s Escalation] Failed to call backend escalation endpoint:', err);
    hqOneMinuteCheckKeys.delete(offerKey);
    return { checked: false };
  }
}

interface EligibleDriverScanResult {
  eligibleCandidates: DriverCandidate[];
  effectiveRestaurant: Restaurant | null;
  targetOrderStatus: 'preparing' | 'ready_for_collection';
  routeToPlatformDrivers: boolean;
  hasInHouse: boolean;
  onlyInHouseBicycles: boolean;
  isShortDelivery: boolean;
  isEmergencyCarsOnly: boolean;
  onlineDriversCount: number;
}

async function resolveEligibleDriverQueue(
  db: any,
  order: Order,
  restaurant: Restaurant | null,
  declinedDriverIds: string[] = []
): Promise<EligibleDriverScanResult | { invalidMessage: string }> {
  if (order.isCollection || order.orderType === 'collection' || order.status === 'ready_for_pickup') {
    return { invalidMessage: 'Pick Up / Collection order does not require driver assignment' };
  }

  let effectiveRestaurant = restaurant;
  if (order.restaurantId) {
    try {
      const restSnap = await getDoc(doc(db, 'restaurants', order.restaurantId));
      if (restSnap.exists()) {
        effectiveRestaurant = { id: restSnap.id, ...restSnap.data() } as Restaurant;
      }
    } catch {
      // Fallback to provided restaurant object
    }
  }
  const isEmergencyCarsOnly = Boolean(effectiveRestaurant?.weatherEmergencyCarsOnly);
  const isCraveTestOrder = isTheCraveRestaurant({
    id: effectiveRestaurant?.id,
    restaurantId: order.restaurantId,
    name: effectiveRestaurant?.name,
    restaurantName: order.restaurantName,
  });

  const restaurantLoc = order.pickupLocation || {
    lat: effectiveRestaurant?.lat || order.location.lat,
    lng: effectiveRestaurant?.lng || order.location.lng
  };

  if (!isValidCoordinates(restaurantLoc.lat, restaurantLoc.lng)) {
    return { invalidMessage: 'Invalid restaurant location' };
  }

  let deliveryDistanceKm = getEffectiveDeliveryDistanceKm(order, restaurantLoc);
  if (
    !(typeof order.osmDistance === 'number' && Number.isFinite(order.osmDistance) && order.osmDistance > 0) &&
    order.location &&
    isValidCoordinates(order.location.lat, order.location.lng)
  ) {
    try {
      const routeResp = await fetch(
        `https://router.project-osrm.org/route/v1/driving/${restaurantLoc.lng},${restaurantLoc.lat};${order.location.lng},${order.location.lat}?overview=false`
      );
      if (routeResp.ok) {
        const routeData = await routeResp.json();
        if (routeData.code === 'Ok' && routeData.routes && routeData.routes.length > 0) {
          deliveryDistanceKm = routeData.routes[0].distance / 1000;
        }
      }
    } catch {
      // Keep Haversine distance computed by getEffectiveDeliveryDistanceKm
    }
  }
  const isShortDelivery = deliveryDistanceKm <= 3;

  const driversSnapshot = await getDocs(
    query(collection(db, 'driver_locations'), where('status', '==', 'online'))
  );
  const onlineDrivers = driversSnapshot.docs.map(d => ({
    driverId: d.id,
    ...d.data()
  })) as any[];

  const hasInHouse = hasInHouseDriverProgram(effectiveRestaurant);
  const onlyInHouseBicycles = hasOnlyInHouseBicycleDrivers(effectiveRestaurant, onlineDrivers);
  const routeToPlatformDrivers = shouldDispatchToPlatformDrivers(effectiveRestaurant, deliveryDistanceKm, onlineDrivers);
  const targetOrderStatus: 'preparing' | 'ready_for_collection' =
    order.status === 'preparing' ? 'preparing' : 'ready_for_collection';

  if (onlineDrivers.length === 0) {
    return {
      eligibleCandidates: [],
      effectiveRestaurant,
      targetOrderStatus,
      routeToPlatformDrivers,
      hasInHouse,
      onlyInHouseBicycles,
      isShortDelivery,
      isEmergencyCarsOnly,
      onlineDriversCount: 0
    };
  }

  const declinedSet = new Set(declinedDriverIds);
  const inHouseRoster = Array.isArray(effectiveRestaurant?.inHouseDrivers) ? effectiveRestaurant.inHouseDrivers : [];
  const restId = effectiveRestaurant?.id || order.restaurantId || '';

  const isDocOtherRestaurantInHouse = (d: any): boolean => {
    const dId = String(d.driverId || d.id || '');
    if (d.inHouseRestaurantId && restId && d.inHouseRestaurantId !== restId) {
      return true;
    }
    if (dId.startsWith('inhouse_') && restId && !dId.startsWith(`inhouse_${restId}_`)) {
      return true;
    }
    return false;
  };

  const isDocMarkedInHouse = (d: any): boolean => {
    const dId = String(d.driverId || d.id || '');
    return Boolean(d.isInHouseDriver || d.inHouseRestaurantId || dId.startsWith('inhouse_'));
  };

  const resolveTimestampsMs = (d: any): number => {
    const locationUpdatedAt = d.locationUpdatedAt;
    const locationUpdatedAtMs = typeof locationUpdatedAt?.toMillis === 'function'
      ? locationUpdatedAt.toMillis()
      : typeof locationUpdatedAt === 'number'
        ? locationUpdatedAt
        : Date.parse(locationUpdatedAt || '');
    const lastUpdatedMs = typeof d.lastUpdated?.toMillis === 'function'
      ? d.lastUpdated.toMillis()
      : typeof d.lastUpdated === 'number'
        ? d.lastUpdated
        : Date.parse(d.lastUpdated || '');

    return Math.max(
      Number.isFinite(locationUpdatedAtMs) ? locationUpdatedAtMs : 0,
      Number.isFinite(lastUpdatedMs) ? lastUpdatedMs : 0
    );
  };

  const candidatesWithinRange: DriverCandidate[] = [];
  for (const d of onlineDrivers) {
    const dId = String(d.driverId || d.id || '');
    if (!dId || declinedSet.has(dId)) continue;
    if (!isCraveTestOrder && isOwnerAccount236(d.driverEmail)) continue;
    if (isDocOtherRestaurantInHouse(d)) continue;

    const dIsInHouse = isDocMarkedInHouse(d);
    if (routeToPlatformDrivers && dIsInHouse) continue;
    if (!isValidCoordinates(d.lat, d.lng)) continue;

    resolveTimestampsMs(d);
    if (d.trackingActive === false) continue;

    const dist = getHaversineDistance(restaurantLoc, { lat: d.lat, lng: d.lng });
    if (dist <= 5) {
      candidatesWithinRange.push({
        driverId: dId,
        driverName: d.driverName || 'Courier',
        driverEmail: typeof d.driverEmail === 'string' ? d.driverEmail.toLowerCase() : undefined,
        driverPhone: typeof d.driverPhone === 'string' ? d.driverPhone : undefined,
        hqId: typeof d.hqId === 'string' ? d.hqId : undefined,
        hqName: typeof d.hqName === 'string' ? d.hqName : undefined,
        hqEmail: typeof d.hqEmail === 'string' ? d.hqEmail : undefined,
        vehicleType: normalizeVehicleType(d.vehicleType),
        lat: d.lat,
        lng: d.lng,
        distance: dist,
        durationSeconds: (dist / 30) * 3600,
        inHouseDriverId: typeof d.inHouseDriverId === 'string' ? d.inHouseDriverId : undefined,
        isInHouse: dIsInHouse,
      });
    }
  }

  const activeOrdersSnapshot = await getDocs(
    query(collection(db, 'orders'), where('status', 'in', ['preparing', 'ready_for_collection', 'out_for_delivery']))
  );
  const activeOrders = activeOrdersSnapshot.docs
    .map(docSnap => ({
      id: docSnap.id,
      ...docSnap.data()
    } as Order))
    .filter(o =>
      !o.isCollection &&
      o.orderType !== 'collection' &&
      !(o.handoffType === 'mechanical_breakdown' && o.handoffStatus === 'searching')
    );

  let incomingRunOrderCount = 1;
  let isFourOrderBatch = false;
  if (order.batchId || order.stackRunId) {
    try {
      const groupField = order.batchId ? 'batchId' : 'stackRunId';
      const groupValue = order.batchId || order.stackRunId;
      const batchSnapshot = await getDocs(
        query(collection(db, 'orders'), where(groupField, '==', groupValue))
      );
      const batchOrdersCount = batchSnapshot.docs.filter(docSnap => {
        const data = docSnap.data();
        return data.status !== 'cancelled' && data.status !== 'delivered';
      }).length;
      if (batchOrdersCount > 1) {
        incomingRunOrderCount = batchOrdersCount;
      }
      if (batchOrdersCount >= 4) {
        isFourOrderBatch = true;
      }
    } catch (err) {
      console.error('Error checking batch/stack size:', err);
    }
  }

  const isOrderAlreadyBatched = Boolean(order.batchId || order.stackRunId || (order as any).is_batched === true || incomingRunOrderCount > 1);
  const newOrderBearing = getBearing(restaurantLoc, order.location);
  const driverProfiles: Record<string, any> = {};

  const hydrateCandidateProfilesAndDistances = async (pool: DriverCandidate[], fetchOsm: boolean) => {
    if (fetchOsm) {
      for (const c of pool) {
        if (!isValidCoordinates(c.lat, c.lng)) continue;
        try {
          const response = await fetch(
            `https://router.project-osrm.org/route/v1/driving/${c.lng},${c.lat};${restaurantLoc.lng},${restaurantLoc.lat}?overview=false`
          );
          if (response.ok) {
            const data = await response.json();
            if (data.code === 'Ok' && data.routes && data.routes.length > 0) {
              c.distance = data.routes[0].distance / 1000;
              if (typeof data.routes[0].duration === 'number' && Number.isFinite(data.routes[0].duration)) {
                c.durationSeconds = data.routes[0].duration;
              }
            }
          }
        } catch (err) {
          console.warn(`Failed to fetch OSM distance for driver ${c.driverId}:`, err);
        }
        if (c.durationSeconds === undefined) {
          c.durationSeconds = (c.distance / 30) * 3600;
        }
      }
    } else {
      for (const c of pool) {
        if (c.durationSeconds === undefined) {
          c.durationSeconds = (c.distance / 30) * 3600;
        }
      }
    }

    pool.sort((a, b) => a.distance - b.distance);

    for (const c of pool) {
      if (!c.driverId.startsWith('inhouse_') && !driverProfiles[c.driverId]) {
        try {
          const uDoc = await getDoc(doc(db, 'users', c.driverId));
          if (uDoc.exists()) {
            driverProfiles[c.driverId] = uDoc.data();
          }
        } catch (err) {
          console.error(`Error fetching driver profile for ${c.driverId}:`, err);
        }
      }

      const prof = driverProfiles[c.driverId] || {};
      const resolvedEmail = (c.driverEmail || prof.email || '').toLowerCase();
      if (resolvedEmail && !c.driverEmail) {
        c.driverEmail = resolvedEmail;
      }

      const matchedInHouse = inHouseRoster.find(ih =>
        ih.id === c.driverId ||
        (c.inHouseDriverId && ih.id === c.inHouseDriverId) ||
        (resolvedEmail && ih.email?.toLowerCase() === resolvedEmail)
      );

      if (matchedInHouse || prof.role === 'in_house_driver') {
        c.isInHouse = true;
      }

      if (prof.firstName && (!c.driverName || c.driverName === 'Courier' || c.driverName === 'Platform Driver')) {
        c.driverName = `${prof.firstName} ${prof.lastName || ''}`.trim();
      }
      if (!c.driverPhone && (prof.phone || matchedInHouse?.phone)) {
        c.driverPhone = prof.phone || matchedInHouse?.phone;
      }
      if (!c.hqId && prof.driverHqId) {
        c.hqId = prof.driverHqId;
      }
      if (!c.hqName && prof.driverHqName) {
        c.hqName = prof.driverHqName;
      }
      if (!c.hqEmail && prof.driverHqEmail) {
        c.hqEmail = prof.driverHqEmail;
      }

      if (matchedInHouse?.vehicleType) {
        c.vehicleType = normalizeVehicleType(matchedInHouse.vehicleType);
      } else if (prof.vehicleType) {
        c.vehicleType = normalizeVehicleType(prof.vehicleType);
      }
    }
  };

  const filterEligibleFromPool = async (pool: DriverCandidate[]): Promise<DriverCandidate[]> => {
    const results: DriverCandidate[] = [];
    const nowMs = Date.now();

    for (const d of pool) {
      if (declinedSet.has(d.driverId)) continue;
      if (!isCraveTestOrder && isOwnerAccount236(d.driverEmail || driverProfiles[d.driverId]?.email)) continue;
      if (routeToPlatformDrivers && d.isInHouse) continue;

      const dProfile = driverProfiles[d.driverId] || {};
      if (dProfile.isDriverHq || dProfile.driverHqSuspended) continue;

      if (isEmergencyCarsOnly) {
        if (d.vehicleType !== 'car') continue;
      } else if (!isShortDelivery && d.vehicleType === 'bicycle') {
        continue;
      }

      const activeDeliveries = activeOrders.filter(o =>
        o.id !== order.id &&
        (o.driverId === d.driverId || (d.driverEmail && o.driverEmail?.toLowerCase() === d.driverEmail))
      );
      const activeDeliveriesCount = activeDeliveries.length;
      d.isBusyDelivering = activeDeliveriesCount > 0;
      const isCar = d.vehicleType === 'car';
      const maxForVehicle = getMaxOrdersForVehicle(d.vehicleType);

      if (activeDeliveriesCount > 0) {
        if (activeDeliveriesCount + incomingRunOrderCount > maxForVehicle) continue;
        if (d.distance > 1) continue;

        // Cold-food protection: if driver already picked up food (out_for_delivery), only stack if new order is ready or <= 5m away
        const driverHasPickedUpFood = activeDeliveries.some(o => o.status === 'out_for_delivery');
        if (driverHasPickedUpFood && order.status === 'preparing' && order.estimatedReadyAt) {
          const readyMs = Date.parse(order.estimatedReadyAt);
          if (Number.isFinite(readyMs) && readyMs - nowMs > STACK_MAX_READY_GAP_MS) {
            continue;
          }
        }

        // Fast 85° backtracking pre-filter before calling OSRM (45°-85° checked by OSRM fast-road bypass)
        let headingSameDirection = true;
        for (const actOrder of activeDeliveries) {
          if (!actOrder.location || !isValidCoordinates(actOrder.location.lat, actOrder.location.lng)) {
            headingSameDirection = false;
            break;
          }
          const actOrigin = getOrderOriginLoc(actOrder, restaurantLoc) || restaurantLoc;
          const activeOrderBearing = getBearing(actOrigin, actOrder.location);
          const diff = getBearingDifference(newOrderBearing, activeOrderBearing);
          if (diff > STACK_MAX_BYPASS_CONE_DEG) {
            headingSameDirection = false;
            break;
          }
        }
        if (!headingSameDirection) continue;

        // Real OSRM road zig-zag detour (<= 2.5 km & <= 7 min, or <= 5 min for 45°-85° bypass) + OSRM stop ordering
        const osrmFit = await evaluateMultiRestaurantStackOsrmFit(
          { lat: d.lat, lng: d.lng },
          activeDeliveries,
          [order],
          restaurantLoc
        );
        if (!osrmFit.valid) continue;

        results.push(d);
      } else if (isCar) {
        if (incomingRunOrderCount > maxForVehicle) continue;
        const op1 = !!dProfile.prefOption1;
        const op2 = !!dProfile.prefOption2;
        const op3 = !!dProfile.prefOption3;
        const restaurantPrice = order.items.reduce((sum, item) => sum + (item.price * item.quantity), 0);

        if (op1) {
          results.push(d);
        } else if (op2) {
          if (restaurantPrice >= 150 || isOrderAlreadyBatched) {
            results.push(d);
          }
        } else if (op3) {
          // Option 3 car drivers receive batch / pre-paired multi-restaurant runs
          if (isOrderAlreadyBatched) {
            results.push(d);
          }
        } else {
          results.push(d);
        }
      } else {
        results.push(d);
      }
    }

    return results;
  };

  await hydrateCandidateProfilesAndDistances(candidatesWithinRange, true);
  let eligibleCandidates = await filterEligibleFromPool(candidatesWithinRange);

  // If the only eligible nearby driver(s) are already delivering an order, look up to ~8 km (~10 min drive)
  // for an available idle driver who can reach the pickup spot within 10 minutes and skip the busy driver.
  const hasNearbyIdleWithin10MinAlready = eligibleCandidates.some(
    c => !c.isBusyDelivering && (c.durationSeconds ?? ((c.distance / 30) * 3600)) <= 600
  );
  if (
    eligibleCandidates.length > 0 &&
    eligibleCandidates.every(c => c.isBusyDelivering) &&
    !hasNearbyIdleWithin10MinAlready
  ) {
    const seenNearbyIds = new Set(candidatesWithinRange.map(c => c.driverId));
    const midRangeIdlePool: DriverCandidate[] = [];
    for (const d of onlineDrivers) {
      const dId = String(d.driverId || d.id || '');
      if (!dId || seenNearbyIds.has(dId) || declinedSet.has(dId)) continue;
      if (!isCraveTestOrder && isOwnerAccount236(d.driverEmail)) continue;
      if (isDocOtherRestaurantInHouse(d)) continue;
      const dIsInHouse = isDocMarkedInHouse(d);
      if (routeToPlatformDrivers && dIsInHouse) continue;
      if (!isValidCoordinates(d.lat, d.lng)) continue;
      resolveTimestampsMs(d);
      if (d.trackingActive === false) continue;

      const dist = getHaversineDistance(restaurantLoc, { lat: d.lat, lng: d.lng });
      if (dist > 5 && dist <= 8) {
        midRangeIdlePool.push({
          driverId: dId,
          driverName: d.driverName || 'Courier',
          driverEmail: typeof d.driverEmail === 'string' ? d.driverEmail.toLowerCase() : undefined,
          driverPhone: typeof d.driverPhone === 'string' ? d.driverPhone : undefined,
          hqId: typeof d.hqId === 'string' ? d.hqId : undefined,
          hqName: typeof d.hqName === 'string' ? d.hqName : undefined,
          hqEmail: typeof d.hqEmail === 'string' ? d.hqEmail : undefined,
          vehicleType: normalizeVehicleType(d.vehicleType),
          lat: d.lat,
          lng: d.lng,
          distance: dist,
          durationSeconds: (dist / 30) * 3600,
          inHouseDriverId: typeof d.inHouseDriverId === 'string' ? d.inHouseDriverId : undefined,
          isInHouse: dIsInHouse,
        });
      }
    }
    if (midRangeIdlePool.length > 0) {
      await hydrateCandidateProfilesAndDistances(midRangeIdlePool, true);
      const midEligible = (await filterEligibleFromPool(midRangeIdlePool)).filter(
        c => !c.isBusyDelivering && (c.durationSeconds ?? ((c.distance / 30) * 3600)) <= 600
      );
      if (midEligible.length > 0) {
        eligibleCandidates = [...eligibleCandidates, ...midEligible];
      }
    }
  }

  if (routeToPlatformDrivers && eligibleCandidates.length === 0) {
    const seenIds = new Set(candidatesWithinRange.map(c => c.driverId));
    const extendedPlatformPool: DriverCandidate[] = [];

    for (const d of onlineDrivers) {
      const dId = String(d.driverId || d.id || '');
      if (!dId || seenIds.has(dId) || declinedSet.has(dId)) continue;
      if (isDocOtherRestaurantInHouse(d) || isDocMarkedInHouse(d)) continue;

      resolveTimestampsMs(d);

      let prof = driverProfiles[dId];
      if (!prof && !dId.startsWith('inhouse_')) {
        try {
          const uDoc = await getDoc(doc(db, 'users', dId));
          if (uDoc.exists()) {
            prof = uDoc.data();
            driverProfiles[dId] = prof;
          }
        } catch {}
      }

      if (prof?.role && prof.role !== 'driver') continue;
      if (!isCraveTestOrder && isOwnerAccount236(d.driverEmail || prof?.email)) continue;

      const lat = isValidCoordinates(d.lat, d.lng)
        ? Number(d.lat)
        : isValidCoordinates(prof?.location?.lat, prof?.location?.lng)
          ? Number(prof.location.lat)
          : 0;
      const lng = isValidCoordinates(d.lat, d.lng)
        ? Number(d.lng)
        : isValidCoordinates(prof?.location?.lat, prof?.location?.lng)
          ? Number(prof.location.lng)
          : 0;
      const hasAnyCoords = isValidCoordinates(lat, lng);
      const dist = hasAnyCoords ? getHaversineDistance(restaurantLoc, { lat, lng }) : 25;
      if (hasAnyCoords && dist > 25) continue;

      extendedPlatformPool.push({
        driverId: dId,
        driverName: d.driverName || (prof?.firstName ? `${prof.firstName} ${prof.lastName || ''}`.trim() : 'Platform Driver'),
        driverEmail: typeof (d.driverEmail || prof?.email) === 'string' ? String(d.driverEmail || prof?.email).toLowerCase() : undefined,
        driverPhone: typeof (d.driverPhone || prof?.phone) === 'string' ? String(d.driverPhone || prof?.phone) : undefined,
        hqId: typeof (prof?.driverHqId || d.hqId) === 'string' ? String(prof?.driverHqId || d.hqId) : undefined,
        hqName: typeof (prof?.driverHqName || d.hqName) === 'string' ? String(prof?.driverHqName || d.hqName) : undefined,
        hqEmail: typeof (prof?.driverHqEmail || d.hqEmail) === 'string' ? String(prof?.driverHqEmail || d.hqEmail) : undefined,
        vehicleType: normalizeVehicleType(prof?.vehicleType || d.vehicleType),
        lat,
        lng,
        distance: dist,
        durationSeconds: (dist / 30) * 3600,
        isInHouse: false,
      });
    }

    if (extendedPlatformPool.length > 0) {
      await hydrateCandidateProfilesAndDistances(extendedPlatformPool, false);
      eligibleCandidates = await filterEligibleFromPool(extendedPlatformPool);
    }
  }

  const hasIdleDriverWithinTenMinutes = eligibleCandidates.some(
    c => !c.isBusyDelivering && (c.durationSeconds ?? ((c.distance / 30) * 3600)) <= 600
  );

  // Equal driver treatment (HQ & normal portal): prioritize distance from pickup,
  // skipping drivers currently on an active delivery when an idle driver is within 10 minutes of pickup.
  eligibleCandidates.sort((a, b) => {
    if (hasIdleDriverWithinTenMinutes) {
      const aIdleNearby = !a.isBusyDelivering && (a.durationSeconds ?? ((a.distance / 30) * 3600)) <= 600;
      const bIdleNearby = !b.isBusyDelivering && (b.durationSeconds ?? ((b.distance / 30) * 3600)) <= 600;
      if (aIdleNearby && !bIdleNearby) return -1;
      if (!aIdleNearby && bIdleNearby) return 1;
      if (!a.isBusyDelivering && b.isBusyDelivering) return -1;
      if (a.isBusyDelivering && !b.isBusyDelivering) return 1;
    }

    if (isFourOrderBatch) {
      const aIsCar = a.vehicleType === 'car';
      const bIsCar = b.vehicleType === 'car';
      if (aIsCar && !bIsCar) return -1;
      if (!aIsCar && bIsCar) return 1;
    }

    return a.distance - b.distance;
  });

  return {
    eligibleCandidates,
    effectiveRestaurant,
    targetOrderStatus,
    routeToPlatformDrivers,
    hasInHouse,
    onlyInHouseBicycles,
    isShortDelivery,
    isEmergencyCarsOnly,
    onlineDriversCount: onlineDrivers.length
  };
}

async function updateOrderAndStackSiblings(
  db: any,
  targetOrder: Pick<Order, 'id' | 'stackRunId'>,
  payload: Record<string, any>
): Promise<void> {
  await updateDoc(doc(db, 'orders', targetOrder.id), payload);
  if (!targetOrder.stackRunId) return;
  try {
    const siblingSnap = await getDocs(
      query(collection(db, 'orders'), where('stackRunId', '==', targetOrder.stackRunId))
    );
    for (const sDoc of siblingSnap.docs) {
      if (sDoc.id === targetOrder.id) continue;
      const sd = sDoc.data() || {};
      if (!sd.driverId && sd.status !== 'cancelled' && sd.status !== 'delivered') {
        await updateDoc(doc(db, 'orders', sDoc.id), payload);
      }
    }
  } catch (err) {
    console.warn('[Stack Sync] Failed to sync sibling stack order fields:', err);
  }
}

async function tryPrePairCrossRestaurantOrders(
  db: any,
  anchorOrder: Order,
  anchorRestaurant: Restaurant | null
): Promise<Order> {
  try {
    if (
      !anchorOrder?.id ||
      anchorOrder.driverId ||
      anchorOrder.batchId ||
      anchorOrder.stackRunId ||
      anchorOrder.isCollection ||
      anchorOrder.orderType === 'collection' ||
      (anchorOrder.status !== 'preparing' && anchorOrder.status !== 'ready_for_collection') ||
      anchorRestaurant?.isBatchingDisabled
    ) {
      return anchorOrder;
    }

    const anchorRestLoc = getOrderOriginLoc(anchorOrder, anchorRestaurant && isValidCoordinates(anchorRestaurant.lat, anchorRestaurant.lng)
      ? { lat: Number(anchorRestaurant.lat), lng: Number(anchorRestaurant.lng) }
      : undefined);
    if (!anchorRestLoc || !anchorOrder.location || !isValidCoordinates(anchorOrder.location.lat, anchorOrder.location.lng)) {
      return anchorOrder;
    }

    const nowMs = Date.now();
    const anchorReadyMs = getEffectiveReadyTimestampMs(anchorOrder, nowMs);
    if (anchorReadyMs === null) return anchorOrder;

    const anchorDistKm = getEffectiveDeliveryDistanceKm(anchorOrder, anchorRestLoc);
    const activeSnap = await getDocs(
      query(collection(db, 'orders'), where('status', 'in', ['preparing', 'ready_for_collection']))
    );
    const candidates = activeSnap.docs
      .map((d) => ({ id: d.id, ...d.data() } as Order))
      .filter((o) => {
        if (!o?.id || o.id === anchorOrder.id) return false;
        if (o.restaurantId === anchorOrder.restaurantId) return false;
        if (o.isCollection || o.orderType === 'collection') return false;
        if (o.driverId || o.batchId || o.stackRunId) return false;
        if (['offered', 'accepted', 'awaiting_prep_time'].includes(o.assignmentStatus || '')) return false;
        if (!o.location || !isValidCoordinates(o.location.lat, o.location.lng)) return false;

        const cRestLoc = getOrderOriginLoc(o);
        if (!cRestLoc) return false;
        if (getHaversineDistance(anchorRestLoc, cRestLoc) > STACK_MAX_STORE_GAP_KM) return false;

        const candReadyMs = getEffectiveReadyTimestampMs(o, nowMs);
        if (candReadyMs === null || Math.abs(candReadyMs - anchorReadyMs) > STACK_MAX_READY_GAP_MS) {
          return false;
        }

        const anchorBearing = getBearing(anchorRestLoc, anchorOrder.location);
        const candBearing = getBearing(cRestLoc, o.location);
        if (getBearingDifference(anchorBearing, candBearing) > STACK_MAX_BYPASS_CONE_DEG) {
          return false;
        }
        return true;
      });

    if (candidates.length === 0) return anchorOrder;

    const matchedPartners: Array<{ order: Order; detourKm: number; detourMinutes: number; spreadDeg: number }> = [];
    for (const cand of candidates) {
      if (matchedPartners.length >= 2) break; // Up to 3 orders total per pre-paired cross-store stack
      const cRestDoc = await getDoc(doc(db, 'restaurants', cand.restaurantId)).catch(() => null);
      const cRest = cRestDoc?.exists() ? ({ id: cRestDoc.id, ...cRestDoc.data() } as Restaurant) : null;
      if (cRest?.isBatchingDisabled) continue;
      if (hasInHouseDriverProgram(cRest) && !shouldDispatchToPlatformDrivers(cRest, Math.max(anchorDistKm, getEffectiveDeliveryDistanceKm(cand, anchorRestLoc)), [])) {
        continue;
      }

      const fit = await evaluateMultiRestaurantStackOsrmFit(
        anchorRestLoc,
        [anchorOrder, ...matchedPartners.map((m) => m.order)],
        [cand],
        getOrderOriginLoc(cand, anchorRestLoc) || anchorRestLoc
      );
      if (fit.valid) {
        matchedPartners.push({ order: cand, detourKm: fit.detourKm, detourMinutes: fit.detourMinutes, spreadDeg: fit.maxBearingSpreadDeg });
      }
    }

    if (matchedPartners.length === 0) return anchorOrder;

    const stackRunId = `stack_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const lastFit = matchedPartners[matchedPartners.length - 1];
    const sharedStackFields = {
      stackRunId,
      is_batched: true,
      stackedFromMultiRestaurant: true,
      stackDetourKm: lastFit.detourKm,
      stackDetourMinutes: lastFit.detourMinutes,
      stackBearingSpreadDeg: lastFit.spreadDeg,
    };

    await updateDoc(doc(db, 'orders', anchorOrder.id), {
      ...sharedStackFields,
      isFirstInBatch: true,
      batchAddedOrder: false,
    });
    for (const p of matchedPartners) {
      await updateDoc(doc(db, 'orders', p.order.id), {
        ...sharedStackFields,
        isFirstInBatch: false,
        batchAddedOrder: true,
      });
    }

    return {
      ...anchorOrder,
      ...sharedStackFields,
      isFirstInBatch: true,
      batchAddedOrder: false,
    };
  } catch (err) {
    console.warn('[Cross-Store Pre-Pairing] Non-fatal error:', err);
    return anchorOrder;
  }
}

/**
 * Scans for nearby online drivers and starts the queue request state machine.
 */
export async function findAndQueueDrivers(
  db: any,
  order: Order,
  restaurant: Restaurant | null
): Promise<{ success: boolean; queue: string[]; message: string }> {
  try {
    const effectiveOrder = await tryPrePairCrossRestaurantOrders(db, order, restaurant);
    const scan = await resolveEligibleDriverQueue(db, effectiveOrder, restaurant, []);
    if ('invalidMessage' in scan) {
      return { success: false, queue: [], message: scan.invalidMessage };
    }

    const {
      eligibleCandidates,
      targetOrderStatus,
      routeToPlatformDrivers,
      effectiveRestaurant,
      hasInHouse,
      onlyInHouseBicycles,
      isShortDelivery,
      isEmergencyCarsOnly,
      onlineDriversCount
    } = scan;

    if (onlineDriversCount === 0) {
      await updateOrderAndStackSiblings(db, effectiveOrder, {
        status: targetOrderStatus,
        assignmentCandidateId: null,
        assignmentCandidateEmail: null,
        assignmentCandidateName: null,
        assignmentCandidatePhone: null,
        assignmentCandidateVehicleType: null,
        assignmentCandidateHqId: null,
        assignmentCandidateHqName: null,
        assignmentCandidateHqEmail: null,
        assignmentCandidateDistanceKm: null,
        assignmentOfferDurationSeconds: null,
        assignmentHqReminderSent: false,
        assignmentHqReminderSentAt: null,
        assignmentHqReminderTargetDriverId: null,
        assignmentHqReminderTargetDriverName: null,
        assignmentHqReminderCheckedNoPeer: false,
        assignmentAcceptedByHq: false,
        assignmentStatus: 'no_drivers_available',
        candidateDriversQueue: [],
        candidateDriversIndex: 0,
        declinedDriverIds: [],
        assignmentRetryCount: 0,
        ...(routeToPlatformDrivers ? { dispatchedToPlatformDriver: true, driverType: 'platform_fleet' } : {})
      });
      return {
        success: true,
        queue: [],
        message: routeToPlatformDrivers
          ? (!isShortDelivery
              ? 'No online platform drivers available for >3km delivery'
              : 'No online platform drivers found in system')
          : 'No online drivers found in system'
      };
    }

    if (eligibleCandidates.length === 0) {
      await updateOrderAndStackSiblings(db, effectiveOrder, {
        status: targetOrderStatus,
        assignmentCandidateId: null,
        assignmentCandidateEmail: null,
        assignmentCandidateName: null,
        assignmentCandidatePhone: null,
        assignmentCandidateVehicleType: null,
        assignmentCandidateHqId: null,
        assignmentCandidateHqName: null,
        assignmentCandidateHqEmail: null,
        assignmentCandidateDistanceKm: null,
        assignmentOfferDurationSeconds: null,
        assignmentHqReminderSent: false,
        assignmentHqReminderSentAt: null,
        assignmentHqReminderTargetDriverId: null,
        assignmentHqReminderTargetDriverName: null,
        assignmentHqReminderCheckedNoPeer: false,
        assignmentAcceptedByHq: false,
        assignmentStatus: 'no_drivers_available',
        candidateDriversQueue: [],
        candidateDriversIndex: 0,
        declinedDriverIds: [],
        assignmentRetryCount: 0,
        ...(routeToPlatformDrivers ? { dispatchedToPlatformDriver: true, driverType: 'platform_fleet' } : {})
      });
      return {
        success: true,
        queue: [],
        message: isEmergencyCarsOnly
          ? getEmergencyCopy(effectiveRestaurant).carsNoDriverMessage
          : !hasInHouse
            ? (!isShortDelivery
                ? 'No motorized platform drivers (scooters, motorcycles, or cars) available for >3km delivery'
                : 'No online platform drivers currently available nearby')
            : (!isShortDelivery && onlyInHouseBicycles)
              ? 'No online platform drivers (scooters, motorcycles, or cars) available for >3km delivery'
              : !isShortDelivery
                ? 'No scooters, motorcycles, or cars available within 5km for >3km delivery'
                : 'Drivers are busy and heading in other directions'
      };
    }

    // 5. Establish queue and offer to the highest-priority candidate first
    const queue = eligibleCandidates.map(c => c.driverId);
    const primaryCandidate = eligibleCandidates[0];
    const offerDurationSeconds = primaryCandidate.hqId ? 120 : 60;

    await updateOrderAndStackSiblings(db, effectiveOrder, {
      status: targetOrderStatus,
      assignmentCandidateId: primaryCandidate.driverId,
      assignmentCandidateEmail: primaryCandidate.driverEmail || null,
      assignmentCandidateName: primaryCandidate.driverName || null,
      assignmentCandidatePhone: primaryCandidate.driverPhone || null,
      assignmentCandidateVehicleType: primaryCandidate.vehicleType || null,
      assignmentCandidateHqId: primaryCandidate.hqId || null,
      assignmentCandidateHqName: primaryCandidate.hqName || null,
      assignmentCandidateHqEmail: primaryCandidate.hqEmail || null,
      assignmentCandidateDistanceKm: Number(primaryCandidate.distance.toFixed(2)),
      assignmentOfferDurationSeconds: offerDurationSeconds,
      assignmentHqReminderSent: false,
      assignmentHqReminderSentAt: null,
      assignmentHqReminderTargetDriverId: null,
      assignmentHqReminderTargetDriverName: null,
      assignmentHqReminderCheckedNoPeer: false,
      assignmentAcceptedByHq: false,
      assignmentStatus: 'offered',
      assignmentOfferTime: new Date().toISOString(),
      candidateDriversQueue: queue,
      candidateDriversIndex: 0,
      declinedDriverIds: [],
      assignmentRetryCount: 0,
      ...(routeToPlatformDrivers ? { dispatchedToPlatformDriver: true, driverType: 'platform_fleet' } : {})
    });

    // Send high-priority Expo push notification to the candidate driver's lock screen (and HQ if applicable)
    await notifyOfferedDriver(effectiveOrder.id, primaryCandidate.driverId);

    return { 
      success: true, 
      queue, 
      message: `Successfully offered to ${primaryCandidate.driverName} (${primaryCandidate.vehicleType}, ${primaryCandidate.distance.toFixed(2)}km)` 
    };
  } catch (error) {
    console.error('Error in driver assignment flow:', error);
    return { success: false, queue: [], message: 'Failed to compute driver assignments' };
  }
}

/**
 * Escalates the order offer to the next eligible driver in the queue, or retries
 * the sole available driver on 60s timeout until they accept, decline, or another driver becomes available.
 */
export async function moveToNextDriver(
  db: any,
  order: Order,
  options?: { reason?: 'timeout' | 'declined'; driverId?: string }
): Promise<void> {
  if (!order?.id || escalatingOrderIds.has(order.id)) return;
  escalatingOrderIds.add(order.id);

  try {
    const orderSnap = await getDoc(doc(db, 'orders', order.id));
    if (!orderSnap.exists()) return;

    const freshOrder = { id: orderSnap.id, ...orderSnap.data() } as Order;
    if (
      freshOrder.driverId ||
      (freshOrder.status !== 'preparing' && freshOrder.status !== 'ready_for_collection') ||
      freshOrder.assignmentStatus !== 'offered'
    ) {
      return;
    }

    // Abort if another client already transitioned or retried this offer cycle
    if (
      order.assignmentOfferTime &&
      freshOrder.assignmentOfferTime &&
      freshOrder.assignmentOfferTime !== order.assignmentOfferTime
    ) {
      return;
    }

    const reason = options?.reason || 'timeout';
    const currentCandidateId = options?.driverId || freshOrder.assignmentCandidateId || '';
    const declinedSet = new Set<string>(
      Array.isArray(freshOrder.declinedDriverIds) ? freshOrder.declinedDriverIds : []
    );
    if (reason === 'declined' && currentCandidateId) {
      declinedSet.add(currentCandidateId);
    }
    const declinedDriverIds = Array.from(declinedSet);

    const scan = await resolveEligibleDriverQueue(db, freshOrder, null, declinedDriverIds);
    if ('invalidMessage' in scan) return;

    const { eligibleCandidates, routeToPlatformDrivers } = scan;
    const otherCandidates = eligibleCandidates.filter(c => c.driverId !== currentCandidateId);

    if (otherCandidates.length > 0) {
      // If multiple drivers are available, rotate past drivers earlier in the queue so everyone gets a fair turn
      const prevQueue = Array.isArray(freshOrder.candidateDriversQueue) ? freshOrder.candidateDriversQueue : [];
      const prevIdx = freshOrder.candidateDriversIndex ?? 0;
      const laterQueuedIds = new Set(prevQueue.slice(prevIdx + 1));

      const prioritizedOthers = [
        ...otherCandidates.filter(c => laterQueuedIds.has(c.driverId)),
        ...otherCandidates.filter(c => !laterQueuedIds.has(c.driverId)),
      ];

      const currentStillEligible = reason === 'timeout'
        ? eligibleCandidates.find(c => c.driverId === currentCandidateId)
        : undefined;
      const reorderedCandidates = currentStillEligible
        ? [...prioritizedOthers, currentStillEligible]
        : prioritizedOthers;

      const nextCandidate = reorderedCandidates[0];
      await updateOrderAndStackSiblings(db, freshOrder, {
        assignmentCandidateId: nextCandidate.driverId,
        assignmentCandidateEmail: nextCandidate.driverEmail || null,
        assignmentCandidateName: nextCandidate.driverName || null,
        assignmentCandidatePhone: nextCandidate.driverPhone || null,
        assignmentCandidateVehicleType: nextCandidate.vehicleType || null,
        assignmentCandidateHqId: nextCandidate.hqId || null,
        assignmentCandidateHqName: nextCandidate.hqName || null,
        assignmentCandidateHqEmail: nextCandidate.hqEmail || null,
        assignmentCandidateDistanceKm: Number(nextCandidate.distance.toFixed(2)),
        assignmentOfferDurationSeconds: nextCandidate.hqId ? 120 : 60,
        assignmentHqReminderSent: false,
        assignmentHqReminderSentAt: null,
        assignmentHqReminderTargetDriverId: null,
        assignmentHqReminderTargetDriverName: null,
        assignmentHqReminderCheckedNoPeer: false,
        assignmentAcceptedByHq: false,
        assignmentStatus: 'offered',
        assignmentOfferTime: new Date().toISOString(),
        candidateDriversQueue: reorderedCandidates.map(c => c.driverId),
        candidateDriversIndex: 0,
        declinedDriverIds,
        assignmentRetryCount: 0,
        ...(routeToPlatformDrivers ? { dispatchedToPlatformDriver: true, driverType: 'platform_fleet' } : {})
      });

      await notifyOfferedDriver(freshOrder.id, nextCandidate.driverId);
      return;
    }

    // Only one available driver (or no other eligible driver)
    const soleCandidate = reason === 'timeout'
      ? eligibleCandidates.find(c => c.driverId === currentCandidateId)
      : undefined;

    if (soleCandidate) {
      // Retry the sole available driver until they accept, decline, or another driver becomes available
      await updateOrderAndStackSiblings(db, freshOrder, {
        assignmentCandidateId: soleCandidate.driverId,
        assignmentCandidateEmail: soleCandidate.driverEmail || null,
        assignmentCandidateName: soleCandidate.driverName || null,
        assignmentCandidatePhone: soleCandidate.driverPhone || null,
        assignmentCandidateVehicleType: soleCandidate.vehicleType || null,
        assignmentCandidateHqId: soleCandidate.hqId || null,
        assignmentCandidateHqName: soleCandidate.hqName || null,
        assignmentCandidateHqEmail: soleCandidate.hqEmail || null,
        assignmentCandidateDistanceKm: Number(soleCandidate.distance.toFixed(2)),
        assignmentOfferDurationSeconds: soleCandidate.hqId ? 120 : 60,
        assignmentHqReminderSent: false,
        assignmentHqReminderSentAt: null,
        assignmentHqReminderTargetDriverId: null,
        assignmentHqReminderTargetDriverName: null,
        assignmentHqReminderCheckedNoPeer: false,
        assignmentAcceptedByHq: false,
        assignmentStatus: 'offered',
        assignmentOfferTime: new Date().toISOString(),
        candidateDriversQueue: [soleCandidate.driverId],
        candidateDriversIndex: 0,
        declinedDriverIds,
        assignmentRetryCount: (freshOrder.assignmentRetryCount || 0) + 1,
        ...(routeToPlatformDrivers ? { dispatchedToPlatformDriver: true, driverType: 'platform_fleet' } : {})
      });

      await notifyOfferedDriver(freshOrder.id, soleCandidate.driverId);
      return;
    }

    // Driver explicitly declined and no other eligible driver exists, or all drivers went offline
    await updateOrderAndStackSiblings(db, freshOrder, {
      assignmentCandidateId: null,
      assignmentCandidateEmail: null,
      assignmentCandidateName: null,
      assignmentCandidatePhone: null,
      assignmentCandidateVehicleType: null,
      assignmentCandidateHqId: null,
      assignmentCandidateHqName: null,
      assignmentCandidateHqEmail: null,
      assignmentCandidateDistanceKm: null,
      assignmentOfferDurationSeconds: null,
      assignmentHqReminderSent: false,
      assignmentHqReminderSentAt: null,
      assignmentHqReminderTargetDriverId: null,
      assignmentHqReminderTargetDriverName: null,
      assignmentHqReminderCheckedNoPeer: false,
      assignmentAcceptedByHq: false,
      assignmentStatus: 'no_drivers_available',
      candidateDriversQueue: [],
      candidateDriversIndex: 0,
      declinedDriverIds,
      assignmentRetryCount: 0
    });
  } catch (error) {
    console.error('Error shifting driver queue:', error);
  } finally {
    escalatingOrderIds.delete(order.id);
  }
}

export const DRIVER_DISPATCH_BUFFER_SECONDS = 300; // 5 minutes before food is ready
export const SMART_BATCH_MAX_CONE_DEG = 45;
export const SMART_BATCH_MAX_DETOUR_KM = 2.5;
export const SMART_BATCH_MAX_FORWARD_TURN_DEG = 45;
export const SMART_BATCH_MAX_READY_DIFF_MS = 5 * 60 * 1000; // 5 minutes max ready-time spread
export const SMART_BATCH_MAX_ORDERS = 4;

export interface SmartBatchEvaluationResult {
  valid: boolean;
  reason?: string;
  orderedOrders: Order[];
  detourKm: number;
  maxBearingSpreadDeg: number;
  maxForwardTurnDeg: number;
  combinedReadyAtIso: string;
  readyGapMinutes: number;
}

export function getEffectiveReadyTimestampMs(order: Order, nowMs = Date.now()): number | null {
  if (order.status === 'ready_for_collection') {
    return nowMs;
  }
  if (order.estimatedReadyAt) {
    const parsed = Date.parse(order.estimatedReadyAt);
    if (Number.isFinite(parsed)) {
      return parsed;
    }
  }
  return null;
}

export function evaluateSmartBatchGroup(
  ordersGroup: Order[],
  restaurantLoc: { lat: number; lng: number },
  nowMs = Date.now()
): SmartBatchEvaluationResult {
  const emptyResult = (reason: string): SmartBatchEvaluationResult => ({
    valid: false,
    reason,
    orderedOrders: ordersGroup,
    detourKm: 0,
    maxBearingSpreadDeg: 0,
    maxForwardTurnDeg: 0,
    combinedReadyAtIso: new Date(nowMs).toISOString(),
    readyGapMinutes: 0,
  });

  if (ordersGroup.length < 2) {
    return emptyResult('At least 2 orders are required to form a batch.');
  }
  if (ordersGroup.length > SMART_BATCH_MAX_ORDERS) {
    return emptyResult(`A batch cannot exceed ${SMART_BATCH_MAX_ORDERS} orders.`);
  }
  if (!isValidCoordinates(restaurantLoc.lat, restaurantLoc.lng)) {
    return emptyResult('Restaurant coordinates are missing.');
  }

  for (const o of ordersGroup) {
    if (o.isCollection || o.orderType === 'collection') {
      return emptyResult('Collection orders cannot be batched for delivery.');
    }
    if (!o.location || !isValidCoordinates(o.location.lat, o.location.lng)) {
      return emptyResult(`Order #${o.id.slice(-6).toUpperCase()} has missing drop-off coordinates.`);
    }
  }

  // Verify ready-time synchronization (within 5 minutes)
  const readyTimesMs: number[] = [];
  for (const o of ordersGroup) {
    const readyMs = getEffectiveReadyTimestampMs(o, nowMs);
    if (readyMs === null) {
      return emptyResult(`Order #${o.id.slice(-6).toUpperCase()} does not have an estimated ready time yet.`);
    }
    readyTimesMs.push(readyMs);
  }
  const minReadyMs = Math.min(...readyTimesMs);
  const maxReadyMs = Math.max(...readyTimesMs);
  const readyGapMs = maxReadyMs - minReadyMs;
  const readyGapMinutes = Math.round((readyGapMs / 60000) * 10) / 10;
  if (readyGapMs > SMART_BATCH_MAX_READY_DIFF_MS) {
    return {
      ...emptyResult(`Ready times differ by ${readyGapMinutes} min (max 5 min allowed).`),
      readyGapMinutes,
      combinedReadyAtIso: new Date(Math.max(nowMs, maxReadyMs)).toISOString(),
    };
  }

  // Sort stops outbound (closest to restaurant first -> farthest last)
  const withMetrics = ordersGroup.map((o) => {
    const distFromRest = getHaversineDistance(restaurantLoc, o.location);
    const bearingFromRest = getBearing(restaurantLoc, o.location);
    return { order: o, distFromRest, bearingFromRest };
  });
  withMetrics.sort((a, b) => a.distFromRest - b.distFromRest);
  const orderedOrders = withMetrics.map((m) => m.order);

  // 1. Check total direction cone spread (<= 45 degrees across ALL pairs)
  let maxBearingSpreadDeg = 0;
  for (let i = 0; i < withMetrics.length; i++) {
    for (let j = i + 1; j < withMetrics.length; j++) {
      const diff = getBearingDifference(withMetrics[i].bearingFromRest, withMetrics[j].bearingFromRest);
      if (diff > maxBearingSpreadDeg) maxBearingSpreadDeg = diff;
    }
  }
  if (maxBearingSpreadDeg > SMART_BATCH_MAX_CONE_DEG) {
    return {
      ...emptyResult(`Route cone spread is ${Math.round(maxBearingSpreadDeg)}° (max ${SMART_BATCH_MAX_CONE_DEG}°).`),
      orderedOrders,
      maxBearingSpreadDeg,
      readyGapMinutes,
      combinedReadyAtIso: new Date(Math.max(nowMs, maxReadyMs)).toISOString(),
    };
  }

  // 2. Check outbound sequential detour (<= 2.5 km) & forward leg turn (<= 60 degrees)
  let sequentialRouteKm = withMetrics[0].distFromRest;
  let maxForwardTurnDeg = 0;

  for (let k = 0; k < withMetrics.length - 1; k++) {
    const curr = withMetrics[k];
    const next = withMetrics[k + 1];
    const legKm = getHaversineDistance(curr.order.location, next.order.location);
    sequentialRouteKm += legKm;

    // Skip noisy GPS bearings when consecutive drops are virtually at the same complex (<80m)
    if (legKm > 0.08 && curr.distFromRest > 0.08) {
      const legBearing = getBearing(curr.order.location, next.order.location);
      const turnDeg = getBearingDifference(curr.bearingFromRest, legBearing);
      if (turnDeg > maxForwardTurnDeg) maxForwardTurnDeg = turnDeg;
    }
  }

  const farthestDirectKm = withMetrics[withMetrics.length - 1].distFromRest;
  const detourKm = Math.max(0, Number((sequentialRouteKm - farthestDirectKm).toFixed(2)));
  const combinedReadyAtIso = new Date(Math.max(nowMs, maxReadyMs)).toISOString();

  if (detourKm > SMART_BATCH_MAX_DETOUR_KM) {
    return {
      valid: false,
      reason: `Extra detour is ${detourKm.toFixed(2)} km (max ${SMART_BATCH_MAX_DETOUR_KM} km).`,
      orderedOrders,
      detourKm,
      maxBearingSpreadDeg,
      maxForwardTurnDeg,
      combinedReadyAtIso,
      readyGapMinutes,
    };
  }

  if (maxForwardTurnDeg > SMART_BATCH_MAX_FORWARD_TURN_DEG) {
    return {
      valid: false,
      reason: `Stop-to-stop turn angle is ${Math.round(maxForwardTurnDeg)}° (max ${SMART_BATCH_MAX_FORWARD_TURN_DEG}° forward).`,
      orderedOrders,
      detourKm,
      maxBearingSpreadDeg,
      maxForwardTurnDeg,
      combinedReadyAtIso,
      readyGapMinutes,
    };
  }

  return {
    valid: true,
    orderedOrders,
    detourKm,
    maxBearingSpreadDeg: Math.round(maxBearingSpreadDeg),
    maxForwardTurnDeg: Math.round(maxForwardTurnDeg),
    combinedReadyAtIso,
    readyGapMinutes,
  };
}

export interface SmartBatchProposal {
  anchorOrder: Order;
  candidateOrders: Order[];
  evaluation: SmartBatchEvaluationResult;
}

export function findSmartBatchCandidatesForOrder(
  anchorOrder: Order,
  allOrders: Order[],
  restaurant: Restaurant | null,
  nowMs = Date.now()
): SmartBatchProposal | null {
  if (
    !anchorOrder?.id ||
    anchorOrder.isCollection ||
    anchorOrder.orderType === 'collection' ||
    anchorOrder.driverId ||
    anchorOrder.batchId
  ) {
    return null;
  }

  const restaurantLoc = anchorOrder.pickupLocation && isValidCoordinates(anchorOrder.pickupLocation.lat, anchorOrder.pickupLocation.lng)
    ? anchorOrder.pickupLocation
    : {
        lat: Number(restaurant?.lat || anchorOrder.location?.lat || 0),
        lng: Number(restaurant?.lng || anchorOrder.location?.lng || 0),
      };

  const dismissedForAnchor = new Set(anchorOrder.smartBatchDismissedIds || []);

  // Candidate un-dispatched delivery orders from same restaurant
  const pool = allOrders.filter((o) => {
    if (!o?.id || o.id === anchorOrder.id) return false;
    if (o.restaurantId !== anchorOrder.restaurantId) return false;
    if (o.isCollection || o.orderType === 'collection') return false;
    if (o.status !== 'preparing' && o.status !== 'ready_for_collection') return false;
    if (o.driverId) return false;
    if (['offered', 'accepted', 'awaiting_prep_time'].includes(o.assignmentStatus || '')) return false;
    if (dismissedForAnchor.has(o.id) || (o.smartBatchDismissedIds || []).includes(anchorOrder.id)) return false;
    if (o.batchId) {
      // Only allow joining an existing 2-order batch that has NOT been dispatched yet
      const batchMembers = allOrders.filter((m) => m.batchId === o.batchId && m.status !== 'cancelled' && m.status !== 'delivered');
      if (batchMembers.length >= SMART_BATCH_MAX_ORDERS) return false;
      if (batchMembers.some((m) => m.driverId || m.assignmentStatus === 'offered' || m.assignmentStatus === 'accepted')) return false;
    }
    return true;
  });

  if (pool.length === 0) return null;

  // Score single-pair matches first so we greedily pick cleanest aligned orders
  const scoredSingles = pool
    .map((cand) => {
      const check = evaluateSmartBatchGroup([anchorOrder, cand], restaurantLoc, nowMs);
      return { cand, check };
    })
    .filter((item) => item.check.valid)
    .sort((a, b) => {
      if (a.check.detourKm !== b.check.detourKm) return a.check.detourKm - b.check.detourKm;
      if (a.check.maxBearingSpreadDeg !== b.check.maxBearingSpreadDeg) {
        return a.check.maxBearingSpreadDeg - b.check.maxBearingSpreadDeg;
      }
      return a.check.readyGapMinutes - b.check.readyGapMinutes;
    });

  if (scoredSingles.length === 0) return null;

  let chosenGroup: Order[] = [anchorOrder];
  const firstWinner = scoredSingles[0].cand;
  if (firstWinner.batchId) {
    const mates = allOrders.filter(
      (m) => m.batchId === firstWinner.batchId && m.status !== 'cancelled' && m.status !== 'delivered'
    );
    chosenGroup = [anchorOrder, ...mates];
  } else {
    chosenGroup = [anchorOrder, firstWinner];
    // Try adding a 3rd compatible unbatched order
    for (const item of scoredSingles.slice(1)) {
      if (chosenGroup.length >= SMART_BATCH_MAX_ORDERS) break;
      if (item.cand.batchId) continue;
      const threeCheck = evaluateSmartBatchGroup([...chosenGroup, item.cand], restaurantLoc, nowMs);
      if (threeCheck.valid) {
        chosenGroup.push(item.cand);
      }
    }
  }

  const finalEval = evaluateSmartBatchGroup(chosenGroup, restaurantLoc, nowMs);
  if (!finalEval.valid) return null;

  return {
    anchorOrder,
    candidateOrders: chosenGroup.filter((o) => o.id !== anchorOrder.id),
    evaluation: finalEval,
  };
}

export async function evaluateEtaScheduledDispatch(
  db: any,
  order: Order,
  restaurant: Restaurant | null,
  options?: { forceImmediate?: boolean }
): Promise<{ dispatchedImmediately: boolean; scheduledDispatchAt?: string; bestDriverEtaSeconds?: number | null }> {
  if (!order?.id || order.isCollection || order.orderType === 'collection') {
    return { dispatchedImmediately: false, bestDriverEtaSeconds: null };
  }
  if (order.driverId || order.assignmentStatus === 'offered' || order.assignmentStatus === 'accepted') {
    return { dispatchedImmediately: false, bestDriverEtaSeconds: order.lastEstimatedDriverEtaSeconds ?? null };
  }

  const forceNow = Boolean(options?.forceImmediate) || order.status === 'ready_for_collection' || !order.estimatedReadyAt;
  if (forceNow) {
    await findAndQueueDrivers(db, order, restaurant);
    return { dispatchedImmediately: true, bestDriverEtaSeconds: null };
  }

  const readyMs = Date.parse(order.estimatedReadyAt!);
  if (!Number.isFinite(readyMs)) {
    await findAndQueueDrivers(db, order, restaurant);
    return { dispatchedImmediately: true, bestDriverEtaSeconds: null };
  }

  const scan = await resolveEligibleDriverQueue(db, order, restaurant, order.declinedDriverIds || []);
  if ('invalidMessage' in scan) {
    return { dispatchedImmediately: false, bestDriverEtaSeconds: null };
  }

  const bestCandidate = scan.eligibleCandidates[0];
  const bestDriverEtaSeconds = bestCandidate
    ? Math.max(60, Math.round(bestCandidate.durationSeconds ?? ((bestCandidate.distance / 30) * 3600)))
    : null;

  const remainingSeconds = Math.max(0, (readyMs - Date.now()) / 1000);
  const dispatchLeadWindow = bestDriverEtaSeconds !== null ? bestDriverEtaSeconds + DRIVER_DISPATCH_BUFFER_SECONDS : null;

  // Dispatch now if no drivers are available (so search alerts immediately) or if within ETA + 5m buffer
  if (dispatchLeadWindow === null || remainingSeconds <= dispatchLeadWindow) {
    await findAndQueueDrivers(db, order, restaurant);
    return { dispatchedImmediately: true, bestDriverEtaSeconds };
  }

  const scheduledDispatchAt = new Date(readyMs - dispatchLeadWindow * 1000).toISOString();
  const schedulePayload = {
    assignmentStatus: 'scheduled_prep' as const,
    scheduledDispatchAt,
    lastEstimatedDriverEtaSeconds: bestDriverEtaSeconds,
  };

  if (order.batchId) {
    const batchSnap = await getDocs(query(collection(db, 'orders'), where('batchId', '==', order.batchId)));
    for (const bDoc of batchSnap.docs) {
      const bd = bDoc.data() || {};
      if (bd.status !== 'cancelled' && bd.status !== 'delivered' && !bd.driverId) {
        await updateDoc(doc(db, 'orders', bDoc.id), schedulePayload);
      }
    }
  } else {
    await updateDoc(doc(db, 'orders', order.id), schedulePayload);
  }

  return {
    dispatchedImmediately: false,
    scheduledDispatchAt,
    bestDriverEtaSeconds,
  };
}
