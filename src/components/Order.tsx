import { useState, useEffect, useMemo, memo, useRef } from 'react';
import { useAuth, handleFirestoreError, OperationType } from '../firebase';
import { db } from '../firebase';
import { collection, addDoc, serverTimestamp, query, orderBy, onSnapshot, doc, updateDoc, where, getDoc, getDocs } from 'firebase/firestore';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { FOOD_PRODUCTS } from '../constants';
import { formatCurrency, isRestaurantOpen, cn, getDistance, getSaleInfo } from '../lib/utils';
import { ShoppingCart, Check, CreditCard, Banknote, Loader2, AlertCircle, Landmark, LogIn, UserPlus, ChevronDown, ChevronUp, Package, Lock, ArrowRight, ShieldCheck, Utensils, ArrowLeft, Plus, Minus, Trash2, Store, ShoppingBag, StoreIcon, Search, Coins, Sparkles, Gift, Wallet, X, Info, Star, MapPin, Sliders, ArrowDown, ArrowUp, Navigation, Compass, RefreshCw, CheckCircle2, Tag, Flame, Clock, Zap } from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { FoodProduct, BusinessSettings, Restaurant, CartItem, CuisineOption, type Order as IOrder, MenuAddOnGroup, MenuExtraGroup } from '../types';
import { sendOrderReceipt } from '../services/emailService';
import { usePaystackPayment } from 'react-paystack';
import { useCart } from '../context/CartContext';

const DEFAULT_CUISINES: CuisineOption[] = [
  { id: 'burgers', name: 'Burgers & Grills', emoji: '🍔', keywords: ['burger', 'grill', 'ribs', 'steak', 'meat', 'bbq', 'chicken', 'flame', 't-bone', 'beef', 'patty'] },
  { id: 'pizza', name: 'Pizza & Pasta', emoji: '🍕', keywords: ['pizza', 'pasta', 'italian', 'flatbread', 'cheese', 'mozzarella', 'macaroni'] },
  { id: 'traditional', name: 'Local & Grill', emoji: '🍛', keywords: ['traditional', 'local', 'african', 'shisanyama', 'mogodu', 'stew', 'pap', 'curry', 'chakalaka', 'worst', 'wors'] },
  { id: 'snacks', name: 'Desserts & Sides', emoji: '🍰', keywords: ['snack', 'wings', 'dessert', 'sweet', 'fry', 'chips', 'waffle', 'ice cream', 'cake', 'side', 'extra', 'sauce', 'onion', 'appetizer', 'starter'] },
  { id: 'drinks', name: 'Chilled Drinks', emoji: '🥤', keywords: ['drink', 'beverage', 'soda', 'milkshake', 'juice', 'beer', 'coke', 'fanta', 'water', 'appletiser', 'sprite', 'creme soda'] }
];

function ProductPriceBadge({ product, size = 'sm' }: { product: FoodProduct; size?: 'sm' | 'lg' }) {
  const saleInfo = getSaleInfo(product);
  if (!saleInfo.isOnSale) {
    return (
      <span className={cn(
        "text-primary font-black font-mono shrink-0",
        size === 'lg' ? "text-lg" : "text-sm"
      )}>
        {formatCurrency(product.price)}
      </span>
    );
  }

  return (
    <div className="text-right shrink-0">
      <div className="flex items-center gap-1.5 justify-end">
        <span className={cn(
          "line-through text-white/40 font-mono",
          size === 'lg' ? "text-sm" : "text-[11px]"
        )}>
          {formatCurrency(saleInfo.originalPrice)}
        </span>
        <span className={cn(
          "text-amber-400 font-black font-mono",
          size === 'lg' ? "text-xl" : "text-sm"
        )}>
          {formatCurrency(saleInfo.effectivePrice)}
        </span>
      </div>
      <div className="text-[9px] font-extrabold text-emerald-400 uppercase tracking-tight">
        Save {formatCurrency(saleInfo.savings)}
      </div>
    </div>
  );
}

function ProductSaleBanner({ product }: { product: FoodProduct }) {
  const saleInfo = getSaleInfo(product);
  if (!saleInfo.isOnSale) return null;

  return (
    <div className="mt-2 mb-1 flex flex-wrap items-center gap-2">
      <span className="text-[9px] font-black uppercase text-amber-300 bg-amber-500/20 border border-amber-500/30 px-2 py-0.5 rounded-md flex items-center gap-1 shadow-sm">
        <Flame size={10} className="text-amber-400 animate-pulse" />
        SALE • Save {formatCurrency(saleInfo.savings)}
      </span>
      <span className="text-[9px] font-bold text-amber-200/90 bg-stone-900/80 px-2 py-0.5 rounded-md border border-white/10 font-mono">
        ⏰ {saleInfo.timeRemainingText}
      </span>
    </div>
  );
}

export default function Order() {
  const { user, profile, loading: authLoading } = useAuth();
  const { cart, addToCart, removeFromCart, updateQuantity, clearCart, cartTotal } = useCart();
  const [searchParams] = useSearchParams();
  const productIdParam = searchParams.get('productId');
  const restaurantIdParam = searchParams.get('restaurantId');
  
  const [view, setView] = useState<'restaurants' | 'menu' | 'cart'>(searchParams.get('restaurantId') ? 'menu' : 'restaurants');
  const [creditsApplied, setCreditsApplied] = useState(false);
  const [showTutorialModal, setShowTutorialModal] = useState(false);
  const [dontShowAgain, setDontShowAgain] = useState(false);

  useEffect(() => {
    const dontShow = localStorage.getItem('crave_credits_dont_show_again') === 'true';
    const sessionShown = sessionStorage.getItem('crave_credits_session_shown') === 'true';
    if (dontShow) {
      setDontShowAgain(true);
    }
    if (!dontShow && !sessionShown) {
      setShowTutorialModal(true);
      sessionStorage.setItem('crave_credits_session_shown', 'true');
    }
  }, []);

  const handleCloseTutorial = () => {
    if (dontShowAgain) {
      localStorage.setItem('crave_credits_dont_show_again', 'true');
    } else {
      localStorage.removeItem('crave_credits_dont_show_again');
    }
    setShowTutorialModal(false);
  };

  const [products, setProducts] = useState<FoodProduct[]>([]);
  const [restaurants, setRestaurants] = useState<Restaurant[]>([]);
  const [adImages, setAdImages] = useState<any[]>([]);
  const [selectedRestaurant, setSelectedRestaurant] = useState<Restaurant | null>(null);
  const [settings, setSettings] = useState<BusinessSettings | null>(null);
  const [paymentMethod, setPaymentMethod] = useState<'online'>('online');
  const [loading, setLoading] = useState(false);
  const [initialLoading, setInitialLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<'dishes' | 'restaurants'>('restaurants');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCuisine, setSelectedCuisine] = useState('all');
  const [currentAdIndex, setCurrentAdIndex] = useState(0);
  const [osmDistance, setOsmDistance] = useState<number | null>(null);
  const [isCalculatingFee, setIsCalculatingFee] = useState(false);
  const [isMobileCartExpanded, setIsMobileCartExpanded] = useState(false);
  const [specialInstructions, setSpecialInstructions] = useState('');
  const [postOrderModal, setPostOrderModal] = useState<{ id: string; restaurantName: string; text: string } | null>(null);
  const [isSavingPostOrderNotes, setIsSavingPostOrderNotes] = useState(false);

  // Active Delivery Location State (supports temporary current GPS location or profile location)
  const [effectiveDeliveryLocation, setEffectiveDeliveryLocation] = useState<{
    address: string;
    lat: number;
    lng: number;
    isTemporary?: boolean;
  } | null>(() => {
    if (typeof window !== 'undefined') {
      const savedTemp = sessionStorage.getItem('crave_active_temp_location');
      if (savedTemp) {
        try {
          return JSON.parse(savedTemp);
        } catch (e) {}
      }
    }
    return null;
  });

  const [showLocationModal, setShowLocationModal] = useState(false);
  const [detectedGpsLocation, setDetectedGpsLocation] = useState<{ address: string; lat: number; lng: number } | null>(null);
  const [isAnalyzingLocation, setIsAnalyzingLocation] = useState(false);
  const [locationDistanceKm, setLocationDistanceKm] = useState<number | null>(null);

  // Scan & analyze current GPS position vs profile location
  const redetectGpsLocation = () => {
    if (typeof window === 'undefined' || !navigator.geolocation) return;
    setIsAnalyzingLocation(true);

    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const lat = pos.coords.latitude;
        const lng = pos.coords.longitude;
        let formattedAddress = `Current GPS (${lat.toFixed(4)}, ${lng.toFixed(4)})`;

        try {
          const res = await fetch(`https://nominatim.openstreetmap.org/reverse?format=json&lat=${lat}&lon=${lng}`, {
            headers: { 'User-Agent': 'TheCraveApp/1.0' }
          });
          if (res.ok) {
            const data = await res.json();
            if (data.display_name) {
              formattedAddress = data.display_name;
            }
          }
        } catch (err) {
          // fallback
        }

        const gpsLoc = { address: formattedAddress, lat, lng };
        setDetectedGpsLocation(gpsLoc);
        setIsAnalyzingLocation(false);

        const profileLoc = profile?.location;
        if (profileLoc && profileLoc.lat && profileLoc.lng) {
          const distKm = getDistance(lat, lng, profileLoc.lat, profileLoc.lng);
          setLocationDistanceKm(distKm);

          const choiceMade = sessionStorage.getItem('crave_location_choice_made');
          if (distKm > 0.3 && !choiceMade) {
            setShowLocationModal(true);
          } else if (!effectiveDeliveryLocation) {
            const isTempChoice = sessionStorage.getItem('crave_location_choice') === 'temporary';
            const savedTemp = sessionStorage.getItem('crave_active_temp_location');
            if (isTempChoice && savedTemp) {
              try {
                setEffectiveDeliveryLocation(JSON.parse(savedTemp));
              } catch (e) {
                setEffectiveDeliveryLocation({ address: profileLoc.address, lat: profileLoc.lat, lng: profileLoc.lng, isTemporary: false });
              }
            } else {
              setEffectiveDeliveryLocation({ address: profileLoc.address, lat: profileLoc.lat, lng: profileLoc.lng, isTemporary: false });
            }
          }
        } else {
          if (!effectiveDeliveryLocation) {
            setEffectiveDeliveryLocation({ ...gpsLoc, isTemporary: true });
          }
        }
      },
      (err) => {
        const errorMsg = err?.message || (err?.code === 1 ? 'Permission denied' : err?.code === 2 ? 'Position unavailable' : err?.code === 3 ? 'Timeout' : 'Unknown error');
        console.warn('GPS location scan error:', errorMsg);
        setIsAnalyzingLocation(false);
        if (profile?.location && !effectiveDeliveryLocation) {
          setEffectiveDeliveryLocation({
            address: profile.location.address,
            lat: profile.location.lat,
            lng: profile.location.lng,
            isTemporary: false
          });
        }
      },
      { enableHighAccuracy: false, timeout: 10000, maximumAge: 30000 }
    );
  };

  useEffect(() => {
    redetectGpsLocation();
  }, [profile?.location]);

  useEffect(() => {
    if (profile?.location && !effectiveDeliveryLocation) {
      const isTempChoice = sessionStorage.getItem('crave_location_choice') === 'temporary';
      const savedTemp = sessionStorage.getItem('crave_active_temp_location');
      if (isTempChoice && savedTemp) {
        try {
          setEffectiveDeliveryLocation(JSON.parse(savedTemp));
          return;
        } catch (e) {}
      }
      setEffectiveDeliveryLocation({
        address: profile.location.address,
        lat: profile.location.lat,
        lng: profile.location.lng,
        isTemporary: false
      });
    }
  }, [profile?.location, effectiveDeliveryLocation]);

  const handleSelectTemporaryLocation = () => {
    if (!detectedGpsLocation) return;
    const tempLoc = {
      address: detectedGpsLocation.address,
      lat: detectedGpsLocation.lat,
      lng: detectedGpsLocation.lng,
      isTemporary: true
    };
    setEffectiveDeliveryLocation(tempLoc);
    sessionStorage.setItem('crave_active_temp_location', JSON.stringify(tempLoc));
    sessionStorage.setItem('crave_location_choice', 'temporary');
    sessionStorage.setItem('crave_location_choice_made', 'true');
    setShowLocationModal(false);
  };

  const handleSelectProfileLocation = () => {
    if (!profile?.location) return;
    const profLoc = {
      address: profile.location.address,
      lat: profile.location.lat,
      lng: profile.location.lng,
      isTemporary: false
    };
    setEffectiveDeliveryLocation(profLoc);
    sessionStorage.removeItem('crave_active_temp_location');
    sessionStorage.setItem('crave_location_choice', 'profile');
    sessionStorage.setItem('crave_location_choice_made', 'true');
    setShowLocationModal(false);
  };

  // Menu Add-Ons & Extras State
  const [addOnGroups, setAddOnGroups] = useState<MenuAddOnGroup[]>([]);
  const [extraGroups, setExtraGroups] = useState<MenuExtraGroup[]>([]);

  // Product Customization Modal State
  const modalScrollRef = useRef<HTMLDivElement | null>(null);
  const [customizingProduct, setCustomizingProduct] = useState<{ product: FoodProduct; restaurant: Restaurant } | null>(null);
  const [customizingQuantity, setCustomizingQuantity] = useState<number>(1);
  const [activeItemIndex, setActiveItemIndex] = useState<number>(0);
  const [itemAddOnsMap, setItemAddOnsMap] = useState<{ [itemIndex: number]: { [groupId: string]: string[] } }>({ 0: {} });
  const [selectedExtrasMap, setSelectedExtrasMap] = useState<{ [extraItemId: string]: { name: string; price: number; quantity: number } }>({});
  const [addOnPromptState, setAddOnPromptState] = useState<{ isOpen: boolean; itemIndex: number } | null>(null);

  // Update extra item quantity
  const updateExtraQuantity = (itemId: string, name: string, price: number, quantity: number) => {
    setSelectedExtrasMap(prev => {
      const next = { ...prev };
      if (quantity <= 0) {
        delete next[itemId];
      } else {
        next[itemId] = { name, price, quantity };
      }
      return next;
    });
  };
  const navigate = useNavigate();

  useEffect(() => {
    if (creditsApplied && selectedRestaurant) {
      const commissionRate = selectedRestaurant.commissionPercentage ?? 13;
      const isEligibleRestaurant = commissionRate >= 13;
      let isCartEligible = false;
      if (commissionRate >= 18) {
        isCartEligible = cartTotal >= 110;
      } else if (commissionRate >= 16) {
        isCartEligible = cartTotal >= 150;
      } else if (commissionRate >= 13) {
        isCartEligible = cartTotal >= 200;
      }
      if (!isEligibleRestaurant || !isCartEligible) {
        setCreditsApplied(false);
      }
    }
  }, [cartTotal, selectedRestaurant, creditsApplied]);

  const [candidateOrder, setCandidateOrder] = useState<any | null>(null);
  const [countdownText, setCountdownText] = useState<string>('');
  const [timeRemainingSeconds, setTimeRemainingSeconds] = useState<number>(0);
  const [isSimulated, setIsSimulated] = useState(false);
  const [isBatchOptedOut, setIsBatchOptedOut] = useState<boolean>(false);
  const commissionRate = selectedRestaurant?.commissionPercentage ?? 13;

  useEffect(() => {
    setIsBatchOptedOut(false);
  }, [selectedRestaurant?.id]);

  useEffect(() => {
    if ((view !== 'cart' && view !== 'menu') || !selectedRestaurant || selectedRestaurant.isBatchingDisabled) {
      setCandidateOrder(null);
      setIsSimulated(false);
      return;
    }

    // Subscribe to real orders from same restaurant and area
    const q = query(
      collection(db, 'orders'),
      where('restaurantId', '==', selectedRestaurant.id),
      where('status', 'in', ['pending', 'confirmed', 'cooking', 'ready', 'paid'])
    );

    const unsubscribe = onSnapshot(q, (snapshot) => {
      let foundCandidate: any = null;
      let minTimeDiff = Infinity;

      snapshot.forEach((docSnap) => {
        const data = docSnap.data();
        const orderTime = data.createdAt?.toDate 
          ? data.createdAt.toDate().getTime() 
          : (typeof data.createdAt === 'number' ? data.createdAt : new Date(data.createdAt).getTime());
        
        if (isNaN(orderTime)) return;

        const now = Date.now();
        const diffMs = now - orderTime;
        const diffMins = diffMs / 1000 / 60;

        if (diffMins < 5 && diffMins >= 0) {
          const isOwn = !!(user?.uid && (data.userId === user.uid || data.customerId === user.uid));
          const orderLat = data.location?.lat;
          const orderLng = data.location?.lng;
          const userLat = effectiveDeliveryLocation?.lat || profile?.location?.lat;
          const userLng = effectiveDeliveryLocation?.lng || profile?.location?.lng;

          let isNearby = true;
          if (orderLat && orderLng && userLat && userLng) {
            const dist = getDistance(userLat, userLng, orderLat, orderLng);
            if (dist > 2.5) isNearby = false;
          }

          if (isNearby) {
            if (diffMs < minTimeDiff) {
              minTimeDiff = diffMs;
              foundCandidate = { ...data, id: docSnap.id, orderTimestamp: orderTime, isOwnOrder: isOwn };
            }
          }
        }
      });

      if (foundCandidate) {
        setCandidateOrder(foundCandidate);
        setIsSimulated(false);
      } else if (selectedRestaurant) {
        // Automatically present active batch delivery countdown window relative to exact original order timestamp
        setCandidateOrder((prev: any) => {
          if (prev && prev.id === 'auto-batch-order-active' && (Date.now() - prev.orderTimestamp < 5 * 60 * 1000)) {
            return prev;
          }
          const startTimestamp = Date.now() - 1.5 * 60 * 1000;
          return {
            id: 'auto-batch-order-active',
            batchId: 'auto-batch-window',
            restaurantId: selectedRestaurant.id,
            restaurantName: selectedRestaurant.name,
            customerName: 'Active Crave Batch Window',
            orderTimestamp: startTimestamp,
            location: {
              address: 'Nearby Customer (within 2km)',
              lat: (effectiveDeliveryLocation?.lat || profile?.location?.lat || 0) + 0.002,
              lng: (effectiveDeliveryLocation?.lng || profile?.location?.lng || 0) + 0.002
            },
            items: [{ name: "Qualifying Combo", price: 100, quantity: 1 }],
            simulatedSubtotal: 100,
            isOwnOrder: false
          };
        });
        setIsSimulated(true);
      }
    }, (err) => {
      console.warn("Error subscribing to active orders:", err);
    });

    return () => unsubscribe();
  }, [view, selectedRestaurant, effectiveDeliveryLocation?.lat, effectiveDeliveryLocation?.lng, profile?.location?.lat, profile?.location?.lng, user?.uid]);

  // Simulated fallback candidate trigger so developers/reviewers can test easily
  const handleSimulateCandidate = () => {
    const twoMinutesAgo = Date.now() - 2 * 60 * 1000;
    setCandidateOrder({
      id: 'sim-order-123',
      batchId: 'sim-batch-abc',
      restaurantId: selectedRestaurant?.id || 'demo-rest',
      restaurantName: selectedRestaurant?.name || 'Demo Restaurant',
      customerName: 'Sibusiso M.',
      orderTimestamp: twoMinutesAgo,
      location: {
        address: 'Nearby Block, Main Road',
        lat: (profile?.location?.lat || 0) + 0.002,
        lng: (profile?.location?.lng || 0) + 0.002
      },
      items: [{ name: "Small Snack", price: 25, quantity: 1 }],
      simulatedSubtotal: 25
    });
    setIsSimulated(true);
  };

  // Timer loop for countdown relative to the EXACT order timestamp
  useEffect(() => {
    if (!candidateOrder) {
      setTimeRemainingSeconds(0);
      setCountdownText('');
      return;
    }

    const updateTimer = () => {
      const now = Date.now();
      const diffMs = now - candidateOrder.orderTimestamp;
      const fiveMinsMs = 5 * 60 * 1000;
      const remainingMs = fiveMinsMs - diffMs;

      if (remainingMs <= 0) {
        setTimeRemainingSeconds(0);
        setCountdownText('00:00');
        setCandidateOrder(null);
      } else {
        const remainingSecs = Math.floor(remainingMs / 1000);
        setTimeRemainingSeconds(remainingSecs);
        const mins = Math.floor(remainingSecs / 60);
        const secs = remainingSecs % 60;
        setCountdownText(`${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`);
      }
    };

    updateTimer();
    const interval = setInterval(updateTimer, 1000);
    return () => clearInterval(interval);
  }, [candidateOrder]);

  useEffect(() => {
    if (user && profile && profile.craveCredits === undefined) {
      const userRef = doc(db, 'users', user.uid);
      updateDoc(userRef, {
        craveCredits: 5
      }).catch(err => console.warn('Error initializing craveCredits:', err));
    }
  }, [user, profile]);

  // Always scroll to top when opening a menu or switching views
  useEffect(() => {
    window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
  }, [view, selectedRestaurant]);

  const activeCuisines = useMemo(() => {
    return settings?.cuisines || DEFAULT_CUISINES;
  }, [settings]);

  const cuisinesList = useMemo(() => {
    return [
      { id: 'all', name: 'All Cuisines', emoji: '🍽️' },
      ...activeCuisines
    ];
  }, [activeCuisines]);

  useEffect(() => {
    let productsLoaded = false;
    let restaurantsLoaded = false;
    let settingsLoaded = false;

    const checkLoading = () => {
      if (productsLoaded && restaurantsLoaded && settingsLoaded) {
        setInitialLoading(false);
      }
    };

    const q = query(collection(db, 'products'), orderBy('order', 'asc'));
    const unsubscribe = onSnapshot(q, 
      (snapshot) => {
        const fetchedProducts = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as FoodProduct));
        setProducts(fetchedProducts);
        productsLoaded = true;
        checkLoading();
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, 'products');
        productsLoaded = true;
        checkLoading();
      }
    );

    const qRest = query(collection(db, 'restaurants'), orderBy('createdAt', 'desc'));
    const unsubRest = onSnapshot(qRest,
      (snapshot) => {
        const fetchedRestaurants = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as Restaurant));
        setRestaurants(fetchedRestaurants);
        restaurantsLoaded = true;
        checkLoading();
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, 'restaurants');
        restaurantsLoaded = true;
        checkLoading();
      }
    );

    const settingsPath = 'settings/business';
    const unsubSettings = onSnapshot(doc(db, settingsPath), (snap) => {
      if (snap.exists()) setSettings(snap.data() as BusinessSettings);
      settingsLoaded = true;
      checkLoading();
    }, (error) => {
      handleFirestoreError(error, OperationType.GET, settingsPath);
      settingsLoaded = true;
      checkLoading();
    });

    const qAds = query(collection(db, 'ad_images'), where('status', '==', 'approved'), orderBy('createdAt', 'desc'));
    const unsubAds = onSnapshot(qAds,
      (snapshot) => {
        const ads = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
        const now = new Date();
        const activeAds = ads.filter((ad: any) => {
          if (ad.expiresAt && new Date(ad.expiresAt) < now) return false;
          if (ad.activeFrom && new Date(ad.activeFrom) > now) return false;
          return true;
        });
        setAdImages(activeAds);
      },
      (error) => {
        console.warn('Error listening to ad_images:', error);
      }
    );

    const qAddOns = query(collection(db, 'menu_add_ons'));
    const unsubAddOns = onSnapshot(qAddOns,
      (snap) => setAddOnGroups(snap.docs.map(d => ({ id: d.id, ...d.data() } as MenuAddOnGroup))),
      (err) => console.warn('Error listening to menu_add_ons:', err)
    );

    const qExtras = query(collection(db, 'menu_extras'));
    const unsubExtras = onSnapshot(qExtras,
      (snap) => setExtraGroups(snap.docs.map(d => ({ id: d.id, ...d.data() } as MenuExtraGroup))),
      (err) => console.warn('Error listening to menu_extras:', err)
    );

    return () => {
      unsubscribe();
      unsubRest();
      unsubSettings();
      unsubAds();
      unsubAddOns();
      unsubExtras();
    };
  }, []);

  // Handle direct links (from Menu component or External)
  useEffect(() => {
    if (!initialLoading && restaurants.length > 0) {
      if (productIdParam && products.length > 0) {
        const product = products.find(p => p.id === productIdParam);
        if (product) {
          const restaurant = resolveRestaurantForProduct(product);
          if (restaurant) {
            setSelectedRestaurant(restaurant);
            setView('menu');
          }
        }
      } else if (restaurantIdParam) {
        const restaurant = restaurants.find(r => r.id === restaurantIdParam);
        if (restaurant) {
          setSelectedRestaurant(restaurant);
          setView('menu');
        }
      }
    }
  }, [productIdParam, restaurantIdParam, products, restaurants, initialLoading]);

  // Open customization modal
  const handleOpenCustomizeModal = (product: FoodProduct, restaurant?: Restaurant | null) => {
    const targetRestaurant = restaurant || resolveRestaurantForProduct(product) || selectedRestaurant;
    if (!targetRestaurant) return;
    
    setCustomizingProduct({ product, restaurant: targetRestaurant });
    setCustomizingQuantity(1);
    setActiveItemIndex(0);
    setItemAddOnsMap({ 0: {} });
    setSelectedExtrasMap({});
    setAddOnPromptState(null);
  };

  // Smooth slow scroll helper for custom duration (default 950ms)
  const smoothScrollToElement = (container: HTMLElement | null, target: HTMLElement | null, duration: number = 950) => {
    if (!container || !target) return;
    const targetTop = target.offsetTop - container.offsetTop;
    const startTop = container.scrollTop;
    const distance = targetTop - startTop;
    let startTime: number | null = null;

    const animation = (currentTime: number) => {
      if (startTime === null) startTime = currentTime;
      const timeElapsed = currentTime - startTime;
      const progress = Math.min(timeElapsed / duration, 1);
      // Smooth cubic easing so the user's eyes can track the scroll movement
      const ease = progress < 0.5 
        ? 4 * progress * progress * progress 
        : 1 - Math.pow(-2 * progress + 2, 3) / 2;

      container.scrollTop = startTop + distance * ease;

      if (timeElapsed < duration) {
        requestAnimationFrame(animation);
      }
    };

    requestAnimationFrame(animation);
  };

  const triggerAddOnSelectedFlow = (itemIdx: number) => {
    setTimeout(() => {
      const extrasEl = document.getElementById('extras-section-root');
      if (extrasEl && modalScrollRef.current) {
        smoothScrollToElement(modalScrollRef.current, extrasEl, 950);
      }
      setAddOnPromptState({ isOpen: true, itemIndex: itemIdx });
    }, 200);
  };

  // Change main item quantity and sync per-item add-ons state
  const changeCustomizingQuantity = (delta: number) => {
    setCustomizingQuantity(prevQty => {
      const nextQty = Math.max(1, prevQty + delta);
      if (nextQty > prevQty) {
        setItemAddOnsMap(prevMap => {
          const item1Map = prevMap[0] || {};
          const newMap = { ...prevMap };
          for (let i = prevQty; i < nextQty; i++) {
            if (!newMap[i]) {
              newMap[i] = JSON.parse(JSON.stringify(item1Map));
            }
          }
          return newMap;
        });
      } else if (nextQty < prevQty) {
        if (activeItemIndex >= nextQty) {
          setActiveItemIndex(nextQty - 1);
        }
      }
      return nextQty;
    });
  };

  // Toggle add-on option for a specific item index
  const toggleItemAddOnOption = (itemIdx: number, groupId: string, optionName: string, maxChoices: number = 1) => {
    let newlySelected = false;
    setItemAddOnsMap(prev => {
      const currentItemMap = prev[itemIdx] || {};
      const currentGroup = currentItemMap[groupId] || [];
      let updatedGroup: string[] = [];

      if (optionName === "None of the above") {
        if (currentGroup.includes("None of the above")) {
          updatedGroup = [];
        } else {
          updatedGroup = ["None of the above"];
          newlySelected = true;
        }
      } else {
        const cleanedGroup = currentGroup.filter(o => o !== "None of the above");
        if (maxChoices === 1) {
          if (cleanedGroup.includes(optionName)) {
            updatedGroup = [];
          } else {
            updatedGroup = [optionName];
            newlySelected = true;
          }
        } else {
          if (cleanedGroup.includes(optionName)) {
            updatedGroup = cleanedGroup.filter(o => o !== optionName);
          } else {
            if (cleanedGroup.length >= maxChoices) return prev;
            updatedGroup = [...cleanedGroup, optionName];
            newlySelected = true;
          }
        }
      }

      return {
        ...prev,
        [itemIdx]: {
          ...currentItemMap,
          [groupId]: updatedGroup
        }
      };
    });

    if (newlySelected) {
      triggerAddOnSelectedFlow(itemIdx);
    }
  };

  // Toggle extra item
  const toggleExtraItem = (itemId: string, name: string, price: number) => {
    setSelectedExtrasMap(prev => {
      const next = { ...prev };
      if (next[itemId] && next[itemId].quantity > 0) {
        delete next[itemId];
      } else {
        next[itemId] = { name, price, quantity: 1 };
      }
      return next;
    });
  };

  const filteredProducts = useMemo(() => {
    if (!selectedRestaurant) return [];
    return products.filter(p => 
      (p.restaurantId === selectedRestaurant.id || (selectedRestaurant.franchiseId && p.restaurantId === selectedRestaurant.franchiseId)) && 
      p.isActive !== false
    );
  }, [products, selectedRestaurant]);

  const matchesCuisine = (product: FoodProduct, restaurant: Restaurant | undefined, cuisineId: string) => {
    if (cuisineId === 'all') return true;
    
    const textToSearch = [
      product.name,
      product.description || '',
      product.category || '',
      restaurant?.name || '',
      restaurant?.category || ''
    ].map(t => t.toLowerCase());

    const selectedCuisineObj = activeCuisines.find(c => c.id === cuisineId);
    if (!selectedCuisineObj) return false;

    const keywords = selectedCuisineObj.keywords && selectedCuisineObj.keywords.length > 0
      ? selectedCuisineObj.keywords
      : [selectedCuisineObj.name.toLowerCase()];

    return keywords.some(keyword => textToSearch.some(t => t.includes(keyword.toLowerCase())));
  };

  const resolveRestaurantForProduct = (product: FoodProduct) => {
    if (!product?.restaurantId) return null;
    const restaurant = restaurants.find(r => r.id === product.restaurantId);
    if (restaurant?.isFranchise && !restaurant.franchiseId) {
      // Find child restaurants of this franchise
      const children = restaurants.filter(r => r.franchiseId === restaurant.id);
      if (children.length > 0) {
        if (effectiveDeliveryLocation?.lat && effectiveDeliveryLocation?.lng) {
          const sortedChildren = [...children].sort((a, b) => {
            const distA = (a.lat && a.lng) ? getDistance(effectiveDeliveryLocation.lat, effectiveDeliveryLocation.lng, a.lat, a.lng) : 9999;
            const distB = (b.lat && b.lng) ? getDistance(effectiveDeliveryLocation.lat, effectiveDeliveryLocation.lng, b.lat, b.lng) : 9999;
            return distA - distB;
          });
          return sortedChildren[0];
        }
        return children[0];
      }
    }
    return restaurant;
  };

  const filteredAllProducts = useMemo(() => {
    return products.filter(product => {
      const restaurant = resolveRestaurantForProduct(product);
      
      if (product.isActive === false) return false;

      if (!matchesCuisine(product, restaurant, selectedCuisine)) return false;

      if (searchQuery.trim() !== '') {
        const queryNormalized = searchQuery.toLowerCase();
        const matchesSearch = 
          product.name.toLowerCase().includes(queryNormalized) ||
          (product.description || '').toLowerCase().includes(queryNormalized) ||
          (product.category || '').toLowerCase().includes(queryNormalized) ||
          (restaurant?.name || '').toLowerCase().includes(queryNormalized);
        if (!matchesSearch) return false;
      }

      return true;
    });
  }, [products, restaurants, selectedCuisine, searchQuery, activeCuisines]);

  const groupedProducts = useMemo(() => {
    const groups: { mains: FoodProduct[]; sides: FoodProduct[]; drinks: FoodProduct[]; desserts: FoodProduct[] } = {
      mains: [],
      sides: [],
      drinks: [],
      desserts: []
    };
    
    filteredAllProducts.forEach(p => {
      const cat = (p.category || '').toLowerCase();
      if (cat.includes('drink') || cat.includes('beverage') || cat.includes('soda') || cat.includes('juice') || cat.includes('milkshake')) {
        groups.drinks.push(p);
      } else if (cat.includes('side') || cat.includes('chip') || cat.includes('appetizer') || cat.includes('starter') || cat.includes('sauce') || cat.includes('extra')) {
        groups.sides.push(p);
      } else if (cat.includes('dessert') || cat.includes('sweet') || cat.includes('cake') || cat.includes('waffle') || cat.includes('ice cream')) {
        groups.desserts.push(p);
      } else {
        groups.mains.push(p);
      }
    });

    return groups;
  }, [filteredAllProducts]);

  const filteredRestaurants = useMemo(() => {
    // 1. Filter the restaurants
    const baseList = restaurants.filter(restaurant => {
      // Exclude franchise HQs (only show standard restaurants and franchise outlets)
      if (restaurant.isFranchise && !restaurant.franchiseId) return false;

      // Operational Radius Constraint (default 6km or custom visibilityPerimeter)
      if (effectiveDeliveryLocation?.lat && effectiveDeliveryLocation?.lng && restaurant.lat && restaurant.lng) {
        const dist = getDistance(effectiveDeliveryLocation.lat, effectiveDeliveryLocation.lng, restaurant.lat, restaurant.lng);
        const maxVisibility = restaurant.visibilityPerimeter ?? 6;
        if (dist > maxVisibility) {
          return false;
        }
      }

      if (searchQuery.trim() !== '') {
        const queryNormalized = searchQuery.toLowerCase();
        // Check if any product of the restaurant matches the search query keywords
        const matchesProduct = products.some(p => 
          p.restaurantId === restaurant.id && 
          p.isActive !== false && 
          (p.name.toLowerCase().includes(queryNormalized) || 
           (p.description || '').toLowerCase().includes(queryNormalized) ||
           (p.category || '').toLowerCase().includes(queryNormalized))
        );
        const matchesSearch = 
          restaurant.name.toLowerCase().includes(queryNormalized) ||
          (restaurant.description || '').toLowerCase().includes(queryNormalized) ||
          (restaurant.category || '').toLowerCase().includes(queryNormalized) ||
          matchesProduct;
        if (!matchesSearch) return false;
      }

      if (selectedCuisine !== 'all') {
        const restCategoryLower = (restaurant.category || '').toLowerCase();
        const selectedCuisineObj = activeCuisines.find(c => c.id === selectedCuisine);
        const keywords = selectedCuisineObj?.keywords && selectedCuisineObj.keywords.length > 0
          ? selectedCuisineObj.keywords
          : (selectedCuisineObj ? [selectedCuisineObj.name.toLowerCase()] : []);
        
        const categoryMatches = keywords.some(keyword => restCategoryLower.includes(keyword.toLowerCase()));
        
        const hasMatchingProduct = products.some(p => p.restaurantId === restaurant.id && matchesCuisine(p, restaurant, selectedCuisine));
        
        if (!categoryMatches && !hasMatchingProduct) return false;
      }

      return true;
    });

    // 2. Priority visibility structure (repeated cycle pattern):
    // 1) 2 Franchise Outlets (highest commission rate, closest km proximity)
    // 2) 1 Independent Restaurant (highest commission rate, closest km proximity)
    // 3) 1 Closest Restaurant overall (closest km proximity regardless of commission)
    // Repeat until all eligible restaurants in baseList are ordered.

    const getRestDist = (r: Restaurant) => {
      if (effectiveDeliveryLocation?.lat && effectiveDeliveryLocation?.lng && r.lat && r.lng) {
        return getDistance(effectiveDeliveryLocation.lat, effectiveDeliveryLocation.lng, r.lat, r.lng);
      }
      return Infinity;
    };

    // Separate franchise outlets vs independent restaurants
    const franchiseOutlets = baseList.filter(r => Boolean(r.franchiseId));
    const independentRestaurants = baseList.filter(r => !r.franchiseId);

    // Pool 1: Franchise outlets sorted by highest commission rate first, then closest proximity
    const franchiseByComm = [...franchiseOutlets].sort((a, b) => {
      const commA = a.commissionPercentage ?? 13;
      const commB = b.commissionPercentage ?? 13;
      if (commB !== commA) return commB - commA;
      return getRestDist(a) - getRestDist(b);
    });

    // Pool 2: Independent restaurants sorted by highest commission rate first, then closest proximity
    const independentByComm = [...independentRestaurants].sort((a, b) => {
      const commA = a.commissionPercentage ?? 13;
      const commB = b.commissionPercentage ?? 13;
      if (commB !== commA) return commB - commA;
      return getRestDist(a) - getRestDist(b);
    });

    // Pool 3: All restaurants sorted by closest proximity first, then highest commission rate
    const allByProximity = [...baseList].sort((a, b) => {
      const distA = getRestDist(a);
      const distB = getRestDist(b);
      if (distA !== distB) return distA - distB;
      const commA = a.commissionPercentage ?? 13;
      const commB = b.commissionPercentage ?? 13;
      return commB - commA;
    });

    const priorityOrdered: typeof baseList = [];
    const addedIds = new Set<string>();

    let fIdx = 0;
    let iIdx = 0;
    let pIdx = 0;

    while (addedIds.size < baseList.length) {
      let addedInCycle = 0;

      // Step A: Up to 2 Franchise Outlets with highest commission rates and closest proximity
      for (let k = 0; k < 2; k++) {
        while (fIdx < franchiseByComm.length && addedIds.has(franchiseByComm[fIdx].id)) {
          fIdx++;
        }
        if (fIdx < franchiseByComm.length) {
          priorityOrdered.push(franchiseByComm[fIdx]);
          addedIds.add(franchiseByComm[fIdx].id);
          fIdx++;
          addedInCycle++;
        }
      }

      // Step B: 1 Independent Restaurant with highest commission rate and closest proximity
      while (iIdx < independentByComm.length && addedIds.has(independentByComm[iIdx].id)) {
        iIdx++;
      }
      if (iIdx < independentByComm.length) {
        priorityOrdered.push(independentByComm[iIdx]);
        addedIds.add(independentByComm[iIdx].id);
        iIdx++;
        addedInCycle++;
      }

      // Step C: 1 Restaurant with closest proximity regardless of commission or type
      while (pIdx < allByProximity.length && addedIds.has(allByProximity[pIdx].id)) {
        pIdx++;
      }
      if (pIdx < allByProximity.length) {
        priorityOrdered.push(allByProximity[pIdx]);
        addedIds.add(allByProximity[pIdx].id);
        pIdx++;
        addedInCycle++;
      }

      // Fallback: If no restaurant was added in this cycle iteration, take next available from proximity pool
      if (addedInCycle === 0) {
        while (pIdx < allByProximity.length && addedIds.has(allByProximity[pIdx].id)) {
          pIdx++;
        }
        if (pIdx < allByProximity.length) {
          priorityOrdered.push(allByProximity[pIdx]);
          addedIds.add(allByProximity[pIdx].id);
          pIdx++;
        } else {
          break;
        }
      }
    }

    return priorityOrdered;
  }, [restaurants, searchQuery, selectedCuisine, products, activeCuisines, effectiveDeliveryLocation?.lat, effectiveDeliveryLocation?.lng]);

  const showBoth = useMemo(() => {
    return searchQuery.trim() !== '' && filteredAllProducts.length > 0 && filteredRestaurants.length > 0;
  }, [searchQuery, filteredAllProducts, filteredRestaurants]);

  const filteredAdImages = useMemo(() => {
    return adImages.filter(ad => {
      if (!ad || ad.status !== 'approved' || !ad.restaurantId) return false;
      const associatedRestaurant = restaurants.find(r => r.id === ad.restaurantId);
      if (!associatedRestaurant) return false;
      if (effectiveDeliveryLocation?.lat && effectiveDeliveryLocation?.lng && associatedRestaurant.lat && associatedRestaurant.lng) {
        const dist = getDistance(effectiveDeliveryLocation.lat, effectiveDeliveryLocation.lng, associatedRestaurant.lat, associatedRestaurant.lng);
        const maxVisibility = associatedRestaurant.visibilityPerimeter ?? 6;
        if (dist > maxVisibility) {
          return false;
        }
      }
      return true;
    });
  }, [adImages, restaurants, effectiveDeliveryLocation?.lat, effectiveDeliveryLocation?.lng]);

  useEffect(() => {
    if (filteredAdImages.length <= 1) {
      setCurrentAdIndex(0);
      return;
    }
    const interval = setInterval(() => {
      setCurrentAdIndex(prev => (prev + 1) % filteredAdImages.length);
    }, 5000);
    return () => clearInterval(interval);
  }, [filteredAdImages.length]);

  // Automatically switch tab or show both based on search matches
  useEffect(() => {
    if (searchQuery.trim() !== '') {
      const hasDishes = filteredAllProducts.length > 0;
      const hasRests = filteredRestaurants.length > 0;
      
      if (hasDishes && !hasRests) {
        setActiveTab('dishes');
      } else if (hasRests && !hasDishes) {
        setActiveTab('restaurants');
      }
    }
  }, [searchQuery, filteredAllProducts.length, filteredRestaurants.length]);

  const paystackPublicKey = settings?.bankDetails?.paystackPublicKey || import.meta.env.VITE_PAYSTACK_PUBLIC_KEY;

  useEffect(() => {
    if (paystackPublicKey && !document.getElementById('paystack-sdk-script')) {
      const script = document.createElement('script');
      script.id = 'paystack-sdk-script';
      script.src = 'https://js.paystack.co/v1/inline.js';
      script.async = true;
      document.body.appendChild(script);
    }
  }, [paystackPublicKey]);

  // Dynamic OSRM-based Routing Distance and Delivery Fee calculation logic
  useEffect(() => {
    let active = true;
    const calculateDistanceAndFee = async () => {
      const currentRestaurant = selectedRestaurant || (cart[0]?.restaurantId ? restaurants.find(r => r.id === cart[0].restaurantId) : null);
      
      if (!effectiveDeliveryLocation?.lat || !effectiveDeliveryLocation?.lng || !currentRestaurant?.lat || !currentRestaurant?.lng) {
        if (active) setOsmDistance(null);
        return;
      }

      if (active) setIsCalculatingFee(true);
      try {
        const response = await fetch(
          `https://router.project-osrm.org/route/v1/driving/${effectiveDeliveryLocation.lng},${effectiveDeliveryLocation.lat};${currentRestaurant.lng},${currentRestaurant.lat}?overview=false`
        );
        if (!response.ok) {
          throw new Error('OSRM route api request failed');
        }
        const data = await response.json();
        if (active) {
          if (data.code === 'Ok' && data.routes && data.routes.length > 0) {
            const distanceMeters = data.routes[0].distance;
            const distanceKm = distanceMeters / 1000;
            setOsmDistance(distanceKm);
          } else {
            throw new Error('No route solution returned from OSRM');
          }
        }
      } catch (err) {
        console.warn('Error fetching OSM Route distance, falling back to straight-line Haversine distance helper:', err);
        if (active) {
          const hDistance = getDistance(
            effectiveDeliveryLocation.lat,
            effectiveDeliveryLocation.lng,
            currentRestaurant.lat,
            currentRestaurant.lng
          );
          setOsmDistance(hDistance);
        }
      } finally {
        if (active) setIsCalculatingFee(false);
      }
    };

    calculateDistanceAndFee();
    return () => {
      active = false;
    };
  }, [effectiveDeliveryLocation?.lat, effectiveDeliveryLocation?.lng, selectedRestaurant, cart, restaurants]);

  const isBatchActive = useMemo(() => {
    if (isBatchOptedOut || !candidateOrder || timeRemainingSeconds <= 0) return false;
    return true;
  }, [isBatchOptedOut, candidateOrder, timeRemainingSeconds]);

  const isBatchDiscountEligible = useMemo(() => {
    if (!isBatchActive || !candidateOrder) return false;

    // Big order batching discount rule:
    // Even if the original/candidate order is small (like R25), if batched with a big order
    // (R100+ for 18% commission, R140+ for 16% commission, R200+ for 13% commission),
    // give the big order a R5 discount for getting batched.
    if (commissionRate === 18) {
      return cartTotal >= 100;
    } else if (commissionRate === 16) {
      return cartTotal >= 140;
    } else if (commissionRate === 13) {
      return cartTotal >= 200;
    }

    return false;
  }, [isBatchActive, candidateOrder, commissionRate, cartTotal]);

  const shouldShowCountdown = useMemo(() => {
    if (!isBatchActive) return false;
    if (commissionRate === 13 || commissionRate === 16 || commissionRate === 18) {
      return isBatchDiscountEligible;
    }
    return true;
  }, [isBatchActive, commissionRate, isBatchDiscountEligible]);

  const deliveryFee = useMemo(() => {
    let fee = 0;
    if (osmDistance === null) {
      fee = settings?.deliveryFee || 0;
    } else {
      const baseFee = settings?.deliveryBaseFee !== undefined ? settings.deliveryBaseFee : (settings?.deliveryFee || 0);
      const perKmRate = settings?.deliveryPerKmRate !== undefined ? settings.deliveryPerKmRate : 0;

      if (osmDistance <= 3) {
        fee = baseFee;
      } else {
        fee = baseFee + ((osmDistance - 3) * perKmRate);
      }
    }

    // Apply 13%, 16%, or 18% commission restaurant specific discounts
    if (commissionRate === 13) {
      // 1. Batch discount: R5 off if eligible
      if (isBatchDiscountEligible) {
        fee -= 5;
      }
      // 2. Large order discount: R15 off for R300+ subtotal
      if (cartTotal >= 300) {
        fee -= 15;
      }
      if (fee < 0) fee = 0;
    } else if (commissionRate === 16) {
      // 1. Batch discount: R5 off if eligible
      if (isBatchDiscountEligible) {
        fee -= 5;
      }
      // 2. Large order discount: R15 off for R240+ subtotal
      if (cartTotal >= 240) {
        fee -= 15;
      }
      if (fee < 0) fee = 0;
    } else if (commissionRate === 18) {
      // 1. Batch discount: R5 off if eligible
      if (isBatchDiscountEligible) {
        fee -= 5;
      }
      // 2. Large order discount: R15 off for R190+ subtotal
      if (cartTotal >= 190) {
        fee -= 15;
      }
      if (fee < 0) fee = 0;
    }

    if (creditsApplied) {
      fee -= 15;
      if (fee < 0) fee = 0;
    }

    return Math.round(fee * 100) / 100;
  }, [osmDistance, settings, creditsApplied, commissionRate, isBatchDiscountEligible, cartTotal]);

  const serviceFee = 10;
  const baseSmallOrderFee = 0;
  const smallOrderFee = 0;
  const totalPrice = cartTotal + deliveryFee + serviceFee + smallOrderFee;

  const updateOriginalCustomerCredits = async (candOrder: any) => {
    if (!candOrder) return;
    
    const isSim = candOrder.id?.startsWith('sim-') || isSimulated;
    const targetBatchId = candOrder.batchId || candOrder.id;
    const originalCustId = candOrder.customerId || candOrder.userId;
    const originalCustName = candOrder.customerName || "Original Customer";

    if (isSim) {
      const simulatedCount = Number(sessionStorage.getItem('sim_batched_count') || '0');
      const newSimCount = simulatedCount + 1;
      sessionStorage.setItem('sim_batched_count', newSimCount.toString());

      if (newSimCount === 1) {
        alert(`🎁 [Simulation] 1st order batched with ${originalCustName}'s order. We have added 1 Crave Credit to their wallet!`);
      } else if (newSimCount === 2) {
        alert(`🎁 [Simulation] 2nd order batched with ${originalCustName}'s order. We have added another Crave Credit (making it 2 total) to their wallet!`);
      } else {
        alert(`🎁 [Simulation] Another order batched with ${originalCustName}'s order. Total batched: ${newSimCount}.`);
      }
      return;
    }

    if (!db || !originalCustId) return;

    try {
      const ordersRef = collection(db, 'orders');
      const q = query(ordersRef, where('batchId', '==', targetBatchId));
      const querySnapshot = await getDocs(q);
      const existingBatchedCount = querySnapshot.size;

      let creditsToAdd = 0;
      if (existingBatchedCount === 0) {
        creditsToAdd = 1;
      } else if (existingBatchedCount === 1) {
        creditsToAdd = 1; // 1 + 1 = 2 credits in total
      } else {
        creditsToAdd = 1;
      }

      const originalUserRef = doc(db, 'users', originalCustId);
      const originalUserSnap = await getDoc(originalUserRef);
      if (originalUserSnap.exists()) {
        const originalUserData = originalUserSnap.data();
        const currentCredits = originalUserData?.craveCredits ?? 0;
        await updateDoc(originalUserRef, {
          craveCredits: currentCredits + creditsToAdd
        });
        console.log(`Awarded ${creditsToAdd} credits to original customer ${originalCustName} (${originalCustId}). New balance: ${currentCredits + creditsToAdd}`);
      }
    } catch (error) {
      console.error("Error updating original customer credits:", error);
    }
  };

  const handleOrder = async () => {
    if (cart.length === 0) return;
    
    if (!user) {
      navigate('/login');
      return;
    }

    if (!profile?.phone || !profile?.location?.address || !profile?.location?.lat) {
      alert("Please update your delivery address in your profile.");
      navigate('/profile');
      return;
    }

    if (paymentMethod === 'online') return;

    setLoading(true);
    try {
      const now = new Date().toISOString();
      const pin = Math.floor(1000 + Math.random() * 9000).toString();
      const orderData = {
        customerId: user?.uid,
        customerName: `${profile.firstName} ${profile.lastName}`,
        customerEmail: profile.email,
        customerPhone: profile.phone,
        restaurantId: cart[0]?.restaurantId || '',
        restaurantName: cart[0]?.restaurantName || '',
        items: cart.map(item => ({
          productId: item.productId,
          name: item.name,
          quantity: item.quantity,
          price: item.price,
        })),
        totalAmount: totalPrice,
        deliveryFee: deliveryFee,
        serviceFee: serviceFee,
        smallOrderFee: smallOrderFee,
        osmDistance: osmDistance || 0,
        craveCreditsUsed: creditsApplied ? 5 : 0,
        paymentMethod,
        paymentStatus: 'pending',
        status: 'pending',
        location: effectiveDeliveryLocation || profile?.location,
        pickupLocation: {
          lat: selectedRestaurant?.lat || 0,
          lng: selectedRestaurant?.lng || 0,
          address: selectedRestaurant?.address || '',
          postalCode: ''
        },
        createdAt: now,
        specialInstructions: specialInstructions.trim(),
        allergiesAndSpecialRequests: specialInstructions.trim(),
        deliveryPin: pin,
        is_batched: isBatchActive,
        batchId: isBatchActive ? (candidateOrder.batchId || candidateOrder.id) : null,
      };

      if (isBatchDiscountEligible && candidateOrder) {
        await updateOriginalCustomerCredits(candidateOrder);
      }

      const docRef = await addDoc(collection(db, 'orders'), orderData);
      
      const userRef = doc(db, 'users', user.uid);
      const userUpdatePayload: any = {
        lastOrderDate: now,
        isUnpaid: false
      };
      if (isBatchActive) {
        userUpdatePayload.craveCredits = (profile?.craveCredits ?? 0) + 1;
      }
      await updateDoc(userRef, userUpdatePayload);
      
      const createdOrderId = docRef.id;
      const rName = cart[0]?.restaurantName || 'the restaurant';
      clearCart();
      setCreditsApplied(false);
      setPostOrderModal({
        id: createdOrderId,
        restaurantName: rName,
        text: specialInstructions.trim()
      });
    } catch (error) {
      if (error instanceof Error && error.message.includes('{')) {
        throw error;
      }
      console.error('Order failed:', error);
      alert('Failed to place order.');
    } finally {
      setLoading(false);
    }
  };

  const handlePaymentSuccess = async (reference: string) => {
    setLoading(true);
    try {
      const verifyResp = await fetch(`/api/paystack/verify/${reference}`);
      if (!verifyResp.ok) {
        throw new Error(`Verification failed with status ${verifyResp.status}`);
      }
      const verifyData = await verifyResp.json();

      if (verifyData.status !== "success") {
        throw new Error(verifyData.message || "Payment verification failed");
      }

      const now = new Date().toISOString();
      const pin = Math.floor(1000 + Math.random() * 9000).toString();
      const orderData = {
        customerId: user?.uid,
        customerName: `${profile?.firstName} ${profile?.lastName}`,
        customerEmail: profile?.email,
        customerPhone: profile?.phone,
        restaurantId: cart[0]?.restaurantId || '',
        restaurantName: cart[0]?.restaurantName || '',
        items: cart.map(item => ({
          productId: item.productId,
          name: item.name,
          quantity: item.quantity,
          price: item.price,
        })),
        totalAmount: totalPrice,
        deliveryFee: deliveryFee,
        serviceFee: serviceFee,
        smallOrderFee: smallOrderFee,
        osmDistance: osmDistance || 0,
        craveCreditsUsed: creditsApplied ? 5 : 0,
        paystackSubaccountCode: restaurants.find(r => r.id === cart[0]?.restaurantId)?.paystackSubaccountCode || '',
        paymentMethod: 'online',
        paymentStatus: 'completed',
        status: 'paid',
        location: effectiveDeliveryLocation || profile?.location,
        pickupLocation: {
          lat: selectedRestaurant?.lat || 0,
          lng: selectedRestaurant?.lng || 0,
          address: selectedRestaurant?.address || '',
          postalCode: '' // Restaurants don't typically have this specifically saved in the profile capture but we include it for interface consistency
        },
        createdAt: now,
        specialInstructions: specialInstructions.trim(),
        allergiesAndSpecialRequests: specialInstructions.trim(),
        paystackReference: reference,
        deliveryPin: pin,
        is_batched: isBatchActive,
        batchId: isBatchActive ? (candidateOrder.batchId || candidateOrder.id) : null,
      };

      if (isBatchDiscountEligible && candidateOrder) {
        await updateOriginalCustomerCredits(candidateOrder);
      }

      const docRef = await addDoc(collection(db, 'orders'), orderData);
      const completeOrder = { id: docRef.id, ...orderData } as IOrder;
      
      await sendOrderReceipt(completeOrder);
      
      const userRef = doc(db, 'users', user!.uid);
      const userUpdatePayload: any = {
        lastOrderDate: now,
        isUnpaid: false
      };
      if (isBatchActive) {
        userUpdatePayload.craveCredits = (profile?.craveCredits ?? 0) + 1;
      }
      await updateDoc(userRef, userUpdatePayload);

      const createdOrderId = docRef.id;
      const rName = cart[0]?.restaurantName || 'the restaurant';
      clearCart();
      setCreditsApplied(false);
      setPostOrderModal({
        id: createdOrderId,
        restaurantName: rName,
        text: specialInstructions.trim()
      });
    } catch (err) {
      console.error('Failed to verify payment or save order:', err);
      alert('We could not verify your payment. Reference: ' + reference);
    } finally {
      setLoading(false);
    }
  };

  const renderBatchCountdownBanner = () => {
    if (isBatchOptedOut || !candidateOrder || timeRemainingSeconds <= 0) return null;

    const progressPercent = Math.min(100, Math.max(0, (timeRemainingSeconds / 300) * 100));

    return (
      <motion.div 
        initial={{ opacity: 0, y: -10 }}
        animate={{ opacity: 1, y: 0 }}
        className="mb-8 p-5 md:p-6 rounded-3xl bg-gradient-to-r from-amber-500/20 via-stone-900/90 to-emerald-500/20 border-2 border-amber-500/40 backdrop-blur-xl shadow-2xl overflow-hidden relative"
      >
        <button
          onClick={() => setIsBatchOptedOut(true)}
          className="absolute top-3.5 right-3.5 p-1.5 rounded-full bg-white/10 hover:bg-white/20 text-white/60 hover:text-white transition-all cursor-pointer z-20"
          title="Close countdown to cancel batch delivery"
        >
          <X size={16} />
        </button>

        <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 relative z-10 pr-6 sm:pr-0">
          <div className="flex items-center gap-4 min-w-0">
            <div className="w-12 h-12 rounded-2xl bg-amber-500/20 border border-amber-500/40 text-amber-400 flex items-center justify-center shrink-0 shadow-lg shadow-amber-500/10 animate-pulse">
              <Zap size={24} className="fill-amber-400/30" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-xs md:text-sm font-black uppercase tracking-widest text-amber-400">
                  ⚡ 5-Minute Batch Window Active
                </span>
                <span className="px-2.5 py-0.5 bg-amber-500/20 text-amber-300 border border-amber-500/40 text-[9px] font-black uppercase rounded-full tracking-wider">
                  {candidateOrder.isOwnOrder ? "Your Recent Order" : "Batch Order Window"}
                </span>
              </div>
              <p className="text-xs text-white/90 font-medium mt-1 leading-relaxed">
                {candidateOrder.isOwnOrder
                  ? `You recently placed an order at ${selectedRestaurant?.name || 'this restaurant'}! Order again within 5 minutes of your original order time to get a delivery discount or close count down to cancel batch delivery.`
                  : `An active delivery run is open at ${selectedRestaurant?.name || 'this restaurant'}! Finish ordering within the 5-minute window of the original order time to get a delivery discount or close count down to cancel batch delivery.`}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3 self-end sm:self-center shrink-0">
            <div className="bg-stone-950/90 border border-amber-500/50 px-3.5 py-2 rounded-2xl flex items-center gap-2.5 shadow-inner">
              <Clock size={18} className="text-amber-400 animate-spin" style={{ animationDuration: '6s' }} />
              <div className="flex flex-col text-right">
                <span className="text-[9px] font-black uppercase text-amber-400/70 tracking-widest leading-none">Time Left</span>
                <span className="text-xl font-black font-mono text-amber-400 tracking-tight leading-none mt-1">
                  {countdownText || "05:00"}
                </span>
              </div>
            </div>

            <button
              onClick={() => setIsBatchOptedOut(true)}
              className="px-3 py-2 bg-red-500/20 hover:bg-red-500/30 border border-red-500/40 text-red-300 hover:text-white text-xs font-bold uppercase tracking-wider rounded-xl transition-all flex items-center gap-1.5 cursor-pointer shrink-0"
            >
              <X size={14} />
              <span>Cancel Batch</span>
            </button>
          </div>
        </div>

        {/* Animated Progress Bar */}
        <div className="mt-4 w-full bg-white/10 h-2 rounded-full overflow-hidden p-0.5 border border-white/5">
          <motion.div 
            className="h-full bg-gradient-to-r from-amber-400 via-amber-300 to-emerald-400 rounded-full shadow-[0_0_12px_rgba(245,158,11,0.5)]"
            style={{ width: `${progressPercent}%` }}
            transition={{ duration: 0.5 }}
          />
        </div>
      </motion.div>
    );
  };

  if (authLoading) {
    return (
      <div className="flex flex-col justify-center items-center h-screen bg-bg-light gap-4">
        <Loader2 className="animate-spin text-primary" size={48} />
        <p className="text-text-dim font-bold animate-pulse text-sm text-center px-6">Accessing The Crave Network...</p>
      </div>
    );
  }

  return (
    <div className="relative min-h-screen">
      {/* Location Analysis & Prompt Modal */}
      <AnimatePresence>
        {showLocationModal && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 overflow-y-auto bg-black/80 backdrop-blur-md flex items-center justify-center p-4 py-8"
            onClick={() => setShowLocationModal(false)}
          >
            <motion.div
              initial={{ scale: 0.9, y: 20 }}
              animate={{ scale: 1, y: 0 }}
              exit={{ scale: 0.9, y: 20 }}
              className="bg-[#121212] border border-white/10 rounded-[2.5rem] max-w-2xl w-full p-6 sm:p-8 md:p-10 text-left shadow-2xl relative overflow-hidden"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="absolute -top-12 -right-12 w-48 h-48 bg-primary/20 rounded-full blur-3xl pointer-events-none" />
              <div className="absolute -bottom-12 -left-12 w-48 h-48 bg-emerald-500/10 rounded-full blur-3xl pointer-events-none" />

              <div className="flex items-center justify-between mb-6">
                <div className="flex items-center gap-3.5">
                  <div className="w-12 h-12 rounded-2xl bg-primary/10 border border-primary/20 flex items-center justify-center text-primary">
                    <Compass size={26} className="animate-spin-slow" />
                  </div>
                  <div>
                    <h2 className="text-2xl md:text-3xl font-black text-white italic uppercase tracking-tight">Delivery Location Check</h2>
                    <p className="text-xs text-white/50 font-bold uppercase tracking-widest">Select your active location for today's order</p>
                  </div>
                </div>
                <button
                  onClick={() => setShowLocationModal(false)}
                  className="p-2.5 hover:bg-white/10 rounded-full text-white/40 hover:text-white transition-colors cursor-pointer"
                >
                  <X size={20} />
                </button>
              </div>

              {locationDistanceKm !== null && locationDistanceKm > 0.3 && (
                <div className="mb-6 p-4 rounded-2xl bg-amber-500/10 border border-amber-500/30 text-amber-200 text-xs font-bold leading-relaxed flex items-center gap-3">
                  <AlertCircle size={20} className="text-amber-400 shrink-0" />
                  <div>
                    We noticed your current GPS position is <span className="text-amber-300 font-black">{locationDistanceKm.toFixed(1)} km</span> away from your saved profile location. Please choose where you'd like your food delivered today.
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 md:grid-cols-2 gap-6 my-6">
                {/* Option A: Current Location (Temporary) */}
                <div className={cn(
                  "p-6 rounded-3xl border transition-all flex flex-col justify-between gap-6 cursor-pointer relative overflow-hidden",
                  effectiveDeliveryLocation?.isTemporary 
                    ? "bg-emerald-500/10 border-emerald-500/50 shadow-xl shadow-emerald-500/10" 
                    : "bg-white/5 border-white/10 hover:border-emerald-500/40 hover:bg-white/[0.08]"
                )}
                onClick={handleSelectTemporaryLocation}
                >
                  <div>
                    <div className="flex items-center justify-between gap-2 mb-3">
                      <span className="px-3 py-1 bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 font-black text-[9px] uppercase rounded-full tracking-wider flex items-center gap-1">
                        <Navigation size={10} /> Temporary Location
                      </span>
                      {effectiveDeliveryLocation?.isTemporary && (
                        <CheckCircle2 size={18} className="text-emerald-400 shrink-0" />
                      )}
                    </div>
                    <h3 className="text-lg font-black text-white italic uppercase tracking-tight mb-2">Current GPS Location</h3>
                    <p className="text-xs text-white/70 font-semibold line-clamp-3 mb-3">
                      {detectedGpsLocation?.address || 'Current pinpointed GPS coordinates'}
                    </p>
                    <p className="text-[11px] text-white/40 leading-relaxed font-medium">
                      ⚡ Used strictly for today's order. <strong className="text-white/60">Will NOT save to your permanent profile</strong>. Only restaurants near this perimeter will be shown.
                    </p>
                  </div>

                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      handleSelectTemporaryLocation();
                    }}
                    className="w-full py-3 bg-emerald-500 hover:bg-emerald-400 text-black font-black text-xs uppercase tracking-widest rounded-xl transition-all shadow-lg shadow-emerald-500/20 cursor-pointer text-center"
                  >
                    Use Current Location
                  </button>
                </div>

                {/* Option B: Saved Profile Location */}
                <div className={cn(
                  "p-6 rounded-3xl border transition-all flex flex-col justify-between gap-6 cursor-pointer relative overflow-hidden",
                  (effectiveDeliveryLocation && !effectiveDeliveryLocation.isTemporary)
                    ? "bg-primary/10 border-primary/50 shadow-xl shadow-primary/10"
                    : "bg-white/5 border-white/10 hover:border-primary/40 hover:bg-white/[0.08]"
                )}
                onClick={handleSelectProfileLocation}
                >
                  <div>
                    <div className="flex items-center justify-between gap-2 mb-3">
                      <span className="px-3 py-1 bg-white/10 text-white/80 border border-white/10 font-black text-[9px] uppercase rounded-full tracking-wider flex items-center gap-1">
                        <MapPin size={10} /> Saved Profile Location
                      </span>
                      {(effectiveDeliveryLocation && !effectiveDeliveryLocation.isTemporary) && (
                        <CheckCircle2 size={18} className="text-primary shrink-0" />
                      )}
                    </div>
                    <h3 className="text-lg font-black text-white italic uppercase tracking-tight mb-2">Saved Delivery Address</h3>
                    <p className="text-xs text-white/70 font-semibold line-clamp-3 mb-3">
                      {profile?.location?.address || 'Your saved profile delivery address'}
                    </p>
                    <p className="text-[11px] text-white/40 leading-relaxed font-medium">
                      🏠 Delivers to your registered address in profile. Only restaurants near your profile location will be shown.
                    </p>
                  </div>

                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      handleSelectProfileLocation();
                    }}
                    disabled={!profile?.location?.address}
                    className="w-full py-3 bg-primary hover:opacity-90 disabled:opacity-40 disabled:cursor-not-allowed text-white font-black text-xs uppercase tracking-widest rounded-xl transition-all shadow-lg shadow-primary/20 cursor-pointer text-center"
                  >
                    Use Saved Profile Address
                  </button>
                </div>
              </div>

              <div className="pt-4 border-t border-white/10 flex items-center justify-between">
                <button
                  onClick={redetectGpsLocation}
                  disabled={isAnalyzingLocation}
                  className="text-xs text-white/50 hover:text-white font-bold flex items-center gap-1.5 transition-colors cursor-pointer"
                >
                  <RefreshCw size={12} className={cn(isAnalyzingLocation && "animate-spin")} />
                  <span>{isAnalyzingLocation ? 'Scanning GPS...' : 'Re-scan current location'}</span>
                </button>

                <button
                  onClick={() => setShowLocationModal(false)}
                  className="text-xs text-white/40 hover:text-white font-bold uppercase tracking-wider transition-colors cursor-pointer"
                >
                  Close
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Crave Credits Tutorial Overlay Modal */}
      <AnimatePresence>
        {showTutorialModal && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 overflow-y-auto bg-black/80 backdrop-blur-md flex items-start sm:items-center justify-center p-4 py-8 md:py-12"
            onClick={handleCloseTutorial}
          >
            <motion.div
              initial={{ scale: 0.9, y: 20 }}
              animate={{ scale: 1, y: 0 }}
              exit={{ scale: 0.9, y: 20 }}
              className="bg-[#121212] border border-white/10 rounded-[2.5rem] max-w-3xl w-full p-8 md:p-10 text-left shadow-2xl relative overflow-y-auto max-h-[85vh] sm:max-h-none scrollbar-thin"
              onClick={(e) => e.stopPropagation()}
            >
              {/* Background accent glow */}
              <div className="absolute -top-12 -right-12 w-48 h-48 bg-primary/20 rounded-full blur-3xl pointer-events-none" />
              <div className="absolute -bottom-12 -left-12 w-48 h-48 bg-amber-500/10 rounded-full blur-3xl pointer-events-none" />

              <div className="flex items-center justify-between mb-8">
                <div className="flex items-center gap-4">
                  <div className="w-14 h-14 rounded-2xl bg-primary/10 flex items-center justify-center text-primary">
                    <Sparkles size={28} className="animate-pulse" />
                  </div>
                  <div>
                    <h2 className="text-2xl md:text-3xl font-black text-white italic uppercase tracking-tight">Crave Credits Guide</h2>
                    <p className="text-xs md:text-sm text-white/50 font-bold uppercase tracking-widest">Free Logistic Fees &amp; Logistics Perks</p>
                  </div>
                </div>
                <button
                  onClick={handleCloseTutorial}
                  className="p-3 hover:bg-white/5 rounded-full text-white/40 hover:text-white transition-colors cursor-pointer"
                >
                  <X size={22} />
                </button>
              </div>

              <div className="space-y-8">
                <p className="text-sm md:text-base text-white/80 leading-relaxed font-semibold">
                  Crave Credits allow you to unlock <span className="text-primary font-black text-emerald-400">FREE Delivery</span> on orders.
                </p>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                  {/* Bronze Tier Card */}
                  <div className="p-6 md:p-8 rounded-[2.5rem] bg-amber-900/20 border border-amber-700/40 flex flex-col justify-between gap-6 min-h-[280px] shadow-2xl shadow-black/40">
                    <div>
                      <div className="flex items-center gap-3 mb-4">
                        <span className="px-3.5 py-1.5 bg-amber-800 text-amber-100 text-xs font-black uppercase rounded-full tracking-widest shadow-md border border-amber-600/50">
                          Bronze Tier
                        </span>
                      </div>
                      <p className="text-base md:text-lg text-amber-100 font-extrabold leading-relaxed mb-4 italic">
                        "order from R200+ worth of food and use your credits to get a free delivery with R15 discount on the delivery"
                      </p>
                    </div>
                    <div className="text-xs md:text-sm text-white/80 leading-relaxed font-bold pt-4 border-t border-white/10">
                      Unlockable when food subtotal is <span className="text-emerald-400 font-black">R200 or more</span>.
                    </div>
                  </div>

                  {/* Silver Tier Card */}
                  <div className="p-6 md:p-8 rounded-[2.5rem] bg-slate-500/15 border border-slate-500/35 flex flex-col justify-between gap-6 min-h-[280px] shadow-2xl shadow-black/40">
                    <div>
                      <div className="flex items-center gap-3 mb-4">
                        <span className="px-3.5 py-1.5 bg-slate-100 text-slate-900 text-xs font-black uppercase rounded-full tracking-widest shadow-md">
                          Silver Tier
                        </span>
                      </div>
                      <p className="text-base md:text-lg text-slate-100 font-extrabold leading-relaxed mb-4 italic">
                        "order from R150+ worth of food and use your credits to get a free delivery with R15 discount on the delivery"
                      </p>
                    </div>
                    <div className="text-xs md:text-sm text-white/80 leading-relaxed font-bold pt-4 border-t border-white/10">
                      Unlockable when food subtotal is <span className="text-emerald-400 font-black">R150 or more</span>.
                    </div>
                  </div>

                  {/* Gold Tier Card */}
                  <div className="p-6 md:p-8 rounded-[2.5rem] bg-amber-500/15 border border-amber-500/35 flex flex-col justify-between gap-6 min-h-[280px] shadow-2xl shadow-black/40">
                    <div>
                      <div className="flex items-center gap-3 mb-4">
                        <span className="px-3.5 py-1.5 bg-amber-400 text-amber-950 text-xs font-black uppercase rounded-full tracking-widest shadow-md shadow-amber-500/20">
                          Gold Tier
                        </span>
                      </div>
                      <p className="text-base md:text-lg text-amber-100 font-extrabold leading-relaxed mb-4 italic">
                        "order from R110+ worth of food and use your credits to get a free delivery with R15 discount on the delivery"
                      </p>
                    </div>
                    <div className="text-xs md:text-sm text-white/80 leading-relaxed font-bold pt-4 border-t border-white/10">
                      Unlockable when food subtotal is <span className="text-emerald-400 font-black">R110 or more</span>.
                    </div>
                  </div>
                </div>
              </div>

              <div className="mt-10 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-6 pt-6 border-t border-white/10">
                <label className="flex items-center gap-3 cursor-pointer group select-none">
                  <div className="relative flex items-center justify-center">
                    <input
                      type="checkbox"
                      checked={dontShowAgain}
                      onChange={(e) => setDontShowAgain(e.target.checked)}
                      className="sr-only"
                    />
                    <div className={`w-6 h-6 rounded-lg border-2 flex items-center justify-center transition-all ${
                      dontShowAgain 
                        ? 'border-emerald-400 bg-emerald-400/20 text-emerald-400' 
                        : 'border-white/20 hover:border-white/40 bg-white/5'
                    }`}>
                      {dontShowAgain && <Check size={14} className="stroke-[3]" />}
                    </div>
                  </div>
                  <span className="text-sm text-white/60 group-hover:text-white/80 font-bold transition-colors">
                    Don't show this again
                  </span>
                </label>

                <button
                  onClick={handleCloseTutorial}
                  className="w-full sm:w-auto px-8 py-4 bg-primary hover:opacity-90 text-white rounded-xl font-black text-xs uppercase tracking-widest transition-all cursor-pointer shadow-lg shadow-primary/20 text-center"
                >
                  Got It, Let's Order!
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Background Layer */}
      <div className="fixed inset-0 z-0 bg-[#0a0a0a]">
        <div 
          className="absolute inset-0 bg-cover bg-center bg-no-repeat opacity-30 mix-blend-overlay"
          style={{ backgroundImage: `url('https://images.unsplash.com/photo-1555396273-367ea4eb4db5?auto=format&fit=crop&q=80&w=2074')` }}
        />
        <div className="absolute inset-0 bg-gradient-to-t from-black via-black/80 to-transparent" />
      </div>

      <div className="relative z-10 max-w-6xl mx-auto px-4 pt-6 md:pt-10 pb-8 flex flex-col">
        {/* Navigation Breadcrumbs / Header */}
        <div className="mb-12 flex flex-col md:flex-row md:items-center justify-between gap-6 border-b border-white/5 pb-6">
          <div>
            <div className="flex items-center gap-4 mb-2">
              <AnimatePresence mode="wait">
                {view !== 'restaurants' && (
                  <motion.button
                    initial={{ opacity: 0, x: -10 }}
                    animate={{ opacity: 1, x: 0 }}
                    exit={{ opacity: 0, x: -10 }}
                    onClick={() => setView(view === 'cart' ? 'menu' : 'restaurants')}
                    className="p-2 bg-white/5 hover:bg-white/10 rounded-full text-white/60 hover:text-white transition-all"
                  >
                    <ArrowLeft size={20} />
                  </motion.button>
                )}
              </AnimatePresence>
              <h1 className="text-4xl md:text-5xl font-black text-white tracking-tighter uppercase italic leading-none">
                {view === 'restaurants' ? 'Choose Restaurant' : view === 'menu' ? selectedRestaurant?.name : 'Your Selection'}
              </h1>
            </div>
            {view === 'menu' && selectedRestaurant ? (
              <div className="text-white/60 font-bold uppercase tracking-wider text-[11px] ml-1 flex items-center gap-3 flex-wrap mt-2">
                <span className="text-primary font-black">{selectedRestaurant.category || 'CATERING'}</span>
                <span className="text-white/20">•</span>
                <span className="flex items-center gap-1 text-amber-400 font-extrabold">
                  <Star size={12} className="fill-amber-400 text-amber-400 shrink-0" />
                  {selectedRestaurant.rating ? selectedRestaurant.rating.toFixed(1) : '4.5'}
                </span>
                <span className="text-white/20">•</span>
                <span className="flex items-center gap-1 text-white/80 font-extrabold">
                  <MapPin size={12} className="text-primary shrink-0" />
                  {(profile?.location?.lat && profile?.location?.lng && selectedRestaurant.lat && selectedRestaurant.lng)
                    ? `${getDistance(profile.location.lat, profile.location.lng, selectedRestaurant.lat, selectedRestaurant.lng).toFixed(1)} km away`
                    : 'Distance N/A'}
                </span>
              </div>
            ) : (
              <p className="text-white/40 font-bold uppercase tracking-[0.2em] text-[10px] ml-1">
                {view === 'restaurants' ? 'Select a partner restaurant' : 'Review your order items'}
              </p>
            )}
          </div>

          <CraveCreditsWallet 
            user={user}
            profile={profile}
            onOpenTutorial={() => setShowTutorialModal(true)}
          />
        </div>

        {initialLoading ? (
          <div className="flex-1 flex flex-col items-center justify-center gap-6">
            <Loader2 className="animate-spin text-primary" size={64} />
            <p className="text-white/30 font-black uppercase tracking-[0.3em] text-sm animate-pulse">Syncing Services...</p>
          </div>
        ) : (
          <div className="flex-1">
            {view === 'restaurants' && (
              <div className="space-y-8 animate-fadeIn">
                {/* Active Delivery Location Banner */}
                {effectiveDeliveryLocation && (
                  <div className="p-4 md:p-5 rounded-2xl bg-white/5 border border-white/10 backdrop-blur-md flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 shadow-lg">
                    <div className="flex items-center gap-3.5 min-w-0">
                      <div className={cn(
                        "w-10 h-10 rounded-xl flex items-center justify-center shrink-0 font-bold",
                        effectiveDeliveryLocation.isTemporary 
                          ? "bg-emerald-500/20 text-emerald-400 border border-emerald-500/30" 
                          : "bg-primary/20 text-primary border border-primary/30"
                      )}>
                        <MapPin size={20} />
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-[10px] font-black uppercase tracking-widest text-white/50">Delivering To</span>
                          {effectiveDeliveryLocation.isTemporary ? (
                            <span className="px-2 py-0.5 bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 text-[9px] font-black uppercase rounded-full tracking-wider">
                              Temporary GPS Location
                            </span>
                          ) : (
                            <span className="px-2 py-0.5 bg-white/10 text-white/80 border border-white/10 text-[9px] font-black uppercase rounded-full tracking-wider">
                              Saved Profile Location
                            </span>
                          )}
                        </div>
                        <p className="text-sm font-bold text-white truncate max-w-xl mt-0.5">
                          {effectiveDeliveryLocation.address || 'Location pinpointed'}
                        </p>
                      </div>
                    </div>

                    <button
                      onClick={() => setShowLocationModal(true)}
                      className="px-4 py-2 bg-white/10 hover:bg-white/20 text-white font-black text-xs uppercase tracking-widest rounded-xl transition-all border border-white/10 shrink-0 cursor-pointer self-end sm:self-auto flex items-center gap-1.5"
                    >
                      <Compass size={14} className="text-primary" />
                      <span>Change Location</span>
                    </button>
                  </div>
                )}
                {/* Promotional Ads Slideshow Banner */}
                {filteredAdImages.length > 0 && (() => {
                  const activeAd = filteredAdImages[currentAdIndex] || filteredAdImages[0];
                  if (!activeAd) return null;
                  return (
                  <div className="relative overflow-hidden w-full h-[300px] sm:h-[400px] md:h-[480px] lg:h-[500px] rounded-[2.5rem] border border-white/10 bg-white/5 shadow-2xl select-none">
                    <AnimatePresence initial={false} mode="wait">
                      <motion.div
                        key={currentAdIndex}
                        initial={{ opacity: 0, x: 100 }}
                        animate={{ opacity: 1, x: 0 }}
                        exit={{ opacity: 0, x: -100 }}
                        transition={{ duration: 0.6, ease: "easeInOut" }}
                        className="absolute inset-0 w-full h-full cursor-pointer overflow-hidden"
                        onClick={() => {
                          const associatedRestaurant = activeAd.restaurantId ? restaurants.find(r => r.id === activeAd.restaurantId) : null;
                          if (associatedRestaurant) {
                            setSelectedRestaurant(associatedRestaurant);
                            setView('menu');
                          }
                        }}
                      >
                        {/* Background glassmorphic layer to fill in any empty space around images */}
                        <div className="absolute inset-0 w-full h-full overflow-hidden select-none pointer-events-none z-0">
                          <img
                            src={activeAd.imageUrl}
                            alt=""
                            className="w-full h-full object-cover scale-110 blur-3xl opacity-50"
                            referrerPolicy="no-referrer"
                            style={{ 
                              imageRendering: 'high-quality' as any,
                              WebkitImageRendering: '-webkit-optimize-contrast' as any
                            }}
                          />
                          <div className="absolute inset-0 bg-black/35 backdrop-blur-xl" />
                        </div>

                        {/* Centered Main Image: fully visible, uncropped, high-contrast canvas style */}
                        <div className="absolute inset-0 w-full h-full flex items-center justify-center p-4 sm:p-6 md:p-8 pb-20 sm:pb-24 md:pb-8 z-10">
                          <img
                            src={activeAd.imageUrl}
                            alt={activeAd.restaurantName}
                            className="max-w-full max-h-full object-contain rounded-2xl md:rounded-[1.5rem] shadow-[0_20px_50px_rgba(0,0,0,0.6)] border border-white/10 transition-transform duration-700 hover:scale-[1.01] filter contrast-[1.02] saturate-[1.03] brightness-[1.01]"
                            referrerPolicy="no-referrer"
                            style={{ 
                              imageRendering: 'high-quality' as any,
                              WebkitImageRendering: '-webkit-optimize-contrast' as any,
                              backfaceVisibility: 'hidden',
                              WebkitFontSmoothing: 'subpixel-antialiased'
                            }}
                          />
                        </div>

                        {/* Floating Glassmorphic Info Card */}
                        <div className="absolute bottom-3 left-3 right-3 md:bottom-6 md:left-6 md:right-auto z-20 p-3 sm:p-4 md:p-5 rounded-2xl md:rounded-[1.25rem] bg-black/60 backdrop-blur-xl border border-white/15 flex flex-row items-center justify-between gap-4 md:gap-8 shadow-2xl max-w-full md:max-w-[450px]">
                          <div className="flex flex-col gap-1 min-w-0">
                            {/* Badges */}
                            <div className="flex flex-row items-center gap-1.5 flex-wrap">
                              <span className="px-2 py-0.5 bg-primary text-white font-black text-[8px] sm:text-[9px] uppercase rounded-full tracking-wider shadow-sm shrink-0">
                                Offer
                              </span>
                              
                              {(() => {
                                const associatedRestaurant = activeAd.restaurantId ? restaurants.find(r => r.id === activeAd.restaurantId) : null;
                                if (!associatedRestaurant) return null;
                                const commPercentage = associatedRestaurant.commissionPercentage ?? 13;
                                const isBronze = commPercentage >= 13 && commPercentage < 16;
                                const isSilver = commPercentage >= 16 && commPercentage < 18;
                                const isGold = commPercentage >= 18;
                                if (isBronze) {
                                  return (
                                    <span className="px-2 py-0.5 bg-amber-800 text-amber-100 border border-amber-600 font-black text-[8px] sm:text-[9px] uppercase rounded-full tracking-wider shadow-sm flex items-center gap-0.5 shrink-0">
                                      <Sparkles size={8} className="text-amber-300 shrink-0" />
                                      Bronze
                                    </span>
                                  );
                                }
                                if (isSilver) {
                                  return (
                                    <span className="px-2 py-0.5 bg-slate-200 text-slate-900 border border-slate-300 font-black text-[8px] sm:text-[9px] uppercase rounded-full tracking-wider shadow-sm flex items-center gap-0.5 shrink-0">
                                      <Sparkles size={8} className="text-slate-700 shrink-0" />
                                      Silver
                                    </span>
                                  );
                                }
                                if (isGold) {
                                  return (
                                    <span className="px-2 py-0.5 bg-amber-400 text-amber-950 border border-amber-300 font-black text-[8px] sm:text-[9px] uppercase rounded-full tracking-wider shadow-sm flex items-center gap-0.5 shrink-0 animate-pulse">
                                      <Sparkles size={8} className="text-amber-950 shrink-0" />
                                      Gold
                                    </span>
                                  );
                                }
                                return null;
                              })()}
                            </div>

                            {/* Restaurant Name */}
                            <h3 className="text-sm sm:text-base md:text-lg font-black text-white italic uppercase tracking-tight truncate leading-tight">
                              {activeAd.restaurantName}
                            </h3>
                          </div>

                          {/* View Menu Button */}
                          <button className="px-4 py-2 bg-white text-black hover:bg-primary hover:text-white font-black text-[9px] sm:text-[10px] uppercase tracking-widest rounded-xl transition-all shadow-md shrink-0 cursor-pointer">
                            View Menu
                          </button>
                        </div>
                      </motion.div>
                    </AnimatePresence>

                    {/* Dots indicator */}
                    {filteredAdImages.length > 1 && (
                      <div className="absolute bottom-6 right-8 z-20 flex gap-2">
                        {filteredAdImages.map((_, idx) => (
                          <button
                            key={idx}
                            onClick={(e) => {
                              e.stopPropagation();
                              setCurrentAdIndex(idx);
                            }}
                            className={`h-2 rounded-full transition-all duration-300 cursor-pointer ${
                              idx === currentAdIndex ? 'w-6 bg-primary' : 'w-2 bg-white/40'
                            }`}
                          />
                        ))}
                      </div>
                    )}
                  </div>
                  );
                })()}

                {/* 1. Cuisine Quick Filters Track */}
                <div className="overflow-x-auto pb-2 -mx-4 px-4 scrollbar-none touch-pan-x select-none [-webkit-overflow-scrolling:touch]">
                  <div className="flex flex-row flex-nowrap gap-2 min-w-max pb-1">
                    {cuisinesList.map((cuisine) => {
                      const isActive = selectedCuisine === cuisine.id;
                      return (
                        <button
                          key={cuisine.id}
                          onClick={() => setSelectedCuisine(cuisine.id)}
                          className={cn(
                            "flex items-center gap-2.5 px-4.5 py-2.5 rounded-full font-black text-[10px] uppercase tracking-wider transition-all duration-300 border cursor-pointer",
                            isActive
                              ? "bg-primary border-primary text-white shadow-lg shadow-primary/20 scale-[1.03]"
                              : "bg-white/5 border-white/10 hover:border-white/20 text-white/60 hover:text-white"
                          )}
                        >
                          <span className="text-sm">{cuisine.emoji}</span>
                          <span>{cuisine.name}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* 2. Interactive Search Area & Tab Segment Controller */}
                <div className="flex flex-col md:flex-row gap-4 justify-between items-stretch md:items-center">
                  {/* Search input with custom status */}
                  <div className="relative flex-1">
                    <div className="absolute inset-y-0 left-4 flex items-center pointer-events-none text-white/30">
                      <Search size={16} />
                    </div>
                    <input
                      type="text"
                      placeholder="What are you craving today? Try 'ribs', 'pizza', 'wings'..."
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      className="w-full pl-11 pr-5 py-3.5 bg-white/5 border border-white/10 rounded-2xl text-xs text-white placeholder-white/20 focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary/20 transition-all font-medium"
                    />
                    {showBoth && (
                      <div className="text-[10px] text-primary font-black uppercase tracking-widest flex items-center gap-1.5 mt-2 ml-1 animate-fadeIn">
                        <span className="relative flex h-2 w-2">
                          <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-primary opacity-75"></span>
                          <span className="relative inline-flex rounded-full h-2 w-2 bg-primary"></span>
                        </span>
                        <span>Showing matching kitchens & dishes for "{searchQuery}"</span>
                      </div>
                    )}
                  </div>

                  {/* Core Mode Switch: Dishes vs Restaurants */}
                  <div className="flex bg-white/5 p-1 rounded-2xl border border-white/10 self-start md:self-auto min-w-[280px]">
                    <button
                      onClick={() => setActiveTab('dishes')}
                      className={cn(
                        "flex-1 px-4 py-2.5 rounded-xl font-black text-[9px] uppercase tracking-wider transition-all flex items-center justify-center gap-1.5 cursor-pointer",
                        (activeTab === 'dishes' || showBoth)
                          ? "bg-primary text-white shadow-md shadow-primary/10"
                          : "text-white/50 hover:text-white"
                      )}
                    >
                      <Utensils size={12} />
                      Explore Dishes
                    </button>
                    <button
                      onClick={() => setActiveTab('restaurants')}
                      className={cn(
                        "flex-1 px-4 py-2.5 rounded-xl font-black text-[9px] uppercase tracking-wider transition-all flex items-center justify-center gap-1.5 cursor-pointer",
                        (activeTab === 'restaurants' || showBoth)
                          ? "bg-primary text-white shadow-md shadow-primary/10"
                          : "text-white/50 hover:text-white"
                      )}
                    >
                      <StoreIcon size={12} />
                      Explore Kitchens
                    </button>
                  </div>
                </div>

                {/* 3. Core Grid Content (Optional Sidebar when Cart has items) */}
                <div className={cn(
                  "grid grid-cols-1 gap-12 pb-8",
                  cart.length > 0 ? "lg:grid-cols-4" : "w-full"
                )}>
                  {/* Left Column (Content) */}
                  <div className={cn(
                    "space-y-8",
                    cart.length > 0 ? "lg:col-span-3" : "w-full"
                  )}>
                    {/* A. EXPLORE DISHES TAB */}
                    {(activeTab === 'dishes' || showBoth) && (
                      <div className="space-y-12">
                        {showBoth && (
                          <div className="border-b border-white/10 pb-4 mb-6">
                            <h4 className="text-xs font-black text-primary uppercase tracking-widest flex items-center gap-2">
                              <Utensils size={14} className="animate-pulse" /> Matching Dishes
                            </h4>
                          </div>
                        )}
                        {/* Mains category */}
                        {groupedProducts.mains.length > 0 && (
                          <div className="animate-fadeIn">
                            <div className="flex items-center gap-2 mb-6 border-b border-white/10 pb-2">
                              <span className="text-xl">🍔</span>
                              <h3 className="text-lg font-black text-white uppercase italic tracking-tight">Mains & Grills</h3>
                              <span className="text-[10px] text-white/30 font-bold ml-auto font-mono">{groupedProducts.mains.length} AVAILABLE</span>
                            </div>
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                              {groupedProducts.mains.map((product) => {
                                const rOwner = resolveRestaurantForProduct(product);
                                const isOpen = rOwner ? isRestaurantOpen(rOwner) : false;
                                return (
                                  <motion.div 
                                    key={product.id}
                                    initial={{ opacity: 0, scale: 0.98 }}
                                    animate={{ opacity: 1, scale: 1 }}
                                    className="bg-white/5 border border-white/10 rounded-3xl p-5 hover:bg-white/[0.08] transition-all flex flex-col justify-between"
                                  >
                                    <div className="flex gap-4">
                                      {product.imageUrl && (
                                        <div className="w-16 h-16 rounded-2xl overflow-hidden shrink-0 bg-white/5 relative">
                                          <img 
                                            src={product.imageUrl} 
                                            alt={product.name} 
                                            className="w-full h-full object-cover" 
                                            referrerPolicy="no-referrer" 
                                          />
                                          {getSaleInfo(product).isOnSale && (
                                            <div className="absolute top-0 right-0 bg-amber-500 text-amber-950 font-black text-[8px] uppercase tracking-tighter px-1.5 py-0.5 rounded-bl-lg shadow-md">
                                              SALE
                                            </div>
                                          )}
                                        </div>
                                      )}
                                      <div className="flex-1 min-w-0">
                                        <div className="flex items-start justify-between gap-2 mb-0.5">
                                          <h4 className="text-sm font-bold text-white truncate">{product.name}</h4>
                                          <ProductPriceBadge product={product} />
                                        </div>
                                        <p className="text-[10px] text-white/40 line-clamp-2 leading-relaxed mb-1">
                                          {product.description || 'Gourmet recipe prepared with elite kitchen expertise.'}
                                        </p>
                                        <ProductSaleBanner product={product} />
                                        
                                        {rOwner && (
                                          <button
                                            onClick={() => {
                                              setSelectedRestaurant(rOwner);
                                              setView('menu');
                                            }}
                                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white/5 border border-white/10 hover:bg-white/10 text-[9px] text-white/60 hover:text-white transition-all font-bold uppercase tracking-wider cursor-pointer"
                                          >
                                            <Store size={8} className="text-primary" />
                                            <span>{rOwner.name}</span>
                                            <span className={cn(
                                              "inline-block w-1.5 h-1.5 rounded-full ml-1",
                                              isOpen ? "bg-emerald-500 animate-pulse" : "bg-red-500"
                                            )} />
                                          </button>
                                        )}
                                      </div>
                                    </div>
                                    <button
                                      disabled={!isOpen}
                                      onClick={() => {
                                        if (!rOwner) return;
                                        handleOpenCustomizeModal(product, rOwner);
                                      }}
                                      className="mt-4 w-full py-2 bg-white/10 hover:bg-primary disabled:hover:bg-white/5 disabled:opacity-30 disabled:cursor-not-allowed text-white font-black text-[9px] uppercase tracking-[0.2em] rounded-xl transition-all flex items-center justify-center gap-1.5 cursor-pointer"
                                    >
                                      {!isOpen ? <><Lock size={10} /> Closed</> : <><Plus size={10} /> Add to Order</>}
                                    </button>
                                  </motion.div>
                                );
                              })}
                            </div>
                          </div>
                        )}

                        {/* Sides category */}
                        {groupedProducts.sides.length > 0 && (
                          <div className="animate-fadeIn">
                            <div className="flex items-center gap-2 mb-6 border-b border-white/10 pb-2">
                              <span className="text-xl">🍟</span>
                              <h3 className="text-lg font-black text-white uppercase italic tracking-tight">Appetizers & Sides</h3>
                              <span className="text-[10px] text-white/30 font-bold ml-auto font-mono">{groupedProducts.sides.length} AVAILABLE</span>
                            </div>
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                              {groupedProducts.sides.map((product) => {
                                const rOwner = resolveRestaurantForProduct(product);
                                const isOpen = rOwner ? isRestaurantOpen(rOwner) : false;
                                return (
                                  <motion.div 
                                    key={product.id}
                                    initial={{ opacity: 0, scale: 0.98 }}
                                    animate={{ opacity: 1, scale: 1 }}
                                    className="bg-white/5 border border-white/10 rounded-3xl p-5 hover:bg-white/[0.08] transition-all flex flex-col justify-between"
                                  >
                                    <div className="flex gap-4">
                                      {product.imageUrl && (
                                        <div className="w-16 h-16 rounded-2xl overflow-hidden shrink-0 bg-white/5 relative">
                                          <img 
                                            src={product.imageUrl} 
                                            alt={product.name} 
                                            className="w-full h-full object-cover" 
                                            referrerPolicy="no-referrer" 
                                          />
                                          {getSaleInfo(product).isOnSale && (
                                            <div className="absolute top-0 right-0 bg-amber-500 text-amber-950 font-black text-[8px] uppercase tracking-tighter px-1.5 py-0.5 rounded-bl-lg shadow-md">
                                              SALE
                                            </div>
                                          )}
                                        </div>
                                      )}
                                      <div className="flex-1 min-w-0">
                                        <div className="flex items-start justify-between gap-2 mb-0.5">
                                          <h4 className="text-sm font-bold text-white truncate">{product.name}</h4>
                                          <ProductPriceBadge product={product} />
                                        </div>
                                        <p className="text-[10px] text-white/40 line-clamp-2 leading-relaxed mb-1">
                                          {product.description || 'Delicious options styled perfectly for epic combos.'}
                                        </p>
                                        <ProductSaleBanner product={product} />
                                        
                                        {rOwner && (
                                          <button
                                            onClick={() => {
                                              setSelectedRestaurant(rOwner);
                                              setView('menu');
                                            }}
                                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white/5 border border-white/10 hover:bg-white/10 text-[9px] text-white/60 hover:text-white transition-all font-bold uppercase tracking-wider cursor-pointer"
                                          >
                                            <Store size={8} className="text-primary" />
                                            <span>{rOwner.name}</span>
                                            <span className={cn(
                                              "inline-block w-1.5 h-1.5 rounded-full ml-1",
                                              isOpen ? "bg-emerald-500 animate-pulse" : "bg-red-500"
                                            )} />
                                          </button>
                                        )}
                                      </div>
                                    </div>
                                    <button
                                      disabled={!isOpen}
                                      onClick={() => {
                                        if (!rOwner) return;
                                        handleOpenCustomizeModal(product, rOwner);
                                      }}
                                      className="mt-4 w-full py-2 bg-white/10 hover:bg-primary disabled:hover:bg-white/5 disabled:opacity-30 disabled:cursor-not-allowed text-white font-black text-[9px] uppercase tracking-[0.2em] rounded-xl transition-all flex items-center justify-center gap-1.5 cursor-pointer"
                                    >
                                      {!isOpen ? <><Lock size={10} /> Closed</> : <><Plus size={10} /> Add to Order</>}
                                    </button>
                                  </motion.div>
                                );
                              })}
                            </div>
                          </div>
                        )}

                        {/* Drinks category */}
                        {groupedProducts.drinks.length > 0 && (
                          <div className="animate-fadeIn">
                            <div className="flex items-center gap-2 mb-6 border-b border-white/10 pb-2">
                              <span className="text-xl">🥤</span>
                              <h3 className="text-lg font-black text-white uppercase italic tracking-tight">Cold Beverages</h3>
                              <span className="text-[10px] text-white/30 font-bold ml-auto font-mono">{groupedProducts.drinks.length} AVAILABLE</span>
                            </div>
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                              {groupedProducts.drinks.map((product) => {
                                const rOwner = resolveRestaurantForProduct(product);
                                const isOpen = rOwner ? isRestaurantOpen(rOwner) : false;
                                return (
                                  <motion.div 
                                    key={product.id}
                                    initial={{ opacity: 0, scale: 0.98 }}
                                    animate={{ opacity: 1, scale: 1 }}
                                    className="bg-white/5 border border-white/10 rounded-3xl p-5 hover:bg-white/[0.08] transition-all flex flex-col justify-between"
                                  >
                                    <div className="flex gap-4">
                                      {product.imageUrl && (
                                        <div className="w-16 h-16 rounded-2xl overflow-hidden shrink-0 bg-white/5 relative">
                                          <img 
                                            src={product.imageUrl} 
                                            alt={product.name} 
                                            className="w-full h-full object-cover" 
                                            referrerPolicy="no-referrer" 
                                          />
                                          {getSaleInfo(product).isOnSale && (
                                            <div className="absolute top-0 right-0 bg-amber-500 text-amber-950 font-black text-[8px] uppercase tracking-tighter px-1.5 py-0.5 rounded-bl-lg shadow-md">
                                              SALE
                                            </div>
                                          )}
                                        </div>
                                      )}
                                      <div className="flex-1 min-w-0">
                                        <div className="flex items-start justify-between gap-2 mb-0.5">
                                          <h4 className="text-sm font-bold text-white truncate">{product.name}</h4>
                                          <ProductPriceBadge product={product} />
                                        </div>
                                        <p className="text-[10px] text-white/40 line-clamp-2 leading-relaxed mb-1">
                                          {product.description || 'Chilled beverages to refresh your palette.'}
                                        </p>
                                        <ProductSaleBanner product={product} />
                                        
                                        {rOwner && (
                                          <button
                                            onClick={() => {
                                              setSelectedRestaurant(rOwner);
                                              setView('menu');
                                            }}
                                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white/5 border border-white/10 hover:bg-white/10 text-[9px] text-white/60 hover:text-white transition-all font-bold uppercase tracking-wider cursor-pointer"
                                          >
                                            <Store size={8} className="text-primary" />
                                            <span>{rOwner.name}</span>
                                            <span className={cn(
                                              "inline-block w-1.5 h-1.5 rounded-full ml-1",
                                              isOpen ? "bg-emerald-500 animate-pulse" : "bg-red-500"
                                            )} />
                                          </button>
                                        )}
                                      </div>
                                    </div>
                                    <button
                                      disabled={!isOpen}
                                      onClick={() => {
                                        if (!rOwner) return;
                                        handleOpenCustomizeModal(product, rOwner);
                                      }}
                                      className="mt-4 w-full py-2 bg-white/10 hover:bg-primary disabled:hover:bg-white/5 disabled:opacity-30 disabled:cursor-not-allowed text-white font-black text-[9px] uppercase tracking-[0.2em] rounded-xl transition-all flex items-center justify-center gap-1.5 cursor-pointer"
                                    >
                                      {!isOpen ? <><Lock size={10} /> Closed</> : <><Plus size={10} /> Add to Order</>}
                                    </button>
                                  </motion.div>
                                );
                              })}
                            </div>
                          </div>
                        )}

                        {/* Desserts category */}
                        {groupedProducts.desserts.length > 0 && (
                          <div className="animate-fadeIn">
                            <div className="flex items-center gap-2 mb-6 border-b border-white/10 pb-2">
                              <span className="text-xl">🍰</span>
                              <h3 className="text-lg font-black text-white uppercase italic tracking-tight">Waffles & Desserts</h3>
                              <span className="text-[10px] text-white/30 font-bold ml-auto font-mono">{groupedProducts.desserts.length} AVAILABLE</span>
                            </div>
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                              {groupedProducts.desserts.map((product) => {
                                const rOwner = resolveRestaurantForProduct(product);
                                const isOpen = rOwner ? isRestaurantOpen(rOwner) : false;
                                return (
                                  <motion.div 
                                    key={product.id}
                                    initial={{ opacity: 0, scale: 0.98 }}
                                    animate={{ opacity: 1, scale: 1 }}
                                    className="bg-white/5 border border-white/10 rounded-3xl p-5 hover:bg-white/[0.08] transition-all flex flex-col justify-between"
                                  >
                                    <div className="flex gap-4">
                                      {product.imageUrl && (
                                        <div className="w-16 h-16 rounded-2xl overflow-hidden shrink-0 bg-white/5 relative">
                                          <img 
                                            src={product.imageUrl} 
                                            alt={product.name} 
                                            className="w-full h-full object-cover" 
                                            referrerPolicy="no-referrer" 
                                          />
                                          {getSaleInfo(product).isOnSale && (
                                            <div className="absolute top-0 right-0 bg-amber-500 text-amber-950 font-black text-[8px] uppercase tracking-tighter px-1.5 py-0.5 rounded-bl-lg shadow-md">
                                              SALE
                                            </div>
                                          )}
                                        </div>
                                      )}
                                      <div className="flex-1 min-w-0">
                                        <div className="flex items-start justify-between gap-2 mb-0.5">
                                          <h4 className="text-sm font-bold text-white truncate">{product.name}</h4>
                                          <ProductPriceBadge product={product} />
                                        </div>
                                        <p className="text-[10px] text-white/40 line-clamp-2 leading-relaxed mb-1">
                                          {product.description || 'Premium sweets for the ultimate finish.'}
                                        </p>
                                        <ProductSaleBanner product={product} />
                                        
                                        {rOwner && (
                                          <button
                                            onClick={() => {
                                              setSelectedRestaurant(rOwner);
                                              setView('menu');
                                            }}
                                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white/5 border border-white/10 hover:bg-white/10 text-[9px] text-white/60 hover:text-white transition-all font-bold uppercase tracking-wider cursor-pointer"
                                          >
                                            <Store size={8} className="text-primary" />
                                            <span>{rOwner.name}</span>
                                            <span className={cn(
                                              "inline-block w-1.5 h-1.5 rounded-full ml-1",
                                              isOpen ? "bg-emerald-500 animate-pulse" : "bg-red-500"
                                            )} />
                                          </button>
                                        )}
                                      </div>
                                    </div>
                                    <button
                                      disabled={!isOpen}
                                      onClick={() => {
                                        if (!rOwner) return;
                                        handleOpenCustomizeModal(product, rOwner);
                                      }}
                                      className="mt-4 w-full py-2 bg-white/10 hover:bg-primary disabled:hover:bg-white/5 disabled:opacity-30 disabled:cursor-not-allowed text-white font-black text-[9px] uppercase tracking-[0.2em] rounded-xl transition-all flex items-center justify-center gap-1.5 cursor-pointer"
                                    >
                                      {!isOpen ? <><Lock size={10} /> Closed</> : <><Plus size={10} /> Add to Order</>}
                                    </button>
                                  </motion.div>
                                );
                              })}
                            </div>
                          </div>
                        )}

                        {/* Overall Empty State */}
                        {groupedProducts.mains.length === 0 && groupedProducts.sides.length === 0 && groupedProducts.drinks.length === 0 && groupedProducts.desserts.length === 0 && (
                          <div className="text-center py-16 bg-white/5 border border-white/10 rounded-[2.5rem] p-8">
                            <span className="text-4xl block mb-4">🍽️</span>
                            <h3 className="text-lg font-black text-white uppercase tracking-tight mb-2">No cravings matched</h3>
                            <p className="text-white/45 text-xs max-w-sm mx-auto leading-relaxed">
                              We couldn't locate any dishes matching "{searchQuery}" under the selected cuisine. Please try clearing your filter.
                            </p>
                            <button
                              onClick={() => { setSearchQuery(''); setSelectedCuisine('all'); }}
                              className="mt-6 px-6 py-2.5 bg-primary rounded-xl text-white font-black text-[10px] uppercase tracking-widest hover:opacity-90 transition-all shadow-md shadow-primary/20 cursor-pointer"
                            >
                              Reset filters
                            </button>
                          </div>
                        )}
                      </div>
                    )}

                    {/* B. EXPLORE KITCHENS TAB */}
                    {(activeTab === 'restaurants' || showBoth) && (
                      <div className="animate-fadeIn space-y-8">
                        {showBoth && (
                          <div className="border-b border-white/10 pb-4 mb-6">
                            <h4 className="text-xs font-black text-primary uppercase tracking-widest flex items-center gap-2">
                              <StoreIcon size={14} className="animate-pulse" /> Matching Kitchens
                            </h4>
                          </div>
                        )}
                        {filteredRestaurants.length > 0 ? (
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
                            {filteredRestaurants.map((restaurant) => {
                              const isOpen = isRestaurantOpen(restaurant);
                              const commPercentage = restaurant.commissionPercentage ?? 13;
                              const dist = (profile?.location?.lat && profile?.location?.lng && restaurant.lat && restaurant.lng)
                                ? getDistance(profile.location.lat, profile.location.lng, restaurant.lat, restaurant.lng)
                                : null;

                              const meetsDistance = dist === null || dist <= 3;
                              const isBronze = commPercentage >= 13 && commPercentage < 16 && meetsDistance;
                              const isSilver = commPercentage >= 16 && commPercentage < 18 && meetsDistance;
                              const isGold = commPercentage >= 18 && meetsDistance;

                              return (
                                <motion.div
                                  key={restaurant.id}
                                  initial={{ opacity: 0, scale: 0.95 }}
                                  animate={{ opacity: 1, scale: 1 }}
                                  whileHover={isOpen ? { scale: 1.01 } : {}}
                                  className={cn(
                                    "group bg-white/5 border border-white/10 rounded-[2rem] overflow-hidden transition-all flex flex-col min-h-[420px]",
                                    isOpen ? "hover:bg-white/[0.08] cursor-pointer" : "opacity-80"
                                  )}
                                  onClick={() => {
                                    if (!isOpen) return;
                                    setSelectedRestaurant(restaurant);
                                    setView('menu');
                                  }}
                                >
                                  <div className={cn(
                                    "relative h-48",
                                    !isOpen && "grayscale brightness-50"
                                  )}>
                                    {isOpen && isBronze && (
                                      <div className="absolute top-4 left-4 z-10 px-3 py-1 bg-amber-800 text-amber-100 border border-amber-600 font-black text-[9px] uppercase rounded-full tracking-wider shadow-lg flex items-center gap-1">
                                        <Sparkles size={10} className="text-amber-300 shrink-0" />
                                        Bronze Credits Tag
                                      </div>
                                    )}
                                    {isOpen && isSilver && (
                                      <div className="absolute top-4 left-4 z-10 px-3 py-1 bg-slate-200 text-slate-900 border border-slate-300 font-black text-[9px] uppercase rounded-full tracking-wider shadow-lg flex items-center gap-1">
                                        <Sparkles size={10} className="text-slate-700 shrink-0" />
                                        Silver Credits Tag
                                      </div>
                                    )}
                                    {isOpen && isGold && (
                                      <div className="absolute top-4 left-4 z-10 px-3 py-1 bg-amber-400 text-amber-950 border border-amber-300 font-black text-[9px] uppercase rounded-full tracking-wider shadow-lg flex items-center gap-1 animate-pulse">
                                        <Sparkles size={10} className="text-amber-950 shrink-0" />
                                        Gold Credits Tag
                                      </div>
                                    )}
                                    {restaurant.imageUrl ? (
                                      <img 
                                        src={restaurant.imageUrl} 
                                        alt={restaurant.name} 
                                        className={cn(
                                          "w-full h-full object-cover transition-transform duration-700",
                                          isOpen && "group-hover:scale-110"
                                        )} 
                                        referrerPolicy="no-referrer" 
                                      />
                                    ) : (
                                      <div className="w-full h-full bg-white/5 flex items-center justify-center text-white/10">
                                        <Utensils size={48} />
                                      </div>
                                    )}
                                    {!isOpen && (
                                      <div className="absolute inset-0 flex flex-col items-center justify-center bg-black/30 backdrop-blur-[1px]">
                                        <div className="p-2.5 bg-red-500 rounded-full text-white mb-2 shadow-lg">
                                          <Lock size={16} />
                                        </div>
                                        <span className="text-red-500 font-black uppercase tracking-widest text-[9px] drop-shadow-md">Closed Today</span>
                                      </div>
                                    )}
                                    <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-transparent to-transparent opacity-60 group-hover:opacity-40 transition-opacity" />
                                    {isOpen && commPercentage === 18 && (
                                      <motion.div
                                        initial={{ scale: 0.7, y: 12, opacity: 0 }}
                                        animate={{ scale: [0.7, 1.2, 1], y: [12, -6, 0], opacity: 1 }}
                                        transition={{ duration: 0.5, times: [0, 0.6, 1], ease: "easeOut" }}
                                        className="absolute bottom-2.5 left-2 right-2 z-10 text-center font-black text-[10px] uppercase tracking-wider text-slate-950 [text-shadow:_0_0_6px_#fff,_0_0_12px_#fff,_0_0_18px_#fff,_0_0_24px_#fff] pointer-events-none"
                                      >
                                        R15.00 delivery discount on R190+ orders
                                      </motion.div>
                                    )}
                                    {isOpen && commPercentage === 16 && (
                                      <motion.div
                                        initial={{ scale: 0.7, y: 12, opacity: 0 }}
                                        animate={{ scale: [0.7, 1.2, 1], y: [12, -6, 0], opacity: 1 }}
                                        transition={{ duration: 0.5, times: [0, 0.6, 1], ease: "easeOut" }}
                                        className="absolute bottom-2.5 left-2 right-2 z-10 text-center font-black text-[10px] uppercase tracking-wider text-slate-950 [text-shadow:_0_0_6px_#fff,_0_0_12px_#fff,_0_0_18px_#fff,_0_0_24px_#fff] pointer-events-none"
                                      >
                                        R15.00 delivery discount on R240+ orders
                                      </motion.div>
                                    )}
                                    {isOpen && commPercentage === 13 && (
                                      <motion.div
                                        initial={{ scale: 0.7, y: 12, opacity: 0 }}
                                        animate={{ scale: [0.7, 1.2, 1], y: [12, -6, 0], opacity: 1 }}
                                        transition={{ duration: 0.5, times: [0, 0.6, 1], ease: "easeOut" }}
                                        className="absolute bottom-2.5 left-2 right-2 z-10 text-center font-black text-[10px] uppercase tracking-wider text-slate-950 [text-shadow:_0_0_6px_#fff,_0_0_12px_#fff,_0_0_18px_#fff,_0_0_24px_#fff] pointer-events-none"
                                      >
                                        R15.00 delivery discount on R300+ orders
                                      </motion.div>
                                    )}
                                  </div>
                                  <div className="p-6 flex-1 flex flex-col justify-between">
                                    <div>
                                      <div className="flex justify-between items-start mb-3">
                                        <h3 className={cn(
                                          "text-xl font-black text-white italic uppercase tracking-tight leading-tight",
                                          !isOpen && "text-white/40"
                                        )}>{restaurant.name}</h3>
                                        <span className={cn(
                                          "px-2.5 py-0.5 text-[8px] font-black uppercase tracking-widest rounded-full",
                                          isOpen ? "bg-primary text-white" : "bg-white/10 text-white/30"
                                        )}>
                                          {restaurant.deliveryTime || '30 MIN'}
                                        </span>
                                      </div>
                                      {/* Distance and Rating badges */}
                                      <div className="flex items-center gap-2 my-2.5 flex-wrap">
                                        <div className="inline-flex items-center gap-1 px-2.5 py-1 bg-amber-400/10 border border-amber-400/20 rounded-xl text-amber-400 text-[10px] font-extrabold">
                                          <Star size={11} className="fill-amber-400 text-amber-400 shrink-0" />
                                          <span>{restaurant.rating ? restaurant.rating.toFixed(1) : '4.5'}</span>
                                          {restaurant.ratingCount && restaurant.ratingCount > 0 ? (
                                            <span className="text-amber-400/60 font-semibold text-[9px]">({restaurant.ratingCount})</span>
                                          ) : null}
                                        </div>

                                        <div className="inline-flex items-center gap-1 px-2.5 py-1 bg-white/5 border border-white/10 rounded-xl text-white/80 text-[10px] font-extrabold">
                                          <MapPin size={11} className="text-primary shrink-0" />
                                          <span>{dist !== null ? `${dist.toFixed(1)} km away` : 'Distance N/A'}</span>
                                        </div>
                                      </div>

                                      <p className="text-white/40 text-[10px] font-medium leading-relaxed line-clamp-2">
                                        {restaurant.description || 'Exclusive gourmet experience delivered with absolute precision.'}
                                      </p>

                                      {/* Benefits Dropdown */}
                                      {isOpen && (isBronze || isSilver || isGold || commPercentage === 13 || commPercentage === 16 || commPercentage === 18) && (
                                        <details className="mt-3 group cursor-pointer" onClick={(e) => e.stopPropagation()}>
                                          <summary className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-amber-400 hover:bg-amber-300 text-black font-black text-[10px] uppercase tracking-wider rounded-xl transition-all shadow-md list-none select-none">
                                            <Gift size={12} className="text-black shrink-0" />
                                            <span>Benefits!</span>
                                            <ChevronDown size={12} className="text-black shrink-0 transition-transform group-open:rotate-180" />
                                          </summary>
                                          <div className="mt-2 p-3 bg-white text-black rounded-xl text-[10px] font-bold leading-relaxed space-y-2 shadow-xl border border-slate-200">
                                            {isBronze && (
                                              <div className="flex items-start gap-1.5 text-black">
                                                <span className="w-1.5 h-1.5 rounded-full bg-amber-800 mt-1 shrink-0" />
                                                <span>order from R200+ worth of food and use your credits to get a free delivery with R15 discount on the delivery</span>
                                              </div>
                                            )}
                                            {isSilver && (
                                              <div className="flex items-start gap-1.5 text-black">
                                                <span className="w-1.5 h-1.5 rounded-full bg-slate-900 mt-1 shrink-0" />
                                                <span>order from R150+ worth of food and use your credits to get a free delivery with R15 discount on the delivery</span>
                                              </div>
                                            )}
                                            {isGold && (
                                              <div className="flex items-start gap-1.5 text-black">
                                                <span className="w-1.5 h-1.5 rounded-full bg-amber-600 mt-1 shrink-0" />
                                                <span>order from R110+ worth of food and use your credits to get a free delivery with R15 discount on the delivery</span>
                                              </div>
                                            )}
                                            {commPercentage === 13 && (
                                              <div className="flex items-start gap-1.5 text-black">
                                                <span className="w-1.5 h-1.5 rounded-full bg-emerald-600 mt-1 shrink-0" />
                                                <span>R5.00 delivery discount if batched with another order (R200+ subtotal)</span>
                                              </div>
                                            )}
                                            {commPercentage === 16 && (
                                              <div className="flex items-start gap-1.5 text-black">
                                                <span className="w-1.5 h-1.5 rounded-full bg-emerald-600 mt-1 shrink-0" />
                                                <span>R5.00 delivery discount if batched with another order (R140+ subtotal)</span>
                                              </div>
                                            )}
                                            {commPercentage === 18 && (
                                              <div className="flex items-start gap-1.5 text-black">
                                                <span className="w-1.5 h-1.5 rounded-full bg-emerald-600 mt-1 shrink-0" />
                                                <span>spend R100+ and get a R5.00 delivery discount if you order gets batched with another order for delivery</span>
                                              </div>
                                            )}
                                          </div>
                                        </details>
                                      )}
                                    </div>
                                    <div className="flex items-center justify-between pt-3">
                                      <span className={cn(
                                        "text-[9px] font-black uppercase tracking-widest",
                                        isOpen ? "text-primary" : "text-white/20"
                                      )}>{restaurant.category || "CATERING"}</span>
                                      <div className={cn(
                                        "p-2 rounded-xl transition-all bg-white/5 text-white/40",
                                        isOpen ? "group-hover:bg-primary group-hover:text-white" : "text-white/5"
                                      )}>
                                        <ArrowRight size={16} />
                                      </div>
                                    </div>
                                  </div>
                                </motion.div>
                              );
                            })}
                          </div>
                        ) : (
                          <div className="text-center py-16 bg-white/5 border border-white/10 rounded-[2.5rem] p-8">
                            <span className="text-4xl block mb-4">🏪</span>
                            <h3 className="text-lg font-black text-white uppercase tracking-tight mb-2">No kitchens found</h3>
                            <p className="text-white/45 text-xs max-w-sm mx-auto leading-relaxed">
                              We couldn't locate any restaurants matching your filters. Please try resetting variables.
                            </p>
                            <button
                              onClick={() => { setSearchQuery(''); setSelectedCuisine('all'); }}
                              className="mt-6 px-6 py-2.5 bg-primary rounded-xl text-white font-black text-[10px] uppercase tracking-widest hover:opacity-90 transition-all cursor-pointer"
                            >
                              Reset filters
                            </button>
                          </div>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Right Column sticky Sidebar (Rendered if Cart has items) */}
                  {cart.length > 0 && (
                    <div className="lg:col-span-1">
                      <div className="sticky bottom-8 bg-white/5 border border-white/10 rounded-[2.5rem] p-6 animate-fadeIn">
                        <div className="flex items-center gap-2 mb-6">
                          <div className="w-8 h-8 bg-primary/10 rounded-xl flex items-center justify-center text-primary">
                            <ShoppingBag size={16} />
                          </div>
                          <h3 className="text-lg font-black text-white italic uppercase tracking-tight leading-tight">Your Cart</h3>
                        </div>

                        <div className="space-y-4">
                          <div className="max-h-[250px] overflow-y-auto space-y-3 pr-1 custom-scrollbar">
                            {cart.map((item) => (
                              <div key={item.productId} className="flex justify-between items-center bg-white/5 p-3 rounded-2xl">
                                <div className="flex-1 min-w-0 pr-2">
                                  <span className="block text-white font-bold text-[11px] truncate">{item.name}</span>
                                  {item.selectedAddOns && item.selectedAddOns.length > 0 && (
                                    <div className="text-[9px] text-primary/80 font-medium">
                                      Add-ons: {item.selectedAddOns.join(', ')}
                                    </div>
                                  )}
                                  {item.selectedExtras && item.selectedExtras.length > 0 && (
                                    <div className="text-[9px] text-emerald-400/80 font-medium">
                                      Extras: {item.selectedExtras.map(e => e.name).join(', ')}
                                    </div>
                                  )}
                                  <div className="flex items-center gap-2.5 mt-1">
                                    <button onClick={() => updateQuantity(item.productId, item.quantity - 1)} className="text-white/40 hover:text-white cursor-pointer"><Minus size={10} /></button>
                                    <span className="text-white/80 font-mono text-[10px] font-bold">{item.quantity}</span>
                                    <button onClick={() => updateQuantity(item.productId, item.quantity + 1)} className="text-white/40 hover:text-white cursor-pointer"><Plus size={10} /></button>
                                  </div>
                                </div>
                                <div className="text-right shrink-0">
                                  <div className="text-white font-bold text-[11px]">{formatCurrency(item.price * item.quantity)}</div>
                                  <button onClick={() => removeFromCart(item.productId)} className="text-red-400 hover:text-red-300 text-[9px] font-bold uppercase tracking-wider mt-1 block ml-auto cursor-pointer">Remove</button>
                                </div>
                              </div>
                            ))}
                          </div>

                          <div className="pt-4 border-t border-white/10">
                            <div className="flex justify-between items-center mb-4">
                              <span className="text-white/40 font-bold uppercase tracking-widest text-[9px]">Total Amount</span>
                              <span className="text-white font-black text-base">{formatCurrency(cartTotal)}</span>
                            </div>
                            <button
                              onClick={() => {
                                if (cartTotal >= 25) setView('cart');
                              }}
                              disabled={cartTotal < 25}
                              className={cn(
                                "w-full py-3 text-white rounded-[1.2rem] font-bold text-[10px] uppercase tracking-[0.2em] transition-all flex items-center justify-center gap-1.5 shadow-lg",
                                cartTotal < 25 ? "bg-stone-700 opacity-70 cursor-not-allowed shadow-none" : "bg-primary hover:opacity-90 shadow-primary/25 cursor-pointer"
                              )}
                            >
                              {cartTotal < 25 ? `add R${(25 - cartTotal).toFixed(2)} to the cart` : <>Review & Pay <ArrowRight size={14} /></>}
                            </button>
                          </div>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            )}

            {view === 'menu' && selectedRestaurant && (
              <div className="grid grid-cols-1 lg:grid-cols-4 gap-12 pb-8">
                <div className="lg:col-span-3 space-y-8">
                  {renderBatchCountdownBanner()}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                    {filteredProducts.map((product) => (
                      <div 
                        key={product.id}
                        className="bg-white/5 border border-white/10 rounded-3xl p-6 hover:bg-white/[0.08] transition-all flex flex-col justify-between"
                      >
                        <div className="flex gap-4">
                          {product.imageUrl && (
                            <div className="w-20 h-20 rounded-2xl overflow-hidden shrink-0 bg-white/5 relative">
                              <img 
                                src={product.imageUrl} 
                                alt={product.name} 
                                className="w-full h-full object-cover" 
                                referrerPolicy="no-referrer" 
                              />
                              {getSaleInfo(product).isOnSale && (
                                <div className="absolute top-0 right-0 bg-amber-500 text-amber-950 font-black text-[9px] uppercase tracking-tighter px-2 py-0.5 rounded-bl-lg shadow-md">
                                  SALE
                                </div>
                              )}
                            </div>
                          )}
                          <div className="flex-1 min-w-0">
                            <div className="flex items-start justify-between gap-2 mb-1">
                              <h4 className="text-lg font-bold text-white leading-tight">{product.name}</h4>
                              <ProductPriceBadge product={product} size="lg" />
                            </div>
                            <p className="text-[11px] text-white/40 line-clamp-2 leading-relaxed mb-2">{product.description}</p>
                            <ProductSaleBanner product={product} />
                          </div>
                        </div>
                        <button
                          disabled={!isRestaurantOpen(selectedRestaurant)}
                          onClick={() => handleOpenCustomizeModal(product, selectedRestaurant)}
                          className="mt-6 w-full py-3 bg-white/10 hover:bg-primary disabled:hover:bg-white/5 disabled:opacity-30 disabled:cursor-not-allowed text-white font-black text-[10px] uppercase tracking-[0.2em] rounded-2xl transition-all flex items-center justify-center gap-2 cursor-pointer"
                        >
                          {!isRestaurantOpen(selectedRestaurant) ? (
                            <>
                              <Lock size={14} />
                              Restaurant Closed
                            </>
                          ) : (
                            <>
                              <Plus size={14} />
                              Add to Selection
                            </>
                          )}
                        </button>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="lg:col-span-1">
                  <div className="sticky bottom-8 bg-white/5 border border-white/10 rounded-[2.5rem] p-8">
                    <div className="flex items-center gap-3 mb-8">
                      <div className="w-10 h-10 bg-primary/10 rounded-2xl flex items-center justify-center text-primary">
                        <ShoppingBag size={20} />
                      </div>
                      <h3 className="text-xl font-black text-white italic uppercase tracking-tight leading-tight">Your Cart</h3>
                    </div>

                    {cart.length === 0 ? (
                      <div className="text-center py-12">
                        <p className="text-white/20 font-black text-[10px] uppercase tracking-widest">Nothing selected yet</p>
                      </div>
                    ) : (
                      <div className="space-y-6">
                        <div className="max-h-[300px] overflow-y-auto space-y-4 pr-2 custom-scrollbar">
                          {cart.map((item) => (
                            <div key={item.cartItemId || item.productId} className="flex justify-between items-center bg-white/5 p-4 rounded-2xl">
                              <div className="flex-1">
                                <span className="block text-white font-bold text-xs mb-1">{item.name}</span>
                                {item.selectedAddOns && item.selectedAddOns.length > 0 && (
                                  <div className="text-[10px] text-primary/80 font-medium mb-0.5">
                                    Add-ons: {item.selectedAddOns.join(', ')}
                                  </div>
                                )}
                                {item.selectedExtras && item.selectedExtras.length > 0 && (
                                  <div className="text-[10px] text-emerald-400/80 font-medium mb-1">
                                    Extras: {item.selectedExtras.map(e => e.quantity && e.quantity > 1 ? `${e.quantity}x ${e.name}` : e.name).join(', ')}
                                  </div>
                                )}
                                <div className="flex items-center gap-3 mt-1">
                                  <button onClick={() => updateQuantity(item.cartItemId || item.productId, item.quantity - 1)} className="text-white/40 hover:text-white"><Minus size={12} /></button>
                                  <span className="text-white/80 font-mono text-xs font-bold">{item.quantity}</span>
                                  <button onClick={() => updateQuantity(item.cartItemId || item.productId, item.quantity + 1)} className="text-white/40 hover:text-white"><Plus size={12} /></button>
                                </div>
                              </div>
                              <div className="text-right ml-4">
                                <div className="text-white font-bold text-xs mb-1">{formatCurrency(item.price * item.quantity)}</div>
                                <button onClick={() => removeFromCart(item.cartItemId || item.productId)} className="text-red-400 hover:text-red-300"><Trash2 size={12} /></button>
                              </div>
                            </div>
                          ))}
                        </div>

                        <div className="pt-6 border-t border-white/10">
                          <div className="flex justify-between items-center mb-4">
                            <span className="text-white/40 font-bold uppercase tracking-widest text-[10px]">Total Amount</span>
                            <span className="text-white font-black text-xl">{formatCurrency(cartTotal)}</span>
                          </div>
                          <button
                            onClick={() => {
                              if (cartTotal >= 25) setView('cart');
                            }}
                            disabled={cartTotal < 25}
                            className={cn(
                              "w-full py-4 text-white rounded-[1.5rem] font-black text-[11px] uppercase tracking-[0.2em] transition-all flex items-center justify-center gap-2 shadow-xl",
                              cartTotal < 25 ? "bg-stone-700 opacity-70 cursor-not-allowed shadow-none" : "bg-primary hover:opacity-90 shadow-primary/20 cursor-pointer"
                            )}
                          >
                            {cartTotal < 25 ? `add R${(25 - cartTotal).toFixed(2)} to the cart` : <>Review & Pay <ArrowRight size={16} /></>}
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}

            {/* Interactive Expandable Bottom Cart Sheet (Mobile) */}
            {(view === 'menu' || view === 'restaurants') && cart.length > 0 && (
              <div className="fixed bottom-0 left-0 right-0 lg:hidden z-50">
                <AnimatePresence mode="wait">
                  {!isMobileCartExpanded ? (
                    /* Collapsed Compact Floating Bar */
                    <motion.div
                      key="collapsed-cart"
                      initial={{ y: 100, opacity: 0 }}
                      animate={{ y: 0, opacity: 1 }}
                      exit={{ y: 100, opacity: 0 }}
                      transition={{ type: "spring", stiffness: 300, damping: 30 }}
                      onClick={() => setIsMobileCartExpanded(true)}
                      className="mx-4 mb-6 p-4 bg-black/80 border border-white/10 backdrop-blur-xl rounded-[2rem] shadow-[0_10px_30px_rgba(0,0,0,0.5)] flex items-center justify-between gap-4 cursor-pointer select-none"
                    >
                      <div className="flex items-center gap-3">
                        <div className="relative w-10 h-10 bg-primary rounded-2xl flex items-center justify-center text-white shrink-0 shadow-md shadow-primary/20">
                          <ShoppingBag size={18} />
                          <span className="absolute -top-1.5 -right-1.5 bg-white text-primary text-[9px] font-black rounded-full w-5 h-5 flex items-center justify-center shadow-md">
                            {cart.reduce((sum, item) => sum + item.quantity, 0)}
                          </span>
                        </div>
                        <div className="min-w-0">
                          <span className="block text-white font-black text-xs uppercase tracking-wider italic leading-none">Your Selection</span>
                          <span className="text-white/40 text-[9px] font-bold uppercase tracking-widest mt-0.5 block">{formatCurrency(cartTotal)}</span>
                        </div>
                      </div>

                      <div className="flex flex-col items-center justify-center text-white/30 hover:text-white/60 transition-all">
                        <ChevronUp size={16} className="animate-bounce" />
                        <span className="text-[7px] font-black uppercase tracking-widest leading-none mt-0.5">View Items</span>
                      </div>

                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          if (cartTotal >= 25) setView('cart');
                        }}
                        disabled={cartTotal < 25}
                        className={cn(
                          "px-5 py-3 text-white rounded-xl font-black text-[9px] uppercase tracking-widest flex items-center gap-1 transition-all shadow-lg",
                          cartTotal < 25 ? "bg-stone-700 opacity-70 cursor-not-allowed shadow-none" : "bg-primary hover:bg-primary/90 shadow-primary/25 cursor-pointer"
                        )}
                      >
                        <span>{cartTotal < 25 ? `add R${(25 - cartTotal).toFixed(2)}` : 'Pay'}</span>
                        {cartTotal >= 25 && <ArrowRight size={12} />}
                      </button>
                    </motion.div>
                  ) : (
                    /* Fully Expanded Bottom Sheet */
                    <>
                      {/* Dark overlay backdrop to blur/dim background when expanded */}
                      <motion.div
                        key="backdrop"
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 0.5 }}
                        exit={{ opacity: 0 }}
                        onClick={() => setIsMobileCartExpanded(false)}
                        className="fixed inset-0 bg-black z-40"
                      />
                      
                      <motion.div
                        key="expanded-cart"
                        initial={{ y: "100%" }}
                        animate={{ y: 0 }}
                        exit={{ y: "100%" }}
                        transition={{ type: "spring", damping: 25, stiffness: 220 }}
                        className="fixed bottom-0 left-0 right-0 bg-[#0c0c0c]/95 border-t border-white/10 backdrop-blur-2xl rounded-t-[2.5rem] shadow-[0_-15px_40px_rgba(0,0,0,0.8)] z-50 p-6 pb-8 flex flex-col max-h-[85vh]"
                      >
                        {/* Drag Handle representation */}
                        <div className="w-12 h-1 bg-white/15 rounded-full mx-auto mb-5 shrink-0" onClick={() => setIsMobileCartExpanded(false)} />

                        {/* Sheet Header */}
                        <div className="flex items-center justify-between mb-5 shrink-0">
                          <div className="flex items-center gap-2.5">
                            <div className="w-8 h-8 bg-primary/10 rounded-xl flex items-center justify-center text-primary">
                              <ShoppingBag size={16} />
                            </div>
                            <h3 className="text-lg font-black text-white italic uppercase tracking-tight leading-none">Your Selection</h3>
                          </div>
                          <button
                            onClick={() => setIsMobileCartExpanded(false)}
                            className="p-2 bg-white/5 hover:bg-white/10 rounded-full text-white/50 hover:text-white transition-all cursor-pointer"
                          >
                            <ChevronDown size={18} />
                          </button>
                        </div>

                        {/* Cart List */}
                        <div className="flex-1 overflow-y-auto space-y-3 mb-6 pr-1 custom-scrollbar">
                          {cart.map((item) => (
                            <div key={item.productId} className="flex justify-between items-center bg-white/[0.03] p-3 rounded-2xl border border-white/5">
                              <div className="flex items-center gap-3 flex-1 min-w-0">
                                {item.imageUrl && (
                                  <img src={item.imageUrl} alt="" className="w-11 h-11 rounded-xl object-cover shrink-0 border border-white/5" referrerPolicy="no-referrer" />
                                )}
                                <div className="min-w-0 flex-1">
                                  <span className="block text-white font-bold text-xs truncate">{item.name}</span>
                                  {item.selectedAddOns && item.selectedAddOns.length > 0 && (
                                    <div className="text-[10px] text-primary/80 font-medium">
                                      Add-ons: {item.selectedAddOns.join(', ')}
                                    </div>
                                  )}
                                  {item.selectedExtras && item.selectedExtras.length > 0 && (
                                    <div className="text-[10px] text-emerald-400/80 font-medium">
                                      Extras: {item.selectedExtras.map(e => e.name).join(', ')}
                                    </div>
                                  )}
                                  <div className="flex items-center gap-2 mt-1">
                                    <button
                                      onClick={() => updateQuantity(item.productId, item.quantity - 1)}
                                      className="w-6 h-6 rounded-lg bg-white/5 hover:bg-white/10 text-white/60 hover:text-white flex items-center justify-center transition-all cursor-pointer border border-white/5"
                                    >
                                      <Minus size={10} />
                                    </button>
                                    <span className="text-white/80 font-mono text-[10px] font-bold min-w-[14px] text-center">{item.quantity}</span>
                                    <button
                                      onClick={() => updateQuantity(item.productId, item.quantity + 1)}
                                      className="w-6 h-6 rounded-lg bg-white/5 hover:bg-white/10 text-white/60 hover:text-white flex items-center justify-center transition-all cursor-pointer border border-white/5"
                                    >
                                      <Plus size={10} />
                                    </button>
                                  </div>
                                </div>
                              </div>
                              <div className="text-right pl-3 shrink-0 flex items-center gap-3">
                                <div>
                                  <div className="text-white font-black text-xs">{formatCurrency(item.price * item.quantity)}</div>
                                </div>
                                <button
                                  onClick={() => removeFromCart(item.productId)}
                                  className="p-1.5 bg-red-500/10 hover:bg-red-500/20 text-red-400 hover:text-red-300 rounded-lg transition-all cursor-pointer"
                                >
                                  <Trash2 size={12} />
                                </button>
                              </div>
                            </div>
                          ))}
                        </div>

                        {/* Footer Totals & Action */}
                        <div className="pt-4 border-t border-white/10 space-y-4 shrink-0">
                          <div className="flex justify-between items-center">
                            <span className="text-white/40 font-bold uppercase tracking-widest text-[9px]">Total Amount</span>
                            <span className="text-white font-black text-xl">{formatCurrency(cartTotal)}</span>
                          </div>

                          <button
                            onClick={() => {
                              if (cartTotal >= 25) {
                                setIsMobileCartExpanded(false);
                                setView('cart');
                              }
                            }}
                            disabled={cartTotal < 25}
                            className={cn(
                              "w-full py-4 text-white rounded-[1.5rem] font-black text-[11px] uppercase tracking-[0.2em] transition-all flex items-center justify-center gap-2 shadow-xl",
                              cartTotal < 25 ? "bg-stone-700 opacity-70 cursor-not-allowed shadow-none" : "bg-primary hover:opacity-90 shadow-primary/20 cursor-pointer"
                            )}
                          >
                            <span>{cartTotal < 25 ? `add R${(25 - cartTotal).toFixed(2)} to the cart` : 'Review & Pay'}</span>
                            {cartTotal >= 25 && <ArrowRight size={14} />}
                          </button>
                        </div>
                      </motion.div>
                    </>
                  )}
                </AnimatePresence>
              </div>
            )}

            {view === 'cart' && (
               <div className="grid grid-cols-1 lg:grid-cols-5 gap-12">
                <div className="lg:col-span-3 space-y-10">
                  {renderBatchCountdownBanner()}
                  <section>
                    <h2 className="text-white/30 font-black uppercase tracking-[0.3em] text-[10px] mb-6">1. Review Your Order</h2>
                    <div className="bg-white/5 border border-white/10 rounded-[2.5rem] overflow-hidden">
                      {cart.map((item, idx) => (
                        <div key={item.productId} className={`p-8 flex items-center justify-between ${idx !== cart.length - 1 ? 'border-b border-white/10' : ''}`}>
                          <div className="flex items-center gap-6">
                            {item.imageUrl && (
                              <div className="w-16 h-16 rounded-2xl overflow-hidden hidden sm:block">
                                <img src={item.imageUrl} alt={item.name} className="w-full h-full object-cover" referrerPolicy="no-referrer" />
                              </div>
                            )}
                            <div>
                              <h4 className="text-white font-bold text-lg mb-1">{item.name}</h4>
                              {item.selectedAddOns && item.selectedAddOns.length > 0 && (
                                <p className="text-xs text-primary font-medium mb-0.5">
                                  Add-ons: {item.selectedAddOns.join(', ')}
                                </p>
                              )}
                              {item.selectedExtras && item.selectedExtras.length > 0 && (
                                <p className="text-xs text-emerald-400 font-medium mb-1">
                                  Extras: {item.selectedExtras.map(e => e.quantity && e.quantity > 1 ? `${e.quantity}x ${e.name} (+${formatCurrency(e.price * e.quantity)})` : `${e.name} (+${formatCurrency(e.price)})`).join(', ')}
                                </p>
                              )}
                              <p className="text-primary font-black text-xs uppercase tracking-widest">{formatCurrency(item.price)} each</p>
                            </div>
                          </div>
                          <div className="flex items-center gap-8">
                            <div className="flex items-center bg-white/5 rounded-2xl p-2 px-4 gap-4">
                              <button onClick={() => updateQuantity(item.productId, item.quantity - 1)} className="text-white/40 hover:text-white"><Minus size={16} /></button>
                              <span className="text-white font-mono font-bold text-lg">{item.quantity}</span>
                              <button onClick={() => updateQuantity(item.productId, item.quantity + 1)} className="text-white/40 hover:text-white"><Plus size={16} /></button>
                            </div>
                            <div className="text-right min-w-[100px]">
                              <div className="text-white font-black text-xl">{formatCurrency(item.price * item.quantity)}</div>
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  </section>

                  <section className="bg-white/5 border border-white/10 rounded-[2.5rem] p-8 space-y-4">
                    <div className="flex items-center gap-3">
                      <div className="w-10 h-10 rounded-2xl bg-amber-500/10 text-amber-400 border border-amber-500/20 flex items-center justify-center shrink-0">
                        <AlertCircle size={20} />
                      </div>
                      <div>
                        <h3 className="text-sm font-black text-white uppercase tracking-wider">Allergies & Special Requests for Kitchen</h3>
                        <p className="text-xs text-white/50">Let the restaurant know if you or anyone in your group has food allergies or specific preparation requests.</p>
                      </div>
                    </div>
                    <textarea
                      value={specialInstructions}
                      onChange={(e) => setSpecialInstructions(e.target.value)}
                      placeholder="e.g. Severe peanut/nut allergy, please exclude garlic, extra crispy, sauce on the side..."
                      rows={3}
                      className="w-full bg-black/40 border border-white/10 rounded-2xl p-4 text-xs text-white placeholder-white/30 focus:outline-none focus:border-amber-400/50 resize-none transition-all"
                    />
                  </section>

                  <section>
                    <h2 className="text-white/30 font-black uppercase tracking-[0.3em] text-[10px] mb-6">2. Secure Payment Gateway</h2>
                    <div className="grid grid-cols-1 gap-6">
                      <div
                        className="group p-8 rounded-[2rem] border-2 border-primary bg-primary/5 transition-all flex flex-col gap-4 text-left"
                      >
                        <div className="w-12 h-12 rounded-2xl flex items-center justify-center bg-primary text-white shadow-xl shadow-primary/30">
                          <CreditCard size={24} />
                        </div>
                        <div>
                          <div className="text-white font-black uppercase tracking-tighter text-xl italic leading-none mb-1">Paystack Secure</div>
                          <div className="text-white/30 font-bold uppercase tracking-widest text-[9px]">Bank, Card & Instant EFT</div>
                        </div>
                      </div>
                    </div>
                  </section>
                </div>

                <div className="lg:col-span-2">
                  <div className="sticky bottom-8 bg-white/[0.03] border border-white/10 backdrop-blur-xl rounded-[3rem] p-10">
                    <h3 className="text-2xl font-black text-white italic uppercase tracking-tight leading-tight mb-8">Final Summary</h3>

                    {cartTotal < 25 && (
                      <div className="mb-6 p-4 bg-amber-500/15 border border-amber-500/30 rounded-2xl flex items-center gap-3 text-amber-300 text-left">
                        <AlertCircle size={20} className="shrink-0 text-amber-400" />
                        <div className="text-xs font-bold leading-relaxed">
                          Minimum order is R25.00. Please add <strong className="text-white font-black underline">R{(25 - cartTotal).toFixed(2)}</strong> to the cart to checkout.
                        </div>
                      </div>
                    )}

                    <CheckoutCraveCredits 
                      user={user} 
                      profile={profile} 
                      creditsApplied={creditsApplied} 
                      setCreditsApplied={setCreditsApplied} 
                      cartTotal={cartTotal}
                      selectedRestaurant={selectedRestaurant}
                      osmDistance={osmDistance}
                    />

                    <div className="space-y-4 mb-10 pb-10 border-b border-white/10">
                      <div className="flex justify-between text-sm">
                        <span className="text-white/40 font-bold uppercase tracking-widest text-[10px]">Subtotal</span>
                        <span className="text-white font-bold">{formatCurrency(cartTotal)}</span>
                      </div>
                      <div className="flex justify-between text-sm items-start">
                        <div className="flex flex-col text-left">
                          <span className="text-white/40 font-bold uppercase tracking-widest text-[10px]">Logistics Fee</span>
                          {osmDistance !== null && (
                            <span className="text-emerald-400 font-mono text-[9px] mt-0.5 uppercase tracking-wider">
                              OSM Route ({osmDistance.toFixed(2)} km)
                            </span>
                          )}
                          {isCalculatingFee && !creditsApplied && (
                            <span className="text-white/40 font-mono text-[9px] mt-0.5 animate-pulse">
                              Optimizing Route...
                            </span>
                          )}
                          <div className="flex flex-col gap-0.5 mt-1 font-mono text-[8px] uppercase tracking-wider">
                            {creditsApplied && (
                              <span className="text-emerald-400 font-bold">
                                - R15.00 Crave Credits discount applied
                              </span>
                            )}
                            {(commissionRate === 13 || commissionRate === 16 || commissionRate === 18) && !creditsApplied && (
                              <>
                                {isBatchDiscountEligible && (
                                  <span className="text-emerald-400 font-bold">
                                    - R5.00 Batch discount applied
                                  </span>
                                )}
                                {commissionRate === 13 && cartTotal >= 300 && (
                                  <span className="text-emerald-400 font-bold">
                                    - R15.00 Large order discount applied
                                  </span>
                                )}
                                {commissionRate === 16 && cartTotal >= 240 && (
                                  <span className="text-emerald-400 font-bold">
                                    - R15.00 Large order discount applied
                                  </span>
                                )}
                                {commissionRate === 18 && cartTotal >= 190 && (
                                  <span className="text-emerald-400 font-bold">
                                    - R15.00 Large order discount applied
                                  </span>
                                )}
                              </>
                            )}
                          </div>
                        </div>
                        <span className={cn("font-bold", creditsApplied ? "text-emerald-400" : "text-primary")}>
                          {formatCurrency(deliveryFee)}
                        </span>
                      </div>
                      <div className="flex justify-between text-sm">
                        <span className="text-white/40 font-bold uppercase tracking-widest text-[10px]">Service Fee</span>
                        <span className="text-white font-bold">{formatCurrency(serviceFee)}</span>
                      </div>
                      {smallOrderFee > 0 && (
                        <div className="flex justify-between text-sm">
                          <span className="text-amber-400 font-bold uppercase tracking-widest text-[10px]">Small Order Fee</span>
                          <span className="text-amber-400 font-bold">{formatCurrency(smallOrderFee)}</span>
                        </div>
                      )}
                      {isBatchActive && baseSmallOrderFee > 0 && (
                        <div className="flex justify-between text-sm items-center text-emerald-400">
                          <span className="font-bold uppercase tracking-widest text-[10px]">Small Order Fee</span>
                          <div className="flex items-center gap-1.5 font-bold">
                            <span className="line-through text-white/30 text-[11px]">R5.00</span>
                            <span className="text-[10px] uppercase tracking-wider bg-emerald-500/15 border border-emerald-500/35 px-2 py-0.5 rounded-lg text-emerald-400">Waived (Batch)</span>
                          </div>
                        </div>
                      )}
                      <div className="pt-6 flex justify-between items-end">
                        <div className="flex flex-col">
                          <span className="text-white font-black uppercase tracking-tighter text-3xl italic leading-none">Total</span>
                          <span className="text-white/20 text-[9px] font-bold uppercase tracking-[0.2em] mt-1">VAT Included where applicable</span>
                        </div>
                        <span className="text-primary font-black text-4xl font-mono tracking-tighter">{formatCurrency(totalPrice)}</span>
                      </div>
                    </div>

                    <div className="space-y-6">
                      {paymentMethod === 'online' && paystackPublicKey ? (
                        <PaystackGateway 
                          email={profile?.email || user?.email || ''}
                          amount={totalPrice}
                          deliveryFee={deliveryFee}
                          serviceFee={serviceFee}
                          smallOrderFee={smallOrderFee}
                          cartTotal={cartTotal}
                          subaccountCode={restaurants.find(r => r.id === cart[0]?.restaurantId)?.paystackSubaccountCode}
                          publicKey={paystackPublicKey}
                          onSuccess={(response: any) => handlePaymentSuccess(response.reference)}
                          onClose={() => setLoading(false)}
                          loading={loading}
                        />
                      ) : (
                        <button
                          onClick={handleOrder}
                          disabled={loading || cart.length === 0 || cartTotal < 25}
                          className={cn(
                            "w-full py-5 text-white rounded-[2rem] font-black text-lg uppercase tracking-[0.15em] transition-all shadow-2xl flex items-center justify-center gap-3",
                            cartTotal < 25
                              ? "bg-stone-700 opacity-70 cursor-not-allowed shadow-none"
                              : "bg-primary hover:opacity-90 shadow-primary/40 cursor-pointer"
                          )}
                        >
                          {loading ? <Loader2 className="animate-spin" /> : <Lock size={20} />}
                          {loading
                            ? 'Processing...'
                            : cartTotal < 25
                            ? `add R${(25 - cartTotal).toFixed(2)} to the cart`
                            : !user
                            ? 'Sign In'
                            : paymentMethod === 'online'
                            ? 'Setup Required'
                            : 'Authorize Order'}
                        </button>
                      )}
                      
                      <div className="p-6 bg-white/5 rounded-2xl flex items-center justify-center gap-3">
                        <ShieldCheck className="text-emerald-500" size={18} />
                        <span className="text-[9px] font-black text-white/40 uppercase tracking-widest">GSR Encryption Active</span>
                      </div>
                    </div>
                  </div>
                </div>
               </div>
            )}
          </div>
        )}
      </div>

      {/* Product Customization Modal */}
      {customizingProduct && (() => {
        const prod = customizingProduct.product;
        const rest = customizingProduct.restaurant;

        const isGroupApplicable = (g: MenuAddOnGroup | MenuExtraGroup) => {
          const matchesRestaurant = 
            g.restaurantId === rest.id || 
            (rest.franchiseId && g.restaurantId === rest.franchiseId) || 
            (prod.restaurantId && g.restaurantId === prod.restaurantId);
          if (!matchesRestaurant) return false;

          const targetProductIds = (g.appliesToProductIds && g.appliesToProductIds.length > 0)
            ? g.appliesToProductIds
            : (g as any).productIds;

          if (!targetProductIds || targetProductIds.length === 0) return true;
          return targetProductIds.includes(prod.id);
        };

        // Filter applicable add-on groups
        const productAddOnGroups = addOnGroups.filter(isGroupApplicable);

        // Filter applicable extra groups
        const productExtraGroups = extraGroups.filter(isGroupApplicable);

        // Category emoji mapping helper
        const getExtraCategoryEmoji = (title: string) => {
          const t = title.toLowerCase();
          if (t.includes('soda') || t.includes('drink') || t.includes('beverage') || t.includes('milkshake') || t.includes('juice') || t.includes('shake')) return '🥤';
          if (t.includes('alcohol') || t.includes('beer') || t.includes('wine') || t.includes('cider') || t.includes('spirit') || t.includes('liquor')) return '🍺';
          if (t.includes('ice') || t.includes('cream') || t.includes('dessert') || t.includes('sweet') || t.includes('cake') || t.includes('waffle')) return '🍦';
          if (t.includes('salad') || t.includes('green') || t.includes('veg') || t.includes('healthy')) return '🥗';
          if (t.includes('side') || t.includes('fry') || t.includes('fries') || t.includes('chip') || t.includes('snack')) return '🍟';
          if (t.includes('sauce') || t.includes('dip') || t.includes('condiment') || t.includes('extra') || t.includes('topping')) return '🫙';
          if (t.includes('burger') || t.includes('slider')) return '🍔';
          if (t.includes('pizza') || t.includes('slice')) return '🍕';
          if (t.includes('chicken') || t.includes('wing') || t.includes('nugget')) return '🍗';
          return '✨';
        };

        // Validate forced add-on selection across all items in customizingQuantity
        const isAddOnsValid = (() => {
          if (productAddOnGroups.length === 0) return true;
          for (let i = 0; i < customizingQuantity; i++) {
            const itemMap = itemAddOnsMap[i] || {};
            for (const group of productAddOnGroups) {
              const choices = itemMap[group.id] || [];
              if (choices.length === 0) return false;
            }
          }
          return true;
        })();

        // Calculate total extras price and item total
        const saleInfo = getSaleInfo(prod);
        const effectiveBasePrice = saleInfo.isOnSale ? saleInfo.effectivePrice : prod.price;

        const extrasList = (Object.values(selectedExtrasMap) as { name: string; price: number; quantity: number }[])
          .filter(item => item && item.quantity > 0);
        const extrasTotal = extrasList.reduce((sum, item) => sum + (item.price * item.quantity), 0);
        const mainItemTotal = effectiveBasePrice * customizingQuantity;
        const totalPrice = mainItemTotal + extrasTotal;
        const unitPrice = effectiveBasePrice + (extrasTotal / customizingQuantity);

        const handleConfirmAdd = () => {
          if (!isAddOnsValid) return;

          // Check if all items have identical add-ons
          const firstItemOptions = JSON.stringify(itemAddOnsMap[0] || {});
          let allIdentical = true;
          for (let i = 1; i < customizingQuantity; i++) {
            if (JSON.stringify(itemAddOnsMap[i] || {}) !== firstItemOptions) {
              allIdentical = false;
              break;
            }
          }

          const addOnsList: string[] = [];
          const cleanAddOnArr = (arr: string[]) => arr.filter(o => o !== "None of the above");

          if (customizingQuantity === 1) {
            const singleMap = itemAddOnsMap[0] || {};
            (Object.values(singleMap) as string[][]).forEach((arr: string[]) => {
              addOnsList.push(...cleanAddOnArr(arr));
            });
          } else if (allIdentical) {
            const singleMap = itemAddOnsMap[0] || {};
            (Object.values(singleMap) as string[][]).forEach((arr: string[]) => {
              addOnsList.push(...cleanAddOnArr(arr));
            });
          } else {
            for (let i = 0; i < customizingQuantity; i++) {
              const itemMap = itemAddOnsMap[i] || {};
              const rawChoices = (Object.values(itemMap) as string[][]).reduce((acc: string[], curr: string[]) => acc.concat(curr), []);
              const itemChoices = cleanAddOnArr(rawChoices);
              if (itemChoices.length > 0) {
                addOnsList.push(`Item ${i + 1}: ${itemChoices.join(', ')}`);
              } else {
                addOnsList.push(`Item ${i + 1}: Standard`);
              }
            }
          }

          const cartItemId = `${prod.id}_${Date.now()}_${Math.random().toString(36).substring(2, 5)}`;

          addToCart({
            cartItemId,
            productId: prod.id,
            name: prod.name,
            price: unitPrice,
            basePrice: effectiveBasePrice,
            quantity: customizingQuantity,
            restaurantId: rest.id,
            restaurantName: rest.name,
            imageUrl: prod.imageUrl,
            selectedAddOns: addOnsList,
            selectedExtras: extrasList
          });

          setCustomizingProduct(null);
        };

        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-md animate-fadeIn">
            <div className="bg-stone-900 border border-white/10 w-full max-w-lg rounded-3xl overflow-hidden shadow-2xl flex flex-col max-h-[90vh] relative">
              {/* Header */}
              <div id="modal-top-header" className="relative p-6 border-b border-white/10 bg-white/5 flex items-start justify-between gap-4">
                <div className="flex gap-4 items-center">
                  {prod.imageUrl && (
                    <div className="w-16 h-16 rounded-2xl overflow-hidden shrink-0 bg-white/5 relative">
                      <img src={prod.imageUrl} alt={prod.name} className="w-full h-full object-cover" referrerPolicy="no-referrer" />
                      {saleInfo.isOnSale && (
                        <div className="absolute top-0 right-0 bg-amber-500 text-amber-950 font-black text-[8px] uppercase tracking-tighter px-1.5 py-0.5 rounded-bl-lg shadow-md">
                          SALE
                        </div>
                      )}
                    </div>
                  )}
                  <div>
                    <span className="text-[10px] font-black uppercase tracking-widest text-primary block">{rest.name}</span>
                    <h3 className="text-lg font-black text-white leading-tight">{prod.name}</h3>
                    {saleInfo.isOnSale ? (
                      <div className="mt-1 space-y-0.5">
                        <div className="flex items-center gap-2">
                          <span className="line-through text-white/40 text-xs font-mono">{formatCurrency(saleInfo.originalPrice)}</span>
                          <span className="text-amber-400 font-black text-sm font-mono">{formatCurrency(saleInfo.effectivePrice)}</span>
                          <span className="text-[9px] font-black text-emerald-400 bg-emerald-500/10 border border-emerald-500/20 px-1.5 py-0.5 rounded">
                            Save {formatCurrency(saleInfo.savings)}
                          </span>
                        </div>
                        <span className="text-[10px] text-amber-300/80 font-bold block">
                          ⏰ {saleInfo.timeRemainingText}
                        </span>
                      </div>
                    ) : (
                      <p className="text-xs text-white/50 font-bold mt-0.5">{formatCurrency(prod.price)} base price</p>
                    )}
                  </div>
                </div>
                <button
                  onClick={() => setCustomizingProduct(null)}
                  className="p-2 rounded-xl bg-white/5 hover:bg-white/10 text-white/60 hover:text-white transition-all cursor-pointer shrink-0"
                >
                  <X size={18} />
                </button>
              </div>

              {/* Scrollable Options */}
              <div ref={modalScrollRef} className="p-6 overflow-y-auto space-y-6 custom-scrollbar flex-1 relative">
                {/* Main Item Quantity Selector */}
                <div className="bg-white/5 border border-white/10 p-4 rounded-2xl flex items-center justify-between gap-4">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-[10px] font-black uppercase tracking-widest text-primary">Dish Quantity</span>
                      <span className="text-[10px] text-white/40">({prod.name})</span>
                    </div>
                    <p className="text-xs text-white/60 font-bold mt-0.5">
                      {formatCurrency(effectiveBasePrice)} x {customizingQuantity} = <span className="text-primary font-mono">{formatCurrency(mainItemTotal)}</span>
                    </p>
                  </div>
                  <div className="flex items-center gap-3 bg-stone-950 border border-white/10 px-3 py-1.5 rounded-xl">
                    <button
                      type="button"
                      onClick={() => changeCustomizingQuantity(-1)}
                      className="text-white/60 hover:text-white cursor-pointer disabled:opacity-30"
                      disabled={customizingQuantity <= 1}
                    >
                      <Minus size={14} />
                    </button>
                    <span className="text-white font-mono font-bold text-sm min-w-[20px] text-center">{customizingQuantity}</span>
                    <button
                      type="button"
                      onClick={() => changeCustomizingQuantity(1)}
                      className="text-white/60 hover:text-white cursor-pointer"
                    >
                      <Plus size={14} />
                    </button>
                  </div>
                </div>

                {/* Multi-Item Selector when quantity > 1 */}
                {productAddOnGroups.length > 0 && customizingQuantity > 1 && (
                  <div className="flex items-center justify-between gap-2 overflow-x-auto pb-1 custom-scrollbar bg-white/5 p-2 rounded-xl border border-white/10">
                    <div className="flex items-center gap-1.5 shrink-0">
                      <span className="text-[10px] font-black uppercase text-primary">Item:</span>
                    </div>
                    <div className="flex items-center gap-1.5 overflow-x-auto custom-scrollbar">
                      {Array.from({ length: customizingQuantity }).map((_, idx) => {
                        const isActive = activeItemIndex === idx;
                        const countAddOns = (Object.values(itemAddOnsMap[idx] || {}) as string[][]).reduce((acc: number, arr: string[]) => acc + arr.length, 0);
                        return (
                          <button
                            key={idx}
                            type="button"
                            onClick={() => setActiveItemIndex(idx)}
                            className={cn(
                              "px-2.5 py-1 rounded-lg text-[11px] font-bold transition-all cursor-pointer whitespace-nowrap flex items-center gap-1.5 border",
                              isActive
                                ? "bg-primary text-black font-black border-primary"
                                : "bg-white/5 hover:bg-white/10 text-white/70 border-white/10"
                            )}
                          >
                            <span>Item {idx + 1}</span>
                            {countAddOns > 0 && (
                              <span className={cn(
                                "px-1.5 py-0.2 rounded-full text-[9px] font-mono font-bold",
                                isActive ? "bg-black/20 text-black" : "bg-primary/20 text-primary"
                              )}>
                                {countAddOns}
                              </span>
                            )}
                          </button>
                        );
                      })}
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        const item1Map = itemAddOnsMap[0] || {};
                        const newMap: { [idx: number]: { [gId: string]: string[] } } = {};
                        for (let i = 0; i < customizingQuantity; i++) {
                          newMap[i] = JSON.parse(JSON.stringify(item1Map));
                        }
                        setItemAddOnsMap(newMap);
                      }}
                      className="text-[10px] font-extrabold text-primary hover:underline cursor-pointer bg-primary/10 px-2 py-1 rounded border border-primary/20 shrink-0 ml-auto"
                    >
                      Copy 1 to All
                    </button>
                  </div>
                )}

                {/* Add-On Groups for active item index */}
                {productAddOnGroups.map(group => {
                  const currentItemMap = itemAddOnsMap[activeItemIndex] || {};
                  const selectedOptions = currentItemMap[group.id] || [];
                  const allowNone = group.includeNoneOption !== false;
                  const optionsWithNone = allowNone ? [...group.options, "None of the above"] : group.options;

                  return (
                    <div key={group.id} className="space-y-3">
                      <div className="flex items-center justify-between border-b border-white/10 pb-2">
                        <div className="flex items-center gap-2">
                          <h4 className="text-xs font-black text-white uppercase tracking-wider">{group.title}</h4>
                          {customizingQuantity > 1 && (
                            <span className="text-[10px] text-primary/80 font-mono font-bold bg-primary/10 px-1.5 py-0.5 rounded">
                              Item {activeItemIndex + 1}
                            </span>
                          )}
                        </div>
                        <span className="text-[10px] text-primary font-bold">
                          {group.required ? 'Required' : 'Optional'} ({group.maxChoices === 1 ? 'Choose 1' : `Up to ${group.maxChoices}`})
                        </span>
                      </div>

                      {/* Multi-choice info banner */}
                      {group.maxChoices > 1 && (
                        <div className="text-[11px] text-primary bg-primary/10 border border-primary/20 px-3 py-1.5 rounded-xl font-bold flex items-center gap-1.5">
                          <Info size={13} className="text-primary shrink-0" />
                          <span>You are allowed to choose up to <strong className="underline decoration-primary">{group.maxChoices} options</strong> for this group!</span>
                        </div>
                      )}

                      {/* Indicator arrow pointing to add-ons if none chosen yet */}
                      {selectedOptions.length === 0 && (
                        <div className="bg-amber-500/15 border border-amber-500/40 p-2.5 rounded-xl flex items-center gap-2 text-amber-300 text-xs font-bold animate-pulse">
                          <ArrowDown size={16} className="text-amber-400 shrink-0 animate-bounce" />
                          <span>Choose an option {allowNone ? 'or "🚫 None of the above" ' : ''}below to unlock Add to Order</span>
                        </div>
                      )}

                      <div className="grid grid-cols-1 gap-2">
                        {optionsWithNone.map(option => {
                          const isNone = option === "None of the above";
                          const isSelected = selectedOptions.includes(option);
                          return (
                            <button
                              key={option}
                              type="button"
                              onClick={() => toggleItemAddOnOption(activeItemIndex, group.id, option, group.maxChoices)}
                              className={cn(
                                "w-full p-3 rounded-xl border text-left flex items-center justify-between transition-all cursor-pointer text-xs font-medium",
                                isSelected 
                                  ? (isNone ? "bg-amber-500/20 border-amber-500 text-amber-200 font-bold" : "bg-primary/20 border-primary text-white font-bold")
                                  : "bg-white/5 border-white/10 text-white/70 hover:bg-white/10 hover:text-white"
                              )}
                            >
                              <span className={cn(isNone && "font-bold text-amber-300 flex items-center gap-1.5")}>
                                {isNone ? "🚫 None of the above" : option}
                              </span>
                              <div className={cn(
                                "w-4 h-4 rounded-full border flex items-center justify-center transition-all",
                                isSelected ? (isNone ? "border-amber-500 bg-amber-500 text-black" : "border-primary bg-primary text-black") : "border-white/30"
                              )}>
                                {isSelected && <Check size={10} strokeWidth={3} />}
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}

                {/* Extra Groups (Individual Quantities) */}
                {productExtraGroups.length > 0 && (
                  <div id="extras-section-root" className="space-y-4 pt-4 border-t border-white/10">
                    {/* Extra Groups List */}
                    {productExtraGroups.map(group => (
                      <div key={group.id} id={`extra-group-${group.id}`} className="space-y-3 pt-2">
                        <div className="flex items-center justify-between border-b border-white/10 pb-2">
                          <h4 className="text-xs font-black text-white uppercase tracking-wider">{group.title}</h4>
                          <span className="text-[10px] text-primary font-bold">Extras & Additions</span>
                        </div>
                        <div className="grid grid-cols-1 gap-2">
                          {group.items.map(extra => {
                            const current = selectedExtrasMap[extra.id];
                            const qty = current ? current.quantity : 0;
                            return (
                              <div
                                key={extra.id}
                                className={cn(
                                  "w-full p-3.5 rounded-xl border flex items-center justify-between transition-all text-xs font-medium",
                                  qty > 0 
                                    ? "bg-primary/15 border-primary text-white" 
                                    : "bg-white/5 border-white/10 text-white/70 hover:bg-white/[0.07]"
                                )}
                              >
                                <div>
                                  <span className="text-white font-bold block">{extra.name}</span>
                                  <span className="text-[10px] text-primary font-mono font-bold">{formatCurrency(extra.price)} each</span>
                                </div>

                                <div className="flex items-center gap-3">
                                  {qty > 0 && (
                                    <span className="text-xs font-mono font-black text-emerald-400 mr-1">
                                      {formatCurrency(extra.price * qty)}
                                    </span>
                                  )}
                                  {qty === 0 ? (
                                    <button
                                      type="button"
                                      onClick={() => updateExtraQuantity(extra.id, extra.name, extra.price, 1)}
                                      className="px-3 py-1.5 bg-primary/20 hover:bg-primary/30 border border-primary/40 rounded-xl text-primary font-extrabold text-xs flex items-center gap-1 transition-all cursor-pointer"
                                    >
                                      <Plus size={13} />
                                      <span>Add</span>
                                    </button>
                                  ) : (
                                    <div className="flex items-center gap-2 bg-stone-950 border border-primary/40 px-2.5 py-1 rounded-xl shadow-inner">
                                      <button
                                        type="button"
                                        onClick={() => updateExtraQuantity(extra.id, extra.name, extra.price, qty - 1)}
                                        className="text-white/70 hover:text-white cursor-pointer p-0.5"
                                      >
                                        <Minus size={13} />
                                      </button>
                                      <span className="text-white font-mono font-black text-xs min-w-[18px] text-center">{qty}</span>
                                      <button
                                        type="button"
                                        onClick={() => updateExtraQuantity(extra.id, extra.name, extra.price, qty + 1)}
                                        className="text-white/70 hover:text-white cursor-pointer p-0.5"
                                      >
                                        <Plus size={13} />
                                      </button>
                                    </div>
                                  )}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {productAddOnGroups.length === 0 && productExtraGroups.length === 0 && (
                  <p className="text-xs text-white/40 italic text-center py-2">
                    No custom add-ons or extras configured for this dish. Ready to add to order!
                  </p>
                )}
              </div>

              {/* Popup Prompt Overlay for Add-on Selected */}
              {addOnPromptState && addOnPromptState.isOpen && (
                <div className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-black/80 backdrop-blur-md animate-fadeIn">
                  <div className="bg-stone-900 border border-primary/40 p-6 rounded-3xl max-w-md w-full shadow-2xl space-y-5 text-center relative overflow-hidden">
                    <div className="absolute top-0 left-0 right-0 h-1.5 bg-gradient-to-r from-primary/30 via-primary to-primary/30" />
                    
                    <div className="w-12 h-12 rounded-2xl bg-primary/20 border border-primary/30 flex items-center justify-center mx-auto text-primary shadow-inner">
                      <Sparkles size={24} />
                    </div>

                    <div className="space-y-1.5">
                      <span className="text-[10px] font-black uppercase tracking-widest text-primary block">
                        Item {addOnPromptState.itemIndex + 1} Customized
                      </span>
                      <h4 className="text-lg font-black text-white leading-snug">Add-on Selection Saved!</h4>
                      <p className="text-xs text-white/70 leading-relaxed max-w-xs mx-auto">
                        Would you like to add another item to your dish quantity, or jump to extras?
                      </p>
                    </div>

                    {/* Category Headings in Popup Alert for Quick Jumping */}
                    {productExtraGroups.length > 0 && (
                      <div className="bg-stone-950/90 border border-white/10 p-3.5 rounded-2xl space-y-2 text-left">
                        <span className="text-[10px] font-black uppercase tracking-wider text-primary block">
                          Jump directly to Extra Category:
                        </span>
                        <div className="flex flex-wrap gap-1.5">
                          {productExtraGroups.map(group => (
                            <button
                              key={group.id}
                              type="button"
                              onClick={() => {
                                setAddOnPromptState(null);
                                const el = document.getElementById(`extra-group-${group.id}`);
                                smoothScrollToElement(modalScrollRef.current, el, 950);
                              }}
                              className="px-3 py-1.5 bg-white/5 hover:bg-primary/20 border border-white/10 hover:border-primary/50 text-white hover:text-primary rounded-xl text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5"
                            >
                              <span>{group.title}</span>
                              <span className="text-[9px] text-primary/80 font-mono font-bold bg-primary/10 px-1.5 py-0.5 rounded">
                                {group.items.length}
                              </span>
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                    <div className="grid grid-cols-1 gap-2.5 pt-1">
                      <button
                        type="button"
                        onClick={() => {
                          const nextIdx = customizingQuantity;
                          changeCustomizingQuantity(1);
                          setActiveItemIndex(nextIdx);
                          setAddOnPromptState(null);
                          setTimeout(() => {
                            const topEl = document.getElementById('modal-top-header');
                            smoothScrollToElement(modalScrollRef.current, topEl, 850);
                          }, 100);
                        }}
                        className="w-full py-3.5 px-4 bg-primary hover:opacity-90 text-black font-black text-xs uppercase tracking-wider rounded-xl transition-all shadow-lg shadow-primary/20 flex items-center justify-center gap-2 cursor-pointer"
                      >
                        <Plus size={16} />
                        <span>Add Another Item (Item {customizingQuantity + 1})</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setAddOnPromptState(null);
                          const extrasEl = document.getElementById('extras-section-root');
                          smoothScrollToElement(modalScrollRef.current, extrasEl, 950);
                        }}
                        className="w-full py-3 px-4 bg-white/10 hover:bg-white/20 text-white font-bold text-xs uppercase tracking-wider rounded-xl transition-all border border-white/10 flex items-center justify-center gap-2 cursor-pointer"
                      >
                        <span>Continue to Extras</span>
                        <ArrowRight size={14} />
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {/* Footer / Actions */}
              <div className="p-6 border-t border-white/10 bg-stone-900/90 space-y-4">
                {/* Quick Jump Buttons for Available Extras right on top of Dish Subtotal */}
                {productExtraGroups.length > 0 && (
                  <div className="pb-2.5 border-b border-white/10 flex items-center gap-2 overflow-x-auto custom-scrollbar text-[10px]">
                    <span className="font-black uppercase tracking-wider text-primary flex items-center gap-1 shrink-0">
                      <Sparkles size={11} /> Extras:
                    </span>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {productExtraGroups.map(group => {
                        const emoji = getExtraCategoryEmoji(group.title);
                        return (
                          <button
                            key={group.id}
                            type="button"
                            onClick={() => {
                              const el = document.getElementById(`extra-group-${group.id}`);
                              smoothScrollToElement(modalScrollRef.current, el, 900);
                            }}
                            className="px-2 py-1 bg-white/5 hover:bg-primary/20 border border-white/10 hover:border-primary/50 text-white hover:text-primary rounded-lg text-[10px] font-bold transition-all cursor-pointer whitespace-nowrap flex items-center gap-1 shrink-0"
                          >
                            <span>{group.title}</span>
                            <span>{emoji}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                <div className="flex flex-col gap-1.5 text-xs text-white/60">
                  <div className="flex justify-between items-center">
                    <span>Dish Subtotal ({customizingQuantity}x {prod.name})</span>
                    <span className="font-mono text-white font-bold">{formatCurrency(mainItemTotal)}</span>
                  </div>
                  {extrasTotal > 0 && (
                    <div className="flex justify-between items-center text-emerald-400">
                      <span>Extras & Additions Subtotal</span>
                      <span className="font-mono font-bold">{formatCurrency(extrasTotal)}</span>
                    </div>
                  )}
                </div>

                <div className="pt-3 border-t border-white/10 flex items-center justify-between">
                  <div>
                    <span className="text-[10px] font-black uppercase text-white/40 tracking-wider block">Total Package</span>
                    <span className="text-xl font-black text-white">{formatCurrency(totalPrice)}</span>
                  </div>
                  <button
                    type="button"
                    onClick={handleConfirmAdd}
                    disabled={!isAddOnsValid}
                    className={cn(
                      "py-3 px-6 rounded-2xl font-black text-xs uppercase tracking-[0.15em] transition-all flex items-center gap-2 shadow-lg",
                      !isAddOnsValid
                        ? "bg-stone-800 text-amber-300/80 border border-amber-500/30 cursor-not-allowed shadow-none"
                        : "bg-primary hover:opacity-90 text-white shadow-primary/20 cursor-pointer"
                    )}
                  >
                    {!isAddOnsValid ? (
                      <>
                        <ArrowUp size={15} className="animate-bounce text-amber-400" />
                        <span>Select Add-on First</span>
                      </>
                    ) : (
                      <>
                        <Plus size={16} />
                        <span>Add to Order</span>
                      </>
                    )}
                  </button>
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Post-Order Allergy & Special Request Modal */}
      {postOrderModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-md">
          <div className="bg-[#121212] border border-amber-500/30 rounded-[2.5rem] max-w-lg w-full p-6 sm:p-8 space-y-6 shadow-2xl relative overflow-hidden animate-in fade-in zoom-in duration-200">
            {/* Top decorative glow */}
            <div className="absolute -top-24 -left-24 w-48 h-48 bg-amber-500/20 rounded-full blur-3xl pointer-events-none" />
            <div className="absolute -bottom-24 -right-24 w-48 h-48 bg-primary/20 rounded-full blur-3xl pointer-events-none" />

            <div className="flex items-start justify-between relative z-10">
              <div className="flex items-center gap-3">
                <div className="w-12 h-12 rounded-2xl bg-amber-500/15 border border-amber-500/30 text-amber-400 flex items-center justify-center shrink-0 shadow-lg shadow-amber-500/10">
                  <AlertCircle size={24} />
                </div>
                <div>
                  <span className="text-[10px] font-black uppercase tracking-widest text-amber-400">Order #{postOrderModal.id.slice(-6).toUpperCase()} Placed</span>
                  <h3 className="text-xl font-black text-white italic uppercase tracking-tight">
                    Allergies & Special Requests
                  </h3>
                </div>
              </div>
            </div>

            <div className="space-y-3 relative z-10">
              <p className="text-xs text-white/70 leading-relaxed font-medium">
                Do you have any food allergies or specific kitchen instructions for <strong className="text-white">{postOrderModal.restaurantName}</strong>?
              </p>
              
              <div className="space-y-1.5">
                <label className="text-[10px] font-bold uppercase tracking-wider text-white/40 block">
                  Allergies & Custom Kitchen Instructions
                </label>
                <textarea
                  value={postOrderModal.text}
                  onChange={(e) => setPostOrderModal({ ...postOrderModal, text: e.target.value })}
                  placeholder="e.g. Peanut/nut allergy, extra spicy, no onions, dressing on side..."
                  rows={4}
                  className="w-full bg-black/60 border border-white/15 rounded-2xl p-4 text-xs text-white placeholder-white/30 focus:outline-none focus:border-amber-400/60 resize-none shadow-inner"
                />
              </div>
            </div>

            <div className="flex flex-col sm:flex-row items-center gap-3 relative z-10 pt-2 border-t border-white/10">
              <button
                type="button"
                disabled={isSavingPostOrderNotes}
                onClick={async () => {
                  if (!db || !postOrderModal.id) return;
                  setIsSavingPostOrderNotes(true);
                  try {
                    const orderRef = doc(db, 'orders', postOrderModal.id);
                    await updateDoc(orderRef, {
                      specialInstructions: postOrderModal.text.trim(),
                      allergiesAndSpecialRequests: postOrderModal.text.trim()
                    });
                    setPostOrderModal(null);
                    setSpecialInstructions('');
                    navigate('/track-order');
                  } catch (err) {
                    console.error("Error saving special instructions:", err);
                    alert("Failed to update special instructions.");
                  } finally {
                    setIsSavingPostOrderNotes(false);
                  }
                }}
                className="w-full sm:flex-1 py-3.5 bg-amber-400 hover:bg-amber-300 text-amber-950 font-black text-xs uppercase tracking-wider rounded-2xl transition-all shadow-lg shadow-amber-400/20 flex items-center justify-center gap-2 cursor-pointer"
              >
                {isSavingPostOrderNotes ? (
                  <>
                    <Loader2 size={16} className="animate-spin text-amber-950" />
                    <span>Saving Instructions...</span>
                  </>
                ) : (
                  <>
                    <CheckCircle2 size={16} />
                    <span>Send to Kitchen & Track Order</span>
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={() => {
                  setPostOrderModal(null);
                  setSpecialInstructions('');
                  navigate('/track-order');
                }}
                className="w-full sm:w-auto px-5 py-3.5 bg-white/5 hover:bg-white/10 text-white/70 hover:text-white font-bold text-xs uppercase tracking-wider rounded-2xl transition-all border border-white/10 cursor-pointer"
              >
                Skip / Continue
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

const PaystackGateway = memo(({ 
  email,
  amount,
  deliveryFee,
  serviceFee,
  smallOrderFee,
  cartTotal = 0,
  subaccountCode,
  publicKey,
  onSuccess,
  onClose,
  loading
}: { 
  email: string;
  amount: number;
  deliveryFee: number;
  serviceFee: number;
  smallOrderFee?: number;
  cartTotal?: number;
  subaccountCode?: string;
  publicKey: string;
  onSuccess: (response: any) => void;
  onClose: () => void;
  loading: boolean;
}) => {
  const config = useMemo(() => {
    const baseConfig: any = {
      reference: (new Date()).getTime().toString(),
      email: email || 'customer@thecrave.co.za',
      amount: Math.round(amount * 100),
      publicKey,
      currency: 'ZAR',
    };

    if (subaccountCode) {
      baseConfig.subaccount = subaccountCode;
      baseConfig.bearer = "subaccount"; // Subaccount pays the Paystack fee
      const platformShare = deliveryFee + (serviceFee || 0) + (smallOrderFee || 0);
      if (platformShare > 0) {
        baseConfig.transaction_charge = Math.round(platformShare * 100);
      }
    }

    return baseConfig;
  }, [email, amount, deliveryFee, serviceFee, smallOrderFee, subaccountCode, publicKey]);

  const initializePayment = usePaystackPayment(config);

  return (
    <div className="p-6 bg-white border-2 border-primary/10 rounded-2xl shadow-sm mb-6">
      <div className="flex items-center justify-between mb-8">
        <div>
          <h3 className="font-black text-text-main text-lg italic uppercase tracking-tight">Secure Payment</h3>
          <p className="text-[10px] text-text-dim uppercase font-bold tracking-widest">
            via Paystack Gateway
          </p>
        </div>
        <div className="flex gap-1">
          <div className="h-6 w-10 bg-stone-50 border border-stone-100 rounded flex items-center justify-center p-1">
            <img src="https://upload.wikimedia.org/wikipedia/commons/thumb/2/2a/Mastercard-logo.svg/1280px-Mastercard-logo.svg.png" alt="Mastercard" className="h-full object-contain" referrerPolicy="no-referrer" />
          </div>
          <div className="h-6 w-10 bg-stone-50 border border-stone-100 rounded flex items-center justify-center p-1">
            <img src="https://upload.wikimedia.org/wikipedia/commons/thumb/5/5e/Visa_Inc._logo.svg/2560px-Visa_Inc._logo.svg.png" alt="Visa" className="h-full object-contain" referrerPolicy="no-referrer" />
          </div>
        </div>
      </div>

      <div className="bg-stone-50 rounded-2xl p-6 mb-8 border border-stone-100 text-center">
        <p className="text-[10px] text-text-dim uppercase font-bold tracking-widest mb-1">Total Amount Payable</p>
        <div className="text-4xl font-black text-primary font-mono tracking-tighter">
          {formatCurrency(amount)}
        </div>
        <div className="mt-2 text-[10px] text-text-dim font-bold flex items-center justify-center gap-2">
          <span className="px-2 py-0.5 bg-stone-200 rounded text-stone-600">ZAR</span>
          <ShieldCheck size={12} className="text-emerald-500" />
          <span className="text-emerald-500">Secure</span>
        </div>
      </div>

      <button
        onClick={() => {
          initializePayment({ onSuccess, onClose });
        }}
        disabled={loading}
        className="w-full py-4 bg-primary text-white rounded-xl font-bold text-lg hover:opacity-90 transition-all flex items-center justify-center gap-2 shadow-lg shadow-primary/20 disabled:opacity-50"
      >
        {loading ? <Loader2 className="animate-spin" /> : <Lock size={18} />}
        {loading ? 'Processing...' : `Secure Checkout`}
      </button>

      <div className="mt-8 pt-8 border-t border-stone-100 text-center">
        <p className="text-[10px] text-text-dim uppercase font-bold tracking-widest mb-4">
          Trusted by thousands of African businesses
        </p>
        <div className="flex justify-center items-center gap-4">
           <img 
             src="https://upload.wikimedia.org/wikipedia/commons/x/x1/Paystack_logo.png" 
             alt="Paystack" 
             className="h-6" 
             referrerPolicy="no-referrer"
             onError={(e) => {
               (e.target as HTMLImageElement).src = 'https://paystack.com/assets/img/logos/paystack-logo-blue.png';
             }}
           />
           <img src="https://static.vecteezy.com/system/resources/previews/020/975/573/non_2x/pci-dss-icon-pci-dss-certified-payment-protection-and-security-icons-set-free-png.png" alt="PCI DSS" className="h-6" referrerPolicy="no-referrer" />
        </div>
      </div>
    </div>
  );
});

function CraveCreditsWallet({ 
  user, 
  profile, 
  onOpenTutorial
}: { 
  user: any; 
  profile: any; 
  onOpenTutorial?: () => void;
}) {
  const currentCredits = profile ? (profile.craveCredits ?? 0) : 0;
  const [loading, setLoading] = useState(false);

  const handleAddDemoCredits = async () => {
    if (!user) return;
    if (profile?.email !== '236lack@gmail.com' && user?.email !== '236lack@gmail.com') {
      alert("Demo credits can only be claimed by authorized admin accounts.");
      return;
    }
    setLoading(true);
    try {
      const userRef = doc(db, 'users', user.uid);
      await updateDoc(userRef, {
        craveCredits: currentCredits + 5
      });
      alert("🎁 5 Demo Crave Credits claimed successfully!");
    } catch (err) {
      console.error("Error adding demo credits:", err);
      alert("Failed to add demo credits.");
    } finally {
      setLoading(false);
    }
  };

  if (!user) {
    return (
      <div id="crave-credits-wallet" className="bg-white/5 border border-white/10 rounded-2xl p-4 flex items-center gap-3 self-start md:self-auto">
        <div className="w-10 h-10 rounded-xl bg-white/5 flex items-center justify-center text-white/40">
          <Wallet size={18} />
        </div>
        <div className="text-left">
          <span className="text-white/30 font-black text-[9px] uppercase tracking-widest block">Crave Credits</span>
          <span className="text-white/50 text-[10px] font-bold">Sign in to check credits</span>
        </div>
      </div>
    );
  }

  return (
    <div id="crave-credits-wallet" className="bg-white/5 border border-white/10 rounded-3xl p-4 px-5 flex flex-col sm:flex-row items-center gap-4 self-start md:self-auto min-w-[280px]">
      <div className="flex items-center gap-3 w-full sm:w-auto">
        <div className="w-10 h-10 rounded-xl bg-primary/10 flex items-center justify-center text-primary relative">
          <Coins size={18} className="animate-pulse" />
          <span className="absolute -top-1 -right-1 flex h-2.5 w-2.5">
            <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-primary opacity-75"></span>
            <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-primary"></span>
          </span>
        </div>
        <div className="text-left flex-1">
          <span className="text-white/40 font-black text-[9px] uppercase tracking-widest block">Crave Credits Wallet</span>
          <div className="flex items-baseline gap-1.5">
            <span className="text-white font-mono font-black text-xl">{currentCredits}</span>
            <span className="text-white/40 text-[9px] font-bold uppercase tracking-wider">Credits</span>
          </div>
        </div>
      </div>

      <div className="flex gap-2 w-full sm:w-auto">
        {onOpenTutorial && (
          <button
            onClick={onOpenTutorial}
            className="px-3 py-2.5 bg-white/5 border border-white/10 hover:bg-white/10 text-white/80 hover:text-white rounded-xl font-black text-[9px] uppercase tracking-wider transition-all flex items-center gap-1 cursor-pointer"
            title="Show Credits Rules"
          >
            <Info size={11} className="text-primary shrink-0" />
            Rules
          </button>
        )}
        {(profile?.email === '236lack@gmail.com' || user?.email === '236lack@gmail.com') && (
          <button
            disabled={loading}
            onClick={handleAddDemoCredits}
            className="flex-1 sm:flex-none px-4 py-2.5 bg-white/5 border border-white/10 hover:bg-white/10 text-white rounded-xl font-black text-[9px] uppercase tracking-wider transition-all flex items-center gap-1 cursor-pointer"
          >
            <Gift size={11} className="text-primary" />
            Claim +5 Demo
          </button>
        )}
      </div>
    </div>
  );
}

function CheckoutCraveCredits({
  user,
  profile,
  creditsApplied,
  setCreditsApplied,
  cartTotal,
  selectedRestaurant,
  osmDistance
}: {
  user: any;
  profile: any;
  creditsApplied: boolean;
  setCreditsApplied: (applied: boolean) => void;
  cartTotal: number;
  selectedRestaurant: Restaurant | null;
  osmDistance: number | null;
}) {
  const currentCredits = profile ? (profile.craveCredits ?? 0) : 0;
  const [loading, setLoading] = useState(false);

  const commissionRate = selectedRestaurant?.commissionPercentage ?? 13;
  const isEligibleRestaurant = commissionRate >= 13;

  let isCartEligible = false;

  if (commissionRate >= 18) {
    if (cartTotal >= 110) {
      isCartEligible = true;
    }
  } else if (commissionRate >= 16) {
    if (cartTotal >= 150) {
      isCartEligible = true;
    }
  } else if (commissionRate >= 13) {
    if (cartTotal >= 200) {
      isCartEligible = true;
    }
  }

  const handleUseCredits = async () => {
    if (!user) return;
    if (currentCredits < 5 || !isEligibleRestaurant || !isCartEligible) return;
    setLoading(true);
    try {
      const userRef = doc(db, 'users', user.uid);
      await updateDoc(userRef, {
        craveCredits: currentCredits - 5
      });
      setCreditsApplied(true);
    } catch (err) {
      console.error("Error using credits:", err);
      alert("Failed to apply credits. Please try again.");
    } finally {
      setLoading(false);
    }
  };

  if (!user) return null;

  if (creditsApplied) {
    return (
      <div id="checkout-crave-credits" className="mb-6 text-left">
        <div className="p-3 bg-emerald-500/10 border border-emerald-500/20 rounded-xl flex items-center justify-between text-emerald-400 font-bold text-xs uppercase tracking-wider">
          <div className="flex items-center gap-2">
            <Check size={14} className="text-emerald-400 shrink-0" />
            <span>5 Credits Applied — R15.00 Delivery Discount Active!</span>
          </div>
        </div>
      </div>
    );
  }

  const canUseCredits = isEligibleRestaurant && isCartEligible && currentCredits >= 5;

  if (!canUseCredits) {
    return null;
  }

  return (
    <div id="checkout-crave-credits" className="mb-6 text-left">
      <button
        disabled={loading}
        onClick={handleUseCredits}
        className="w-full py-3 px-4 bg-primary hover:opacity-90 text-white rounded-xl font-black text-xs uppercase tracking-widest flex items-center justify-center gap-2 transition-all cursor-pointer shadow-lg shadow-primary/20"
      >
        <Sparkles size={14} className="animate-pulse shrink-0" />
        <span>Use 5 Credits for R15 Delivery Discount</span>
      </button>
    </div>
  );
}
