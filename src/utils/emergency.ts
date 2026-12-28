import type { Restaurant } from '../types';

export type EmergencyReason = 'weather' | 'high_volume' | 'both';

export function resolveEmergencyReason(
  restaurant?: Pick<Restaurant, 'weatherEmergencyReason'> | null
): EmergencyReason {
  const raw = restaurant?.weatherEmergencyReason;
  if (raw === 'high_volume' || raw === 'both' || raw === 'weather') {
    return raw;
  }
  return 'weather';
}

export function getEmergencyReasonLabel(reason: EmergencyReason): string {
  switch (reason) {
    case 'high_volume':
      return 'High Order Volume';
    case 'both':
      return 'Weather & High Volume';
    case 'weather':
    default:
      return 'Bad Weather';
  }
}

export function getEmergencyReasonPhrase(reason: EmergencyReason): string {
  switch (reason) {
    case 'high_volume':
      return 'high order volume';
    case 'both':
      return 'bad weather and high order volume';
    case 'weather':
    default:
      return 'bad weather';
  }
}

export function getEmergencyCopy(restaurant?: Pick<Restaurant, 'name' | 'weatherEmergencyReason'> | null) {
  const reason = resolveEmergencyReason(restaurant);
  const reasonLabel = getEmergencyReasonLabel(reason);
  const reasonPhrase = getEmergencyReasonPhrase(reason);
  const restName = restaurant?.name || 'this restaurant';

  return {
    reason,
    reasonLabel,
    reasonPhrase,
    cardLockBadge:
      reason === 'high_volume'
        ? 'High Volume Lock'
        : reason === 'both'
          ? 'Emergency Lock'
          : 'Weather Lock',
    cardDelayBadge:
      reason === 'high_volume'
        ? 'High Volume Delay'
        : reason === 'both'
          ? 'Delivery Delay'
          : 'Weather Delay',
    shortLockButton:
      reason === 'high_volume'
        ? 'High Volume Lock'
        : reason === 'both'
          ? 'Emergency Lock'
          : 'Weather Lock',
    pausedButtonText:
      reason === 'high_volume'
        ? 'Paused • High Volume Lock'
        : reason === 'both'
          ? 'Paused • Emergency Lock'
          : 'Paused • Weather Lock',
    menuLockTitle: `Ordering Temporarily Paused — ${reasonLabel}`,
    menuLockDescription: `You can browse all menus, while "+ Add to Selection" is temporarily locked by ${restName} due to ${reasonPhrase}.`,
    checkoutLockDescription: `${restName} has temporarily locked new orders due to ${reasonPhrase}. Please try again shortly or browse other kitchens.`,
    delayTitle:
      reason === 'high_volume'
        ? 'High Volume Delivery Delay Notice'
        : reason === 'both'
          ? 'Delivery Delay Notice — Weather & High Volume'
          : 'Bad Weather Delivery Delay Notice',
    delayEntryHeadline:
      reason === 'high_volume'
        ? 'Arrivals Delayed Due to High Order Volume'
        : reason === 'both'
          ? 'Arrivals Delayed — Weather & High Volume'
          : 'Arrivals Delayed Due to Bad Weather',
    delayEntryBody: `Before you order from ${restName}, please note that order arrivals will be delayed due to ${reasonPhrase}. Thank you for your patience.`,
    delaySummaryMessage: `Order arrivals will be delayed due to ${reasonPhrase}.`,
    delayAlertHeader: (shortOrderId: string) =>
      reason === 'high_volume'
        ? `High Volume Delay Alert • #${shortOrderId}`
        : reason === 'both'
          ? `Delivery Delay Alert • #${shortOrderId}`
          : `Weather Delay Alert • #${shortOrderId}`,
    delayCustomerShortBody: `${restName}: Order arrivals will be delayed due to ${reasonPhrase}.`,
    delayTrackingDescription: `${restName} reports that order arrivals will be delayed due to ${reasonPhrase}. Thank you for your patience.`,
    carsModeTitle:
      reason === 'weather'
        ? 'Weather Mode: Only Cars Delivering'
        : `${reasonLabel}: Only Cars Delivering`,
    carsModeDescription:
      reason === 'weather'
        ? 'For courier safety in bad weather, only car deliveries and vehicle rates apply regardless of distance.'
        : `Due to ${reasonPhrase}, only car deliveries and vehicle rates apply regardless of distance.`,
    carsCheckoutChip:
      reason === 'high_volume'
        ? '🚗 High Volume • Cars & Scooters Rate'
        : reason === 'both'
          ? '🚗 Emergency Mode • Cars & Scooters Rate'
          : '🚗 Weather Mode • Cars & Scooters Rate',
    carsNoDriverMessage:
      reason === 'high_volume'
        ? 'High Volume Mode: Only car deliveries are enabled, and no car drivers are currently within 5km'
        : reason === 'both'
          ? 'Emergency Mode: Only car deliveries are enabled, and no car drivers are currently within 5km'
          : 'Emergency Weather Mode: Only car deliveries are enabled, and no car drivers are currently within 5km',
  };
}
