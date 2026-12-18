import { FoodProduct, Restaurant, CuisineOption } from './types';

export const DEFAULT_RESTAURANTS: Restaurant[] = [
  {
    id: 'the-crave',
    name: 'The Crave',
    description: 'Signature flame-grilled BBQ beef ribs, succulent T-bones, burgers and golden fries.',
    imageUrl: 'https://images.unsplash.com/photo-1544025162-d76694265947?w=800&auto=format&fit=crop&q=80',
    category: 'Grill & Steaks',
    address: 'Vilakazi Precinct & Central Operations Hub, Soweto / Johannesburg',
    lat: -26.2384,
    lng: 27.9088,
    rating: 4.9,
    ratingCount: 184,
    totalRatings: 184,
    deliveryTime: '25-40 min',
    isOpen: true,
    visibilityPerimeter: 99999,
    commissionPercentage: 7,
    commissionRate: 7,
    createdAt: '2026-01-01T00:00:00.000Z'
  }
];

export const FOOD_PRODUCTS: FoodProduct[] = [
  {
    id: 'ribs-full',
    name: 'Full Rack BBQ Ribs',
    price: 320,
    description: 'Slow-cooked succulent beef ribs with our signature BBQ basting.',
    category: 'Mains',
    restaurantId: 'the-crave',
  },
  {
    id: 'ribs-half',
    name: 'Half Rack BBQ Ribs',
    price: 180,
    description: 'Delicious half rack of ribs with choice of side.',
    category: 'Mains',
    restaurantId: 'the-crave',
  },
  {
    id: 'steak-chips',
    name: 'T-Bone Steak & Chips',
    price: 240,
    description: 'Perfectly grilled 500g T-Bone served with rustic chips.',
    category: 'Mains',
    restaurantId: 'the-crave',
  },
  {
    id: 'chick-quarter',
    name: 'Quarter Chicken & Chips',
    price: 110,
    description: 'Flame-grilled quarter chicken with peri-peri or lemon & herb.',
    category: 'Mains',
    restaurantId: 'the-crave',
  },
  {
    id: 'wings-8',
    name: '8 Buffalo Wings',
    price: 95,
    description: 'Spicy or BBQ wings served with blue cheese dip.',
    category: 'Appetizers',
    restaurantId: 'the-crave',
  },
];

export const DEFAULT_CUISINES: CuisineOption[] = [
  { id: 'all', name: 'All Cuisines', emoji: '🍽️', keywords: [] },
  { id: 'grill', name: 'Grill & Steaks', emoji: '🥩', keywords: ['grill', 'steak', 'bbq', 'ribs', 'meat'] },
  { id: 'burgers', name: 'Burgers', emoji: '🍔', keywords: ['burger', 'smash', 'patty'] },
  { id: 'wings', name: 'Wings & Chicken', emoji: '🍗', keywords: ['chicken', 'wings', 'peri-peri'] }
];

export const WHATSAPP_NUMBER = '27721234567';

export const DEFAULT_ADMIN_DRIVE_FOLDER_ID = '1ifhynD9I0fk5P0i_hVMUOA87a-_v8xbX';
export const DEFAULT_ADMIN_DRIVE_FOLDER_URL = 'https://drive.google.com/drive/folders/1ifhynD9I0fk5P0i_hVMUOA87a-_v8xbX?usp=sharing';

export interface VisibilityPerimeterOption {
  value: number;
  label: string;
}

export const VISIBILITY_PERIMETER_OPTIONS: VisibilityPerimeterOption[] = [
  { value: 999999, label: 'Global (Worldwide)' },
  { value: 31, label: '< or = 31km visibility' },
  { value: 15, label: '< or = 15km visibility' },
  { value: 10, label: '< or = 10km visibility' },
  { value: 8, label: '< or = 8km visibility' },
  { value: 6, label: '< or = 6km visibility' },
  { value: 4.5, label: '< or = 4,5 km visibility' },
  { value: 3, label: '< or = 3km visibility' },
];

export function normalizeVisibilityPerimeterSelectValue(value?: number | null): number {
  const num = Number(value);
  if (!Number.isFinite(num) || num <= 0) return 6;
  if (num >= 99999) return 999999;
  return num;
}

