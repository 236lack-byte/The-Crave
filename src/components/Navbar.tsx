import { useAuth, Show } from '../firebase';
import { useCart } from '../context/CartContext';
import { Link, useNavigate } from 'react-router-dom';
import { Menu, X, LogOut, User as UserIcon, ChevronDown, ShoppingBag, Compass, Building2, ChevronRight, Store, Loader2 } from 'lucide-react';
import React, { useState, useEffect } from 'react';
import { collection, query, where, onSnapshot } from 'firebase/firestore';
import { db } from '../firebase';
import { Restaurant } from '../types';
import { motion, AnimatePresence } from 'motion/react';
import logo from '../assets/images/the_crave_logo_1779111721398.png';

export default function Navbar() {
  const { user, profile, isAdmin, isDriver, isRestaurant, isOwner, logout } = useAuth();
  const { cart } = useCart();
  const [isOpen, setIsOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [isFranchiseModalOpen, setIsFranchiseModalOpen] = useState(false);
  const [franchises, setFranchises] = useState<Restaurant[]>([]);
  const [loadingFranchises, setLoadingFranchises] = useState(false);
  const navigate = useNavigate();

  const cartCount = cart.reduce((total, item) => total + item.quantity, 0);

  const showFranchisePortal = isOwner || isAdmin || profile?.role === 'franchise';
  const activeSimulatedId = typeof window !== 'undefined' ? (localStorage.getItem('admin_simulated_franchise_id') || localStorage.getItem('admin_franchise_id')) : null;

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

  return (
    <nav className="sticky top-0 z-50 bg-[#2f2f2f] border-b border-white/10 shadow-sm">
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
              {isRestaurant && <Link to="/restaurant" className="text-white hover:text-white/80 font-semibold text-sm">Restaurant Portal</Link>}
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
              {isAdmin && <Link to="/admin" className="text-white hover:text-white/80 font-semibold text-sm">Owner Portal</Link>}
              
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
          <div className="md:hidden flex items-center gap-4">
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
              
              <Show when="signed-in">
                {isDriver && <Link to="/driver" onClick={() => setIsOpen(false)} className="block text-lg font-medium text-white hover:text-white/80">Driver Portal</Link>}
                {isRestaurant && <Link to="/restaurant" onClick={() => setIsOpen(false)} className="block text-lg font-medium text-white hover:text-white/80">Restaurant Portal</Link>}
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
                {isAdmin && <Link to="/admin" onClick={() => setIsOpen(false)} className="block text-lg font-medium text-white hover:text-white/80">Admin</Link>}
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

      {/* Franchise Selector Modal */}
      <AnimatePresence>
        {isFranchiseModalOpen && (
          <div className="fixed inset-0 z-50 overflow-y-auto">
            {/* Backdrop */}
            <motion.div 
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="fixed inset-0 bg-black/60 backdrop-blur-sm"
              onClick={() => setIsFranchiseModalOpen(false)}
            />

            <div className="flex min-h-full items-center justify-center p-4">
              <motion.div 
                initial={{ opacity: 0, scale: 0.95, y: 20 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.95, y: 20 }}
                className="relative w-full max-w-lg bg-white rounded-2xl shadow-2xl overflow-hidden border border-stone-200 z-10"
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
      </AnimatePresence>
    </nav>
  );
}
