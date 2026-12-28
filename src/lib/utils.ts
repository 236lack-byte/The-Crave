import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

export function toDate(val: any): Date | null {
  if (!val) return null;
  if (val instanceof Date) return isNaN(val.getTime()) ? null : val;
  if (typeof val === 'string' || typeof val === 'number') {
    const d = new Date(val);
    return isNaN(d.getTime()) ? null : d;
  }
  if (val && typeof val.toDate === 'function') {
    return val.toDate();
  }
  if (val && typeof val.seconds === 'number') {
    return new Date(val.seconds * 1000);
  }
  return null;
}

export function toISODate(val: any): string | null {
  const d = toDate(val);
  return d ? d.toISOString().split('T')[0] : null;
}

import type { FoodProduct, OperatingHours, OperatingSchedule, Restaurant, RestaurantMenu } from '../types';

export const DEFAULT_OPERATING_SCHEDULE: OperatingSchedule = {
  monday: { open: '08:00', close: '22:00', isClosed: false },
  tuesday: { open: '08:00', close: '22:00', isClosed: false },
  wednesday: { open: '08:00', close: '22:00', isClosed: false },
  thursday: { open: '08:00', close: '22:00', isClosed: false },
  friday: { open: '08:00', close: '23:00', isClosed: false },
  saturday: { open: '08:00', close: '23:00', isClosed: false },
  sunday: { open: '09:00', close: '21:00', isClosed: false },
};

const DAY_KEYS: (keyof OperatingSchedule)[] = [
  'sunday',
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
  'saturday',
];

const SHORT_DAY_LABELS: Record<keyof OperatingSchedule, string> = {
  sunday: 'Sun',
  monday: 'Mon',
  tuesday: 'Tue',
  wednesday: 'Wed',
  thursday: 'Thu',
  friday: 'Fri',
  saturday: 'Sat',
};

function parseTimeToMinutes(timeStr?: string): number | null {
  if (!timeStr || typeof timeStr !== 'string' || !timeStr.includes(':')) return null;
  const [hStr, mStr] = timeStr.split(':');
  const h = Number(hStr);
  const m = Number(mStr);
  if (!Number.isFinite(h) || !Number.isFinite(m) || h < 0 || h > 23 || m < 0 || m > 59) {
    return null;
  }
  return h * 60 + m;
}

export function hasConfiguredOperatingSchedule(schedule: any): schedule is Partial<OperatingSchedule> {
  if (!schedule || typeof schedule !== 'object') return false;
  return DAY_KEYS.some((day) => {
    const entry = schedule[day];
    return Boolean(entry && typeof entry === 'object' && (typeof entry.isClosed === 'boolean' || (entry.open && entry.close)));
  });
}

export function isRestaurantOpen(restaurant: any, nowDate: Date = new Date()): boolean {
  if (!restaurant) return false;

  // When Operating Hours are configured, strictly open/close based on schedule (no Go Online/Offline manual override)
  if (!hasConfiguredOperatingSchedule(restaurant.operatingSchedule)) {
    return restaurant.isOpen !== false;
  }

  const scheduleMap = restaurant.operatingSchedule as Partial<OperatingSchedule>;
  const dayIndex = nowDate.getDay();
  const currentTime = nowDate.getHours() * 60 + nowDate.getMinutes();

  // Check if yesterday's overnight shift (e.g., 18:00 - 02:00) is still active right now
  const yesterdayKey = DAY_KEYS[(dayIndex + 6) % 7];
  const yesterdaySched = scheduleMap[yesterdayKey];
  if (yesterdaySched && !yesterdaySched.isClosed) {
    const prevOpen = parseTimeToMinutes(yesterdaySched.open);
    const prevClose = parseTimeToMinutes(yesterdaySched.close);
    if (prevOpen !== null && prevClose !== null && prevClose < prevOpen && currentTime < prevClose) {
      return true;
    }
  }

  // Check today's scheduled operating hours
  const todayKey = DAY_KEYS[dayIndex];
  const todaySched = scheduleMap[todayKey];
  if (!todaySched || todaySched.isClosed) return false;

  const openTime = parseTimeToMinutes(todaySched.open);
  const closeTime = parseTimeToMinutes(todaySched.close);
  if (openTime === null || closeTime === null) return false;
  if (openTime === closeTime) return false;

  // Overnight shift starting today (e.g., 18:00 - 02:00)
  if (closeTime < openTime) {
    return currentTime >= openTime;
  }

  // Standard same-day shift: opens at openTime, closes right at closeTime
  return currentTime >= openTime && currentTime < closeTime;
}

export interface RestaurantOperatingStatus {
  isOpen: boolean;
  usesSchedule: boolean;
  todayHoursText: string;
  nextChangeText: string;
}

export function getRestaurantOperatingStatus(restaurant: any, nowDate: Date = new Date()): RestaurantOperatingStatus {
  const open = isRestaurantOpen(restaurant, nowDate);

  if (!restaurant || !hasConfiguredOperatingSchedule(restaurant.operatingSchedule)) {
    return {
      isOpen: open,
      usesSchedule: false,
      todayHoursText: 'No schedule saved yet',
      nextChangeText: open ? 'Open (Save Operating Hours to automate)' : 'Closed (Save Operating Hours to automate)',
    };
  }

  const scheduleMap = restaurant.operatingSchedule as Partial<OperatingSchedule>;
  const dayIndex = nowDate.getDay();
  const currentTime = nowDate.getHours() * 60 + nowDate.getMinutes();
  const yesterdayKey = DAY_KEYS[(dayIndex + 6) % 7];
  const yesterdaySched = scheduleMap[yesterdayKey] as OperatingHours | undefined;
  const todayKey = DAY_KEYS[dayIndex];
  const todaySched = scheduleMap[todayKey] as OperatingHours | undefined;

  const todayHoursText = (!todaySched || todaySched.isClosed)
    ? 'Closed today'
    : `${todaySched.open} – ${todaySched.close}`;

  if (open) {
    // Check if open due to yesterday's overnight shift
    if (yesterdaySched && !yesterdaySched.isClosed) {
      const prevOpen = parseTimeToMinutes(yesterdaySched.open);
      const prevClose = parseTimeToMinutes(yesterdaySched.close);
      if (prevOpen !== null && prevClose !== null && prevClose < prevOpen && currentTime < prevClose) {
        return {
          isOpen: true,
          usesSchedule: true,
          todayHoursText,
          nextChangeText: `Closes at ${yesterdaySched.close}`,
        };
      }
    }

    return {
      isOpen: true,
      usesSchedule: true,
      todayHoursText,
      nextChangeText: todaySched?.close ? `Closes at ${todaySched.close}` : 'Open now',
    };
  }

  // Currently closed: check if opening later today
  if (todaySched && !todaySched.isClosed) {
    const openTime = parseTimeToMinutes(todaySched.open);
    if (openTime !== null && currentTime < openTime) {
      return {
        isOpen: false,
        usesSchedule: true,
        todayHoursText,
        nextChangeText: `Opens today at ${todaySched.open}`,
      };
    }
  }

  // Find next open day
  for (let offset = 1; offset <= 7; offset++) {
    const nextDayKey = DAY_KEYS[(dayIndex + offset) % 7];
    const nextSched = scheduleMap[nextDayKey];
    if (nextSched && !nextSched.isClosed && nextSched.open) {
      const openLabel = offset === 1 ? 'tomorrow' : SHORT_DAY_LABELS[nextDayKey];
      return {
        isOpen: false,
        usesSchedule: true,
        todayHoursText,
        nextChangeText: `Opens ${openLabel} at ${nextSched.open}`,
      };
    }
  }

  return {
    isOpen: false,
    usesSchedule: true,
    todayHoursText,
    nextChangeText: 'Closed all week',
  };
}

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function formatCurrency(amount: number) {
  return new Intl.NumberFormat('en-ZA', {
    style: 'currency',
    currency: 'ZAR',
  }).format(amount);
}

export function getDistance(lat1: number, lon1: number, lat2: number, lon2: number) {
  const R = 6371; // Radius of the earth in km
  const dLat = (lat2 - lat1) * Math.PI / 180;
  const dLon = (lon2 - lon1) * Math.PI / 180;
  const a = 
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) * 
    Math.sin(dLon / 2) * Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  const d = R * c; // Distance in km
  return d;
}

export interface SaleInfo {
  isOnSale: boolean;
  effectivePrice: number;
  originalPrice: number;
  savings: number;
  salePrice?: number;
  saleEndDate?: string;
  timeRemainingText?: string;
}

export function getSaleInfo(product: { price: number; salePrice?: number; saleEndDate?: string }): SaleInfo {
  const originalPrice = product.price || 0;
  if (
    typeof product.salePrice === 'number' &&
    product.salePrice > 0 &&
    product.salePrice < originalPrice &&
    product.saleEndDate
  ) {
    const now = new Date();
    let endDate: Date;
    if (product.saleEndDate.length === 10) {
      endDate = new Date(`${product.saleEndDate}T23:59:59`);
    } else {
      endDate = new Date(product.saleEndDate);
    }

    if (!isNaN(endDate.getTime()) && endDate.getTime() > now.getTime()) {
      const savings = originalPrice - product.salePrice;
      const diffMs = endDate.getTime() - now.getTime();
      const diffHours = Math.floor(diffMs / (1000 * 60 * 60));
      const diffDays = Math.floor(diffHours / 24);

      let timeRemainingText = '';
      if (diffDays >= 2) {
        timeRemainingText = `Sale ends in ${diffDays} days (${endDate.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })})`;
      } else if (diffDays === 1) {
        timeRemainingText = `Sale ends tomorrow (${endDate.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })})`;
      } else if (diffHours >= 1) {
        timeRemainingText = `Sale ends today in ${diffHours}h`;
      } else {
        const diffMins = Math.max(1, Math.floor(diffMs / (1000 * 60)));
        timeRemainingText = `Sale ends in ${diffMins} mins!`;
      }

      return {
        isOnSale: true,
        effectivePrice: product.salePrice,
        originalPrice,
        savings,
        salePrice: product.salePrice,
        saleEndDate: product.saleEndDate,
        timeRemainingText
      };
    }
  }

  return {
    isOnSale: false,
    effectivePrice: originalPrice,
    originalPrice,
    savings: 0
  };
}

export function formatRestaurantRating(restaurant?: { rating?: number; ratingCount?: number } | null): string {
  const count = Number(restaurant?.ratingCount || 0);
  if (count <= 0 || typeof restaurant?.rating !== 'number' || isNaN(restaurant.rating) || restaurant.rating <= 0) {
    return '0.0';
  }
  return restaurant.rating.toFixed(1);
}

export function normalizeRestaurantCommissionRate(rawRate?: number | null): number {
  const num = Number(rawRate);
  if (!Number.isFinite(num) || num <= 0) return 7;
  if (num >= 5 && num <= 9) {
    return Math.round(num * 10) / 10;
  }
  if (num < 5) return 5;
  // Map legacy >9% tiers into the unified 7% - 9% commission structure
  if (num >= 18) return 9;
  if (num >= 16) return 8;
  return 7;
}

export function getEffectiveCommissionPercentage(restaurant?: Partial<Restaurant> | null): number {
  if (!restaurant) return 7;
  const raw =
    typeof restaurant.commissionPercentage === 'number' && Number.isFinite(restaurant.commissionPercentage)
      ? restaurant.commissionPercentage
      : typeof restaurant.commissionRate === 'number' && Number.isFinite(restaurant.commissionRate)
      ? restaurant.commissionRate
      : 7;
  return normalizeRestaurantCommissionRate(raw);
}

export function calculateCommissionFeeAmount(originalPrice: number, commissionPercentage: number): number {
  const safeOrig = Number.isFinite(originalPrice) && originalPrice > 0 ? originalPrice : 0;
  const safePct = Number.isFinite(commissionPercentage) && commissionPercentage >= 0 ? commissionPercentage : 0;
  return Math.round(safeOrig * (safePct / 100) * 100) / 100;
}

export function calculatePriceWithCommission(originalPrice: number, commissionPercentage: number): number {
  const safeOrig = Number.isFinite(originalPrice) && originalPrice > 0 ? originalPrice : 0;
  const fee = calculateCommissionFeeAmount(safeOrig, commissionPercentage);
  return Math.round((safeOrig + fee) * 100) / 100;
}

export function getNormalizedProductPricing(
  product: { price: number; originalPrice?: number; appliedCommissionPercentage?: number },
  restaurant?: Partial<Restaurant> | null
): {
  originalPrice: number;
  commissionPercentage: number;
  commissionFeeAmount: number;
  customerPrice: number;
} {
  const commPct = getEffectiveCommissionPercentage(restaurant);
  let baseOriginal = 0;
  if (typeof product.originalPrice === 'number' && Number.isFinite(product.originalPrice) && product.originalPrice > 0) {
    baseOriginal = Math.round(product.originalPrice * 100) / 100;
  } else if (
    typeof product.appliedCommissionPercentage === 'number' &&
    Number.isFinite(product.appliedCommissionPercentage) &&
    product.appliedCommissionPercentage > 0 &&
    Number.isFinite(product.price) &&
    product.price > 0
  ) {
    baseOriginal = Math.round((product.price / (1 + product.appliedCommissionPercentage / 100)) * 100) / 100;
  } else {
    baseOriginal = Math.max(0, Math.round((Number(product.price) || 0) * 100) / 100);
  }
  const commissionFeeAmount = calculateCommissionFeeAmount(baseOriginal, commPct);
  const customerPrice = calculatePriceWithCommission(baseOriginal, commPct);
  return {
    originalPrice: baseOriginal,
    commissionPercentage: commPct,
    commissionFeeAmount,
    customerPrice,
  };
}

export const EXTRAS_COMMISSION_PERCENTAGE = 10;

export function getExtraPricingWithTenPercentFee(extra?: { price?: number; originalPrice?: number } | null): {
  originalPrice: number;
  feeAmount: number;
  customerPrice: number;
  commissionPercentage: number;
} {
  const rawOriginal =
    typeof extra?.originalPrice === 'number' && extra.originalPrice > 0
      ? extra.originalPrice
      : Number(extra?.price || 0);
  const originalPrice = Number.isFinite(rawOriginal) && rawOriginal > 0
    ? Math.round(rawOriginal * 100) / 100
    : 0;
  const feeAmount = calculateCommissionFeeAmount(originalPrice, EXTRAS_COMMISSION_PERCENTAGE);
  const customerPrice = calculatePriceWithCommission(originalPrice, EXTRAS_COMMISSION_PERCENTAGE);
  return {
    originalPrice,
    feeAmount,
    customerPrice,
    commissionPercentage: EXTRAS_COMMISSION_PERCENTAGE,
  };
}

export const MENU_WEEKDAYS = [
  { value: 1, short: 'Mon', full: 'Monday' },
  { value: 2, short: 'Tue', full: 'Tuesday' },
  { value: 3, short: 'Wed', full: 'Wednesday' },
  { value: 4, short: 'Thu', full: 'Thursday' },
  { value: 5, short: 'Fri', full: 'Friday' },
  { value: 6, short: 'Sat', full: 'Saturday' },
  { value: 0, short: 'Sun', full: 'Sunday' },
] as const;

const WEEKDAY_ORDER_MAP: Record<number, number> = {
  1: 0,
  2: 1,
  3: 2,
  4: 3,
  5: 4,
  6: 5,
  0: 6,
};

const WEEKDAY_META_BY_VALUE: Record<number, { short: string; full: string }> = {
  0: { short: 'Sun', full: 'Sunday' },
  1: { short: 'Mon', full: 'Monday' },
  2: { short: 'Tue', full: 'Tuesday' },
  3: { short: 'Wed', full: 'Wednesday' },
  4: { short: 'Thu', full: 'Thursday' },
  5: { short: 'Fri', full: 'Friday' },
  6: { short: 'Sat', full: 'Saturday' },
};

export function normalizeAvailableDays(days?: number[] | null): number[] {
  if (!Array.isArray(days)) return [];
  const unique = new Set<number>();
  for (const d of days) {
    const n = Number(d);
    if (Number.isInteger(n) && n >= 0 && n <= 6) {
      unique.add(n);
    }
  }
  return Array.from(unique).sort((a, b) => (WEEKDAY_ORDER_MAP[a] ?? 99) - (WEEKDAY_ORDER_MAP[b] ?? 99));
}

export function formatMenuDaysSummary(days?: number[] | null): string {
  const normalized = normalizeAvailableDays(days);
  if (normalized.length === 0) return '';
  if (normalized.length === 7) return 'Every day';
  if (
    normalized.length === 5 &&
    normalized[0] === 1 &&
    normalized[1] === 2 &&
    normalized[2] === 3 &&
    normalized[3] === 4 &&
    normalized[4] === 5
  ) {
    return 'Mon–Fri';
  }
  if (normalized.length === 2 && normalized[0] === 6 && normalized[1] === 0) {
    return 'Sat & Sun';
  }
  return normalized.map((d) => WEEKDAY_META_BY_VALUE[d]?.short || '').filter(Boolean).join(', ');
}

export interface MenuPageAvailability {
  isAvailable: boolean;
  hasSchedule: boolean;
  hasDaySchedule: boolean;
  hasTimeSchedule: boolean;
  availableDays?: number[];
  daysLabel?: string;
  timeLabel?: string;
  startTime?: string;
  endTime?: string;
  statusLabel: string;
  windowLabel?: string;
  nextUnlockLabel?: string;
  buttonLabel: string;
}

export function getMenuPageAvailability(
  menu?: Pick<
    RestaurantMenu,
    'availabilityEnabled' | 'availableFrom' | 'availableUntil' | 'dayScheduleEnabled' | 'availableDays'
  > | null,
  nowDate: Date = new Date()
): MenuPageAvailability {
  if (!menu) {
    return {
      isAvailable: true,
      hasSchedule: false,
      hasDaySchedule: false,
      hasTimeSchedule: false,
      statusLabel: 'Always available',
      buttonLabel: 'Add to Selection',
    };
  }

  const startMin = menu.availabilityEnabled ? parseTimeToMinutes(menu.availableFrom) : null;
  const endMin = menu.availabilityEnabled ? parseTimeToMinutes(menu.availableUntil) : null;
  const hasTimeSchedule = Boolean(menu.availabilityEnabled && startMin !== null && endMin !== null);

  const normalizedDays = normalizeAvailableDays(menu.availableDays);
  const hasDaySchedule = Boolean(menu.dayScheduleEnabled);

  if (!hasTimeSchedule && !hasDaySchedule) {
    return {
      isAvailable: true,
      hasSchedule: false,
      hasDaySchedule: false,
      hasTimeSchedule: false,
      statusLabel: 'Always available',
      buttonLabel: 'Add to Selection',
    };
  }

  const daySet = new Set(normalizedDays);
  const daysLabel = hasDaySchedule ? (formatMenuDaysSummary(normalizedDays) || 'No days selected') : undefined;
  const timeLabel = hasTimeSchedule ? `${menu.availableFrom} – ${menu.availableUntil}` : undefined;
  const windowLabel = [daysLabel, timeLabel].filter(Boolean).join(' · ') || undefined;

  const todayDay = nowDate.getDay();
  const yesterdayDay = (todayDay + 6) % 7;
  const currentTime = nowDate.getHours() * 60 + nowDate.getMinutes();

  let isAvailable = true;

  if (hasDaySchedule && daySet.size === 0) {
    isAvailable = false;
  } else if (hasDaySchedule && !hasTimeSchedule) {
    isAvailable = daySet.has(todayDay);
  } else if (!hasDaySchedule && hasTimeSchedule && startMin !== null && endMin !== null) {
    if (startMin !== endMin) {
      if (endMin < startMin) {
        isAvailable = currentTime >= startMin || currentTime < endMin;
      } else {
        isAvailable = currentTime >= startMin && currentTime < endMin;
      }
    }
  } else if (hasDaySchedule && hasTimeSchedule && startMin !== null && endMin !== null) {
    if (startMin === endMin) {
      isAvailable = daySet.has(todayDay);
    } else if (endMin < startMin) {
      // Overnight window opened on an enabled day
      isAvailable = (daySet.has(todayDay) && currentTime >= startMin) || (daySet.has(yesterdayDay) && currentTime < endMin);
    } else {
      isAvailable = daySet.has(todayDay) && currentTime >= startMin && currentTime < endMin;
    }
  }

  let nextUnlockLabel: string | undefined;
  let buttonLabel = 'Add to Selection';

  if (!isAvailable) {
    if (hasDaySchedule && daySet.size === 0) {
      nextUnlockLabel = 'No unlock days selected';
      buttonLabel = 'Locked • Unavailable';
    } else {
      let foundUnlock: { offset: number; day: number } | null = null;
      for (let offset = 0; offset <= 7; offset++) {
        const candDay = (todayDay + offset) % 7;
        if (hasDaySchedule && !daySet.has(candDay)) continue;

        if (offset === 0) {
          if (hasTimeSchedule && startMin !== null && endMin !== null && startMin !== endMin) {
            const canOpenLaterToday =
              endMin > startMin
                ? currentTime < startMin
                : currentTime >= endMin && currentTime < startMin;
            if (canOpenLaterToday) {
              foundUnlock = { offset: 0, day: candDay };
              break;
            }
          }
          continue;
        }

        foundUnlock = { offset, day: candDay };
        break;
      }

      if (foundUnlock) {
        const meta = WEEKDAY_META_BY_VALUE[foundUnlock.day];
        const hasSpecificTime = Boolean(hasTimeSchedule && startMin !== null && endMin !== null && startMin !== endMin);
        if (foundUnlock.offset === 0 && hasSpecificTime) {
          nextUnlockLabel = `Unlocks today at ${menu.availableFrom}`;
          buttonLabel = `Locked • ${timeLabel}`;
        } else if (foundUnlock.offset === 1) {
          nextUnlockLabel = hasSpecificTime
            ? `Unlocks tomorrow (${meta.full}) at ${menu.availableFrom}`
            : `Unlocks tomorrow (${meta.full})`;
          buttonLabel = hasSpecificTime
            ? `Locked • Tomorrow ${menu.availableFrom}`
            : `Locked • Unlocks Tomorrow`;
        } else {
          nextUnlockLabel = hasSpecificTime
            ? `Unlocks ${meta.full} at ${menu.availableFrom}`
            : `Unlocks ${meta.full}`;
          buttonLabel = hasSpecificTime
            ? `Locked • ${meta.short} ${menu.availableFrom}`
            : `Locked • Unlocks ${meta.short}`;
        }
      } else {
        nextUnlockLabel = windowLabel ? `Available ${windowLabel}` : 'Currently locked';
        buttonLabel = windowLabel ? `Locked • ${windowLabel}` : 'Locked';
      }
    }
  }

  return {
    isAvailable,
    hasSchedule: true,
    hasDaySchedule,
    hasTimeSchedule,
    availableDays: hasDaySchedule ? normalizedDays : undefined,
    daysLabel,
    timeLabel,
    startTime: hasTimeSchedule ? menu.availableFrom : undefined,
    endTime: hasTimeSchedule ? menu.availableUntil : undefined,
    windowLabel,
    nextUnlockLabel,
    buttonLabel,
    statusLabel: isAvailable
      ? hasTimeSchedule && hasDaySchedule
        ? `Unlocked today (${daysLabel}) • Until ${menu.availableUntil}`
        : hasTimeSchedule
          ? `Active now • Until ${menu.availableUntil}`
          : `Unlocked today • ${daysLabel}`
      : `Locked • ${nextUnlockLabel}`,
  };
}

export function isMenuPageAvailable(
  menu?: Pick<
    RestaurantMenu,
    'availabilityEnabled' | 'availableFrom' | 'availableUntil' | 'dayScheduleEnabled' | 'availableDays'
  > | null,
  nowDate: Date = new Date()
): boolean {
  return getMenuPageAvailability(menu, nowDate).isAvailable;
}

export function isProductOutOfStock(
  product?: Pick<FoodProduct, 'id' | 'isOutOfStock'> | null,
  restaurant?: Pick<Restaurant, 'id' | 'outOfStockProductIds'> | null
): boolean {
  if (!product) return false;
  if (product.isOutOfStock) return true;
  if (restaurant?.id && Array.isArray(restaurant.outOfStockProductIds) && product.id) {
    return restaurant.outOfStockProductIds.includes(product.id);
  }
  return false;
}


