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

export function isRestaurantOpen(restaurant: any): boolean {
  // Manual override takes precedence
  if (restaurant.manualStatus === 'offline') return false;
  if (restaurant.manualStatus === 'online') return true;

  // If no schedule, fallback to legacy isOpen or assume true
  if (!restaurant.operatingSchedule) return restaurant.isOpen !== false;

  const now = new Date();
  const dayName = now.toLocaleDateString('en-US', { weekday: 'long' }).toLowerCase();
  const schedule = (restaurant.operatingSchedule as any)[dayName];

  if (!schedule || schedule.isClosed || !schedule.open || !schedule.close) return false;

  try {
    const [openHour, openMin] = schedule.open.split(':').map(Number);
    const [closeHour, closeMin] = schedule.close.split(':').map(Number);

    const currentTime = now.getHours() * 60 + now.getMinutes();
    const openTime = openHour * 60 + openMin;
    const closeTime = closeHour * 60 + closeMin;

    if (isNaN(openTime) || isNaN(closeTime)) return true; // Fallback if data is bad but exists

    // Handle shifts crossing midnight (e.g. 18:00 to 02:00)
    if (closeTime < openTime) {
      return currentTime >= openTime || currentTime <= closeTime;
    }

    return currentTime >= openTime && currentTime <= closeTime;
  } catch (e) {
    console.error("Error parsing restaurant schedule:", e);
    return true; // Fallback to open if schedule is malformed
  }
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
