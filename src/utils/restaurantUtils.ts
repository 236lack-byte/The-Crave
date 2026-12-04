import { Restaurant } from '../types';

export type NormalizedVehicleType = 'bicycle' | 'scooter' | 'motorbike' | 'car';

export function normalizeVehicleType(raw?: string | null): NormalizedVehicleType {
  const val = String(raw || '').trim().toLowerCase();
  if (val === 'bicycle' || val === 'bike' || val === 'pushbike') return 'bicycle';
  if (val === 'scooter' || val === 'moped') return 'scooter';
  if (val === 'car' || val === 'sedan' || val === 'hatchback' || val === 'vehicle') return 'car';
  return 'motorbike';
}

export function hasInHouseDriverProgram(restaurant: Partial<Restaurant> | null | undefined): boolean {
  if (!restaurant) return false;
  return Boolean(
    restaurant.hasInHouseDrivers ||
    (Array.isArray(restaurant.inHouseDrivers) && restaurant.inHouseDrivers.length > 0)
  );
}

/**
 * Returns true if the restaurant operates with in-house drivers and ONLY has bicycle drivers
 * (no scooter, motorbike, or car drivers configured or active in-house).
 */
export function hasOnlyInHouseBicycleDrivers(
  restaurant: Partial<Restaurant> | null | undefined,
  onlineDrivers?: Array<{ driverId?: string; vehicleType?: string | null; isInHouseDriver?: boolean; inHouseRestaurantId?: string }>
): boolean {
  if (!restaurant || !hasInHouseDriverProgram(restaurant)) return false;

  const roster = Array.isArray(restaurant.inHouseDrivers) ? restaurant.inHouseDrivers : [];
  const liveInHouse = (onlineDrivers || []).filter((d) => {
    const isMarkedInHouse = Boolean(
      d.isInHouseDriver ||
      (d.inHouseRestaurantId && d.inHouseRestaurantId === restaurant.id) ||
      (restaurant.id && typeof d.driverId === 'string' && d.driverId.startsWith(`inhouse_${restaurant.id}_`))
    );
    if (!isMarkedInHouse) return false;
    if (d.inHouseRestaurantId && restaurant.id && d.inHouseRestaurantId !== restaurant.id) return false;
    return true;
  });

  if (roster.length === 0 && liveInHouse.length === 0) {
    return restaurant.inHouseDeliveryFeeMode === 'bicycle_vehicle';
  }

  const allRosterBicycles = roster.every((ih) => normalizeVehicleType(ih.vehicleType) === 'bicycle');
  const allLiveBicycles = liveInHouse.every((d) => normalizeVehicleType(d.vehicleType) === 'bicycle');
  return allRosterBicycles && allLiveBicycles;
}

/**
 * Determines whether an order should automatically look for and dispatch to a platform driver
 * as soon as the restaurant accepts the order:
 * - True if the restaurant does NOT have in-house drivers.
 * - True if the restaurant has in-house drivers, the delivery is > 3km, and the restaurant does NOT
 *   have an in-house scooter/motorcycle/car driver for > 3km orders.
 * - False if the restaurant has in-house drivers handling <= 3km orders or has a motorized in-house driver for > 3km orders.
 */
export function shouldDispatchToPlatformDrivers(
  restaurant: Partial<Restaurant> | null | undefined,
  distanceKm: number,
  onlineDrivers?: Array<{ driverId?: string; vehicleType?: string | null; isInHouseDriver?: boolean; inHouseRestaurantId?: string }>
): boolean {
  if (!hasInHouseDriverProgram(restaurant)) return true;
  return distanceKm > 3 && hasOnlyInHouseBicycleDrivers(restaurant, onlineDrivers);
}

/**
 * Calculates effective commission rate for visibility sorting, ad priority, and tier banners.
 * All restaurants (informal, independent, and franchise — with or without in-house delivery)
 * operate on the 7% - 9% commission tier structure (and 5% - 6.9% when set by the Platform Owner):
 * - 9% = equivalent to 18% (Gold Tier: 10 free ads/mo)
 * - 8% = equivalent to 16% (Silver Tier: 4 free ads/mo)
 * - 7% = equivalent to 13% (Basic Tier: 2 free ads/mo)
 * - 5% - 6.9% (Owner Special) = equivalent to 10% - 12% (2 free ads/mo)
 */
export function getEffectiveVisibilityCommission(restaurant: Partial<Restaurant> | null | undefined): number {
  if (!restaurant) return 13;
  const raw = restaurant.commissionPercentage ?? restaurant.commissionRate ?? 7;
  const comm = Number.isFinite(Number(raw)) ? Number(raw) : 7;

  // Legacy stored rates > 9
  if (comm > 9) {
    if (comm >= 18) return 18;
    if (comm >= 16) return 16;
    return 13;
  }

  if (comm >= 9) return 18; // 9% = 18% Gold Tier equivalent
  if (comm >= 8) return Math.round((16 + (comm - 8) * 2) * 10) / 10; // 8% = 16% Silver Tier equivalent
  if (comm >= 7) return Math.round((13 + (comm - 7) * 3) * 10) / 10; // 7% = 13% Basic Tier equivalent
  return Math.max(10, Math.round((10 + Math.max(0, comm - 5) * 1.5) * 10) / 10); // 5% - 6.9% Owner Special
}

/**
 * Returns tier metadata for a restaurant under the unified 7% - 9% (5% Owner floor) commission model
 */
export function getInHouseDriverTierInfo(commissionRate: number) {
  if (commissionRate >= 9) {
    return {
      rate: 9,
      equivalentRate: 18,
      tierName: 'Gold Tier',
      badgeColor: 'bg-amber-400 text-amber-950 border-amber-300',
      adBannersPerMonth: 10,
      description: '9% Commission • 18% Gold Visibility Equiv • 10 Free Ad Banners/mo'
    };
  }
  if (commissionRate >= 8) {
    return {
      rate: 8,
      equivalentRate: 16,
      tierName: 'Silver Tier',
      badgeColor: 'bg-slate-200 text-slate-900 border-slate-300',
      adBannersPerMonth: 4,
      description: '8% Commission • 16% Silver Visibility Equiv • 4 Free Ad Banners/mo'
    };
  }
  if (commissionRate >= 7) {
    return {
      rate: 7,
      equivalentRate: 13,
      tierName: 'Basic Tier',
      badgeColor: 'bg-amber-800 text-amber-100 border-amber-600',
      adBannersPerMonth: 2,
      description: '7% Commission • 13% Basic Visibility Equiv • 2 Free Ad Banners/mo'
    };
  }
  return {
    rate: commissionRate,
    equivalentRate: 10,
    tierName: 'Owner Special Tier',
    badgeColor: 'bg-purple-700 text-purple-100 border-purple-500',
    adBannersPerMonth: 2,
    description: `${commissionRate}% Owner Special Commission • 2 Free Ad Banners/mo`
  };
}

/**
 * Checks if a restaurant is an independent restaurant operating with in-house drivers enabled.
 */
export function isIndependentWithInHouseDrivers(restaurant: Partial<Restaurant> | null | undefined): boolean {
  if (!restaurant) return false;
  const isInformal = Boolean(restaurant.isInformalSpot || restaurant.spotType === 'kota_spot');
  const isFranchise = Boolean(restaurant.isFranchise || restaurant.franchiseId || restaurant.spotType === 'franchise_or_independent');
  return Boolean(restaurant.hasInHouseDrivers && !isFranchise && !isInformal);
}

export function isInformalSpotRestaurant(restaurant: Partial<Restaurant> | null | undefined): boolean {
  if (!restaurant) return false;
  return Boolean(restaurant.isInformalSpot || restaurant.spotType === 'kota_spot');
}

export function isInformalWithInHouseDrivers(restaurant: Partial<Restaurant> | null | undefined): boolean {
  if (!isInformalSpotRestaurant(restaurant)) return false;
  return Boolean(
    restaurant?.hasInHouseDrivers ||
    (restaurant?.inHouseDrivers && restaurant.inHouseDrivers.length > 0)
  );
}

export const SERVICE_FEE_UNDER_R50 = 2.70;
export const SERVICE_FEE_OVER_R50 = 3.00;

/**
 * Calculates the customer service fee for all orders based on order subtotal:
 * - Orders under R50: R2.70
 * - Orders R50 and over: R3.00
 */
export function calculateOrderServiceFee(orderSubtotal: number = 0): number {
  const subtotal = Number(orderSubtotal) || 0;
  return subtotal < 50 ? SERVICE_FEE_UNDER_R50 : SERVICE_FEE_OVER_R50;
}

export function getServiceFeeForRestaurant(
  _restaurant?: Partial<Restaurant> | null | undefined,
  _isGlobalCollection?: boolean,
  _distanceKm?: number | null,
  cartSubtotal: number = 0
): number {
  return calculateOrderServiceFee(cartSubtotal);
}

