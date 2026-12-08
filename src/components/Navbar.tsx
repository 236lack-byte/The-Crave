import { useAuth, Show } from '../firebase';
import { useCart } from '../context/CartContext';
import { useParentalControl } from '../context/ParentalControlContext';
import { Link, useNavigate, useLocation } from 'react-router-dom';
import { Menu, X, LogOut, User as UserIcon, ChevronDown, ShoppingBag, Compass, Building2, ChevronRight, Store, Loader2, ShieldAlert, Lock, Unlock, KeyRound, Eye, EyeOff, CheckCircle2 } from 'lucide-react';
import React, { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { collection, query, where, onSnapshot } from 'firebase/firestore';
import { db } from '../firebase';
import { Restaurant } from '../types';
import { motion, AnimatePresence } from 'motion/react';
import { cn } from '../lib/utils';
import logo from '../assets/images/the_crave_logo_1779111721398.png';

export default function Navbar() {
  const { user, profile, isAdmin, isAccountant, isDriver, isDriverHq, isRestaurant, isRentalContractor, isOwner, logout } = useAuth();
  const { cart } = useCart();
  const {
    isAdultLocked,
    hasPin,
    lockSource,
    isPortalOpen,
    setIsPortalOpen,
    lockWithPin,
    unlockWithPin,
    showAdultProducts,
  } = useParentalControl();
  const [isOpen, setIsOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [isFranchiseModalOpen, setIsFranchiseModalOpen] = useState(false);
  const [franchises, setFranchises] = useState<Restaurant[]>([]);
  const [loadingFranchises, setLoadingFranchises] = useState(false);

  // Parental Control PIN states
  const [pinInput, setPinInput] = useState('');
  const [confirmPinInput, setConfirmPinInput] = useState('');
  const [showPin, setShowPin] = useState(false);
  const [pinError, setPinError] = useState<string | null>(null);
  const [pinSuccessMessage, setPinSuccessMessage] = useState<string | null>(null);

  const navigate = useNavigate();
  const location = useLocation();

  const isAdminPage = location.pathname.startsWith('/admin') || location.pathname.startsWith('/calculator');

  const cartCount = cart.reduce((total, item) => total + item.quantity, 0);

  const showFranchisePortal = isOwner || isAdmin || profile?.role === 'franchise';
  const activeSimulatedId = typeof window !== 'undefined' ? (localStorage.getItem('admin_simulated_franchise_id') || localStorage.getItem('admin_franchise_id')) : null;

  useEffect(() => {
    if (!isPortalOpen) {
      setPinInput('');
      setConfirmPinInput('');
      setPinError(null);
      setPinSuccessMessage(null);
      setShowPin(false);
    }
  }, [isPortalOpen]);

  useEffect(() => {
    if (!isFranchiseModalOpen) return;
    
    setLoadingFranchises(true);
    const q = query(collection(db, 'restaurants'), where('isFranchise', '==', true));
    
    const unsubscribe = onSnapshot(q, (snapshot) => {
      const list = snapshot.docs
        .map(docSnap => ({ id: docSnap.id, ...docSnap.data() } as Restaurant))
        .filter(r => !r.franchiseId);
      setFranchises(list);
      setLoadingFranchises(false);
    }, (err) => {
      console.error('Error fetching franchises:', err);
      setLoadingFranchises(false);
    });
    
    return () => unsubscribe();
  }, [isFranchiseModalOpen]);

  const handleFranchisePortalClick = (e: React.MouseEvent) => {
    if (isOwner || isAdmin) {
      e.preventDefault();
      setIsFranchiseModalOpen(true);
    }
  };

  const selectFranchise = (id: string) => {
    localStorage.setItem('admin_simulated_franchise_id', id);
    localStorage.setItem('admin_franchise_id', id);
    setIsFranchiseModalOpen(false);
    
    if (window.location.pathname === '/franchise') {
      window.location.reload();
    } else {
      navigate('/franchise');
    }
  };

  const clearSimulation = () => {
    localStorage.removeItem('admin_simulated_franchise_id');
    localStorage.removeItem('admin_franchise_id');
    setIsFranchiseModalOpen(false);
    
    if (window.location.pathname === '/franchise') {
      navigate('/admin');
    } else {
      window.location.reload();
    }
  };

  const handleLogout = async () => {
    await logout();
    navigate('/');
    setIsOpen(false);
    setProfileOpen(false);
  };

  const handleParentalLockSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setPinError(null);
    setPinSuccessMessage(null);

    const cleanedPin = pinInput.replace(/\D/g, '');
    if (cleanedPin.length !== 4) {
      setPinError('Please enter a 4-digit PIN (numbers only).');
      return;
    }

    if (!isAdultLocked) {
      if (confirmPinInput && confirmPinInput !== cleanedPin) {
        setPinError('Confirmation PIN does not match.');
        return;
      }
      const res = lockWithPin(cleanedPin);
      if (!res.success) {
        setPinError(res.error || 'Failed to lock adult products.');
        return;
      }
      setPinInput('');
      setConfirmPinInput('');
      setPinSuccessMessage('Adult (+18) products are now locked and hidden.');
    } else {
      const res = unlockWithPin(cleanedPin);
      if (!res.success) {
        setPinError(res.error || 'Incorrect 4-digit PIN.');
        return;
      }
      setPinInput('');
      setConfirmPinInput('');
      setPinSuccessMessage('Adult (+18) products have been unlocked.');
    }
  };

  return (
    <nav 
      id="main-navigation-bar"
      className="sticky top-0 z-[100] bg-[#2f2f2f] border-b border-white/10 shadow-sm transition-[padding] duration-200 admin-dashboard-header-wrapper admin-header-wrapper"
      style={{ paddingTop: 'var(--admin-top-padding, 0px)' }}
    >
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="flex justify-between h-16 items-center">
          <Link to="/" className="flex items-center">
            <img 
              src={logo} 
              alt="The Crave Logo" 
              className="h-12 w-auto" 
              referrerPolicy="no-referrer"
            />
          </Link>

          {/* Desktop Menu */}
          <div className="hidden md:flex items-center space-x-6">
            <Link to="/order" className="text-white hover:text-white/80 font-semibold text-sm">Order Now</Link>
            <Show when="signed-in">
              <Link to="/track" className="text-white hover:text-white/80 font-semibold text-sm">Track Order</Link>
            </Show>
            <Link to="/support" className="text-white hover:text-white/80 font-semibold text-sm">Support</Link>
            <Link to="/join-us" className="text-white hover:text-[#f58220] font-semibold text-sm">Join us!</Link>

            {/* Parental Control Portal Header Button */}
            <button
              type="button"
              onClick={() => setIsPortalOpen(true)}
              className={cn(
                "flex items-center gap-1.5 px-3 py-1.5 rounded-xl font-bold text-xs transition-all cursor-pointer border",
                isAdultLocked
                  ? "bg-red-500/20 border-red-500/50 text-red-300 hover:bg-red-500/30 shadow-sm shadow-red-500/10"
                  : "bg-white/10 border-white/15 text-white hover:bg-white/15"
              )}
              title="Parental Control Portal (+18)"
            >
              {isAdultLocked ? <Lock size={14} className="text-red-400 shrink-0" /> : <ShieldAlert size={14} className="text-amber-400 shrink-0" />}
              <span>Parental Control</span>
              <span className={cn(
                "px-1.5 py-0.5 rounded text-[10px] font-black uppercase tracking-wider",
                isAdultLocked ? "bg-red-500 text-white" : "bg-white/15 text-amber-300"
              )}>
                {isAdultLocked ? '+18 Locked' : '+18'}
              </span>
            </button>
            
            <Show when="signed-in">
              <Link to="/order" className="relative p-2 text-white hover:text-white/80 transition-all">
                <ShoppingBag size={20} />
                {cartCount > 0 && (
                  <span className="absolute -top-1 -right-1 bg-primary text-white text-[10px] font-black w-5 h-5 rounded-full flex items-center justify-center border-2 border-[#2f2f2f] animate-in zoom-in">
                    {cartCount}
                  </span>
                )}
              </Link>
              {isDriver && <Link to="/driver" className="text-white hover:text-white/80 font-semibold text-sm">Driver Portal</Link>}
              {isDriverHq && <Link to="/driver-hq" className="text-amber-300 hover:text-amber-200 font-semibold text-sm">HQ Driver Portal</Link>}
              {isRestaurant && <Link to="/restaurant" className="text-white hover:text-white/80 font-semibold text-sm">Restaurant Portal</Link>}
              {isRentalContractor && <Link to="/rental-portal" className="text-white hover:text-white/80 font-semibold text-sm">Rental Portal</Link>}
              {showFranchisePortal && (
                <Link 
                  to="/franchise" 
                  onClick={handleFranchisePortalClick}
                  className="text-white hover:text-white/80 font-semibold text-sm"
                >
                  Franchise Portal
                </Link>
              )}
              {isAdmin && <Link to="/calculator" className="text-white hover:text-white/80 font-semibold text-sm">Calculator</Link>}
              {(isAdmin || isAccountant) && <Link to="/admin" className="text-white hover:text-white/80 font-semibold text-sm">Owner Portal</Link>}
              
              <div className="relative ml-4 pl-4 border-l border-white/10">
                <button 
                  onClick={() => setProfileOpen(!profileOpen)}
                  className="flex items-center space-x-2 text-white hover:text-white/80 group"
                >
                  <div className="w-8 h-8 rounded-full bg-white/10 flex items-center justify-center text-white font-bold text-xs uppercase text-center leading-none">
                    {profile?.firstName?.[0] || user?.displayName?.[0] || <UserIcon size={16} />}
                  </div>
                  <span className="font-bold text-sm tracking-tight">
                    {profile?.firstName || user?.displayName?.split(' ')[0] || 'User'}
                  </span>
                  <ChevronDown size={14} className={`transition-transform duration-200 ${profileOpen ? 'rotate-180' : ''}`} />
                </button>

                <AnimatePresence>
                  {profileOpen && (
                    <>
                      <div className="fixed inset-0 z-10" onClick={() => setProfileOpen(false)}></div>
                      <motion.div 
                        initial={{ opacity: 0, scale: 0.95, y: 10 }}
                        animate={{ opacity: 1, scale: 1, y: 0 }}
                        exit={{ opacity: 0, scale: 0.95, y: 10 }}
                        className="absolute right-0 mt-2 w-48 bg-white rounded-2xl shadow-xl border border-border-custom py-2 z-20"
                      >
                        <Link 
                          to="/profile" 
                          onClick={() => setProfileOpen(false)}
                          className="flex items-center gap-2 px-4 py-2 text-sm text-text-main hover:bg-stone-50 font-medium"
                        >
                          <UserIcon size={16} /> My Profile
                        </Link>
                        <Link 
                          to="/track" 
                          onClick={() => setProfileOpen(false)}
                          className="flex items-center gap-2 px-4 py-2 text-sm text-text-main hover:bg-stone-50 font-medium"
                        >
                          <Compass size={16} /> Track Order
                        </Link>
                        <button
                          type="button"
                          onClick={() => {
                            setProfileOpen(false);
                            setIsPortalOpen(true);
                          }}
                          className="w-full flex items-center gap-2 px-4 py-2 text-sm text-text-main hover:bg-stone-50 font-medium text-left"
                        >
                          <ShieldAlert size={16} className={isAdultLocked ? "text-red-600" : "text-amber-500"} />
                          <span>Parental Control ({isAdultLocked ? 'Locked' : '+18'})</span>
                        </button>
                        <hr className="my-2 border-stone-100" />
                        <button 
                          onClick={handleLogout}
                          className="w-full flex items-center gap-2 px-4 py-2 text-sm text-red-600 hover:bg-red-50 font-medium"
                        >
                          <LogOut size={16} /> Sign Out
                        </button>
                      </motion.div>
                    </>
                  )}
                </AnimatePresence>
              </div>
            </Show>

            <Show when="signed-out">
              <div className="flex items-center gap-4">
                <Link to="/login" className="text-sm font-semibold text-white hover:text-white/80">Sign In</Link>
              </div>
            </Show>
          </div>

          {/* Mobile Menu Button */}
          <div className="md:hidden flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => setIsPortalOpen(true)}
              className={cn(
                "flex items-center gap-1 px-2.5 py-1.5 rounded-xl font-black text-[10px] uppercase tracking-wider transition-all border",
                isAdultLocked
                  ? "bg-red-500/20 border-red-500/50 text-red-300"
                  : "bg-white/10 border-white/15 text-white"
              )}
              title="Parental Control Portal (+18)"
            >
              {isAdultLocked ? <Lock size={12} className="text-red-400" /> : <ShieldAlert size={12} className="text-amber-400" />}
              <span>{isAdultLocked ? '+18 Locked' : '+18'}</span>
            </button>

            <Show when="signed-in">
              <Link to="/order" className="relative p-2 text-white hover:text-white/80 transition-all">
                <ShoppingBag size={20} />
                {cartCount > 0 && (
                  <span className="absolute -top-1 -right-1 bg-primary text-white text-[10px] font-black w-5 h-5 rounded-full flex items-center justify-center border-2 border-[#2f2f2f]">
                    {cartCount}
                  </span>
                )}
              </Link>
            </Show>
            <button onClick={() => setIsOpen(!isOpen)} className="p-2 text-white/70 hover:text-white">
              {isOpen ? <X size={24} /> : <Menu size={24} />}
            </button>
          </div>
        </div>
      </div>

      {/* Mobile Menu */}
      <AnimatePresence>
        {isOpen && (
          <motion.div
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto' }}
            exit={{ opacity: 0, height: 0 }}
            className="md:hidden bg-[#2f2f2f] border-t border-white/10 overflow-hidden"
          >
            <div className="px-4 pt-2 pb-6 space-y-4">
              <Link to="/order" onClick={() => setIsOpen(false)} className="block text-lg font-medium text-white hover:text-white/80">Order Now</Link>
              <Show when="signed-in">
                <Link to="/track" onClick={() => setIsOpen(false)} className="block text-lg font-medium text-white hover:text-white/80">Track Order</Link>
              </Show>
              <Link to="/support" onClick={() => setIsOpen(false)} className="block text-lg font-medium text-white hover:text-white/80">Support</Link>
              <Link to="/join-us" onClick={() => setIsOpen(false)} className="block text-lg font-medium text-[#f58220] hover:text-[#f58220]/80 font-semibold">Join us!</Link>

              <button
                type="button"
                onClick={() => {
                  setIsOpen(false);
                  setIsPortalOpen(true);
                }}
                className="w-full flex items-center justify-between py-2.5 px-3 rounded-xl bg-white/5 border border-white/10 text-left text-white font-semibold"
              >
                <span className="flex items-center gap-2 text-base">
                  {isAdultLocked ? <Lock size={18} className="text-red-400" /> : <ShieldAlert size={18} className="text-amber-400" />}
                  Parental Control Portal
                </span>
                <span className={cn(
                  "px-2 py-0.5 rounded-md text-[10px] font-black uppercase tracking-wider",
                  isAdultLocked ? "bg-red-500 text-white" : "bg-white/15 text-amber-300"
                )}>
                  {isAdultLocked ? '+18 Locked' : 'Unlocked'}
                </span>
              </button>
              
              <Show when="signed-in">
                {isDriver && <Link to="/driver" onClick={() => setIsOpen(false)} className="block text-lg font-medium text-white hover:text-white/80">Driver Portal</Link>}
                {isDriverHq && <Link to="/driver-hq" onClick={() => setIsOpen(false)} className="block text-lg font-medium text-amber-300 hover:text-amber-200">HQ Driver Portal</Link>}
                {isRestaurant && <Link to="/restaurant" onClick={() => setIsOpen(false)} className="block text-lg font-medium text-white hover:text-white/80">Restaurant Portal</Link>}
                {isRentalContractor && <Link to="/rental-portal" onClick={() => setIsOpen(false)} className="block text-lg font-medium text-white hover:text-white/80">Rental Portal</Link>}
                {showFranchisePortal && (
                  <Link 
                    to="/franchise" 
                    onClick={(e) => {
                      setIsOpen(false);
                      handleFranchisePortalClick(e);
                    }} 
                    className="block text-lg font-medium text-white hover:text-white/80"
                  >
                    Franchise Portal
                  </Link>
                )}
                {isAdmin && <Link to="/calculator" onClick={() => setIsOpen(false)} className="block text-lg font-medium text-white hover:text-white/80">Calculator</Link>}
                {(isAdmin || isAccountant) && <Link to="/admin" onClick={() => setIsOpen(false)} className="block text-lg font-medium text-white hover:text-white/80">Owner Portal</Link>}
                <Link to="/profile" onClick={() => setIsOpen(false)} className="flex items-center gap-3 text-lg font-medium text-white group">
                  <div className="w-10 h-10 rounded-full bg-white/10 flex items-center justify-center text-white font-bold text-sm uppercase">
                    {profile?.firstName?.[0] || user?.displayName?.[0] || <UserIcon size={20} />}
                  </div>
                  <div className="flex flex-col">
                    <span className="font-bold text-white leading-tight">
                       {profile?.firstName ? `${profile.firstName} ${profile.lastName}` : user?.displayName || 'User'}
                    </span>
                    <span className="text-[10px] text-white/50 font-bold uppercase tracking-widest">My Profile</span>
                  </div>
                </Link>
                <button 
                  onClick={handleLogout}
                  className="w-full flex items-center gap-2 text-left py-2 text-lg font-medium text-red-600"
                >
                  <LogOut size={20} /> Sign Out
                </button>
              </Show>

              <Show when="signed-out">
                <div className="space-y-4 pt-2">
                  <Link to="/login" onClick={() => setIsOpen(false)} className="block w-full py-3 border border-white/20 text-white text-center rounded-xl font-medium">Sign In</Link>
                </div>
              </Show>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Parental Control Portal Modal - rendered via Portal to escape sticky nav transform/stacking context */}
      {typeof document !== 'undefined' && createPortal(
        <AnimatePresence>
          {isPortalOpen && (
            <div className="fixed inset-0 z-[99999] overflow-y-auto" style={{ isolation: 'isolate' }}>
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                className="fixed inset-0 bg-black/75 backdrop-blur-sm z-[99998]"
                onClick={() => setIsPortalOpen(false)}
              />

              <div className="fixed inset-0 z-[99999] flex min-h-full items-center justify-center p-4 overflow-y-auto pointer-events-none">
                <motion.div
                  initial={{ opacity: 0, scale: 0.95, y: 20 }}
                  animate={{ opacity: 1, scale: 1, y: 0 }}
                  exit={{ opacity: 0, scale: 0.95, y: 20 }}
                  className="relative w-full max-w-md bg-[#161616] text-white rounded-3xl shadow-2xl overflow-hidden border border-white/10 z-[100000] pointer-events-auto my-auto"
                >
                {/* Header */}
                <div className="flex items-center justify-between p-6 border-b border-white/10 bg-white/5">
                  <div className="flex items-center gap-3">
                    <div className={cn(
                      "w-11 h-11 rounded-2xl flex items-center justify-center font-black text-sm border",
                      isAdultLocked
                        ? "bg-red-500/20 border-red-500/40 text-red-400"
                        : "bg-amber-500/20 border-amber-500/40 text-amber-400"
                    )}>
                      +18
                    </div>
                    <div>
                      <h3 className="font-black text-lg text-white uppercase italic tracking-tight">
                        Parental Control Portal
                      </h3>
                      <p className="text-xs text-white/50 font-medium">
                        Restrict alcohol & +18 adult products
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setIsPortalOpen(false)}
                    className="p-2 hover:bg-white/10 rounded-full text-white/50 hover:text-white transition-colors cursor-pointer"
                  >
                    <X size={20} />
                  </button>
                </div>

                {/* Body */}
                <div className="p-6 space-y-6">
                  {/* Status Banner */}
                  <div className={cn(
                    "p-4 rounded-2xl border flex items-start gap-3.5",
                    isAdultLocked
                      ? "bg-red-500/10 border-red-500/30 text-red-200"
                      : "bg-emerald-500/10 border-emerald-500/30 text-emerald-200"
                  )}>
                    <div className={cn(
                      "p-2.5 rounded-xl shrink-0 mt-0.5",
                      isAdultLocked ? "bg-red-500/20 text-red-400" : "bg-emerald-500/20 text-emerald-400"
                    )}>
                      {isAdultLocked ? <Lock size={20} /> : <Unlock size={20} />}
                    </div>
                    <div className="space-y-1">
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-black uppercase tracking-wider">
                          {isAdultLocked ? '+18 Adult Products Locked' : '+18 Adult Products Unlocked'}
                        </span>
                      </div>
                      <p className="text-xs text-white/70 leading-relaxed">
                        {isAdultLocked
                          ? 'All products tagged as +18 (such as alcohol and age-restricted items) are currently hidden across the entire website.'
                          : 'Products tagged as +18 are currently visible. Set a 4-digit PIN below to lock and hide all adult-only products.'}
                      </p>
                      {isAdultLocked && lockSource === 'native_age_api' && (
                        <p className="text-[11px] font-bold text-amber-300 pt-1">
                          Locked automatically via Age Range verification.
                        </p>
                      )}
                    </div>
                  </div>

                  {pinError && (
                    <div className="p-3.5 rounded-2xl bg-red-500/15 border border-red-500/30 text-red-300 text-xs font-bold flex items-center gap-2">
                      <ShieldAlert size={16} className="shrink-0 text-red-400" />
                      <span>{pinError}</span>
                    </div>
                  )}

                  {pinSuccessMessage && (
                    <div className="p-3.5 rounded-2xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 text-xs font-bold flex items-center gap-2">
                      <CheckCircle2 size={16} className="shrink-0 text-emerald-400" />
                      <span>{pinSuccessMessage}</span>
                    </div>
                  )}

                  {/* PIN Form */}
                  {isAdultLocked && !hasPin ? (
                    <div className="space-y-4">
                      <p className="text-xs text-white/60 leading-relaxed">
                        Adult products were locked by the device Age Range API. You can set a 4-digit parental PIN to secure this lock, or unlock adult products below.
                      </p>
                      <button
                        type="button"
                        onClick={() => {
                          showAdultProducts('pin');
                          setPinSuccessMessage('Adult (+18) products have been unlocked.');
                        }}
                        className="w-full py-3.5 bg-white/10 hover:bg-white/15 text-white rounded-2xl font-black text-xs uppercase tracking-widest transition-all flex items-center justify-center gap-2 cursor-pointer"
                      >
                        <Unlock size={16} />
                        Unlock +18 Products
                      </button>
                    </div>
                  ) : (
                    <form onSubmit={handleParentalLockSubmit} className="space-y-4">
                      <div>
                        <label className="block text-[10px] font-black uppercase tracking-widest text-white/50 mb-2">
                          {isAdultLocked
                            ? 'Enter 4-Digit PIN to Unlock +18 Products'
                            : 'Create a 4-Digit PIN to Lock +18 Products'}
                        </label>
                        <div className="relative">
                          <div className="absolute inset-y-0 left-0 pl-4 flex items-center pointer-events-none text-white/40">
                            <KeyRound size={18} />
                          </div>
                          <input
                            type={showPin ? 'text' : 'password'}
                            inputMode="numeric"
                            pattern="[0-9]*"
                            maxLength={4}
                            value={pinInput}
                            onChange={(e) => {
                              const digitsOnly = e.target.value.replace(/\D/g, '').slice(0, 4);
                              setPinInput(digitsOnly);
                              setPinError(null);
                            }}
                            placeholder="••••"
                            className="w-full pl-11 pr-12 py-3.5 bg-black/60 border border-white/15 focus:border-[#f58220] rounded-2xl text-center font-mono text-2xl tracking-[0.6em] text-white outline-none transition-colors"
                            required
                          />
                          <button
                            type="button"
                            onClick={() => setShowPin(!showPin)}
                            className="absolute inset-y-0 right-0 pr-4 flex items-center text-white/40 hover:text-white cursor-pointer"
                          >
                            {showPin ? <EyeOff size={18} /> : <Eye size={18} />}
                          </button>
                        </div>
                        <p className="text-[11px] text-white/40 mt-2">
                          {isAdultLocked
                            ? 'Enter the same 4-digit PIN that was used to lock adult products.'
                            : 'Remember this 4-digit PIN — you will need the exact same PIN to unlock +18 products.'}
                        </p>
                      </div>

                      <button
                        type="submit"
                        disabled={pinInput.length !== 4}
                        className={cn(
                          "w-full py-4 rounded-2xl font-black text-xs uppercase tracking-widest transition-all flex items-center justify-center gap-2 shadow-lg cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed",
                          isAdultLocked
                            ? "bg-emerald-600 hover:bg-emerald-500 text-white shadow-emerald-600/20"
                            : "bg-red-600 hover:bg-red-500 text-white shadow-red-600/20"
                        )}
                      >
                        {isAdultLocked ? (
                          <>
                            <Unlock size={16} />
                            Unlock +18 Adult Products
                          </>
                        ) : (
                          <>
                            <Lock size={16} />
                            Lock +18 Adult Products
                          </>
                        )}
                      </button>
                    </form>
                  )}
                </div>
              </motion.div>
            </div>
          </div>
        )}
        </AnimatePresence>,
        document.body
      )}

      {/* Franchise Selector Modal */}
      {typeof document !== 'undefined' && createPortal(
        <AnimatePresence>
          {isFranchiseModalOpen && (
            <div className="fixed inset-0 z-[99999] overflow-y-auto" style={{ isolation: 'isolate' }}>
              {/* Backdrop */}
              <motion.div 
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                className="fixed inset-0 bg-black/60 backdrop-blur-sm z-[99998]"
                onClick={() => setIsFranchiseModalOpen(false)}
              />

              <div className="fixed inset-0 z-[99999] flex min-h-full items-center justify-center p-4 overflow-y-auto pointer-events-none">
                <motion.div 
                  initial={{ opacity: 0, scale: 0.95, y: 20 }}
                  animate={{ opacity: 1, scale: 1, y: 0 }}
                  exit={{ opacity: 0, scale: 0.95, y: 20 }}
                  className="relative w-full max-w-lg bg-white rounded-2xl shadow-2xl overflow-hidden border border-stone-200 z-[100000] pointer-events-auto my-auto"
                >
                {/* Header */}
                <div className="flex items-center justify-between p-5 border-b border-stone-100 bg-stone-50">
                  <div className="flex items-center gap-2.5">
                    <div className="p-2 bg-gradient-to-br from-[#f58220] to-[#f58220]/80 text-white rounded-xl">
                      <Building2 size={20} />
                    </div>
                    <div>
                      <h3 className="font-bold text-lg text-stone-900 tracking-tight">Select Franchise Portal</h3>
                      <p className="text-xs text-stone-500 font-medium">Choose a registered franchise to manage</p>
                    </div>
                  </div>
                  <button 
                    onClick={() => setIsFranchiseModalOpen(false)}
                    className="p-1.5 hover:bg-stone-200 rounded-lg text-stone-400 hover:text-stone-600 transition-colors"
                  >
                    <X size={20} />
                  </button>
                </div>

                {/* Content */}
                <div className="p-6 max-h-[60vh] overflow-y-auto space-y-4">
                  {loadingFranchises ? (
                    <div className="flex flex-col items-center justify-center py-12 gap-3">
                      <Loader2 className="animate-spin text-[#f58220]" size={36} />
                      <p className="text-sm font-semibold text-stone-500">Loading franchises...</p>
                    </div>
                  ) : franchises.length === 0 ? (
                    <div className="flex flex-col items-center justify-center py-12 text-center text-stone-500">
                      <Store size={40} className="text-stone-300 mb-2" />
                      <p className="font-semibold text-stone-700">No Franchises Registered</p>
                      <p className="text-xs text-stone-400 mt-1 max-w-xs">There are no franchise headquarters registered in the database.</p>
                    </div>
                  ) : (
                    <div className="space-y-2.5">
                      {franchises.map((f) => {
                        const isActive = activeSimulatedId === f.id;
                        return (
                          <button
                            key={f.id}
                            onClick={() => selectFranchise(f.id)}
                            className={`w-full text-left p-4 rounded-xl border transition-all duration-200 flex items-center justify-between group ${
                              isActive 
                                ? 'border-[#f58220] bg-[#f58220]/5 shadow-sm shadow-[#f58220]/10' 
                                : 'border-stone-200 hover:border-stone-400 hover:bg-stone-50'
                            }`}
                          >
                            <div className="flex items-center gap-3.5">
                              {f.imageUrl ? (
                                <img 
                                  src={f.imageUrl} 
                                  alt={f.name} 
                                  className="w-12 h-12 rounded-xl object-cover border border-stone-200"
                                  referrerPolicy="no-referrer"
                                />
                              ) : (
                                <div className="w-12 h-12 rounded-xl bg-stone-100 border border-stone-200 flex items-center justify-center text-stone-400">
                                  <Store size={22} />
                                </div>
                              )}
                              <div>
                                <div className="flex items-center gap-2">
                                  <span className="font-bold text-stone-800 text-sm tracking-tight group-hover:text-stone-900">
                                    {f.name}
                                  </span>
                                  {isActive && (
                                    <span className="bg-[#f58220]/10 text-[#f58220] text-[9px] font-black tracking-widest uppercase px-2 py-0.5 rounded-full border border-[#f58220]/20">
                                      Simulated
                                    </span>
                                  )}
                                </div>
                                <p className="text-xs text-stone-500 line-clamp-1 mt-0.5">
                                  {f.description || 'Franchise Headquarters'}
                                </p>
                              </div>
                            </div>
                            <ChevronRight 
                              size={18} 
                              className={`transition-transform duration-200 ${
                                isActive 
                                  ? 'text-[#f58220] translate-x-0.5' 
                                  : 'text-stone-400 group-hover:text-stone-600 group-hover:translate-x-0.5'
                              }`}
                            />
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Footer */}
                {activeSimulatedId && (
                  <div className="p-5 border-t border-stone-100 bg-stone-50 flex items-center justify-between">
                    <div className="text-xs font-semibold text-stone-500">
                      Currently viewing: <span className="text-[#f58220] font-bold">{franchises.find(f => f.id === activeSimulatedId)?.name || 'Franchise'}</span>
                    </div>
                    <button
                      onClick={clearSimulation}
                      className="px-4 py-2 bg-stone-100 text-stone-700 hover:bg-stone-200 border border-stone-200 text-xs font-bold rounded-xl transition-colors"
                    >
                      Clear Selection
                    </button>
                  </div>
                )}
              </motion.div>
            </div>
          </div>
        )}
        </AnimatePresence>,
        document.body
      )}
    </nav>
  );
}
