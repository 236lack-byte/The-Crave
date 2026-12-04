export const OWNER_TEST_EMAIL = '236lack@gmail.com';

export function isOwnerAccount236(email?: string | null): boolean {
  return (email || '').trim().toLowerCase() === OWNER_TEST_EMAIL;
}

export function isTheCraveRestaurant(
  restaurantOrOrder?: {
    id?: string | null;
    restaurantId?: string | null;
    name?: string | null;
    restaurantName?: string | null;
  } | null
): boolean {
  if (!restaurantOrOrder) return false;
  const rid = (restaurantOrOrder.id || restaurantOrOrder.restaurantId || '').trim().toLowerCase();
  if (rid === 'the-crave') return true;
  const name = (restaurantOrOrder.name || restaurantOrOrder.restaurantName || '').trim().toLowerCase();
  return name === 'the crave';
}

export function hasOtherAssignedEmailOnRestaurantDoc(
  restaurant?: {
    ownerEmail?: string | null;
    assignedEmail?: string | null;
    email?: string | null;
  } | null
): boolean {
  if (!restaurant) return false;
  return [restaurant.ownerEmail, restaurant.assignedEmail, restaurant.email].some((val) => {
    if (typeof val !== 'string') return false;
    const normalized = val.trim().toLowerCase();
    return Boolean(normalized && normalized.includes('@') && normalized !== OWNER_TEST_EMAIL);
  });
}

export function shouldOwner236RingForRestaurant(
  restaurant:
    | {
        id?: string | null;
        restaurantId?: string | null;
        name?: string | null;
        restaurantName?: string | null;
        ownerEmail?: string | null;
        assignedEmail?: string | null;
        email?: string | null;
      }
    | null
    | undefined,
  otherAssignedRestaurantIds?: Set<string> | null
): boolean {
  if (!restaurant) return false;
  if (isTheCraveRestaurant(restaurant)) return true;
  if (hasOtherAssignedEmailOnRestaurantDoc(restaurant)) return false;
  const rid = (restaurant.id || restaurant.restaurantId || '').trim();
  if (rid && otherAssignedRestaurantIds?.has(rid)) return false;
  return true;
}
