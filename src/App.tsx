/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useRef, lazy, Suspense } from 'react';
import { BrowserRouter as Router, Routes, Route, Navigate, useLocation, useNavigate, Link } from 'react-router-dom';
import { AuthProvider, useAuth, handleFirestoreError, OperationType, hasPreviousLoginSession, getRoleLandingRoute } from './firebase';
import { CartProvider } from './context/CartContext';
import { ParentalControlProvider } from './context/ParentalControlContext';
import { DialogProvider } from './context/DialogContext';
import Navbar from './components/Navbar';
import Login from './components/Login';
import Profile from './components/Profile';
import Footer from './components/Footer';
import Menu from './components/Menu';
import { motion, AnimatePresence } from 'motion/react';
import { Loader2, ShieldAlert, ArrowLeft, Key, CheckCircle2 } from 'lucide-react';
import GlobalDriverListener from './components/GlobalDriverListener';
import GlobalRestaurantListener from './components/GlobalRestaurantListener';
import GlobalCustomerArrivalListener from './components/GlobalCustomerArrivalListener';
import GlobalExpoBridgeListener from './components/GlobalExpoBridgeListener';
import OfflineIndicator from './components/OfflineIndicator';
import FloatingTeamChatWidget from './components/FloatingTeamChatWidget';
import OwnerContractArchiveBanner from './components/OwnerContractArchiveBanner';
import craveLogo from './assets/images/the_crave_logo_1779111721398.png';
import heroBannerImg from './assets/images/hero_crave_delivery_1798502465469.jpg';
import { AUTO_LOGOUT_REASON_KEY, PENDING_AUTO_LOGOUT_KEY } from './services/pushNotificationService';

/**
 * Tracks and persists the current active route in localStorage so when a user
 * leaves the app without closing it, their active page is restored when they return.
 */
function ActiveRouteTracker() {
  const location = useLocation();
  const navigate = useNavigate();
  const { profile, isOwner } = useAuth();
  const prevRoleRef = useRef<string | undefined>(undefined);

  // If background authorized_users sync promotes a signed-in user from customer to restaurant/driver on startup,
  // forward them directly to their portal.
  useEffect(() => {
    const currentRole = profile?.role;
    if (
      prevRoleRef.current === 'customer' &&
      (currentRole === 'restaurant' || currentRole === 'driver' || currentRole === 'rental_contractor') &&
      (location.pathname === '/order' || location.pathname === '/' || location.pathname === '/landing')
    ) {
      const target = getRoleLandingRoute(profile, isOwner);
      if (target) {
        navigate(target, { replace: true });
      }
    }
    prevRoleRef.current = currentRole;
  }, [profile, isOwner, location.pathname, navigate]);

  // Expose seamless React Router navigation bridge to global listeners & notification click callbacks
  useEffect(() => {
    (window as any).__craveNavigate = (targetPath: string) => {
      if (typeof targetPath === 'string' && targetPath.trim()) {
        const clean = targetPath.trim();
        navigate(clean.startsWith('/') ? clean : `/${clean}`);
      }
    };
    return () => {
      delete (window as any).__craveNavigate;
    };
  }, [navigate]);

  useEffect(() => {
    const fullPath = location.pathname + location.search + location.hash;

    const saveRoute = () => {
      try {
        if (
          localStorage.getItem(PENDING_AUTO_LOGOUT_KEY) === 'true' ||
          localStorage.getItem(AUTO_LOGOUT_REASON_KEY)
        ) {
          return;
        }
      } catch {}
      if (
        location.pathname &&
        location.pathname !== '/' &&
        location.pathname !== '/login' &&
        location.pathname !== '/landing'
      ) {
        try {
          localStorage.setItem('crave_last_active_route', fullPath);
        } catch {}
      }
    };

    saveRoute();

    // Persist when user switches to another app or minimizes the browser/app
    const handleVisibility = () => {
      if (document.visibilityState === 'hidden') {
        saveRoute();
      }
    };

    const handleBeforeUnload = () => {
      saveRoute();
    };

    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('beforeunload', handleBeforeUnload);
    window.addEventListener('pagehide', handleBeforeUnload);

    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('beforeunload', handleBeforeUnload);
      window.removeEventListener('pagehide', handleBeforeUnload);
    };
  }, [location]);

  return null;
}

// Resilient lazy loader with backoff retries to survive transient 429 / chunk fetch failures
function lazyWithRetry<T extends React.ComponentType<any>>(
  factory: () => Promise<{ default: T }>
): React.LazyExoticComponent<T> {
  return lazy(async () => {
    const delays = [400, 1200, 2500];
    let lastError: unknown;
    for (let attempt = 0; attempt <= delays.length; attempt++) {
      try {
        const mod = await factory();
        try {
          sessionStorage.removeItem('crave_lazy_reload_attempted');
        } catch {}
        return mod;
      } catch (err) {
        lastError = err;
        if (attempt < delays.length) {
          await new Promise((r) => setTimeout(r, delays[attempt]));
        }
      }
    }
    try {
      const alreadyReloaded = sessionStorage.getItem('crave_lazy_reload_attempted') === 'true';
      if (!alreadyReloaded) {
        sessionStorage.setItem('crave_lazy_reload_attempted', 'true');
        window.location.reload();
        return new Promise<{ default: T }>(() => {});
      }
    } catch {}
    throw lastError;
  });
}

class SilentWidgetBoundary extends React.Component<
  { children?: React.ReactNode },
  { hasError: boolean }
> {
  state: { hasError: boolean } = { hasError: false };
  static getDerivedStateFromError() {
    return { hasError: true };
  }
  componentDidCatch(error: Error) {
    console.warn('Non-critical widget error isolated:', error);
  }
  render() {
    if (this.state.hasError) return null;
    return ((this as any).props as { children?: React.ReactNode }).children;
  }
}

// Storefront and primary landing remain eagerly loaded; secondary portals are code-split for fast initial boot
import Order from './components/Order';
const AdminDashboard = lazyWithRetry(() => import('./components/AdminDashboard'));
const DriverPortal = lazyWithRetry(() => import('./components/DriverPortal'));
const DriverHqPortal = lazyWithRetry(() => import('./components/DriverHqPortal'));
const RestaurantPortal = lazyWithRetry(() => import('./components/RestaurantPortal'));
const FranchisePortal = lazyWithRetry(() => import('./components/FranchisePortal'));
const TransportRentalPortal = lazyWithRetry(() => import('./components/TransportRentalPortal'));
const FormulaCalculator = lazyWithRetry(() => import('./components/FormulaCalculator'));
const SupportPortal = lazyWithRetry(() => import('./components/SupportPortal'));
const Policies = lazyWithRetry(() => import('./components/Policies'));
const TrackOrder = lazyWithRetry(() => import('./components/TrackOrder'));
const JoinUsPortal = lazyWithRetry(() => import('./components/JoinUsPortal'));
const SeniorAdminContractModal = lazyWithRetry(() => import('./components/SeniorAdminContractModal'));

import { collection, query, onSnapshot, doc, setDoc, getDoc } from 'firebase/firestore';
import { db } from './firebase';
import { BusinessSettings } from './types';

const AccessDenied = () => (
  <div className="min-h-screen flex items-center justify-center p-6 bg-bg-light">
    <motion.div 
      initial={{ opacity: 0, scale: 0.95 }}
      animate={{ opacity: 1, scale: 1 }}
      className="max-w-md w-full card text-center p-10"
    >
      <div className="w-20 h-20 bg-red-100 text-red-600 rounded-full flex items-center justify-center mx-auto mb-6">
        <ShieldAlert size={40} />
      </div>
      <h1 className="text-2xl font-extrabold text-text-main mb-2">Access Denied</h1>
      <p className="text-text-dim mb-8">You do not have the required permissions to view this page. This area is restricted to authorized personnel only.</p>
      <Link 
        to="/" 
        className="btn-primary inline-flex items-center gap-2"
      >
        <ArrowLeft size={18} />
        Back to Safety
      </Link>
    </motion.div>
  </div>
);

const VerificationRequired = () => {
  const { verifyAccessCode, logout } = useAuth();
  const [code, setCode] = useState('');
  const [verifying, setVerifying] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setVerifying(true);
    setError('');
    
    const isCorrect = await verifyAccessCode(code);
    if (isCorrect) {
      setSuccess(true);
      // Removed hard reload - Firestore onSnapshot in AuthProvider will trigger state update
    } else {
      setError('Invalid access code. Please try again.');
    }
    setVerifying(false);
  };

  return (
    <div className="min-h-screen flex items-center justify-center p-6 bg-bg-light">
      <motion.div 
        initial={{ opacity: 0, scale: 0.95 }}
        animate={{ opacity: 1, scale: 1 }}
        className="max-w-md w-full card p-10"
      >
        <div className="w-20 h-20 bg-primary/10 text-primary rounded-full flex items-center justify-center mx-auto mb-6">
          <Key size={40} />
        </div>
        <h1 className="text-2xl font-extrabold text-text-main mb-2 text-center">Verification Required</h1>
        <p className="text-text-dim mb-8 text-center text-sm">To access this portal for the first time, please enter the unique access code provided to you by the system administrator. Once verified, you will not be asked again on this account.</p>
        
        {success ? (
          <div className="text-center text-green-600 space-y-4">
            <CheckCircle2 size={48} className="mx-auto" />
            <p className="font-bold">Access Granted!</p>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <input 
                type="text"
                placeholder="Enter Access Code"
                value={code}
                onChange={e => setCode(e.target.value)}
                className="w-full px-4 py-3 rounded-xl border-2 border-border-custom focus:border-primary outline-none text-center font-mono text-xl tracking-[0.5em]"
                required
              />
            </div>
            {error && (
              <p className="text-red-500 text-xs text-center font-bold uppercase tracking-wider">{error}</p>
            )}
            <button 
              type="submit"
              disabled={verifying}
              className="w-full btn-primary py-4 flex items-center justify-center gap-2"
            >
              {verifying ? <Loader2 className="animate-spin" /> : 'Verify Access'}
            </button>
            <button 
              type="button"
              onClick={logout}
              className="w-full py-2 text-text-dim hover:text-text-main text-sm font-bold uppercase tracking-widest"
            >
              Cancel & Sign Out
            </button>
          </form>
        )}
      </motion.div>
    </div>
  );
};

const AppLoadingScreen = ({ 
  title = "The Crave", 
  message = "Checking your session...",
  fullScreen = false,
}: { 
  title?: string; 
  message?: string;
  fullScreen?: boolean;
}) => (
  <div
    className={
      fullScreen
        ? "min-h-screen w-full flex flex-col items-center justify-center bg-[#fafaf9] px-6 py-12 text-center select-none"
        : "flex-1 flex flex-col items-center justify-center min-h-[60vh] bg-[#fafaf9] py-20 px-6 text-center select-none"
    }
  >
    <img
      src={craveLogo}
      alt="The Crave"
      className="h-[76px] w-[76px] object-contain rounded-[18px] mb-5"
      referrerPolicy="no-referrer"
    />
    <div className="w-8 h-8 border-[3px] border-[#e7e5e4] border-t-[#f58220] rounded-full animate-spin mb-4" />
    <h3 className="text-lg font-extrabold tracking-tight text-stone-900 mb-1">
      {title}
    </h3>
    <p className="text-xs font-semibold text-stone-500 max-w-xs leading-relaxed">
      {message}
    </p>
  </div>
);

const ProtectedRoute = ({ children, role }: { children: React.ReactNode, role?: 'admin' | 'driver' | 'driver_hq' | 'restaurant' | 'franchise' | 'rental_contractor' }) => {
  const { user, loading, isAdmin, isAccountant, isDriver, isDriverHq, isRestaurant, isFranchise, isRentalContractor, needsVerification } = useAuth();
  const navigate = useNavigate();

  useEffect(() => {
    if (!loading && !user) {
      navigate('/login', { replace: true });
    }
  }, [user, loading, navigate]);

  if (loading) {
    return (
      <AppLoadingScreen 
        title="Authenticating" 
        message="Verifying security credentials..." 
      />
    );
  }
  if (!user) return null;
  
  if (needsVerification) return <VerificationRequired />;
  
  if (role === 'admin' && !isAdmin && !isAccountant) return <AccessDenied />;
  if (role === 'driver' && !isDriver) return <AccessDenied />;
  if (role === 'driver_hq' && !isDriverHq) return <AccessDenied />;
  if (role === 'restaurant' && !isRestaurant) return <AccessDenied />;
  if (role === 'franchise' && !isFranchise) return <AccessDenied />;
  if (role === 'rental_contractor' && !isRentalContractor) return <AccessDenied />;

  return <>{children}</>;
};

const Home = () => {
  const { user, profile, isOwner, loading, authChecking } = useAuth();
  const navigate = useNavigate();

  // Synchronously detect on initial render if this client was previously signed in
  const [hadPreviousSession, setHadPreviousSession] = useState<boolean>(() => {
    return hasPreviousLoginSession();
  });

  const isResolvingAuth = loading || authChecking;

  // Keep flag synchronized with active restoration or confirmed sign-out
  useEffect(() => {
    if (user || (isResolvingAuth && hasPreviousLoginSession())) {
      setHadPreviousSession(true);
    } else if (!isResolvingAuth && !user) {
      setHadPreviousSession(false);
    }
  }, [isResolvingAuth, user]);

  useEffect(() => {
    if (isResolvingAuth) return;

    if (user) {
      // Preserve explicit push-notification deep-link route if launched from a notification tap
      try {
        const params = new URLSearchParams(window.location.search);
        if (params.get('openRoute') || params.get('targetRoute') || params.get('notificationUrl')) {
          return;
        }
      } catch {}

      // Accounts assigned with a restaurant or driver role always land directly on their portal upon opening
      const roleLandingRoute = getRoleLandingRoute(profile, isOwner);
      if (roleLandingRoute) {
        navigate(roleLandingRoute, { replace: true });
        return;
      }

      // User is authenticated! Check if there is a saved active route from prior session
      let savedRoute: string | null = null;
      try {
        savedRoute = localStorage.getItem('crave_last_active_route');
      } catch {}

      if (
        savedRoute &&
        savedRoute !== '/' &&
        savedRoute !== '/login' &&
        savedRoute !== '/landing'
      ) {
        navigate(savedRoute, { replace: true });
      } else {
        navigate('/order', { replace: true });
      }
    } else {
      try {
        if (localStorage.getItem(AUTO_LOGOUT_REASON_KEY)) {
          navigate('/login', { replace: true });
        }
      } catch {}
    }
  }, [user, profile, isOwner, isResolvingAuth, navigate]);

  const hasAutoLogoutNotice = (() => {
    if (typeof window === 'undefined') return false;
    try {
      return Boolean(localStorage.getItem(AUTO_LOGOUT_REASON_KEY));
    } catch {
      return false;
    }
  })();

  // Never show the landing page while auth is still resolving, when user is signed in, or when redirecting to show an auto-logout notice
  if (user || (hadPreviousSession && isResolvingAuth) || (!user && !isResolvingAuth && hasAutoLogoutNotice)) {
    return (
      <AppLoadingScreen 
        fullScreen
        title={hasAutoLogoutNotice && !user ? "Sign In Again" : "Welcome Back"} 
        message={hasAutoLogoutNotice && !user ? "Opening sign-in screen..." : "Resuming your Crave session..."} 
      />
    );
  }

  if (isResolvingAuth) {
    return (
      <AppLoadingScreen 
        fullScreen
        title="The Crave" 
        message="Checking your session..." 
      />
    );
  }

  // Only show the landing page to customers who are verified as NOT signed in
  return <Landing />;
};

const Landing = () => {
  const { user, profile, isOwner, loading, authChecking } = useAuth();
  const navigate = useNavigate();
  const [settings, setSettings] = React.useState<BusinessSettings | null>(null);
  const isResolvingAuth = loading || authChecking;

  // If an already signed-in user visits /landing, immediately forward them to their role portal or /order
  React.useEffect(() => {
    if (!isResolvingAuth && user) {
      const roleLandingRoute = getRoleLandingRoute(profile, isOwner);
      navigate(roleLandingRoute || '/order', { replace: true });
    }
  }, [user, profile, isOwner, isResolvingAuth, navigate]);

  React.useEffect(() => {
    const path = 'settings/business';
    const unsub = onSnapshot(doc(db, path), (snap) => {
      if (snap.exists()) {
        setSettings(snap.data() as BusinessSettings);
      }
    }, (error) => {
      handleFirestoreError(error, OperationType.GET, path);
    });
    return () => unsub();
  }, []);

  // Wait until authentication state is definitively known before ever displaying Sign In / Register
  if (isResolvingAuth || user) {
    const returning = Boolean(user) || hasPreviousLoginSession();
    return (
      <AppLoadingScreen 
        fullScreen
        title={returning ? "Welcome Back" : "The Crave"} 
        message={returning ? "Opening your Crave account..." : "Checking your session..."} 
      />
    );
  }

  const waNumber = settings?.whatsappNumber || '27123456789';

  return (
    <div className="relative min-h-screen flex flex-col items-center justify-center p-6 text-center">
      {/* Background Hero Image */}
      <div 
        className="absolute inset-0 z-0 bg-cover bg-center bg-no-repeat"
        style={{ 
          backgroundImage: `url('${heroBannerImg}')`,
        }}
      >
        <div className="absolute inset-0 bg-black/60 backdrop-blur-[1px]"></div>
      </div>

      <motion.div 
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        className="relative z-10 max-w-2xl"
      >
        <h1 className="text-5xl md:text-8xl font-extrabold tracking-tighter text-white mb-6">
          The <span className="text-[#f58220]">Crave</span>
        </h1>
        <p className="text-lg md:text-2xl text-white/80 mb-10 leading-relaxed max-w-lg mx-auto">
          Fast, reliable food delivery to your doorstep. Precision tracking, secure payments, and professional service.
        </p>
        <div className="flex flex-col sm:flex-row flex-wrap gap-4 justify-center items-center">
          <Link 
            to="/login"
            className="w-full sm:w-auto px-8 py-4 bg-white text-stone-900 rounded-xl font-bold text-lg hover:bg-stone-100 transition-all shadow-xl flex items-center justify-center gap-2"
          >
            <span>Sign In / Register</span>
          </Link>
          <a 
            href={`https://wa.me/${waNumber}?text=Hi! I'd like to chat.`}
            target="_blank"
            rel="noopener noreferrer"
            className="w-full sm:w-auto inline-flex items-center justify-center px-8 py-4 bg-transparent text-white border-2 border-white/30 rounded-xl font-bold text-lg hover:bg-white/10 transition-all"
          >
            Chat on WhatsApp
          </a>
          <Link 
            to="/order"
            className="w-full sm:w-auto px-8 py-4 bg-[#f58220] text-white rounded-xl font-bold text-lg hover:opacity-90 transition-all shadow-lg flex items-center justify-center"
          >
            View Menu & Prices
          </Link>
        </div>
        
        <div className="mt-32">
          <Menu />
        </div>

        <div className="mt-20 grid grid-cols-1 sm:grid-cols-3 gap-8 text-left">
          <div className="bg-white/10 border border-white/20 backdrop-blur-md p-5 rounded-xl text-white">
            <div className="text-[#f58220] font-bold text-xs uppercase tracking-widest mb-2">Secure</div>
            <h3 className="font-bold mb-1">Safe Payments</h3>
            <p className="text-[11px] text-white/60">Secure online payments with Paystack.</p>
          </div>
          <div className="bg-white/10 border border-white/20 backdrop-blur-md p-5 rounded-xl text-white">
            <div className="text-[#f58220] font-bold text-xs uppercase tracking-widest mb-2">Precise</div>
            <h3 className="font-bold mb-1">GPS Tracking</h3>
            <p className="text-[11px] text-white/60">We use GPS to find your exact house location.</p>
          </div>
          <div className="bg-white/10 border border-white/20 backdrop-blur-md p-5 rounded-xl text-white">
            <div className="text-[#f58220] font-bold text-xs uppercase tracking-widest mb-2">Fast</div>
            <h3 className="font-bold mb-1">Local Delivery</h3>
            <p className="text-[11px] text-white/60">Categorized by area for efficient routing.</p>
          </div>
        </div>
      </motion.div>
    </div>
  );
};

const PageFallback = () => (
  <AppLoadingScreen 
    title="Loading The Crave" 
    message="Preparing page components..." 
  />
);

const SupportView = () => {
  const navigate = useNavigate();
  return <SupportPortal onBack={() => navigate(-1)} />;
};

const PUBLIC_POLICY_PATHS = ['/terms', '/privacy', '/shipping', '/refund-policy'];

const AppShell = () => {
  const { authChecking, user } = useAuth();
  const location = useLocation();
  const isPolicyRoute = PUBLIC_POLICY_PATHS.includes(location.pathname);

  if (authChecking && !isPolicyRoute) {
    const returning = Boolean(user) || hasPreviousLoginSession();
    return (
      <AppLoadingScreen
        fullScreen
        title={returning ? "Welcome Back" : "The Crave"}
        message={returning ? "Signing you back in..." : "Checking your session..."}
      />
    );
  }

  return (
    <div className="min-h-screen flex flex-col bg-stone-50 font-sans text-stone-900 selection:bg-stone-900 selection:text-white overflow-x-hidden">
      <Navbar />
      <main className="flex-1 flex flex-col">
        <Suspense fallback={<PageFallback />}>
          <Routes>
            <Route path="/" element={<Home />} />
            <Route path="/landing" element={<Landing />} />
            <Route path="/login" element={<Login />} />
            <Route path="/profile" element={<ProtectedRoute><Profile /></ProtectedRoute>} />
            <Route path="/order" element={<Order />} />
            <Route path="/track" element={<ProtectedRoute><TrackOrder /></ProtectedRoute>} />
            <Route path="/track/:orderId" element={<ProtectedRoute><TrackOrder /></ProtectedRoute>} />
            <Route path="/track-order" element={<ProtectedRoute><TrackOrder /></ProtectedRoute>} />
            <Route path="/track-order/:orderId" element={<ProtectedRoute><TrackOrder /></ProtectedRoute>} />
            <Route path="/support" element={<ProtectedRoute><SupportView /></ProtectedRoute>} />
            <Route path="/join-us" element={<ProtectedRoute><JoinUsPortal /></ProtectedRoute>} />
            <Route path="/admin" element={<ProtectedRoute role="admin"><AdminDashboard /></ProtectedRoute>} />
            <Route path="/calculator" element={<ProtectedRoute role="admin"><FormulaCalculator /></ProtectedRoute>} />
            <Route path="/driver" element={<ProtectedRoute role="driver"><DriverPortal /></ProtectedRoute>} />
            <Route path="/driver-hq" element={<ProtectedRoute role="driver_hq"><DriverHqPortal /></ProtectedRoute>} />
            <Route path="/restaurant" element={<ProtectedRoute role="restaurant"><RestaurantPortal /></ProtectedRoute>} />
            <Route path="/franchise" element={<ProtectedRoute role="franchise"><FranchisePortal /></ProtectedRoute>} />
            <Route path="/rental-portal" element={<ProtectedRoute role="rental_contractor"><TransportRentalPortal /></ProtectedRoute>} />
            
            {/* Policy Routes */}
            <Route path="/terms" element={<Policies type="terms" />} />
            <Route path="/privacy" element={<Policies type="privacy" />} />
            <Route path="/shipping" element={<Policies type="shipping" />} />
            <Route path="/refund-policy" element={<Policies type="refund" />} />
            
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </Suspense>
      </main>
      <Footer />
      <SilentWidgetBoundary>
        <OfflineIndicator />
      </SilentWidgetBoundary>
      <SilentWidgetBoundary>
        <FloatingTeamChatWidget />
      </SilentWidgetBoundary>
    </div>
  );
};

export default function App() {
  return (
    <Router>
      <DialogProvider>
        <AuthProvider>
          <CartProvider>
            <ParentalControlProvider>
              <ActiveRouteTracker />
              <SilentWidgetBoundary>
                <GlobalExpoBridgeListener />
              </SilentWidgetBoundary>
              <SilentWidgetBoundary>
                <GlobalDriverListener />
              </SilentWidgetBoundary>
              <SilentWidgetBoundary>
                <GlobalRestaurantListener />
              </SilentWidgetBoundary>
              <SilentWidgetBoundary>
                <GlobalCustomerArrivalListener />
              </SilentWidgetBoundary>
              <SilentWidgetBoundary>
                <Suspense fallback={null}>
                  <SeniorAdminContractModal />
                </Suspense>
              </SilentWidgetBoundary>
              <SilentWidgetBoundary>
                <OwnerContractArchiveBanner />
              </SilentWidgetBoundary>
              <AppShell />
            </ParentalControlProvider>
          </CartProvider>
        </AuthProvider>
      </DialogProvider>
    </Router>
  );
}


