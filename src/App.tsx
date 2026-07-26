/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect } from 'react';
 import { BrowserRouter as Router, Routes, Route, Navigate } from 'react-router-dom';
 import { AuthProvider, useAuth, handleFirestoreError, OperationType } from './firebase';
import { CartProvider } from './context/CartContext';
import Navbar from './components/Navbar';
import Login from './components/Login';
import Profile from './components/Profile';
import Order from './components/Order';
import AdminDashboard from './components/AdminDashboard';
import DriverPortal from './components/DriverPortal';
import RestaurantPortal from './components/RestaurantPortal';
import FranchisePortal from './components/FranchisePortal';
import FormulaCalculator from './components/FormulaCalculator';
import SupportPortal from './components/SupportPortal';
import Policies from './components/Policies';
import Footer from './components/Footer';
import Menu from './components/Menu';
import { motion, AnimatePresence } from 'motion/react';
import { Loader2, ShieldAlert, ArrowLeft, Key, CheckCircle2 } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import TrackOrder from './components/TrackOrder';
import JoinUsPortal from './components/JoinUsPortal';
import GlobalDriverListener from './components/GlobalDriverListener';
import GlobalRestaurantListener from './components/GlobalRestaurantListener';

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
        <p className="text-text-dim mb-8 text-center text-sm">To access this portal, please enter the unique access code provided to you by the system administrator.</p>
        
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

const ProtectedRoute = ({ children, role }: { children: React.ReactNode, role?: 'admin' | 'driver' | 'restaurant' | 'franchise' }) => {
  const { user, loading, isAdmin, isDriver, isRestaurant, isFranchise, needsVerification } = useAuth();
  const navigate = useNavigate();

  useEffect(() => {
    if (!loading && !user) {
      navigate('/login', { replace: true });
    }
  }, [user, loading, navigate]);

  if (loading) return <div className="flex justify-center items-center h-screen"><Loader2 className="animate-spin" /></div>;
  if (!user) return null;
  
  if (needsVerification) return <VerificationRequired />;
  
  if (role === 'admin' && !isAdmin) return <AccessDenied />;
  if (role === 'driver' && !isDriver) return <AccessDenied />;
  if (role === 'restaurant' && !isRestaurant) return <AccessDenied />;
  if (role === 'franchise' && !isFranchise) return <AccessDenied />;

  return <>{children}</>;
};

const Home = () => {
  const { user, isAdmin, isDriver, isRestaurant, isFranchise, loading, needsVerification } = useAuth();
  const navigate = useNavigate();

  useEffect(() => {
    if (!loading && user && !needsVerification) {
      if (isAdmin) {
        navigate('/admin', { replace: true });
      } else if (isDriver) {
        navigate('/driver', { replace: true });
      } else if (isFranchise) {
        navigate('/franchise', { replace: true });
      } else if (isRestaurant) {
        navigate('/restaurant', { replace: true });
      }
    }
  }, [loading, user, isAdmin, isDriver, isFranchise, isRestaurant, needsVerification, navigate]);
  
  if (loading) return (
    <div className="flex justify-center items-center h-[60vh]">
      <Loader2 className="animate-spin text-primary" size={32} />
    </div>
  );
  
  if (!user) return <Landing />;
  
  // Check verification first for all accounts with sensitive roles
  if (needsVerification) return <VerificationRequired />;
  
  if (isAdmin || isDriver || isRestaurant || isFranchise) {
    return null;
  }
  
  // Custom signed-in landing/menu view or direct redirect
  return <Order />;
};

const Landing = () => {
  const [settings, setSettings] = React.useState<BusinessSettings | null>(null);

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

  const waNumber = settings?.whatsappNumber || '27123456789';

  return (
    <div className="relative min-h-screen flex flex-col items-center justify-center p-6 text-center">
      {/* Background Hero Image */}
      <div 
        className="absolute inset-0 z-0 bg-cover bg-center bg-no-repeat"
        style={{ 
          backgroundImage: `url('https://images.unsplash.com/photo-1544025162-d76694265947?auto=format&fit=crop&q=80&w=2069')`,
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
        <div className="flex flex-col sm:flex-row gap-4 justify-center">
          <a 
            href={`https://wa.me/${waNumber}?text=Hi! I'd like to chat.`}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center justify-center px-8 py-4 bg-transparent text-white border-2 border-white/30 rounded-xl font-bold text-lg hover:bg-white/10 transition-all"
          >
            Chat on WhatsApp
          </a>
          <Link 
            to="/order"
            className="px-8 py-4 bg-[#f58220] text-white rounded-xl font-bold text-lg hover:opacity-90 transition-all shadow-lg"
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

const SupportView = () => {
  const navigate = useNavigate();
  return <SupportPortal onBack={() => navigate(-1)} />;
};

export default function App() {
  return (
    <AuthProvider>
      <GlobalDriverListener />
      <GlobalRestaurantListener />
      <CartProvider>
        <Router>
        <div className="min-h-screen bg-stone-50 font-sans text-stone-900 selection:bg-stone-900 selection:text-white overflow-x-hidden">
          <Navbar />
          <main>
            <Routes>
              <Route path="/" element={<Home />} />
              <Route path="/login" element={<Login />} />
              <Route path="/profile" element={<ProtectedRoute><Profile /></ProtectedRoute>} />
              <Route path="/order" element={<ProtectedRoute><Order /></ProtectedRoute>} />
              <Route path="/track" element={<ProtectedRoute><TrackOrder /></ProtectedRoute>} />
              <Route path="/support" element={<ProtectedRoute><SupportView /></ProtectedRoute>} />
              <Route path="/join-us" element={<ProtectedRoute><JoinUsPortal /></ProtectedRoute>} />
              <Route path="/admin" element={<ProtectedRoute role="admin"><AdminDashboard /></ProtectedRoute>} />
              <Route path="/calculator" element={<ProtectedRoute role="admin"><FormulaCalculator /></ProtectedRoute>} />
              <Route path="/driver" element={<ProtectedRoute role="driver"><DriverPortal /></ProtectedRoute>} />
              <Route path="/restaurant" element={<ProtectedRoute role="restaurant"><RestaurantPortal /></ProtectedRoute>} />
              <Route path="/franchise" element={<ProtectedRoute role="franchise"><FranchisePortal /></ProtectedRoute>} />
              
              {/* Policy Routes */}
              <Route path="/terms" element={<Policies type="terms" />} />
              <Route path="/privacy" element={<Policies type="privacy" />} />
              <Route path="/shipping" element={<Policies type="shipping" />} />
              <Route path="/refund-policy" element={<Policies type="refund" />} />
              
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </main>
          <Footer />
        </div>
      </Router>
      </CartProvider>
    </AuthProvider>
  );
}


