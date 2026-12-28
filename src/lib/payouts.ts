import { Order } from '../types';
import { toDate } from './utils';

export interface DeliveryPricingConfig {
  deliveryBaseFee?: number;
  deliveryPerKmRate?: number;
  deliveryFee?: number;
}

export interface DeliveryRun {
  id: string;
  driverId: string;
  orders: Order[];
  payout: number;
  isPaid: boolean;
  timeStart: string;
  timeEnd: string;
  // Transparency breakdown fields
  basePayout: number;
  batchBasePlatformShare?: number;
  smallOrderDeduction: number;
  smallOrderBonus?: number;
  premiumBonus?: number;
  totalDistance: number;
  extraDistancePayout: number;
  grossDeliveryEarnings: number;
  platformFee: number;
  netDeliveryEarnings: number;
  codPlatformDeduction: number;
  onlineOrdersCount: number;
  codOrdersCount: number;
  customerTips?: number;
  paystackFeeShare: number;
  paystackFeeTotal: number;
}

export const PAYSTACK_PLATFORM_FEE_SHARE_RATIO = 1.0;
export const PAYSTACK_RESTAURANT_FEE_SHARE_RATIO = 0.0;
export const HISTORICAL_PAYSTACK_PLATFORM_FEE_SHARE_RATIO = 0.65;
export const HISTORICAL_PAYSTACK_RESTAURANT_FEE_SHARE_RATIO = 0.35;
export const PAYSTACK_100_ABSORPTION_CUTOFF_ISO = '2026-12-18T08:15:00.000Z';
export const PLATFORM_TIP_FEE_RATE = 0.15;
export const DRIVER_TIP_SHARE_RATE = 0.85;
export const PLATFORM_DRIVER_DELIVERY_COMMISSION_RATE = 0.05; // 5% platform cut on driver delivery fee earnings
export const DRIVER_DELIVERY_PAYOUT_SHARE_RATE = 0.95; // 95% paid out to platform driver
export const IN_HOUSE_DELIVERY_FEE_THRESHOLD = 10; // R10 threshold above which in-house delivery fees also incur 5% platform fee
export const BATCHED_DRIVER_BASE_FEE = 20; // Drivers earn R20 base fee per order on batched runs; remaining base fee (e.g. R5) goes to Platform

export function isOrderBatched(
  order: Partial<Order> & { is_batched?: boolean; stackRunId?: string | null },
  runOrdersCount: number = 1
): boolean {
  return Boolean(order?.is_batched === true || order?.batchId || order?.stackRunId || runOrdersCount > 1);
}

/**
 * Calculates the platform's 5% commission on a driver's gross delivery earnings.
 */
export function calculatePlatformDriverDeliveryFee(grossDeliveryEarnings: number): number {
  const gross = Math.max(0, Number(grossDeliveryEarnings) || 0);
  if (gross <= 0) return 0;
  return Math.round(gross * PLATFORM_DRIVER_DELIVERY_COMMISSION_RATE * 100) / 100;
}

/**
 * Calculates the driver's 95% net delivery payout (after the 5% platform share).
 */
export function calculateNetDriverDeliveryPayout(grossDeliveryEarnings: number): number {
  const gross = Math.max(0, Number(grossDeliveryEarnings) || 0);
  if (gross <= 0) return 0;
  const platformFee = calculatePlatformDriverDeliveryFee(gross);
  return Math.round((gross - platformFee) * 100) / 100;
}

/**
 * Calculates the 5% platform fee charged on in-house drivers when their delivery fee is over R10.
 * If the in-house delivery fee is <= R10, no platform fee is charged (0).
 */
export function calculateInHousePlatformDeliveryFee(deliveryFee: number): number {
  const fee = Math.max(0, Number(deliveryFee) || 0);
  if (fee <= IN_HOUSE_DELIVERY_FEE_THRESHOLD) return 0;
  return calculatePlatformDriverDeliveryFee(fee);
}

/**
 * Calculates the net in-house delivery fee retained by the restaurant after the 5% platform fee (when deliveryFee > R10).
 */
export function calculateNetInHouseDeliveryPayout(deliveryFee: number): number {
  const fee = Math.max(0, Number(deliveryFee) || 0);
  if (fee <= 0) return 0;
  const platformFee = calculateInHousePlatformDeliveryFee(fee);
  return Math.round((fee - platformFee) * 100) / 100;
}

/**
 * Calculates the platform's 15% share of a customer tip.
 */
export function calculatePlatformTipFee(tipAmount: number): number {
  const tip = Math.max(0, Number(tipAmount) || 0);
  if (tip <= 0) return 0;
  return Math.round(tip * PLATFORM_TIP_FEE_RATE * 100) / 100;
}

/**
 * Calculates the driver's 85% share of a customer tip (after 15% platform fee).
 */
export function calculateDriverTipShare(tipAmount: number): number {
  const tip = Math.max(0, Number(tipAmount) || 0);
  if (tip <= 0) return 0;
  const platformFee = calculatePlatformTipFee(tip);
  return Math.round((tip - platformFee) * 100) / 100;
}

export const PAYSTACK_PERCENTAGE_RATE = 0.02; // Ozow EFT & Capitec Pay: 2.0%
export const PAYSTACK_FLAT_FEE = 0; // No flat fee
export const PAYSTACK_VAT_RATE = 0.15; // 15% VAT on Paystack fee

/**
 * Calculates Paystack South Africa Ozow EFT & Capitec Pay transaction fee:
 * 2.0% of transaction amount + R0.00 flat fee, plus 15% VAT on the fee itself.
 */
export function calculatePaystackFee(amount: number): number {
  if (amount <= 0) return 0;
  const fee = (amount * PAYSTACK_PERCENTAGE_RATE + PAYSTACK_FLAT_FEE) * (1 + PAYSTACK_VAT_RATE);
  return Math.round(fee * 100) / 100;
}

/**
 * Calculates the restaurant's current share of the Paystack transaction fee (0% going forward — 100% platform absorbed).
 */
export function calculateRestaurantPaystackFeeShare(amount: number): number {
  const totalFee = calculatePaystackFee(amount);
  return Math.round(totalFee * PAYSTACK_RESTAURANT_FEE_SHARE_RATIO * 100) / 100;
}

/**
 * Calculates the platform's current share of the Paystack transaction fee (100% platform absorbed going forward).
 */
export function calculatePlatformPaystackFeeShare(amount: number): number {
  const totalFee = calculatePaystackFee(amount);
  const restaurantShare = calculateRestaurantPaystackFeeShare(amount);
  return Math.round((totalFee - restaurantShare) * 100) / 100;
}

/**
 * Order-aware Paystack fee split helper:
 * - Orders placed going forward (flagged paystackFeePlatformAbsorbed or created at/after cutoff)
 *   have 100% of Paystack fees absorbed by the platform and 0% deducted from restaurants.
 * - Historical pre-cutoff orders preserve their recorded 65% platform / 35% restaurant split.
 */
export function calculateOrderPaystackFeeSplit(
  order: Partial<Order> & { total?: number }
): {
  totalFee: number;
  platformShare: number;
  restaurantShare: number;
  platformRatio: number;
  restaurantRatio: number;
  isPlatform100Absorbed: boolean;
} {
  if (!order || order.paymentMethod !== 'online') {
    return {
      totalFee: 0,
      platformShare: 0,
      restaurantShare: 0,
      platformRatio: 1,
      restaurantRatio: 0,
      isPlatform100Absorbed: true,
    };
  }

  const totalAmount = Math.max(0, Number(order.totalAmount ?? order.total ?? 0));
  const totalFee = calculatePaystackFee(totalAmount);

  let restaurantRatio = PAYSTACK_RESTAURANT_FEE_SHARE_RATIO;
  if (order.paystackFeePlatformAbsorbed === true || order.paystackFeeRestaurantShareRatio === 0) {
    restaurantRatio = 0;
  } else if (
    typeof order.paystackFeeRestaurantShareRatio === 'number' &&
    Number.isFinite(order.paystackFeeRestaurantShareRatio)
  ) {
    restaurantRatio = Math.min(1, Math.max(0, order.paystackFeeRestaurantShareRatio));
  } else {
    const createdDate = toDate(order.createdAt);
    const cutoffMs = Date.parse(PAYSTACK_100_ABSORPTION_CUTOFF_ISO);
    if (createdDate && Number.isFinite(cutoffMs) && createdDate.getTime() < cutoffMs) {
      restaurantRatio = HISTORICAL_PAYSTACK_RESTAURANT_FEE_SHARE_RATIO;
    }
  }

  const platformRatio = Math.max(0, Math.round((1 - restaurantRatio) * 10000) / 10000);
  const restaurantShare = Math.round(totalFee * restaurantRatio * 100) / 100;
  const platformShare = Math.max(0, Math.round((totalFee - restaurantShare) * 100) / 100);

  return {
    totalFee,
    platformShare,
    restaurantShare,
    platformRatio,
    restaurantRatio,
    isPlatform100Absorbed: restaurantRatio === 0,
  };
}

/**
 * Straight-line Haversine distance formula in kilometers.
 */
export function getDistance(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371; // earth radius in km
  const dLat = (lat2 - lat1) * Math.PI / 180;
  const dLon = (lon2 - lon1) * Math.PI / 180;
  const a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
            Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) *
            Math.sin(dLon / 2) * Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

/**
 * Nearest Neighbor routing to get petrol-efficient order sequence of drop-off customer locations.
 */
export function getPetrolEfficientSequence(
  restaurant: { lat: number; lng: number },
  destinations: { id: string; lat: number; lng: number; osmDistance?: number }[]
) {
  const sequence: typeof destinations = [];
  const unvisited = [...destinations];
  let currentPos = restaurant;

  while (unvisited.length > 0) {
    let nearestIdx = 0;
    let minDistance = Infinity;
    for (let i = 0; i < unvisited.length; i++) {
      const dist = getDistance(currentPos.lat, currentPos.lng, unvisited[i].lat, unvisited[i].lng);
      if (dist < minDistance) {
        minDistance = dist;
        nearestIdx = i;
      }
    }
    const nextDest = unvisited.splice(nearestIdx, 1)[0];
    sequence.push(nextDest);
    currentPos = nextDest;
  }
  return sequence;
}

function normalizePricingConfig(pricingOrPerKm?: number | DeliveryPricingConfig): DeliveryPricingConfig {
  if (typeof pricingOrPerKm === 'number') {
    return { deliveryPerKmRate: pricingOrPerKm };
  }
  return pricingOrPerKm || {};
}

export function resolveEffectiveDeliveryRates(
  pricing?: DeliveryPricingConfig,
  orderFallbackFee?: number
): { baseFee: number; perKmRate: number; fallbackFee: number } {
  const rawBase = pricing?.deliveryBaseFee;
  const rawRate = pricing?.deliveryPerKmRate;
  const rawFallback = pricing?.deliveryFee;

  const perKmRate = rawRate !== undefined ? Math.max(0, Number(rawRate) || 0) : 6;
  const fallbackFee =
    rawFallback !== undefined && Number(rawFallback) > 0
      ? Math.max(0, Number(rawFallback))
      : rawBase !== undefined && Number(rawBase) > 0
        ? Math.max(0, Number(rawBase))
        : Math.max(0, Number(orderFallbackFee) || 30);

  const baseFee =
    rawBase !== undefined
      ? (Number(rawBase) === 0 && perKmRate === 0 && rawFallback !== undefined && Number(rawFallback) > 0
          ? Math.max(0, Number(rawFallback))
          : Math.max(0, Number(rawBase) || 0))
      : fallbackFee;

  return { baseFee, perKmRate, fallbackFee };
}

/**
 * Calculates marginal extra-distance fee for Platform Fleet deliveries beyond the 3 km base zone:
 * - 0–3 km: R0 extra (covered by base fee)
 * - > 3 km up to 8 km (max 5 km): basePerKmRate per km
 * - > 8 km up to 15 km (max 7 km): (basePerKmRate + 1) per km
 * - > 15 km: (basePerKmRate + 2) per km
 */
export function calculateProgressiveDistanceExtraFee(distanceKm: number, basePerKmRate: number): number {
  const dist = Number(distanceKm);
  if (!Number.isFinite(dist) || dist <= 3) return 0;

  const rate = Math.max(0, Number(basePerKmRate) || 0);
  const tier1Km = Math.max(0, Math.min(dist, 8) - 3);
  const tier2Km = Math.max(0, Math.min(dist, 15) - 8);
  const tier3Km = Math.max(0, dist - 15);

  const extra = (tier1Km * rate) + (tier2Km * (rate + 1)) + (tier3Km * (rate + 2));
  return Math.round(extra * 100) / 100;
}

/**
 * Calculates gross & net (95%) driver delivery earnings for a single order using the
 * Owner Portal Delivery & Logistical Pricing Configuration:
 * - Unbatched Distance <= 3 km: OSM Base Fee
 * - Batched orders: Driver base fee is capped at R20.00 per order; the difference from the
 *   customer base fee (e.g., R5.00 on a R25 base) is retained directly by the platform.
 * - Distance > 3 km: Base Fee + progressive tier pay (3–8km at Rate/km, 8–15km at Rate+R1/km, >15km at Rate+R2/km)
 * - Distance unavailable: Standard Fallback Flat Fee (capped at R20 if batched)
 * - Platform retains 5% of gross driver delivery earnings (+ R5 batched base fee retention); driver receives 95%.
 */
export function calculateOrderDeliveryEarningsFromPricing(
  order: Pick<Order, 'osmDistance' | 'deliveryFee' | 'pickupLocation' | 'location'> & {
    batchId?: string | null;
    stackRunId?: string | null;
    is_batched?: boolean;
  },
  pricingOrPerKm?: number | DeliveryPricingConfig,
  options?: { isBatched?: boolean }
): {
  unbatchedBaseFee: number;
  baseFee: number;
  batchBasePlatformShare: number;
  extraDistancePayout: number;
  grossDelivery: number;
  platformFee: number;
  totalPlatformDeliveryShare: number;
  netDelivery: number;
  distanceKm: number;
  usedFallback: boolean;
  isBatched: boolean;
} {
  const pricing = normalizePricingConfig(pricingOrPerKm);
  const rates = resolveEffectiveDeliveryRates(pricing, order.deliveryFee);
  const isBatched = options?.isBatched ?? isOrderBatched(order);

  const osmDist = Number(order.osmDistance || 0);
  const hasValidCoords =
    Boolean(order.pickupLocation?.lat) &&
    Boolean(order.pickupLocation?.lng) &&
    Boolean(order.location?.lat) &&
    Boolean(order.location?.lng);
  const straightEstimatedKm =
    osmDist <= 0 && hasValidCoords
      ? getDistance(
          order.pickupLocation!.lat,
          order.pickupLocation!.lng,
          order.location!.lat,
          order.location!.lng
        ) * 1.3
      : 0;
  const distanceKm = osmDist > 0 ? osmDist : straightEstimatedKm;

  let unbatchedBaseFee = 0;
  let extraDistancePayout = 0;
  let usedFallback = false;

  if (distanceKm > 0) {
    unbatchedBaseFee = rates.baseFee;
    extraDistancePayout = calculateProgressiveDistanceExtraFee(distanceKm, rates.perKmRate);
  } else {
    usedFallback = true;
    unbatchedBaseFee = rates.fallbackFee;
    extraDistancePayout = 0;
  }

  const baseFee = isBatched ? Math.min(unbatchedBaseFee, BATCHED_DRIVER_BASE_FEE) : unbatchedBaseFee;
  const batchBasePlatformShare = isBatched
    ? Math.max(0, Math.round((unbatchedBaseFee - baseFee) * 100) / 100)
    : 0;

  const grossDelivery = Math.round((baseFee + extraDistancePayout) * 100) / 100;
  const platformFee = calculatePlatformDriverDeliveryFee(grossDelivery);
  const totalPlatformDeliveryShare = Math.round((batchBasePlatformShare + platformFee) * 100) / 100;
  const netDelivery = Math.round((grossDelivery - platformFee) * 100) / 100;

  return {
    unbatchedBaseFee: Math.round(unbatchedBaseFee * 100) / 100,
    baseFee: Math.round(baseFee * 100) / 100,
    batchBasePlatformShare,
    extraDistancePayout: Math.round(extraDistancePayout * 100) / 100,
    grossDelivery,
    platformFee,
    totalPlatformDeliveryShare,
    netDelivery,
    distanceKm: Math.round(distanceKm * 100) / 100,
    usedFallback,
    isBatched,
  };
}

/**
 * 2. Payout & Delivery Run Tracking
 * Platform drivers are paid directly from the Owner Portal Delivery & Logistical Pricing
 * Configuration (OSM Base Fee <= 3km or R20.00 base on batched orders, progressive >3km tiers
 * [3–8km at Rate/km, 8–15km at Rate+R1/km, >15km at Rate+R2/km], or Standard Fallback Flat Fee when distance is unavailable),
 * less a 5% platform fee (driver keeps 95% of delivery earnings + 85% of customer tips; platform retains R5 base fee difference on batched orders).
 */
export const CAT_UTC_OFFSET_MS = 2 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const WEEK_MS = 7 * DAY_MS;
const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function getOrdinalDay(day: number): string {
  const mod100 = day % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${day}th`;
  switch (day % 10) {
    case 1: return `${day}st`;
    case 2: return `${day}nd`;
    case 3: return `${day}rd`;
    default: return `${day}th`;
  }
}

export interface DriverPayoutCycle {
  id: string; // CAT YYYY-MM-DD of Friday start date, e.g. '2026-12-04'
  startMs: number; // Friday 00:00:00.000 CAT in UTC ms
  exclusiveEndMs: number; // Next Friday 00:00:00.000 CAT in UTC ms
  thursdayCutoffMs: number; // Thursday 23:59:00.000 CAT in UTC ms
  endMs: number; // Thursday 23:59:59.999 CAT in UTC ms
  label: string; // e.g. 'Dec 4th Fri - 10th Thu'
  shortRangeLabel: string; // e.g. 'Fri 4 Dec 00:00 – Thu 10 Dec 23:59 CAT'
  isCurrent: boolean;
}

export function isRealPlatformDeliveredOrder(o: Order): boolean {
  return (
    o.status === 'delivered' &&
    o.driverType !== 'in_house' &&
    !o.isCollection &&
    o.orderType !== 'collection' &&
    !o.isTestOrder &&
    !o.isTestPayment &&
    o.paymentMode !== 'test' &&
    o.paystackGatewayMode !== 'test' &&
    o.paystackDomain !== 'test' &&
    !o.paystackPublicKey?.trim().startsWith('pk_test_') &&
    o.restaurantName?.trim().toUpperCase() !== 'THE CRAVE' &&
    o.restaurantId !== 'the_crave' &&
    o.restaurantId !== 'the-crave' &&
    o.customerEmail?.toLowerCase() !== 'appreview@thecrave.co.za'
  );
}

export function getOrderDeliveryTimestampMs(
  order: Pick<Order, 'deliveredAt' | 'createdAt'> & { updatedAt?: any }
): number {
  const parsed = toDate(order.deliveredAt) || toDate((order as any).updatedAt) || toDate(order.createdAt);
  return parsed ? parsed.getTime() : 0;
}

function getCycleStartUtcMsForTimestamp(utcMs: number): number {
  const cat = new Date(utcMs + CAT_UTC_OFFSET_MS);
  const catYear = cat.getUTCFullYear();
  const catMonth = cat.getUTCMonth();
  const catDayOfMonth = cat.getUTCDate();
  const catDayOfWeek = cat.getUTCDay(); // 0=Sun..6=Sat
  const daysSinceFriday = (catDayOfWeek + 2) % 7; // Fri=0, Sat=1, ..., Thu=6
  return Date.UTC(catYear, catMonth, catDayOfMonth - daysSinceFriday, 0, 0, 0, 0) - CAT_UTC_OFFSET_MS;
}

function buildCycleFromStartUtcMs(startMs: number, currentCycleStartMs: number): DriverPayoutCycle {
  const exclusiveEndMs = startMs + WEEK_MS;
  const endMs = exclusiveEndMs - 1;
  const thursdayCutoffMs = exclusiveEndMs - 60 * 1000;

  const startCat = new Date(startMs + CAT_UTC_OFFSET_MS);
  const endCat = new Date(endMs + CAT_UTC_OFFSET_MS);
  const nowCat = new Date(currentCycleStartMs + CAT_UTC_OFFSET_MS);

  const sYear = startCat.getUTCFullYear();
  const sMonth = SHORT_MONTHS[startCat.getUTCMonth()];
  const sDay = startCat.getUTCDate();

  const eYear = endCat.getUTCFullYear();
  const eMonth = SHORT_MONTHS[endCat.getUTCMonth()];
  const eDay = endCat.getUTCDate();

  const currentYear = nowCat.getUTCFullYear();
  const id = `${sYear}-${String(startCat.getUTCMonth() + 1).padStart(2, '0')}-${String(sDay).padStart(2, '0')}`;
  const yearSuffix = eYear !== currentYear || sYear !== currentYear ? ` ${eYear}` : '';
  const label =
    sMonth === eMonth && sYear === eYear
      ? `${sMonth} ${getOrdinalDay(sDay)} Fri - ${getOrdinalDay(eDay)} Thu${yearSuffix}`
      : `${sMonth} ${getOrdinalDay(sDay)} Fri - ${eMonth} ${getOrdinalDay(eDay)} Thu${yearSuffix}`;

  const shortRangeLabel = `Fri ${sDay} ${sMonth} 00:00 – Thu ${eDay} ${eMonth} 23:59 CAT`;

  return {
    id,
    startMs,
    exclusiveEndMs,
    thursdayCutoffMs,
    endMs,
    label,
    shortRangeLabel,
    isCurrent: startMs === currentCycleStartMs,
  };
}

export function getPayoutCycleForTimestamp(
  timestampMs: number,
  referenceNowMs: number = Date.now()
): DriverPayoutCycle {
  const currentStartMs = getCycleStartUtcMsForTimestamp(referenceNowMs);
  const targetStartMs = getCycleStartUtcMsForTimestamp(timestampMs);
  return buildCycleFromStartUtcMs(targetStartMs, currentStartMs);
}

export function buildDriverPayoutCycles(
  orders: Order[],
  referenceNowMs: number = Date.now(),
  minWeeksBack: number = 8
): DriverPayoutCycle[] {
  const currentStartMs = getCycleStartUtcMsForTimestamp(referenceNowMs);
  const minValidMs = Date.UTC(2020, 0, 1);
  let earliestStartMs = currentStartMs - Math.max(0, minWeeksBack - 1) * WEEK_MS;

  for (const o of orders) {
    if (!o.driverId || !isRealPlatformDeliveredOrder(o)) continue;
    const ts = getOrderDeliveryTimestampMs(o);
    if (ts >= minValidMs && ts < currentStartMs + WEEK_MS) {
      const cycleStart = getCycleStartUtcMsForTimestamp(ts);
      if (cycleStart < earliestStartMs) {
        earliestStartMs = cycleStart;
      }
    }
  }

  const maxHistoryStartMs = currentStartMs - 103 * WEEK_MS;
  if (earliestStartMs < maxHistoryStartMs) {
    earliestStartMs = maxHistoryStartMs;
  }

  const cycles: DriverPayoutCycle[] = [];
  for (let startMs = currentStartMs; startMs >= earliestStartMs; startMs -= WEEK_MS) {
    cycles.push(buildCycleFromStartUtcMs(startMs, currentStartMs));
  }
  return cycles;
}

export function filterOrdersByPayoutCycle(
  orders: Order[],
  cycle: Pick<DriverPayoutCycle, 'startMs' | 'exclusiveEndMs'>
): Order[] {
  return orders.filter((o) => {
    const ts = getOrderDeliveryTimestampMs(o);
    return ts >= cycle.startMs && ts < cycle.exclusiveEndMs;
  });
}

export function groupDriverOrders(
  orders: Order[],
  driverId: string,
  pricingOrPerKm?: number | DeliveryPricingConfig
): DeliveryRun[] {
  // Filter for real platform-fleet deliveries completed by this driver (exclude in-house, collection, test, and sandbox orders)
  const driverOrders = orders.filter(
    (o) => o.driverId === driverId && isRealPlatformDeliveredOrder(o)
  );

  const runs: DeliveryRun[] = [];
  const batchedGroups: Record<string, Order[]> = {};
  const singleOrders: Order[] = [];

  for (const order of driverOrders) {
    const groupKey = order.batchId || order.stackRunId || '';
    const isBatched = Boolean(groupKey || (order as any).is_batched === true);
    if (isBatched && groupKey) {
      if (!batchedGroups[groupKey]) {
        batchedGroups[groupKey] = [];
      }
      batchedGroups[groupKey].push(order);
    } else {
      singleOrders.push(order);
    }
  }

  // Add all batched groups as runs
  for (const bId of Object.keys(batchedGroups)) {
    runs.push(createDeliveryRun(batchedGroups[bId], driverId, pricingOrPerKm));
  }

  // Add each single order as its own individual run
  for (const sOrder of singleOrders) {
    runs.push(createDeliveryRun([sOrder], driverId, pricingOrPerKm));
  }

  // Sort runs by timeStart ascending
  runs.sort((a, b) => {
    return new Date(a.timeStart).getTime() - new Date(b.timeStart).getTime();
  });

  return runs;
}

function createDeliveryRun(
  orders: Order[],
  driverId: string,
  pricingOrPerKm?: number | DeliveryPricingConfig
): DeliveryRun {
  // A run is considered paid if ALL orders in it have payoutStatus === 'paid'
  const isPaid = orders.every((o) => (o as any).payoutStatus === 'paid');

  const times = orders
    .map((o) => (o.deliveredAt ? new Date(o.deliveredAt).getTime() : 0))
    .filter(Boolean);

  const minTime = times.length > 0 ? Math.min(...times) : Date.now();
  const maxTime = times.length > 0 ? Math.max(...times) : Date.now();

  const n = orders.length;

  let basePayout = 0;
  let batchBasePlatformShare = 0;
  let smallOrderDeduction = 0;
  let smallOrderBonus = 0;
  let premiumBonus = 0;
  let totalDistance = 0;
  let extraDistancePayout = 0;
  let grossDeliveryEarnings = 0;
  let platformFee = 0;
  let netDeliveryEarnings = 0;
  let codPlatformDeduction = 0;
  let onlineOrdersCount = 0;
  let codOrdersCount = 0;
  let paystackFeeTotal = 0;
  let paystackFeeShare = 0;
  let payout = 0;

  if (n > 0) {
    // 1. Compute delivery earnings per order directly from Owner Portal Delivery & Logistical Pricing Configuration.
    //    - Unbatched orders: full OSM base fee (e.g. R25). Batched orders: R20 driver base fee (R5 base share to platform).
    //    - Online orders: driver earns 95% of delivery fee (+ 85% tip) via Thursday ERP/CSV payout.
    //    - Cash on Delivery (COD) orders: driver already kept 100% of customer delivery fee in cash,
    //      so the platform deducts the 5% logistics cut + any R5 batched base fee retention from online deliveries.
    let customerTips = 0;
    for (const order of orders) {
      const calc = calculateOrderDeliveryEarningsFromPricing(order, pricingOrPerKm, {
        isBatched: isOrderBatched(order, n),
      });
      const isCodOrder = order.paymentMethod === 'cod' || order.isCod === true;
      batchBasePlatformShare += calc.batchBasePlatformShare;
      if (isCodOrder) {
        codOrdersCount += 1;
        codPlatformDeduction += calc.totalPlatformDeliveryShare;
      } else {
        onlineOrdersCount += 1;
        basePayout += calc.baseFee;
        extraDistancePayout += calc.extraDistancePayout;
        if (order.tipAmount && Number(order.tipAmount) > 0) {
          customerTips += calculateDriverTipShare(Number(order.tipAmount));
        }
      }
    }

    // 2. Nearest Neighbor route distance calculation (for route transparency display)
    const firstOrder = orders[0];
    const restaurantLoc = firstOrder?.pickupLocation || { lat: 0, lng: 0 };
    const destinations = orders.map((o) => ({
      id: o.id,
      lat: o.location.lat,
      lng: o.location.lng,
      osmDistance: o.osmDistance || 0,
    }));

    const sortedSequence = getPetrolEfficientSequence(restaurantLoc, destinations);

    if (sortedSequence.length > 0) {
      totalDistance +=
        sortedSequence[0].osmDistance ||
        (restaurantLoc.lat && sortedSequence[0].lat
          ? getDistance(restaurantLoc.lat, restaurantLoc.lng, sortedSequence[0].lat, sortedSequence[0].lng) * 1.3
          : 0);

      for (let i = 1; i < sortedSequence.length; i++) {
        const prev = sortedSequence[i - 1];
        const curr = sortedSequence[i];
        if (prev.lat && curr.lat) {
          totalDistance += getDistance(prev.lat, prev.lng, curr.lat, curr.lng) * 1.3;
        }
      }
    }

    // 3. Apply 5% platform fee on online gross delivery earnings (driver keeps 95%)
    grossDeliveryEarnings = Math.round((basePayout + extraDistancePayout) * 100) / 100;
    platformFee = calculatePlatformDriverDeliveryFee(grossDeliveryEarnings);
    netDeliveryEarnings = Math.round((grossDeliveryEarnings - platformFee) * 100) / 100;
    codPlatformDeduction = Math.round(codPlatformDeduction * 100) / 100;
    batchBasePlatformShare = Math.round(batchBasePlatformShare * 100) / 100;

    // 4. Paystack processing fee (Drivers & Restaurants are excluded going forward; 100% platform absorbed)
    for (const order of orders) {
      if (order.paymentMethod === 'online') {
        const fee = calculatePaystackFee(order.totalAmount);
        paystackFeeTotal += fee;
      }
    }
    paystackFeeShare = 0;

    // Final net run payout = (95% online delivery fees + 85% online tips) - (COD platform deductions)
    payout = Math.round((netDeliveryEarnings + customerTips - codPlatformDeduction) * 100) / 100;

    basePayout = Math.round(basePayout * 100) / 100;
    smallOrderBonus = Math.round(smallOrderBonus * 100) / 100;
    premiumBonus = Math.round(premiumBonus * 100) / 100;
    smallOrderDeduction = Math.round(smallOrderDeduction * 100) / 100;
    totalDistance = Math.round(totalDistance * 100) / 100;
    extraDistancePayout = Math.round(extraDistancePayout * 100) / 100;
    customerTips = Math.round(customerTips * 100) / 100;
    paystackFeeTotal = Math.round(paystackFeeTotal * 100) / 100;
    paystackFeeShare = Math.round(paystackFeeShare * 100) / 100;

    return {
      id: orders.map((o) => o.id).join('-').slice(0, 32),
      driverId,
      orders,
      payout,
      isPaid,
      timeStart: minTime ? new Date(minTime).toISOString() : new Date().toISOString(),
      timeEnd: maxTime ? new Date(maxTime).toISOString() : new Date().toISOString(),
      basePayout,
      batchBasePlatformShare,
      smallOrderDeduction,
      smallOrderBonus,
      premiumBonus,
      totalDistance,
      extraDistancePayout,
      grossDeliveryEarnings,
      platformFee,
      netDeliveryEarnings,
      codPlatformDeduction,
      onlineOrdersCount,
      codOrdersCount,
      customerTips,
      paystackFeeShare,
      paystackFeeTotal,
    };
  }

  return {
    id: orders.map((o) => o.id).join('-').slice(0, 32),
    driverId,
    orders,
    payout,
    isPaid,
    timeStart: new Date(minTime).toISOString(),
    timeEnd: new Date(maxTime).toISOString(),
    basePayout,
    batchBasePlatformShare,
    smallOrderDeduction,
    smallOrderBonus,
    premiumBonus,
    totalDistance,
    extraDistancePayout,
    grossDeliveryEarnings,
    platformFee,
    netDeliveryEarnings,
    codPlatformDeduction,
    onlineOrdersCount,
    codOrdersCount,
    paystackFeeShare,
    paystackFeeTotal,
  };
}

export function calculateDriverDue(
  orders: Order[],
  driverId: string,
  pricingOrPerKm?: number | DeliveryPricingConfig
) {
  const runs = groupDriverOrders(orders, driverId, pricingOrPerKm);
  const unpaidRuns = runs.filter((r) => !r.isPaid);
  const paidRuns = runs.filter((r) => r.isPaid);
  const rawNetDue = Math.round(unpaidRuns.reduce((sum, r) => sum + r.payout, 0) * 100) / 100;
  const totalDue = Math.max(0, rawNetDue);
  const totalPaidInScope = Math.round(paidRuns.reduce((sum, r) => sum + r.payout, 0) * 100) / 100;
  const rawCycleTotal = Math.round(runs.reduce((sum, r) => sum + r.payout, 0) * 100) / 100;
  const totalCyclePayout = Math.max(0, rawCycleTotal);
  const totalCycleRunsCount = runs.length;
  const totalCycleOrdersCount = runs.reduce((sum, r) => sum + r.orders.length, 0);
  const totalCodDeductionDue = Math.round(unpaidRuns.reduce((sum, r) => sum + (r.codPlatformDeduction || 0), 0) * 100) / 100;
  const carriedCodDebtBalance = rawNetDue < 0 ? Math.round(Math.abs(rawNetDue) * 100) / 100 : 0;
  const totalOnlineOrdersCount = unpaidRuns.reduce((sum, r) => sum + (r.onlineOrdersCount || 0), 0);
  const totalCodOrdersCount = unpaidRuns.reduce((sum, r) => sum + (r.codOrdersCount || 0), 0);
  const totalBasePayoutDue = Math.round(unpaidRuns.reduce((sum, r) => sum + r.basePayout, 0) * 100) / 100;
  const totalExtraDistanceDue = Math.round(unpaidRuns.reduce((sum, r) => sum + r.extraDistancePayout, 0) * 100) / 100;
  const totalGrossDeliveryDue = Math.round(unpaidRuns.reduce((sum, r) => sum + r.grossDeliveryEarnings, 0) * 100) / 100;
  const totalPlatformFeeDue = Math.round(unpaidRuns.reduce((sum, r) => sum + r.platformFee, 0) * 100) / 100;
  const totalNetDeliveryDue = Math.round(unpaidRuns.reduce((sum, r) => sum + r.netDeliveryEarnings, 0) * 100) / 100;
  const totalTipsDue = Math.round(unpaidRuns.reduce((sum, r) => sum + (r.customerTips || 0), 0) * 100) / 100;
  const unpaidOrdersCount = unpaidRuns.reduce((sum, r) => sum + r.orders.length, 0);
  return {
    totalDue,
    rawNetDue,
    totalPaidInScope,
    totalCyclePayout,
    totalCycleRunsCount,
    totalCycleOrdersCount,
    totalCodDeductionDue,
    carriedCodDebtBalance,
    totalOnlineOrdersCount,
    totalCodOrdersCount,
    totalBasePayoutDue,
    totalExtraDistanceDue,
    totalGrossDeliveryDue,
    totalPlatformFeeDue,
    totalNetDeliveryDue,
    totalTipsDue,
    unpaidRunsCount: unpaidRuns.length,
    unpaidOrdersCount,
    allRuns: runs,
    unpaidRuns,
    paidRuns,
  };
}
