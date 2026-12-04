import React, { useState, useEffect, useRef } from 'react';
import { useAuth, db } from '../firebase';
import { doc, setDoc, updateDoc } from 'firebase/firestore';
import { useNavigate } from 'react-router-dom';
import {
  MapPin,
  Phone,
  User as UserIcon,
  Save,
  Loader2,
  AlertTriangle,
  House,
  Navigation,
  CheckCircle,
  X,
  Trash2,
  UserX,
  Search,
  Crosshair
} from 'lucide-react';
import { UserProfile } from '../types';
import { MapContainer, TileLayer, Marker, useMap, useMapEvents } from 'react-leaflet';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { motion, AnimatePresence } from 'motion/react';
import { fetchPostalCodeWithAI } from '../services/aiService';
import {
  getMapTileConfig,
  getCurrentDeviceLocation,
  reverseGeocodeFast,
  searchSouthAfricanPlaces,
  DEFAULT_OPERATIONAL_LOCATION,
  isValidCoordinates,
  type PlaceSearchResult
} from '../utils/mapConfig';

// Fix for default marker icons in Leaflet when used with build tools
delete (L.Icon.Default.prototype as any)._getIconUrl;
L.Icon.Default.mergeOptions({
  iconRetinaUrl: 'https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon-2x.png',
  iconUrl: 'https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon.png',
  shadowUrl: 'https://unpkg.com/leaflet@1.9.4/dist/images/marker-shadow.png',
});

function RecenterMap({ lat, lng }: { lat: number; lng: number }) {
  const map = useMap();
  useEffect(() => {
    if (typeof lat === 'number' && typeof lng === 'number' && !isNaN(lat) && !isNaN(lng) && lat !== 0 && lng !== 0) {
      map.setView([lat, lng], Math.max(map.getZoom(), 16), { animate: true });
      setTimeout(() => map.invalidateSize(), 100);
    }
  }, [lat, lng, map]);
  return null;
}

function MapClickHandler({ onSelectLocation }: { onSelectLocation: (lat: number, lng: number) => void }) {
  const map = useMapEvents({
    click(e) {
      onSelectLocation(e.latlng.lat, e.latlng.lng);
    },
  });

  useEffect(() => {
    setTimeout(() => map.invalidateSize(), 150);
  }, [map]);

  return null;
}

export default function Profile() {
  const { user, profile, loading: authLoading, deleteAccount } = useAuth();
  const [loading, setLoading] = useState(false);
  const [detecting, setDetecting] = useState(false);
  const [geocodingPin, setGeocodingPin] = useState(false);
  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [saveFeedback, setSaveFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  const [formData, setFormData] = useState({
    firstName: '',
    lastName: '',
    phone: '',
    postalCode: '',
    address: '',
    lat: 0,
    lng: 0
  });

  // Address search state
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<PlaceSearchResult[]>([]);
  const [isSearchingAddress, setIsSearchingAddress] = useState(false);

  const navigate = useNavigate();

  const [hasAutoTriggered, setHasAutoTriggered] = useState(false);
  const [showLocationWarning, setShowLocationWarning] = useState(false);
  const [warningMessage, setWarningMessage] = useState<string>('');
  const [accuracy, setAccuracy] = useState<number | null>(null);
  const [isMounted, setIsMounted] = useState(false);
  const profileInitRef = useRef(false);

  useEffect(() => {
    setIsMounted(true);
  }, []);

  // Sync profile data into form state whenever profile loads or updates with a saved location
  useEffect(() => {
    if (profile) {
      const hasSavedLocation = Boolean(profile.location?.lat && profile.location.lat !== 0);
      if (!profileInitRef.current || (formData.lat === 0 && hasSavedLocation)) {
        setFormData({
          firstName: profile.firstName || user?.displayName?.split(' ')[0] || '',
          lastName: profile.lastName || user?.displayName?.split(' ').slice(1).join(' ') || '',
          phone: profile.phone || '',
          postalCode: profile.location?.postalCode || '',
          address: profile.location?.address || '',
          lat: profile.location?.lat || 0,
          lng: profile.location?.lng || 0
        });
        profileInitRef.current = true;
      }
    } else if (user && !profileInitRef.current) {
      setFormData(prev => ({
        ...prev,
        firstName: prev.firstName || user.displayName?.split(' ')[0] || '',
        lastName: prev.lastName || user.displayName?.split(' ').slice(1).join(' ') || '',
      }));
    }
  }, [profile, user]);

  // Debounced South African address search
  useEffect(() => {
    const trimmed = searchQuery.trim();
    if (trimmed.length < 3) {
      setSearchResults([]);
      setIsSearchingAddress(false);
      return;
    }
    setIsSearchingAddress(true);
    const timer = setTimeout(async () => {
      try {
        const results = await searchSouthAfricanPlaces(trimmed);
        setSearchResults(results);
      } catch {
        setSearchResults([]);
      } finally {
        setIsSearchingAddress(false);
      }
    }, 350);
    return () => clearTimeout(timer);
  }, [searchQuery]);

  const handlePinLocation = async (lat: number, lng: number) => {
    // A map pin or native location event provides a usable location even if a
    // separate browser GPS request previously failed.
    setShowLocationWarning(false);
    setFormData(prev => ({ ...prev, lat, lng }));
    setGeocodingPin(true);
    try {
      const geo = await reverseGeocodeFast(lat, lng, 4500);
      let postalCode = geo.postalCode || '';

      if (!postalCode && geo.address) {
        try {
          const aiPostal = await fetchPostalCodeWithAI(geo.address);
          if (aiPostal) postalCode = aiPostal;
        } catch {
          // Ignore AI fallback error
        }
      }

      setFormData(prev => ({
        ...prev,
        lat,
        lng,
        address: geo.address || prev.address || `Lat ${lat.toFixed(5)}, Lng ${lng.toFixed(5)}`,
        postalCode: postalCode && postalCode.length >= 4 ? postalCode : prev.postalCode || '0152'
      }));
    } catch (e) {
      console.error('Geocoding failed on map pin:', e);
    } finally {
      setGeocodingPin(false);
    }
  };

  const useLiveLocation = async () => {
    setDetecting(true);
    setAccuracy(null);
    setShowLocationWarning(false);

    try {
      const result = await getCurrentDeviceLocation({
        enableHighAccuracy: true,
        timeoutMs: 10000
      });

      setDetecting(false);

      if (result.source !== 'default' && result.lat !== 0 && result.lng !== 0) {
        setAccuracy(result.accuracy);
        let postalCode = result.postalCode || '';
        if (!postalCode && result.address) {
          try {
            const aiPostal = await fetchPostalCodeWithAI(result.address);
            if (aiPostal) postalCode = aiPostal;
          } catch {
            // Ignore
          }
        }
        setFormData(prev => ({
          ...prev,
          lat: result.lat,
          lng: result.lng,
          address: result.address || prev.address,
          postalCode: postalCode || prev.postalCode || '0152'
        }));
      } else {
        // Don't show a GPS failure notice over a location that is already
        // available from the profile, native bridge, or a map pin.
        if (!isValidCoordinates(formData.lat, formData.lng)) {
          setWarningMessage(
            result.errorMessage ||
              'Could not acquire live GPS signal. You can search your street address below or drag the pin on the map.'
          );
          setShowLocationWarning(true);
        } else {
          setShowLocationWarning(false);
        }
        // Keep the map's viewport fallback separate from the saved GPS address.
      }
    } catch (e) {
      setDetecting(false);
      if (!isValidCoordinates(formData.lat, formData.lng)) {
        setWarningMessage('Unable to access device GPS. Please search your address or drag the map pin.');
        setShowLocationWarning(true);
      } else {
        setShowLocationWarning(false);
      }
    }
  };

  // Auto-detect location ONLY if the user has no saved location at all
  useEffect(() => {
    if (authLoading || detecting || !user || hasAutoTriggered) return;
    if (profile === null) return; // Wait until profile snapshot resolves
    if (profile?.location?.lat && profile.location.lat !== 0) return;

    const timer = setTimeout(() => {
      setHasAutoTriggered(true);
      useLiveLocation();
    }, 600);

    return () => clearTimeout(timer);
  }, [authLoading, user, detecting, hasAutoTriggered, profile]);

  useEffect(() => {
    const handleGpsDetected = (e: Event) => {
      const customEvent = e as CustomEvent;
      if (customEvent.detail && typeof customEvent.detail.lat === 'number' && typeof customEvent.detail.lng === 'number') {
        const loc = customEvent.detail;
        handlePinLocation(loc.lat, loc.lng);
        setShowLocationWarning(false);
        setDetecting(false);
      }
    };

    window.addEventListener('crave_gps_location_detected', handleGpsDetected);
    return () => window.removeEventListener('crave_gps_location_detected', handleGpsDetected);
  }, []);

  const handleSelectSearchResult = (item: PlaceSearchResult) => {
    const lat = parseFloat(item.lat);
    const lng = parseFloat(item.lon);
    if (!isNaN(lat) && !isNaN(lng)) {
      setShowLocationWarning(false);
      setFormData(prev => ({
        ...prev,
        lat,
        lng,
        address: item.display_name,
        postalCode: item.postalCode || prev.postalCode || '0152'
      }));
    }
    setSearchQuery('');
    setSearchResults([]);
  };

  if (authLoading) {
    return (
      <div className="flex justify-center items-center h-screen">
        <Loader2 className="animate-spin text-primary" size={40} />
      </div>
    );
  }
  if (!user) return <div className="p-8 text-center font-bold">Please log in to view your profile.</div>;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setSaveFeedback(null);
    try {
      const hasValidLocation = isValidCoordinates(formData.lat, formData.lng);
      const finalLat = hasValidLocation ? formData.lat : null;
      const finalLng = hasValidLocation ? formData.lng : null;

      const updatedProfile: Partial<UserProfile> = {
        firstName: formData.firstName.trim(),
        lastName: formData.lastName.trim(),
        phone: formData.phone.trim(),
        ...(hasValidLocation ? {
          location: {
            lat: finalLat!,
            lng: finalLng!,
            address: formData.address.trim(),
            postalCode: formData.postalCode.trim(),
          }
        } : {})
      };
      await setDoc(doc(db, 'users', user.uid), updatedProfile, { merge: true });

      // Also sync active session delivery location so Order Now immediately reflects the saved profile address
      if (hasValidLocation) sessionStorage.setItem(
        'crave_active_temp_location',
        JSON.stringify({
          address: formData.address.trim(),
          lat: finalLat,
          lng: finalLng,
          isTemporary: false
        })
      );
      if (hasValidLocation) sessionStorage.setItem('crave_location_choice', 'saved');

      // If user is linked to a restaurant, also update the linked restaurant's address
      if (profile?.restaurantId && hasValidLocation) {
        try {
          await updateDoc(doc(db, 'restaurants', profile.restaurantId), {
            address: formData.address.trim(),
            lat: finalLat,
            lng: finalLng
          });
        } catch (err) {
          console.error('Failed to sync restaurant address from profile update:', err);
        }
      }

      setSaveFeedback({
        type: 'success',
        message: hasValidLocation
          ? 'Profile & delivery location saved! Redirecting to Order Now...'
          : 'Profile saved. Add or detect a delivery address to use distance-based delivery. Redirecting to Order Now...'
      });
      setTimeout(() => {
        navigate('/order');
      }, 900);
    } catch (error) {
      console.error('Error updating profile:', error);
      setSaveFeedback({
        type: 'error',
        message: 'Failed to update profile. Please check your connection and try again.'
      });
    } finally {
      setLoading(false);
    }
  };

  const handleConfirmDeleteAccount = async () => {
    setDeleting(true);
    setDeleteError(null);
    try {
      await deleteAccount();
      setShowDeleteModal(false);
      navigate('/', { replace: true });
    } catch (err: any) {
      console.error('Account deletion error:', err);
      setDeleteError(err?.message || 'Failed to delete account. Please try again.');
    } finally {
      setDeleting(false);
    }
  };

  const mapCenterLat = formData.lat !== 0 ? formData.lat : DEFAULT_OPERATIONAL_LOCATION.lat;
  const mapCenterLng = formData.lng !== 0 ? formData.lng : DEFAULT_OPERATIONAL_LOCATION.lng;

  return (
    <div className="max-w-2xl mx-auto px-4 py-12 relative">
      <AnimatePresence>
        {detecting && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[100] bg-white/80 backdrop-blur-md flex flex-col items-center justify-center text-center p-8"
          >
            <div className="w-20 h-20 bg-primary/10 text-primary rounded-full flex items-center justify-center mb-6 shadow-xl">
              <Loader2 className="animate-spin" size={40} />
            </div>
            <h2 className="text-2xl font-black text-text-main mb-2">Pinning your location...</h2>
            <p className="text-text-dim text-lg max-w-sm font-medium">
              Acquiring your GPS coordinates so drivers can find your exact doorstep.
            </p>
          </motion.div>
        )}
      </AnimatePresence>

      {showLocationWarning && (
        <motion.div
          initial={{ opacity: 0, y: -10 }}
          animate={{ opacity: 1, y: 0 }}
          className="mb-6 bg-amber-50 border-2 border-amber-300 p-5 rounded-3xl flex items-start justify-between gap-4 shadow-md"
        >
          <div className="flex items-start gap-3">
            <div className="bg-amber-100 p-2.5 rounded-2xl text-amber-600 shrink-0 border border-amber-200">
              <AlertTriangle size={22} />
            </div>
            <div>
              <h4 className="font-black text-amber-950 uppercase tracking-tight text-xs flex items-center gap-1.5">
                <Navigation size={12} className="text-amber-600" />
                Location Notice
              </h4>
              <p className="text-xs text-amber-900/90 font-medium mt-1 leading-relaxed">
                {warningMessage}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setShowLocationWarning(false)}
            className="p-1.5 text-amber-700 hover:text-amber-950 hover:bg-amber-100 rounded-xl transition-colors shrink-0"
            title="Dismiss"
          >
            <X size={16} />
          </button>
        </motion.div>
      )}

      <motion.div
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        className="mb-6 bg-amber-50 border-2 border-amber-200 p-6 rounded-3xl flex gap-5 items-start shadow-sm"
      >
        <div className="bg-amber-100 p-3 rounded-2xl text-amber-600 shrink-0">
          <House size={24} />
        </div>
        <div>
          <h3 className="font-black text-amber-900 uppercase tracking-tight mb-1 flex items-center gap-2">
            Set Your Home / Store Location
          </h3>
          <p className="text-sm text-amber-800/80 font-medium leading-relaxed">
            Use <span className="font-bold">Detect My Current Location</span>, search your street address below, or drag the pin directly on the map to lock in your exact coordinates.
          </p>
        </div>
      </motion.div>

      <div className="card">
        <h1 className="text-3xl font-extrabold mb-8 flex items-center gap-3 text-text-main">
          <UserIcon className="text-primary" />
          Your Profile
        </h1>

        {saveFeedback && (
          <div
            className={`mb-6 p-4 rounded-2xl border flex items-center gap-3 text-sm font-bold ${
              saveFeedback.type === 'success'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                : 'bg-red-50 border-red-200 text-red-800'
            }`}
          >
            {saveFeedback.type === 'success' ? (
              <CheckCircle className="text-emerald-600 shrink-0" size={20} />
            ) : (
              <AlertTriangle className="text-red-600 shrink-0" size={20} />
            )}
            <span>{saveFeedback.message}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-6">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div className="space-y-2">
              <label className="text-[11px] font-bold text-text-dim uppercase tracking-widest">First Name</label>
              <input
                type="text"
                required
                value={formData.firstName}
                onChange={(e) => setFormData({ ...formData, firstName: e.target.value })}
                className="w-full px-4 py-3 rounded-lg border border-border-custom focus:ring-2 focus:ring-primary focus:border-transparent outline-none transition-all text-sm"
                placeholder="John"
              />
            </div>
            <div className="space-y-2">
              <label className="text-[11px] font-bold text-text-dim uppercase tracking-widest">Last Name</label>
              <input
                type="text"
                required
                value={formData.lastName}
                onChange={(e) => setFormData({ ...formData, lastName: e.target.value })}
                className="w-full px-4 py-3 rounded-lg border border-border-custom focus:ring-2 focus:ring-primary focus:border-transparent outline-none transition-all text-sm"
                placeholder="Doe"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div className="space-y-2">
              <label className="text-[11px] font-bold text-text-dim uppercase tracking-widest">Phone Number</label>
              <div className="relative">
                <Phone className="absolute left-4 top-1/2 -translate-y-1/2 text-text-dim" size={16} />
                <input
                  type="tel"
                  required
                  value={formData.phone}
                  onChange={(e) => setFormData({ ...formData, phone: e.target.value })}
                  className="w-full pl-12 pr-4 py-3 rounded-lg border border-border-custom focus:ring-2 focus:ring-primary focus:border-transparent outline-none transition-all text-sm"
                  placeholder="071 234 5678"
                />
              </div>
            </div>

            <div className="space-y-2">
              <label className="text-[11px] font-bold text-text-dim uppercase tracking-widest">Postal Code</label>
              <input
                type="text"
                required
                value={formData.postalCode}
                onChange={(e) => setFormData({ ...formData, postalCode: e.target.value })}
                className="w-full px-4 py-3 rounded-lg border border-border-custom focus:ring-2 focus:ring-primary focus:border-transparent outline-none transition-all text-sm"
                placeholder="e.g. 0152"
              />
            </div>
          </div>

          <div className="space-y-4">
            <div className="flex flex-wrap justify-between items-center gap-2">
              <label className="text-[11px] font-bold text-text-dim uppercase tracking-widest block">
                Delivery Location & Map Pin
              </label>
              <div className="flex items-center gap-3">
                {accuracy && (
                  <span className="text-[10px] font-mono text-emerald-600 flex items-center gap-1">
                    <Navigation size={10} /> GPS ±{Math.round(accuracy)}m
                  </span>
                )}
                <button
                  type="button"
                  onClick={useLiveLocation}
                  disabled={detecting}
                  className="px-3 py-1.5 bg-primary/10 hover:bg-primary/20 text-primary rounded-lg text-xs font-bold flex items-center gap-1.5 transition-colors disabled:opacity-50 cursor-pointer"
                >
                  <Crosshair size={13} />
                  {detecting ? 'Detecting GPS...' : 'Detect My Current Location'}
                </button>
              </div>
            </div>

            {/* Address Search Input with Autocomplete */}
            <div className="relative z-20">
              <Search className="absolute left-4 top-1/2 -translate-y-1/2 text-text-dim" size={16} />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full pl-11 pr-10 py-2.5 rounded-xl border border-border-custom bg-stone-50/70 focus:bg-white focus:ring-2 focus:ring-primary focus:border-transparent outline-none transition-all text-xs font-medium"
                placeholder="Search street or suburb in South Africa (e.g. Rooimelkhout Street, Thorntree View)..."
              />
              {isSearchingAddress && (
                <Loader2 className="absolute right-3.5 top-1/2 -translate-y-1/2 animate-spin text-primary" size={15} />
              )}
              {!isSearchingAddress && searchQuery && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('');
                    setSearchResults([]);
                  }}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-stone-400 hover:text-stone-700"
                >
                  <X size={14} />
                </button>
              )}

              {searchResults.length > 0 && (
                <div className="absolute left-0 right-0 top-full mt-1 bg-white border border-stone-200 rounded-2xl shadow-xl overflow-hidden max-h-60 overflow-y-auto z-30">
                  {searchResults.map((item, idx) => (
                    <button
                      key={`${item.lat}-${item.lon}-${idx}`}
                      type="button"
                      onClick={() => handleSelectSearchResult(item)}
                      className="w-full text-left px-4 py-3 hover:bg-amber-50/80 transition-colors border-b border-stone-100 last:border-none flex items-start gap-2.5"
                    >
                      <MapPin size={15} className="text-primary shrink-0 mt-0.5" />
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-bold text-stone-800 truncate">{item.display_name}</p>
                        {item.postalCode && (
                          <p className="text-[10px] text-stone-500 font-medium">Postal Code: {item.postalCode}</p>
                        )}
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Interactive Leaflet Map */}
            <div className="h-60 bg-stone-50 rounded-2xl border border-border-custom relative overflow-hidden z-0">
              {isMounted ? (
                <MapContainer
                  center={[mapCenterLat, mapCenterLng]}
                  zoom={16}
                  style={{ height: '100%', width: '100%' }}
                  zoomControl={true}
                >
                  <TileLayer
                    url={getMapTileConfig().url}
                    attribution={getMapTileConfig().attribution}
                    maxZoom={19}
                  />
                  <Marker
                    position={[mapCenterLat, mapCenterLng]}
                    draggable={true}
                    eventHandlers={{
                      dragend: (e) => {
                        const marker = e.target;
                        const position = marker.getLatLng();
                        handlePinLocation(position.lat, position.lng);
                      }
                    }}
                  />
                  <RecenterMap lat={mapCenterLat} lng={mapCenterLng} />
                  <MapClickHandler onSelectLocation={handlePinLocation} />
                </MapContainer>
              ) : (
                <div className="flex flex-col items-center justify-center h-full gap-2 text-text-dim">
                  <Loader2 className="animate-spin text-primary" size={24} />
                  <span className="text-[10px] font-bold uppercase tracking-tighter">Loading Map...</span>
                </div>
              )}

              {geocodingPin && (
                <div className="absolute bottom-3 left-3 z-[400] bg-black/75 text-white px-3 py-1.5 rounded-xl text-[11px] font-bold flex items-center gap-2 backdrop-blur-sm">
                  <Loader2 size={12} className="animate-spin text-amber-400" />
                  Resolving street address...
                </div>
              )}
            </div>

            <p className="text-[11px] text-text-dim font-medium flex items-center gap-1.5">
              <MapPin size={12} className="text-primary shrink-0" />
              <span>
                <strong className="text-text-main font-bold">Interactive Pinning:</strong> Click anywhere on the map or drag the blue marker to pinpoint your exact street entrance.
              </span>
            </p>

            <div className="space-y-1.5">
              <label className="text-[11px] font-bold text-text-dim uppercase tracking-widest">
                Confirmed Street Address
              </label>
              <div className="relative">
                <MapPin className="absolute left-4 top-1/2 -translate-y-1/2 text-text-dim" size={16} />
                <input
                  type="text"
                  required
                  value={formData.address}
                  onChange={(e) => setFormData({ ...formData, address: e.target.value })}
                  className="w-full pl-12 pr-4 py-3 rounded-lg border border-border-custom focus:ring-2 focus:ring-primary focus:border-transparent outline-none transition-all text-sm"
                  placeholder="e.g. Rooimelkhout Street, Thorntree View, Soshanguve, 0152"
                />
              </div>
            </div>

            {typeof formData.lat === 'number' && typeof formData.lng === 'number' && formData.lat !== 0 && (
              <div className="mt-2 p-2.5 bg-emerald-50/70 rounded-xl border border-emerald-200/80 flex items-center justify-center gap-2">
                <div className="w-2 h-2 bg-emerald-500 rounded-full animate-pulse" />
                <span className="text-[11px] font-bold text-emerald-800 uppercase tracking-wider text-center">
                  Coordinates Locked: {formData.lat.toFixed(6)}, {formData.lng.toFixed(6)}
                </span>
              </div>
            )}
          </div>

          <button
            type="submit"
            disabled={loading}
            className="w-full py-4 bg-primary text-white rounded-xl font-bold text-lg hover:opacity-90 transition-all flex items-center justify-center gap-2 shadow-lg shadow-primary/20 cursor-pointer"
          >
            {loading ? <Loader2 className="animate-spin" /> : <Save size={20} />}
            Save Profile & Delivery Location
          </button>
        </form>

        {/* Danger Zone: Account Deletion */}
        <div className="mt-10 border-t border-red-100 pt-8">
          <div className="bg-red-50/80 border border-red-200/90 rounded-2xl p-6 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
            <div className="flex items-start gap-3.5">
              <div className="p-3 bg-red-100 text-red-600 rounded-xl shrink-0">
                <UserX size={22} />
              </div>
              <div>
                <h3 className="font-bold text-red-950 text-base">Delete Account</h3>
                <p className="text-xs text-red-800/80 font-medium mt-0.5 leading-relaxed">
                  Permanently delete your user profile, saved addresses, and Google account login from The Crave.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                setDeleteError(null);
                setShowDeleteModal(true);
              }}
              className="w-full sm:w-auto px-5 py-2.5 bg-red-600 hover:bg-red-700 text-white rounded-xl text-sm font-bold transition-all shadow-md shadow-red-600/20 shrink-0 flex items-center justify-center gap-2"
            >
              <Trash2 size={16} />
              Delete Account
            </button>
          </div>
        </div>
      </div>

      {/* Account Deletion Confirmation Modal */}
      <AnimatePresence>
        {showDeleteModal && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[120] bg-black/60 backdrop-blur-sm flex items-center justify-center p-4"
          >
            <motion.div
              initial={{ scale: 0.95, opacity: 0, y: 10 }}
              animate={{ scale: 1, opacity: 1, y: 0 }}
              exit={{ scale: 0.95, opacity: 0, y: 10 }}
              className="bg-white rounded-3xl p-6 max-w-md w-full shadow-2xl border border-red-100 text-stone-800 relative overflow-hidden"
            >
              <button
                onClick={() => {
                  if (!deleting) setShowDeleteModal(false);
                }}
                className="absolute top-4 right-4 text-stone-400 hover:text-stone-700 p-2 rounded-full hover:bg-stone-100 transition-colors"
                disabled={deleting}
              >
                <X size={20} />
              </button>

              <div className="w-14 h-14 bg-red-100 text-red-600 rounded-2xl flex items-center justify-center mb-4">
                <AlertTriangle size={28} />
              </div>

              <h3 className="text-xl font-extrabold text-stone-900 mb-2">Delete Your Account?</h3>

              <p className="text-sm text-stone-600 font-medium leading-relaxed mb-4">
                This action is <strong className="text-red-600">permanent and cannot be undone</strong>. Deleting your account will immediately:
              </p>

              <ul className="text-xs text-stone-700 space-y-2 mb-6 bg-red-50/70 border border-red-100 p-3.5 rounded-2xl font-medium">
                <li className="flex items-center gap-2">
                  <span className="w-1.5 h-1.5 bg-red-500 rounded-full shrink-0" />
                  Delete your profile document and saved addresses from Firestore.
                </li>
                <li className="flex items-center gap-2">
                  <span className="w-1.5 h-1.5 bg-red-500 rounded-full shrink-0" />
                  Delete your Google account credential & login access.
                </li>
                <li className="flex items-center gap-2">
                  <span className="w-1.5 h-1.5 bg-red-500 rounded-full shrink-0" />
                  Immediately sign you out of all sessions.
                </li>
              </ul>

              {deleteError && (
                <div className="mb-4 p-3 bg-red-100 border border-red-300 text-red-800 text-xs rounded-xl font-medium flex items-start gap-2">
                  <AlertTriangle size={16} className="shrink-0 text-red-600 mt-0.5" />
                  <span>{deleteError}</span>
                </div>
              )}

              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => setShowDeleteModal(false)}
                  disabled={deleting}
                  className="flex-1 py-3 px-4 border border-stone-200 text-stone-700 font-bold rounded-xl text-sm hover:bg-stone-50 transition-colors disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleConfirmDeleteAccount}
                  disabled={deleting}
                  className="flex-1 py-3 px-4 bg-red-600 hover:bg-red-700 text-white font-bold rounded-xl text-sm transition-all shadow-lg shadow-red-600/30 flex items-center justify-center gap-2 disabled:opacity-50"
                >
                  {deleting ? (
                    <>
                      <Loader2 size={16} className="animate-spin" />
                      Deleting...
                    </>
                  ) : (
                    <>
                      <Trash2 size={16} />
                      Confirm Delete
                    </>
                  )}
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
