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

export { normalizeVehicleType, type NormalizedVehicleType };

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

    const effectiveTimestampMs = resolveTimestampsMs(d);
    if (d.trackingActive === false) continue;
    if (effectiveTimestampMs > 0 && Date.now() - effectiveTimestampMs > 1800000) continue;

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
    query(collection(db, 'orders'), where('status', '==', 'out_for_delivery'))
  );
  const activeOrders = activeOrdersSnapshot.docs.map(docSnap => ({
    id: docSnap.id,
    ...docSnap.data()
  })) as Order[];

  let isThreeOrderBatch = false;
  if (order.batchId) {
    try {
      const batchSnapshot = await getDocs(
        query(collection(db, 'orders'), where('batchId', '==', order.batchId))
      );
      const batchOrdersCount = batchSnapshot.docs.filter(docSnap => {
        const data = docSnap.data();
        return data.status !== 'cancelled' && data.status !== 'delivered';
      }).length;
      if (batchOrdersCount === 3) {
        isThreeOrderBatch = true;
      }
    } catch (err) {
      console.error('Error checking batch size:', err);
    }
  }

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

  const filterEligibleFromPool = (pool: DriverCandidate[]): DriverCandidate[] => {
    const results: DriverCandidate[] = [];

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
        o.driverId === d.driverId ||
        (d.driverEmail && o.driverEmail?.toLowerCase() === d.driverEmail)
      );
      const activeDeliveriesCount = activeDeliveries.length;
      d.isBusyDelivering = activeDeliveriesCount > 0;
      const isCar = d.vehicleType === 'car';

      if (activeDeliveriesCount > 0) {
        if (d.distance > 1) continue;

        let dropOffsAtMost25Apart = true;
        for (const actOrder of activeDeliveries) {
          const distBetweenDropoffs = getHaversineDistance(order.location, actOrder.location);
          if (distBetweenDropoffs > 2.5) {
            dropOffsAtMost25Apart = false;
            break;
          }
        }
        if (!dropOffsAtMost25Apart) continue;

        let headingSameDirection = true;
        for (const actOrder of activeDeliveries) {
          const activeOrderBearing = getBearing(restaurantLoc, actOrder.location);
          const diff = getBearingDifference(newOrderBearing, activeOrderBearing);
          if (diff > 60) {
            headingSameDirection = false;
            break;
          }
        }
        if (!headingSameDirection) continue;

        results.push(d);
      } else if (isCar) {
        const op1 = !!dProfile.prefOption1;
        const op2 = !!dProfile.prefOption2;
        const op3 = !!dProfile.prefOption3;
        const restaurantPrice = order.items.reduce((sum, item) => sum + (item.price * item.quantity), 0);

        if (op1) {
          results.push(d);
        } else if (op2) {
          if (restaurantPrice >= 150) {
            results.push(d);
          }
        } else if (op3) {
          // Option 3 only receives batch deliveries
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
  let eligibleCandidates = filterEligibleFromPool(candidatesWithinRange);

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
      const effectiveTimestampMs = resolveTimestampsMs(d);
      if (d.trackingActive === false) continue;
      if (effectiveTimestampMs > 0 && Date.now() - effectiveTimestampMs > 1800000) continue;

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
      const midEligible = filterEligibleFromPool(midRangeIdlePool).filter(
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

      const effectiveTimestampMs = resolveTimestampsMs(d);
      if (effectiveTimestampMs > 0 && Date.now() - effectiveTimestampMs > 1800000) continue;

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
      eligibleCandidates = filterEligibleFromPool(extendedPlatformPool);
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

    if (isThreeOrderBatch) {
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

/**
 * Scans for nearby online drivers and starts the queue request state machine.
 */
export async function findAndQueueDrivers(
  db: any,
  order: Order,
  restaurant: Restaurant | null
): Promise<{ success: boolean; queue: string[]; message: string }> {
  try {
    const scan = await resolveEligibleDriverQueue(db, order, restaurant, []);
    if ('invalidMessage' in scan) {
      return { success: false, queue: [], message: scan.invalidMessage };
    }

    const {
      eligibleCandidates,
      targetOrderStatus,
      routeToPlatformDrivers,
      hasInHouse,
      onlyInHouseBicycles,
      isShortDelivery,
      isEmergencyCarsOnly,
      onlineDriversCount
    } = scan;

    if (onlineDriversCount === 0) {
      await updateDoc(doc(db, 'orders', order.id), {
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
      await updateDoc(doc(db, 'orders', order.id), {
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
          ? 'Emergency Weather Mode: Only car deliveries are enabled, and no car drivers are currently within 5km'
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

    await updateDoc(doc(db, 'orders', order.id), {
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
    await notifyOfferedDriver(order.id, primaryCandidate.driverId);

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
      await updateDoc(doc(db, 'orders', freshOrder.id), {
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
      await updateDoc(doc(db, 'orders', freshOrder.id), {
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
    await updateDoc(doc(db, 'orders', freshOrder.id), {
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
