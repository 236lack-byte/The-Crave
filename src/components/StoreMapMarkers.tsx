import React from 'react';
import { Marker, Popup } from 'react-leaflet';
import L from 'leaflet';
import { Restaurant } from '../types';
import { formatRestaurantRating } from '../lib/utils';
import { Store, Navigation, Star, Clock } from 'lucide-react';

const storeIconCache = new Map<string, L.DivIcon>();

export const createStoreMapIcon = (name: string, imageUrl?: string, isFranchise?: boolean, isHighlighted?: boolean) => {
  const fallbackImg = 'https://images.unsplash.com/photo-1555396273-367ea4eb4db5?auto=format&fit=crop&q=80&w=200';
  const imgUrl = imageUrl && imageUrl.trim() !== '' ? imageUrl : fallbackImg;
  const cacheKey = `${name || 'Store'}|${imgUrl}|${Boolean(isFranchise)}|${Boolean(isHighlighted)}`;
  const cached = storeIconCache.get(cacheKey);
  if (cached) return cached;

  const borderColor = isHighlighted ? '#10b981' : (isFranchise ? '#f59e0b' : '#005f73');
  const badgeBg = isHighlighted ? '#10b981' : (isFranchise ? '#f59e0b' : '#005f73');
  const safeName = (name || 'Store').replace(/"/g, '&quot;');

  const icon = L.divIcon({
    className: 'custom-signed-store-marker',
    html: `
      <div style="display: flex; flex-direction: column; align-items: center; justify-content: center; transform: translate(-50%, -100%); cursor: pointer; pointer-events: auto;">
        <div style="
          background: #0f172a;
          border: 3px solid ${borderColor};
          border-radius: 9999px;
          padding: 2px;
          width: 42px;
          height: 42px;
          box-shadow: 0 4px 14px rgba(0,0,0,0.7);
          overflow: hidden;
          display: flex;
          align-items: center;
          justify-content: center;
          transition: transform 0.2s ease;
        ">
          <img src="${imgUrl}" alt="${safeName}" style="width: 100%; height: 100%; object-fit: cover; border-radius: 9999px;" onerror="this.src='${fallbackImg}'" />
        </div>
        <div style="
          background: ${badgeBg};
          color: #ffffff;
          font-size: 10px;
          font-weight: 800;
          font-family: system-ui, -apple-system, sans-serif;
          padding: 2px 8px;
          border-radius: 8px;
          white-space: nowrap;
          margin-top: 3px;
          text-transform: uppercase;
          letter-spacing: 0.4px;
          box-shadow: 0 2px 8px rgba(0,0,0,0.6);
          max-width: 140px;
          overflow: hidden;
          text-overflow: ellipsis;
        ">
          ${safeName}
        </div>
      </div>
    `,
    iconSize: [0, 0],
    iconAnchor: [0, 0],
    popupAnchor: [0, -46]
  });

  if (storeIconCache.size > 200) {
    storeIconCache.clear();
  }
  storeIconCache.set(cacheKey, icon);
  return icon;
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
                <div className="p-2.5 min-w-[200px] text-stone-900 font-sans">
                  <div className="flex items-center gap-2 mb-2">
                    <img
                      src={restaurant.imageUrl || 'https://images.unsplash.com/photo-1555396273-367ea4eb4db5?auto=format&fit=crop&q=80&w=200'}
                      alt={restaurant.name}
                      className="w-10 h-10 rounded-full object-cover border-2 border-primary/20 shrink-0"
                    />
                    <div className="overflow-hidden">
                      <div className="font-extrabold text-xs text-stone-950 uppercase tracking-tight truncate">
                        {restaurant.name}
                      </div>
                      <div className="text-[10px] text-stone-500 font-medium truncate">
                        {restaurant.category || 'Restaurant Partner'}
                      </div>
                    </div>
                  </div>

                  {restaurant.address && (
                    <div className="text-[10px] text-stone-600 mb-2 line-clamp-2 leading-snug bg-stone-100 p-1.5 rounded-md">
                      📍 {restaurant.address}
                    </div>
                  )}

                  <div className="flex items-center justify-between text-[10px] font-bold text-stone-600 mb-3 bg-stone-50 p-1.5 rounded-md">
                    <span className="flex items-center gap-1 text-amber-600">
                      <Star size={11} className="fill-amber-500 text-amber-500" />
                      {formatRestaurantRating(restaurant)}
                    </span>
                    <span className={`px-1.5 py-0.5 rounded text-[9px] font-extrabold uppercase ${restaurant.isOpen !== false ? 'bg-emerald-100 text-emerald-800' : 'bg-rose-100 text-rose-800'}`}>
                      {restaurant.isOpen !== false ? 'Open Now' : 'Closed'}
                    </span>
                  </div>

                  <div className="flex flex-col gap-1.5">
                    {onNavigateOsrm && (
                      <button
                        type="button"
                        onClick={() => onNavigateOsrm(restaurant)}
                        className="w-full py-2 bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg text-[10px] font-black uppercase tracking-wider transition-all flex items-center justify-center gap-1.5 shadow-sm"
                      >
                        <Navigation size={12} />
                        OSRM Route to Store
                      </button>
                    )}

                    {onSelectRestaurant && (
                      <button
                        type="button"
                        onClick={() => onSelectRestaurant(restaurant)}
                        className="w-full py-2 bg-stone-900 hover:bg-stone-800 text-white rounded-lg text-[10px] font-black uppercase tracking-wider transition-all flex items-center justify-center gap-1.5 shadow-sm"
                      >
                        <Store size={12} />
                        View Menu & Order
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
