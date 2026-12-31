import React, { useState } from 'react';
import { Marker, Popup } from 'react-leaflet';
import L from 'leaflet';
import { Restaurant } from '../types';
import { formatRestaurantRating } from '../lib/utils';
import { Store, Navigation, Star, MapPin } from 'lucide-react';

const storeIconCache = new Map<string, L.DivIcon>();

export const createStoreMapIcon = (
  _name: string,
  _imageUrl?: string,
  isFranchise?: boolean,
  isHighlighted?: boolean
) => {
  const cacheKey = `${Boolean(isFranchise)}|${Boolean(isHighlighted)}`;
  const cached = storeIconCache.get(cacheKey);
  if (cached) return cached;

  const pinColor = isHighlighted ? '#10b981' : isFranchise ? '#f59e0b' : '#005f73';
  const pinSize = isHighlighted ? 22 : 18;
  const shadowStyle = isHighlighted
    ? 'box-shadow: 0 0 0 5px rgba(16, 185, 129, 0.28), 0 2px 8px rgba(0,0,0,0.45);'
    : 'box-shadow: 0 2px 7px rgba(0,0,0,0.45);';

  const icon = L.divIcon({
    className: 'custom-signed-store-marker',
    html: `
      <div style="width: 40px; height: 40px; display: flex; align-items: center; justify-content: center; cursor: pointer; background: transparent;">
        <div style="
          width: ${pinSize}px;
          height: ${pinSize}px;
          border-radius: 9999px;
          background: ${pinColor};
          border: 2.5px solid #ffffff;
          ${shadowStyle}
          display: flex;
          align-items: center;
          justify-content: center;
          transition: transform 150ms cubic-bezier(0.16, 1, 0.3, 1);
        ">
          <span style="width: 5px; height: 5px; border-radius: 9999px; background: #ffffff; opacity: 0.92;"></span>
        </div>
      </div>
    `,
    iconSize: [40, 40],
    iconAnchor: [20, 20],
    popupAnchor: [0, -14]
  });

  if (storeIconCache.size > 50) {
    storeIconCache.clear();
  }
  storeIconCache.set(cacheKey, icon);
  return icon;
};

const StorePopupLogo: React.FC<{ imageUrl?: string; name: string }> = ({ imageUrl, name }) => {
  const [imgFailed, setImgFailed] = useState(false);
  const cleanUrl = imageUrl?.trim();

  if (!cleanUrl || imgFailed) {
    return (
      <div className="w-10 h-10 rounded-full bg-stone-900 text-white border border-stone-200 flex items-center justify-center shrink-0">
        <Store size={18} />
      </div>
    );
  }

  return (
    <img
      src={cleanUrl}
      alt={name}
      referrerPolicy="no-referrer"
      onError={() => setImgFailed(true)}
      className="w-10 h-10 rounded-full object-cover border border-stone-200 shrink-0 bg-stone-100"
    />
  );
};

interface SignedStoreMarkersProps {
  restaurants: Restaurant[];
  onSelectRestaurant?: (restaurant: Restaurant) => void;
  onNavigateOsrm?: (restaurant: Restaurant) => void;
  highlightId?: string;
  userLat?: number;
  userLng?: number;
}

export const SignedStoreMarkers: React.FC<SignedStoreMarkersProps> = React.memo(({
  restaurants,
  onSelectRestaurant,
  onNavigateOsrm,
  highlightId,
}) => {
  return (
    <>
      {restaurants
        .filter((r) => r.lat && r.lng && typeof r.lat === 'number' && typeof r.lng === 'number' && !isNaN(r.lat) && !isNaN(r.lng))
        .map((restaurant) => {
          const isHighlighted = restaurant.id === highlightId;
          const icon = createStoreMapIcon(restaurant.name, restaurant.imageUrl, restaurant.isFranchise, isHighlighted);

          return (
            <Marker
              key={`signed-store-${restaurant.id}`}
              position={[restaurant.lat!, restaurant.lng!]}
              icon={icon}
            >
              <Popup>
                <div className="p-2.5 min-w-[210px] text-stone-900 font-sans">
                  <div className="flex items-center gap-2.5 mb-2">
                    <StorePopupLogo imageUrl={restaurant.imageUrl} name={restaurant.name} />
                    <div className="overflow-hidden">
                      <div className="font-extrabold text-xs text-stone-950 tracking-tight truncate">
                        {restaurant.name}
                      </div>
                      <div className="text-[11px] text-stone-500 font-medium truncate">
                        {restaurant.category || 'Restaurant Partner'}
                      </div>
                    </div>
                  </div>

                  {restaurant.address && (
                    <div className="flex items-start gap-1.5 text-[11px] text-stone-600 mb-2 leading-snug bg-stone-100/80 p-2 rounded-lg">
                      <MapPin size={12} className="shrink-0 mt-0.5 text-stone-500" />
                      <span className="line-clamp-2">{restaurant.address}</span>
                    </div>
                  )}

                  <div className="flex items-center gap-2 text-[11px] font-semibold text-stone-600 mb-3 px-0.5">
                    <span className="flex items-center gap-1 text-amber-600 tabular-nums">
                      <Star size={12} className="fill-amber-500 text-amber-500" />
                      {formatRestaurantRating(restaurant)}
                    </span>
                    <span aria-hidden="true" className="text-stone-300">·</span>
                    <span className={restaurant.isOpen !== false ? 'text-emerald-700 font-bold' : 'text-rose-700 font-bold'}>
                      {restaurant.isOpen !== false ? 'Open Now' : 'Closed'}
                    </span>
                  </div>

                  <div className="flex flex-col gap-1.5">
                    {onNavigateOsrm && (
                      <button
                        type="button"
                        onClick={() => onNavigateOsrm(restaurant)}
                        className="w-full min-h-[40px] px-3 py-2 bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg text-[11px] font-bold tracking-wide transition-colors flex items-center justify-center gap-1.5 shadow-sm cursor-pointer"
                      >
                        <Navigation size={13} />
                        <span>OSRM Route to Store</span>
                      </button>
                    )}

                    {onSelectRestaurant && (
                      <button
                        type="button"
                        onClick={() => onSelectRestaurant(restaurant)}
                        className="w-full min-h-[40px] px-3 py-2 bg-stone-900 hover:bg-stone-800 text-white rounded-lg text-[11px] font-bold tracking-wide transition-colors flex items-center justify-center gap-1.5 shadow-sm cursor-pointer"
                      >
                        <Store size={13} />
                        <span>View Menu & Order</span>
                      </button>
                    )}
                  </div>
                </div>
              </Popup>
            </Marker>
          );
        })}
    </>
  );
});
