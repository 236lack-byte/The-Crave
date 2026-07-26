import { Order } from '../types';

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
  smallOrderDeduction: number;
  smallOrderBonus?: number;
  premiumBonus?: number;
  totalDistance: number;
  extraDistancePayout: number;
  paystackFeeShare: number;
  paystackFeeTotal: number;
}

/**
 * Calculates standard South African Paystack transaction fee:
 * 1.5% of transaction amount + R2.00, plus 15% VAT on the fee itself.
 */
export function calculatePaystackFee(amount: number): number {
  if (amount <= 0) return 0;
  const fee = (amount * 0.015 + 2.00) * 1.15;
  return Math.round(fee * 100) / 100;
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

/**
 * 2. Payout & Delivery Run Tracking
 * For driver earnings and payout transparency, the system automatically tracks completed/delivered orders based on their live dispatch variables:
 * • Status Condition: Only orders that are fully delivered (status === 'delivered') are validated.
 * • Dispatch-Linked Ledger: Earnings are calculated directly from the live allocation flags (`is_batched = true` or `is_batched = false`) stamped at checkout. The system strictly avoids grouping independent single trips based on drop-off time intervals, ensuring drivers receive their full uncompromised single base payouts (R25/R30/R35) or their automated batch scales (R45/R50/R60 with bonuses included) flawlessly.
 */
export function groupDriverOrders(orders: Order[], driverId: string, deliveryPerKmRate?: number): DeliveryRun[] {
  // Filter for orders delivered by this driver
  const driverOrders = orders.filter(
    (o) => o.driverId === driverId && o.status === 'delivered'
  );

  const runs: DeliveryRun[] = [];
  const batchedGroups: Record<string, Order[]> = {};
  const singleOrders: Order[] = [];

  for (const order of driverOrders) {
    const isBatched = !!order.batchId || (order as any).is_batched === true;
    if (isBatched && order.batchId) {
      if (!batchedGroups[order.batchId]) {
        batchedGroups[order.batchId] = [];
      }
      batchedGroups[order.batchId].push(order);
    } else {
      singleOrders.push(order);
    }
  }

  // Add all batched groups as runs
  for (const bId of Object.keys(batchedGroups)) {
    runs.push(createDeliveryRun(batchedGroups[bId], driverId, deliveryPerKmRate));
  }

  // Add each single order as its own individual run
  for (const sOrder of singleOrders) {
    runs.push(createDeliveryRun([sOrder], driverId, deliveryPerKmRate));
  }

  // Sort runs by timeStart ascending
  runs.sort((a, b) => {
    return new Date(a.timeStart).getTime() - new Date(b.timeStart).getTime();
  });

  return runs;
}

function createDeliveryRun(orders: Order[], driverId: string, deliveryPerKmRate?: number): DeliveryRun {
  // A run is considered paid if ALL orders in it have payoutStatus === 'paid'
  const isPaid = orders.every((o) => (o as any).payoutStatus === 'paid');

  const times = orders
    .map((o) => (o.deliveredAt ? new Date(o.deliveredAt).getTime() : 0))
    .filter(Boolean);

  const minTime = times.length > 0 ? Math.min(...times) : Date.now();
  const maxTime = times.length > 0 ? Math.max(...times) : Date.now();

  const n = orders.length;

  let basePayout = 0;
  let smallOrderDeduction = 0;
  let smallOrderBonus = 0;
  let premiumBonus = 0;
  let totalDistance = 0;
  let extraDistancePayout = 0;
  let paystackFeeTotal = 0;
  let paystackFeeShare = 0;
  let payout = 0;

  if (n > 0) {
    // 1. Unbatched vs Batched small order calculations, completely avoiding negative balance deductions
    if (n === 1) {
      const order = orders[0];
      const productSubtotal = order.items.reduce((sum, item) => sum + (item.price * item.quantity), 0);
      if (productSubtotal < 150) {
        basePayout = 25;
      } else {
        basePayout = 30;
      }
    } else {
      basePayout = 30 + 15 * (n - 1);
      let hasSmallOrder = false;
      let hasPremiumOrder = false;
      for (const order of orders) {
        const productSubtotal = order.items.reduce((sum, item) => sum + (item.price * item.quantity), 0);
        if (productSubtotal < 150) {
          hasSmallOrder = true;
        }
        if (productSubtotal >= 242) {
          hasPremiumOrder = true;
        }
      }
      
      // Multi-order batch containing any individual order under R150 receives R5 Small-Order Recovery Bonus
      if (hasSmallOrder) {
        smallOrderBonus = 5;
      }
      
      // Premium High-Volume Order Bonus (+R5.00): If any single, individual order within the batch run has an un-discounted food product subtotal of R242.00 or more
      if (hasPremiumOrder) {
        premiumBonus = 5;
      }
    }

    // 3. Distance calculation using Nearest Neighbor sequence (from restaurant to first destination till the last)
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
      // First leg from Restaurant to closest customer
      totalDistance += sortedSequence[0].osmDistance || getDistance(restaurantLoc.lat, restaurantLoc.lng, sortedSequence[0].lat, sortedSequence[0].lng) * 1.3;

      // Subsequent customer destinations
      for (let i = 1; i < sortedSequence.length; i++) {
        const prev = sortedSequence[i - 1];
        const curr = sortedSequence[i];
        const straight = getDistance(prev.lat, prev.lng, curr.lat, curr.lng);
        totalDistance += straight * 1.3; // Winding factor of 1.3 for OSM estimation
      }
    }

    // Payout for distance beyond the first 3 km using per-km rate (configured or default R6/km)
    const extraKm = Math.max(0, totalDistance - 3);
    const rate = deliveryPerKmRate !== undefined ? deliveryPerKmRate : 6;
    extraDistancePayout = extraKm * rate;

    // 4. Paystack fee (Drivers are now excluded; split 2-way between business and restaurant)
    for (const order of orders) {
      if (order.paymentMethod === 'online') {
        const fee = calculatePaystackFee(order.totalAmount);
        paystackFeeTotal += fee;
      }
    }
    paystackFeeShare = 0; // Excluded from driver's earnings deduction

    // Final payout calculation (positive small-order recovery bonus and premium high-volume bonus instead of negative deduction)
    const creditBeforePaystack = basePayout + smallOrderBonus + premiumBonus + extraDistancePayout;
    payout = Math.max(0, creditBeforePaystack - paystackFeeShare);

    // Round for currency display
    basePayout = Math.round(basePayout * 100) / 100;
    smallOrderBonus = Math.round(smallOrderBonus * 100) / 100;
    premiumBonus = Math.round(premiumBonus * 100) / 100;
    smallOrderDeduction = Math.round(smallOrderDeduction * 100) / 100;
    totalDistance = Math.round(totalDistance * 100) / 100;
    extraDistancePayout = Math.round(extraDistancePayout * 100) / 100;
    paystackFeeTotal = Math.round(paystackFeeTotal * 100) / 100;
    paystackFeeShare = Math.round(paystackFeeShare * 100) / 100;
    payout = Math.round(payout * 100) / 100;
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
    smallOrderDeduction,
    smallOrderBonus,
    premiumBonus,
    totalDistance,
    extraDistancePayout,
    paystackFeeShare,
    paystackFeeTotal,
  };
}

export function calculateDriverDue(orders: Order[], driverId: string, deliveryPerKmRate?: number) {
  const runs = groupDriverOrders(orders, driverId, deliveryPerKmRate);
  const unpaidRuns = runs.filter((r) => !r.isPaid);
  const totalDue = unpaidRuns.reduce((sum, r) => sum + r.payout, 0);
  const unpaidOrdersCount = unpaidRuns.reduce((sum, r) => sum + r.orders.length, 0);
  return {
    totalDue,
    unpaidRunsCount: unpaidRuns.length,
    unpaidOrdersCount,
    allRuns: runs,
    unpaidRuns,
    paidRuns: runs.filter((r) => r.isPaid),
  };
}
