import React, { useState, useEffect } from 'react';
import { useAuth } from '../firebase';
import { db } from '../firebase';
import { doc, setDoc, getDoc, updateDoc } from 'firebase/firestore';
import { useNavigate } from 'react-router-dom';
import { MapPin, Phone, User as UserIcon, Mail, Save, Loader2, Package, AlertTriangle, House, Navigation } from 'lucide-react';
import { UserProfile } from '../types';
import { MapContainer, TileLayer, Marker, useMap } from 'react-leaflet';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { motion, AnimatePresence } from 'motion/react';
import { fetchPostalCodeWithAI } from '../services/aiService';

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
    if (typeof lat === 'number' && typeof lng === 'number' && !isNaN(lat) && !isNaN(lng)) {
      map.setView([lat, lng]);
    }
  }, [lat, lng, map]);
  return null;
}

export default function Profile() {
  const { user, profile, loading: authLoading } = useAuth();
  const [loading, setLoading] = useState(false);
  const [detecting, setDetecting] = useState(false);
  const [formData, setFormData] = useState({
    firstName: '',
    lastName: '',
    phone: '',
    postalCode: '',
    address: '',
    lat: 0,
    lng: 0
  });
  const navigate = useNavigate();

  const [hasAutoTriggered, setHasAutoTriggered] = useState(false);

  const [isInitialized, setIsInitialized] = useState(false);
  const [isMounted, setIsMounted] = useState(false);

  useEffect(() => {
    setIsMounted(true);
  }, []);

  useEffect(() => {
    if (profile && !isInitialized) {
      setFormData({
        firstName: profile.firstName || user?.displayName?.split(' ')[0] || '',
        lastName: profile.lastName || user?.displayName?.split(' ').slice(1).join(' ') || '',
        phone: profile.phone || '',
        postalCode: profile.location?.postalCode || '',
        address: profile.location?.address || '',
        lat: profile.location?.lat || 0,
        lng: profile.location?.lng || 0
      });
      setIsInitialized(true);
    } else if (user && !isInitialized) {
      setFormData(prev => ({
        ...prev,
        firstName: user.displayName?.split(' ')[0] || '',
        lastName: user.displayName?.split(' ').slice(1).join(' ') || '',
      }));
      // We don't set isInitialized here yet because we want to wait for profile if it exists
    }
  }, [profile, user, isInitialized]);

  // Handle auto-locator as soon as the page is viewed
  useEffect(() => {
    if (authLoading || detecting || !user || hasAutoTriggered || (profile?.location?.lat && profile.location.lat !== 0)) return;

    // Trigger automatic location search
    const timer = setTimeout(() => {
      setHasAutoTriggered(true);
      useLiveLocation();
    }, 1000);
    
    return () => clearTimeout(timer);
  }, [authLoading, user, detecting, hasAutoTriggered, profile]);

  if (authLoading) return <div className="flex justify-center items-center h-screen"><Loader2 className="animate-spin text-primary" size={40} /></div>;
  if (!user) return <div>Please log in to view your profile.</div>;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    try {
      const updatedProfile: Partial<UserProfile> = {
        firstName: formData.firstName,
        lastName: formData.lastName,
        phone: formData.phone,
        location: {
          lat: formData.lat || 0,
          lng: formData.lng || 0,
          address: formData.address,
          postalCode: formData.postalCode,
        }
      };
      await setDoc(doc(db, 'users', user.uid), updatedProfile, { merge: true });
      
      // If user is linked to a restaurant, also update the linked restaurant's address
      if (profile?.restaurantId) {
        try {
          await updateDoc(doc(db, 'restaurants', profile.restaurantId), {
            address: formData.address,
            lat: formData.lat || 0,
            lng: formData.lng || 0
          });
        } catch (err) {
          console.error("Failed to sync restaurant address from profile update:", err);
        }
      }

      alert('Profile updated successfully!');
      navigate('/order');
    } catch (error) {
      console.error('Error updating profile:', error);
      alert('Failed to update profile.');
    } finally {
      setLoading(false);
    }
  };

  const [accuracy, setAccuracy] = useState<number | null>(null);

  const useLiveLocation = () => {
    if (navigator.geolocation) {
      setDetecting(true);
      setAccuracy(null);
      
      const options = { 
        enableHighAccuracy: true, 
        timeout: 25000, // Long timeout for deep GPS lock
        maximumAge: 0 
      };

      let bestPosition: GeolocationPosition | null = null;
      let watchId: number | null = null;
      let timeoutId: any = null;

      const clearDetection = () => {
        if (watchId !== null) navigator.geolocation.clearWatch(watchId);
        if (timeoutId) clearTimeout(timeoutId);
      };

      const finalizeLocation = async (pos: GeolocationPosition) => {
        clearDetection();
        const { latitude, longitude, accuracy: prec } = pos.coords;
        setAccuracy(prec);
        console.log(`Location lock finalized. Accuracy: ${prec}m`);
        
        let address = "";
        let postalCode = "";
        
        try {
          const resp = await fetch(`https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${latitude}&lon=${longitude}`, {
            headers: { 
              'Accept-Language': 'en-ZA,en-GB,en;q=0.9',
              'User-Agent': 'The-Crave-App/1.0 (contact: 236lack@gmail.com)'
            }
          });
          if (resp.ok) {
            const data = await resp.json();
            address = data.display_name || "";
            const addr = data.address || {};
            postalCode = addr.postcode || "";

            if (!address && addr.suburb) {
              address = `${addr.suburb}, ${addr.city || addr.town || addr.county || ""}`;
            }

            if (!postalCode && address) {
              try {
                const aiPostal = await fetchPostalCodeWithAI(address);
                if (aiPostal) {
                  postalCode = aiPostal;
                }
              } catch (aiErr) {
                console.warn("AI postal code fetch failed:", aiErr);
              }
            }
          }
        } catch (e) {
          console.error("Geocoding failed", e);
        }

        setFormData(prev => ({
          ...prev,
          lat: latitude,
          lng: longitude,
          address: address || prev.address || "Location detected",
          postalCode: (postalCode && postalCode.length >= 4) ? postalCode : prev.postalCode
        }));
        setDetecting(false);
        setIsInitialized(true);
      };

      // Start watching signal strength
      watchId = navigator.geolocation.watchPosition(
        (position) => {
          setAccuracy(position.coords.accuracy);
          
          if (!bestPosition || position.coords.accuracy < bestPosition.coords.accuracy) {
            bestPosition = position;
            console.log(`Refining position: ${position.coords.accuracy}m accuracy`);
          }
          
          // If we hit ultra-high precision (under 10m), finish immediately
          if (position.coords.accuracy <= 10) {
            finalizeLocation(position);
          }
        },
        (error) => {
          console.warn("Watch error:", error?.message || error?.code || error);
          if (bestPosition) {
            finalizeLocation(bestPosition);
          } else {
            clearDetection();
            setDetecting(false);
            if (error.code === error.PERMISSION_DENIED) {
              alert("Location permission denied. Please enable GPS in device settings.");
            } else {
              alert("Could not reach GPS satellites. Please check your signal.");
            }
          }
        },
        options
      );

      // Force finalize after 8 seconds of settling
      timeoutId = setTimeout(() => {
        if (bestPosition) {
          finalizeLocation(bestPosition);
        } else {
          clearDetection();
          // Fallback to basic position if watch timed out
          navigator.geolocation.getCurrentPosition(
            (pos) => finalizeLocation(pos),
            () => {
              setDetecting(false);
              alert("Precision detection failed. Please retry or enter address manually.");
            },
            { enableHighAccuracy: false, timeout: 5000 }
          );
        }
      }, 8000);

    } else {
      alert("Geolocation is not supported by your browser.");
    }
  };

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
              Please wait while picking up your home location. This ensures our drivers find you exactly where you are.
            </p>
          </motion.div>
        )}
      </AnimatePresence>

      <motion.div 
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        className="mb-6 bg-amber-50 border-2 border-amber-200 p-6 rounded-3xl flex gap-5 items-start shadow-sm"
      >
        <div className="bg-amber-100 p-3 rounded-2xl text-amber-600 shrink-0">
          <AlertTriangle size={24} />
        </div>
        <div>
          <h3 className="font-black text-amber-900 uppercase tracking-tight mb-1 flex items-center gap-2">
            <House size={16} /> Important: Be at home
          </h3>
          <p className="text-sm text-amber-800/80 font-medium leading-relaxed">
            Please ensure you are <span className="font-bold">physically at home</span> when creating your profile. The app will automatically pick up your current location and use it as your delivery location. Please click the <span className="font-bold underline italic">Reset to My Current Location</span> button incase the location on the map is wrong.
          </p>
        </div>
      </motion.div>

      <div className="card">
        <h1 className="text-3xl font-extrabold mb-8 flex items-center gap-3 text-text-main">
          <UserIcon className="text-primary" />
          Your Profile
        </h1>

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
            <div className="flex justify-between items-center mb-1">
              <label className="text-[11px] font-bold text-text-dim uppercase tracking-widest">Postal Code</label>
            </div>
            <input
              type="text"
              required
              value={formData.postalCode}
              onChange={(e) => setFormData({ ...formData, postalCode: e.target.value })}
              className="w-full px-4 py-3 rounded-lg border border-border-custom focus:ring-2 focus:ring-primary focus:border-transparent outline-none transition-all text-sm"
              placeholder="e.g. 1862"
            />
          </div>

          <div className="space-y-4">
            <div className="flex justify-between items-center">
              <label className="text-[11px] font-bold text-text-dim uppercase tracking-widest block">
                Delivery Location
              </label>
              <div className="flex items-center gap-3">
                {detecting && accuracy && (
                  <span className="text-[9px] font-mono text-primary animate-pulse flex items-center gap-1">
                    <Navigation size={8} /> Accuracy: ±{Math.round(accuracy)}m
                  </span>
                )}
                <button 
                  type="button"
                  onClick={useLiveLocation}
                  disabled={detecting}
                  className="text-[10px] font-bold text-primary hover:underline flex items-center gap-1 disabled:opacity-50"
                >
                  <MapPin size={10} /> {detecting ? 'Locking Signal...' : 'Reset to My Current Location'}
                </button>
              </div>
            </div>

            {/* Live Map Preview */}
            <div className="h-48 bg-stone-50 rounded-2xl border border-border-custom relative overflow-hidden z-0">
               {isMounted && formData.lat !== 0 && formData.lng !== 0 ? (
                 <MapContainer 
                    center={[formData.lat, formData.lng]} 
                    zoom={15} 
                    style={{ height: '100%', width: '100%' }}
                    zoomControl={false}
                  >
                    <TileLayer 
                      url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" 
                      attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
                    />
                    <Marker position={[formData.lat, formData.lng]} />
                    <RecenterMap lat={formData.lat} lng={formData.lng} />
                  </MapContainer>
               ) : !isMounted ? (
                 <div className="flex flex-col items-center justify-center h-full gap-2 text-text-dim">
                    <Loader2 className="animate-spin text-primary" size={24} />
                    <span className="text-[10px] font-bold uppercase tracking-tighter">Loading Map...</span>
                 </div>
               ) : (
                 <div className="flex flex-col items-center justify-center h-full gap-2 text-text-dim">
                    <MapPin className="opacity-20" size={32} />
                    <span className="text-[10px] font-bold uppercase tracking-tighter">No location set yet</span>
                 </div>
               )}
            </div>

            <div className="relative">
              <MapPin className="absolute left-4 top-1/2 -translate-y-1/2 text-text-dim" size={16} />
              <input
                type="text"
                required
                value={formData.address}
                onChange={(e) => setFormData({ ...formData, address: e.target.value })}
                className="w-full pl-12 pr-4 py-3 rounded-lg border border-border-custom focus:ring-2 focus:ring-primary focus:border-transparent outline-none transition-all text-sm"
                placeholder="123 Main St, Soweto"
              />
            </div>
            
            {typeof formData.lat === 'number' && typeof formData.lng === 'number' && formData.lat !== 0 && (
              <div className="mt-2 p-2 bg-stone-50 rounded-lg border border-stone-100 flex items-center justify-center gap-2">
                <div className="w-2 h-2 bg-emerald-500 rounded-full animate-pulse" />
                <span className="text-[10px] font-bold text-stone-500 uppercase tracking-widest text-center">
                  Home Coordinates Confirmed: {formData.lat.toFixed(6)}, {formData.lng.toFixed(6)}
                </span>
              </div>
            )}
          </div>

          <button
            type="submit"
            disabled={loading}
            className="w-full py-4 bg-primary text-white rounded-xl font-bold text-lg hover:opacity-90 transition-all flex items-center justify-center gap-2 shadow-lg shadow-primary/20"
          >
            {loading ? <Loader2 className="animate-spin" /> : <Save size={20} />}
            Save Profile
          </button>
        </form>
      </div>
    </div>
  );
}
