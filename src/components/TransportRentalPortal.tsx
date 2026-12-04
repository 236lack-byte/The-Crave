import React, { useEffect, useMemo, useState } from 'react';
import {
  collection,
  doc,
  onSnapshot,
  orderBy,
  query,
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  Bike,
  Calendar,
  CheckCircle2,
  Clock,
  CreditCard,
  DollarSign,
  Loader2,
  LogOut,
  Mail,
  Phone,
  Save,
  Search,
  Settings,
  ShieldCheck,
  Store,
  TriangleAlert,
  User,
  Wallet,
  XCircle,
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { useAuth, db, handleFirestoreError, OperationType } from '../firebase';
import {
  AuthorizedUser,
  Restaurant,
  TransportRentalContractor,
  TransportRentalPayment,
} from '../types';
import { cn, formatCurrency } from '../lib/utils';
import { useNativeStatusBarPadding } from '../hooks/useNativeStatusBarPadding';

const getMonthKey = (date: Date = new Date()): string => {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
};

const formatMonthLabel = (monthKey: string): string => {
  const parts = monthKey.split('-');
  if (parts.length !== 2) return monthKey;
  const year = Number(parts[0]);
  const monthIdx = Number(parts[1]) - 1;
  const d = new Date(year, monthIdx, 1);
  if (isNaN(d.getTime())) return monthKey;
  return d.toLocaleDateString('en-ZA', { month: 'long', year: 'numeric' });
};

export default function TransportRentalPortal() {
  const { user, profile, isAdmin, logout } = useAuth();
  const { isNativeWrapper, paddingPx } = useNativeStatusBarPadding();

  const [contractors, setContractors] = useState<TransportRentalContractor[]>([]);
  const [selectedContractorId, setSelectedContractorId] = useState<string>('');
  const [authUserInfo, setAuthUserInfo] = useState<AuthorizedUser | null>(null);
  const [restaurants, setRestaurants] = useState<Restaurant[]>([]);
  const [payments, setPayments] = useState<TransportRentalPayment[]>([]);
  const [loading, setLoading] = useState(true);

  const [activeTab, setActiveTab] = useState<'payments' | 'management'>('payments');
  const [selectedMonth, setSelectedMonth] = useState<string>(() => getMonthKey());
  const [statusFilter, setStatusFilter] = useState<'all' | 'paid' | 'unpaid'>('all');
  const [searchQuery, setSearchQuery] = useState('');

  // Management pricing & contact form state (defaulted at R200)
  const [monthlyRateBicycle, setMonthlyRateBicycle] = useState('200');
  const [monthlyRateScooter, setMonthlyRateScooter] = useState('200');
  const [contactName, setContactName] = useState('');
  const [contactEmail, setContactEmail] = useState('');
  const [contactPhone, setContactPhone] = useState('');
  const [isSavingSettings, setIsSavingSettings] = useState(false);
  const [saveMessage, setSaveMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Load authorized_users record if available for fallback contractorId matching
  useEffect(() => {
    if (!user?.email) return;
    const unsubAuth = onSnapshot(
      doc(db, 'authorized_users', user.email.toLowerCase()),
      (snap) => {
        if (snap.exists()) {
          setAuthUserInfo(snap.data() as AuthorizedUser);
        }
      },
      (error) => {
        console.warn('Could not listen to authorized_users for rental contractor:', error);
      }
    );
    return () => unsubAuth();
  }, [user?.email]);

  // Load transport contractors
  useEffect(() => {
    const qContractors = query(collection(db, 'transport_contractors'), orderBy('createdAt', 'desc'));
    const unsub = onSnapshot(
      qContractors,
      (snapshot) => {
        const list = snapshot.docs.map(
          (d) => ({ id: d.id, ...d.data() } as TransportRentalContractor)
        );
        setContractors(list);
        setLoading(false);
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, 'transport_contractors');
        setLoading(false);
      }
    );
    return () => unsub();
  }, []);

  // Resolve active contractor for signed-in user (or selected by admin)
  const activeContractor = useMemo<TransportRentalContractor | null>(() => {
    if (contractors.length === 0) return null;

    if (isAdmin && selectedContractorId) {
      const adminPicked = contractors.find((c) => c.id === selectedContractorId);
      if (adminPicked) return adminPicked;
    }

    const linkedId = profile?.contractorId || authUserInfo?.contractorId;
    if (linkedId) {
      const byId = contractors.find((c) => c.id === linkedId);
      if (byId) return byId;
    }

    const emailLower = user?.email?.trim().toLowerCase();
    if (emailLower) {
      const byEmail = contractors.find((c) => c.email?.trim().toLowerCase() === emailLower);
      if (byEmail) return byEmail;
    }

    if (isAdmin) {
      return contractors[0];
    }

    return null;
  }, [contractors, isAdmin, selectedContractorId, profile?.contractorId, authUserInfo?.contractorId, user?.email]);

  useEffect(() => {
    if (activeContractor) {
      setMonthlyRateBicycle(String(activeContractor.monthlyRateBicycle ?? 200));
      setMonthlyRateScooter(String(activeContractor.monthlyRateScooter ?? 200));
      setContactName(activeContractor.contactName || '');
      setContactEmail(activeContractor.email || '');
      setContactPhone(activeContractor.phone || '');
    }
  }, [
    activeContractor?.id,
    activeContractor?.monthlyRateBicycle,
    activeContractor?.monthlyRateScooter,
    activeContractor?.contactName,
    activeContractor?.email,
    activeContractor?.phone,
  ]);

  // Listen to restaurants assigned to this contractor
  useEffect(() => {
    if (!activeContractor?.id) {
      setRestaurants([]);
      return;
    }
    const qRestaurants = query(
      collection(db, 'restaurants'),
      where('transportContractorId', '==', activeContractor.id)
    );
    const unsub = onSnapshot(
      qRestaurants,
      (snapshot) => {
        const list = snapshot.docs.map((d) => ({ id: d.id, ...d.data() } as Restaurant));
        list.sort((a, b) => (a.name || '').localeCompare(b.name || ''));
        setRestaurants(list);
      },
      (error) => handleFirestoreError(error, OperationType.LIST, 'restaurants')
    );
    return () => unsub();
  }, [activeContractor?.id]);

  // Listen to payments made to this contractor
  useEffect(() => {
    if (!activeContractor?.id) {
      setPayments([]);
      return;
    }
    const qPayments = query(
      collection(db, 'transport_rental_payments'),
      where('contractorId', '==', activeContractor.id)
    );
    const unsub = onSnapshot(
      qPayments,
      (snapshot) => {
        const list = snapshot.docs.map(
          (d) => ({ id: d.id, ...d.data() } as TransportRentalPayment)
        );
        list.sort(
          (a, b) => new Date(b.paidAt || b.createdAt).getTime() - new Date(a.paidAt || a.createdAt).getTime()
        );
        setPayments(list);
      },
      (error) => handleFirestoreError(error, OperationType.LIST, 'transport_rental_payments')
    );
    return () => unsub();
  }, [activeContractor?.id]);

  const availableMonths = useMemo(() => {
    const now = new Date();
    const prev = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    const set = new Set<string>([getMonthKey(now), getMonthKey(prev), selectedMonth]);
    payments.forEach((p) => {
      if (p.billingMonth) set.add(p.billingMonth);
    });
    return Array.from(set).sort().reverse();
  }, [payments, selectedMonth]);

  // Combine assigned restaurants with payment status for selectedMonth
  const restaurantPaymentRows = useMemo(() => {
    if (!activeContractor) return [];
    return restaurants.map((rest) => {
      const payment = payments.find(
        (p) =>
          p.restaurantId === rest.id &&
          p.billingMonth === selectedMonth &&
          p.status === 'paid'
      );
      const vehicleType: 'bicycle' | 'scooter' =
        rest.transportRentalVehicleType ||
        (activeContractor.transportType === 'scooter' ? 'scooter' : 'bicycle');
      const units = Math.max(1, Number(rest.transportRentalUnits || 1));
      const unitPrice =
        vehicleType === 'scooter'
          ? Number(activeContractor.monthlyRateScooter ?? 200)
          : Number(activeContractor.monthlyRateBicycle ?? 200);
      const expectedAmount = unitPrice * units;

      return {
        restaurant: rest,
        payment: payment || null,
        isPaid: Boolean(payment),
        vehicleType,
        units,
        unitPrice,
        expectedAmount,
      };
    });
  }, [restaurants, payments, selectedMonth, activeContractor]);

  const filteredRows = useMemo(() => {
    return restaurantPaymentRows.filter((row) => {
      if (statusFilter === 'paid' && !row.isPaid) return false;
      if (statusFilter === 'unpaid' && row.isPaid) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.trim().toLowerCase();
        const matchName = (row.restaurant.name || '').toLowerCase().includes(q);
        const matchAddr = (row.restaurant.address || '').toLowerCase().includes(q);
        if (!matchName && !matchAddr) return false;
      }
      return true;
    });
  }, [restaurantPaymentRows, statusFilter, searchQuery]);

  const summary = useMemo(() => {
    const paidRows = restaurantPaymentRows.filter((r) => r.isPaid);
    const unpaidRows = restaurantPaymentRows.filter((r) => !r.isPaid);
    const collectedAmount = paidRows.reduce((sum, r) => sum + Number(r.payment?.amount || r.expectedAmount), 0);
    const outstandingAmount = unpaidRows.reduce((sum, r) => sum + Number(r.expectedAmount), 0);
    return {
      totalAssigned: restaurantPaymentRows.length,
      paidCount: paidRows.length,
      unpaidCount: unpaidRows.length,
      collectedAmount,
      outstandingAmount,
    };
  }, [restaurantPaymentRows]);

  const handleSavePricingAndSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeContractor) return;

    const bikePrice = Number(monthlyRateBicycle);
    const scooterPrice = Number(monthlyRateScooter);
    if (isNaN(bikePrice) || bikePrice < 0 || isNaN(scooterPrice) || scooterPrice < 0) {
      setSaveMessage({ type: 'error', text: 'Please enter valid non-negative prices in Rands.' });
      return;
    }

    setIsSavingSettings(true);
    setSaveMessage(null);
    try {
      await updateDoc(doc(db, 'transport_contractors', activeContractor.id), {
        monthlyRateBicycle: bikePrice,
        monthlyRateScooter: scooterPrice,
        contactName: contactName.trim(),
        email: contactEmail.trim().toLowerCase(),
        phone: contactPhone.trim(),
        updatedAt: new Date().toISOString(),
      });
      setSaveMessage({
        type: 'success',
        text: 'Monthly rental prices and contact details updated successfully.',
      });
    } catch (err: any) {
      console.error('Error updating contractor pricing:', err);
      setSaveMessage({
        type: 'error',
        text: err?.message || 'Failed to update contractor settings.',
      });
    } finally {
      setIsSavingSettings(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-[#111216] text-white flex items-center justify-center p-6">
        <div className="flex flex-col items-center gap-3 text-center">
          <Loader2 className="animate-spin text-[#f58220]" size={36} />
          <p className="text-xs font-bold uppercase tracking-widest text-white/50">
            Loading Transport Rental Portal...
          </p>
        </div>
      </div>
    );
  }

  if (!activeContractor) {
    return (
      <div className="min-h-screen bg-[#111216] text-white flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-white/5 border border-white/10 rounded-3xl p-8 text-center space-y-5">
          <div className="w-16 h-16 rounded-2xl bg-amber-500/15 border border-amber-500/30 text-amber-400 flex items-center justify-center mx-auto">
            <TriangleAlert size={30} />
          </div>
          <h1 className="text-2xl font-black uppercase tracking-tight">No Contractor Profile Linked</h1>
          <p className="text-sm text-white/60 leading-relaxed">
            Your account (<span className="text-white font-mono">{user?.email}</span>) is not currently linked to an active Transport Rental Contractor profile. Contact the platform owner to link your contractor account in Team Management.
          </p>
          <button
            type="button"
            onClick={() => logout()}
            className="w-full py-3 rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-xs font-black uppercase tracking-wider flex items-center justify-center gap-2 cursor-pointer"
          >
            <LogOut size={14} />
            Sign Out
          </button>
        </div>
      </div>
    );
  }

  return (
    <div
      className="min-h-screen bg-[#111216] text-white pb-16"
      style={isNativeWrapper ? { paddingTop: `${paddingPx}px` } : undefined}
    >
      {/* Header */}
      <header className="bg-[#181a20] border-b border-white/10 sticky top-0 z-30">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-4 flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex items-center gap-3.5">
            <div className="w-12 h-12 rounded-2xl bg-[#f58220]/15 border border-[#f58220]/30 text-[#f58220] flex items-center justify-center shrink-0">
              <Bike size={24} />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h1 className="text-xl sm:text-2xl font-black tracking-tight uppercase italic">
                  {activeContractor.name}
                </h1>
                <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                  {activeContractor.transportType === 'both'
                    ? 'Bicycle & Scooter'
                    : activeContractor.transportType === 'scooter'
                    ? 'Scooter Rentals'
                    : 'Bicycle Rentals'}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-white/55 mt-0.5">
                <span className="flex items-center gap-1 font-mono">
                  <CreditCard size={12} className="text-[#f58220]" />
                  Subaccount: <strong className="text-white/90">{activeContractor.paystackSubaccountCode || 'Not Set'}</strong>
                </span>
                <span className="flex items-center gap-1">
                  <Calendar size={12} className="text-amber-400" />
                  Settlement: <strong className="text-amber-300">Paid Once Per Month</strong>
                </span>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            {isAdmin && contractors.length > 1 && (
              <select
                value={activeContractor.id}
                onChange={(e) => setSelectedContractorId(e.target.value)}
                className="bg-black/40 border border-white/15 text-white text-xs font-bold rounded-xl px-3 py-2 outline-none focus:border-[#f58220]"
              >
                {contractors.map((c) => (
                  <option key={c.id} value={c.id} className="bg-stone-900">
                    Viewing: {c.name}
                  </option>
                ))}
              </select>
            )}

            <button
              type="button"
              onClick={() => logout()}
              className="px-3.5 py-2 rounded-xl bg-white/5 hover:bg-red-500/15 border border-white/10 hover:border-red-500/30 text-xs font-bold text-white/75 hover:text-red-300 transition-all flex items-center gap-1.5 cursor-pointer"
            >
              <LogOut size={14} />
              Sign Out
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-6xl mx-auto px-4 sm:px-6 pt-6 space-y-6">
        {/* Monthly Settlement Notice */}
        <div className="bg-gradient-to-r from-[#f58220]/15 via-amber-500/10 to-transparent border border-[#f58220]/30 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start sm:items-center gap-3">
            <ShieldCheck size={20} className="text-[#f58220] shrink-0 mt-0.5 sm:mt-0" />
            <div className="text-xs text-white/80 leading-relaxed">
              <strong className="text-white uppercase tracking-wider">Once-Per-Month Paystack Settlement:</strong>{' '}
              Restaurants renting your bicycles or scooters pay their monthly rental fee directly to your Paystack subaccount (<span className="font-mono text-amber-300">{activeContractor.paystackSubaccountCode}</span>) once every calendar month.
            </div>
          </div>
          <div className="shrink-0 text-right">
            <div className="text-[10px] font-black uppercase tracking-widest text-white/45">Current Rates</div>
            <div className="text-xs font-black text-amber-300 font-mono">
              {activeContractor.transportType === 'bicycle' && `🚲 ${formatCurrency(activeContractor.monthlyRateBicycle ?? 200)}/mo`}
              {activeContractor.transportType === 'scooter' && `🛵 ${formatCurrency(activeContractor.monthlyRateScooter ?? 200)}/mo`}
              {activeContractor.transportType === 'both' &&
                `🚲 ${formatCurrency(activeContractor.monthlyRateBicycle ?? 200)} · 🛵 ${formatCurrency(activeContractor.monthlyRateScooter ?? 200)}`}
            </div>
          </div>
        </div>

        {/* Navigation Tabs */}
        <div className="flex bg-white/5 border border-white/10 p-1 rounded-2xl max-w-fit">
          <button
            type="button"
            onClick={() => setActiveTab('payments')}
            className={cn(
              'px-5 py-2.5 rounded-xl text-xs sm:text-sm font-black uppercase tracking-wider flex items-center gap-2 transition-all cursor-pointer',
              activeTab === 'payments'
                ? 'bg-[#f58220] text-white shadow-lg'
                : 'text-white/60 hover:text-white'
            )}
          >
            <Wallet size={16} />
            Paid &amp; Unpaid Tracker
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('management')}
            className={cn(
              'px-5 py-2.5 rounded-xl text-xs sm:text-sm font-black uppercase tracking-wider flex items-center gap-2 transition-all cursor-pointer',
              activeTab === 'management'
                ? 'bg-[#f58220] text-white shadow-lg'
                : 'text-white/60 hover:text-white'
            )}
          >
            <Settings size={16} />
            Management &amp; Pricing
          </button>
        </div>

        <AnimatePresence mode="wait">
          {activeTab === 'payments' && (
            <motion.div
              key="payments"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              className="space-y-6"
            >
              {/* Month Selector & Summary KPIs */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-white/5 border border-white/10 rounded-2xl p-4">
                <div>
                  <h2 className="text-base font-black uppercase tracking-tight">
                    Billing Cycle: <span className="text-[#f58220]">{formatMonthLabel(selectedMonth)}</span>
                  </h2>
                  <p className="text-xs text-white/50">
                    Track which assigned restaurants have paid and which have not yet paid for this month.
                  </p>
                </div>
                <div className="flex items-center gap-2 flex-wrap">
                  <label className="text-[10px] font-black uppercase tracking-widest text-white/45">
                    Month:
                  </label>
                  <select
                    value={selectedMonth}
                    onChange={(e) => setSelectedMonth(e.target.value)}
                    className="bg-black/40 border border-white/15 rounded-xl px-3.5 py-2 text-xs font-bold text-white outline-none focus:border-[#f58220]"
                  >
                    {availableMonths.map((m) => (
                      <option key={m} value={m} className="bg-stone-900">
                        {formatMonthLabel(m)} ({m})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* KPI Cards */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="bg-white/5 border border-white/10 rounded-2xl p-4">
                  <div className="text-[10px] font-black uppercase tracking-widest text-white/45 flex items-center gap-1.5">
                    <Store size={13} className="text-[#f58220]" />
                    Assigned Restaurants
                  </div>
                  <div className="text-2xl font-black mt-2 font-mono">{summary.totalAssigned}</div>
                  <div className="text-[11px] text-white/45 mt-1">Renting transport from you</div>
                </div>

                <div className="bg-emerald-500/10 border border-emerald-500/25 rounded-2xl p-4">
                  <div className="text-[10px] font-black uppercase tracking-widest text-emerald-300 flex items-center gap-1.5">
                    <CheckCircle2 size={13} />
                    Paid This Month
                  </div>
                  <div className="text-2xl font-black mt-2 font-mono text-emerald-300">
                    {summary.paidCount} <span className="text-xs font-bold text-emerald-200/70">/ {summary.totalAssigned}</span>
                  </div>
                  <div className="text-xs font-bold text-emerald-300 mt-1 font-mono">
                    {formatCurrency(summary.collectedAmount)} collected
                  </div>
                </div>

                <div className="bg-red-500/10 border border-red-500/25 rounded-2xl p-4">
                  <div className="text-[10px] font-black uppercase tracking-widest text-red-300 flex items-center gap-1.5">
                    <XCircle size={13} />
                    Not Yet Paid
                  </div>
                  <div className="text-2xl font-black mt-2 font-mono text-red-300">
                    {summary.unpaidCount}
                  </div>
                  <div className="text-xs font-bold text-red-300 mt-1 font-mono">
                    {formatCurrency(summary.outstandingAmount)} outstanding
                  </div>
                </div>

                <div className="bg-white/5 border border-white/10 rounded-2xl p-4">
                  <div className="text-[10px] font-black uppercase tracking-widest text-amber-300 flex items-center gap-1.5">
                    <DollarSign size={13} />
                    Monthly Price (Default R200)
                  </div>
                  <div className="text-lg font-black mt-2 font-mono text-white">
                    {activeContractor.transportType === 'scooter'
                      ? formatCurrency(activeContractor.monthlyRateScooter ?? 200)
                      : formatCurrency(activeContractor.monthlyRateBicycle ?? 200)}
                  </div>
                  <div className="text-[11px] text-white/45 mt-1">
                    {activeContractor.transportType === 'both'
                      ? `Bicycle ${formatCurrency(activeContractor.monthlyRateBicycle ?? 200)} · Scooter ${formatCurrency(activeContractor.monthlyRateScooter ?? 200)}`
                      : 'Per unit / month'}
                  </div>
                </div>
              </div>

              {/* Filter & Search Bar */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-center gap-2 flex-wrap">
                  {[
                    { key: 'all', label: `All (${restaurantPaymentRows.length})` },
                    { key: 'paid', label: `Paid (${summary.paidCount})` },
                    { key: 'unpaid', label: `Did Not Pay (${summary.unpaidCount})` },
                  ].map((item) => (
                    <button
                      key={item.key}
                      type="button"
                      onClick={() => setStatusFilter(item.key as any)}
                      className={cn(
                        'px-4 py-2 rounded-xl text-xs font-black uppercase tracking-wider border transition-all cursor-pointer',
                        statusFilter === item.key
                          ? item.key === 'paid'
                            ? 'bg-emerald-500 text-stone-950 border-emerald-400'
                            : item.key === 'unpaid'
                            ? 'bg-red-500 text-white border-red-400'
                            : 'bg-[#f58220] text-white border-[#f58220]'
                          : 'bg-white/5 text-white/60 border-white/10 hover:text-white'
                      )}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>

                <div className="relative w-full sm:w-72">
                  <Search size={14} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-white/40" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search restaurant name or address..."
                    className="w-full pl-9 pr-4 py-2 rounded-xl bg-white/5 border border-white/10 text-xs text-white placeholder:text-white/35 outline-none focus:border-[#f58220]"
                  />
                </div>
              </div>

              {/* Restaurants List */}
              {restaurantPaymentRows.length === 0 ? (
                <div className="bg-white/5 border border-dashed border-white/15 rounded-3xl p-12 text-center space-y-2">
                  <Store size={36} className="mx-auto text-white/25" />
                  <h3 className="text-base font-black uppercase">No Restaurants Assigned Yet</h3>
                  <p className="text-xs text-white/50 max-w-md mx-auto">
                    Once the platform owner links restaurants to <strong>{activeContractor.name}</strong> in Owner Portal &gt; Restaurants Management, they will appear here automatically.
                  </p>
                </div>
              ) : filteredRows.length === 0 ? (
                <div className="bg-white/5 border border-white/10 rounded-3xl p-10 text-center text-sm text-white/50">
                  No restaurants match the selected filter.
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-3">
                  {filteredRows.map(({ restaurant, payment, isPaid, vehicleType, units, unitPrice, expectedAmount }) => (
                    <div
                      key={restaurant.id}
                      className={cn(
                        'rounded-2xl p-5 border flex flex-col md:flex-row md:items-center justify-between gap-4 transition-all',
                        isPaid
                          ? 'bg-emerald-500/5 border-emerald-500/25'
                          : 'bg-red-500/5 border-red-500/25'
                      )}
                    >
                      <div className="space-y-1.5 min-w-0">
                        <div className="flex items-center gap-2.5 flex-wrap">
                          <h3 className="text-base font-black text-white">{restaurant.name}</h3>
                          {isPaid ? (
                            <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider bg-emerald-500/20 text-emerald-300 border border-emerald-500/35 flex items-center gap-1">
                              <CheckCircle2 size={11} />
                              Paid
                            </span>
                          ) : (
                            <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider bg-red-500/20 text-red-300 border border-red-500/35 flex items-center gap-1">
                              <Clock size={11} />
                              Did Not Pay
                            </span>
                          )}
                          <span className="px-2 py-0.5 rounded-md text-[10px] font-bold uppercase bg-white/10 text-white/75">
                            {vehicleType === 'scooter' ? '🛵 Scooter' : '🚲 Bicycle'} × {units}
                          </span>
                        </div>

                        <p className="text-xs text-white/50 truncate">
                          {restaurant.address || 'No physical address recorded'}
                        </p>

                        {isPaid && payment ? (
                          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-emerald-200/80 pt-1">
                            <span>
                              Paid On:{' '}
                              <strong className="text-white">
                                {new Date(payment.paidAt).toLocaleDateString('en-ZA')}{' '}
                                {new Date(payment.paidAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                              </strong>
                            </span>
                            <span className="font-mono">
                              Ref: <strong className="text-white">{payment.paystackReference}</strong>
                            </span>
                            {payment.paidByEmail && (
                              <span>
                                By: <strong className="text-white">{payment.paidByEmail}</strong>
                              </span>
                            )}
                          </div>
                        ) : (
                          <div className="text-[11px] text-red-200/75 pt-1">
                            Monthly rental payment pending for <strong>{formatMonthLabel(selectedMonth)}</strong>. Gateway is active in this restaurant&apos;s portal.
                          </div>
                        )}
                      </div>

                      <div className="text-left md:text-right shrink-0">
                        <div className="text-[10px] font-black uppercase tracking-widest text-white/45">
                          {isPaid ? 'Amount Paid' : 'Monthly Fee Due'}
                        </div>
                        <div
                          className={cn(
                            'text-xl font-black font-mono mt-0.5',
                            isPaid ? 'text-emerald-300' : 'text-red-300'
                          )}
                        >
                          {formatCurrency(isPaid && payment ? payment.amount : expectedAmount)}
                        </div>
                        <div className="text-[10px] text-white/45 font-mono">
                          {units} × {formatCurrency(isPaid && payment ? payment.unitPrice : unitPrice)}/mo
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {/* Historical Payment Receipts */}
              {payments.length > 0 && (
                <div className="bg-white/5 border border-white/10 rounded-3xl p-6 space-y-4">
                  <h3 className="text-sm font-black uppercase tracking-wider text-white flex items-center gap-2">
                    <CreditCard size={16} className="text-[#f58220]" />
                    All Received Monthly Rental Payments ({payments.length})
                  </h3>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="text-[10px] font-black uppercase tracking-wider text-white/40 border-b border-white/10">
                        <tr>
                          <th className="py-2.5 pr-4">Restaurant</th>
                          <th className="py-2.5 pr-4">Month</th>
                          <th className="py-2.5 pr-4">Transport</th>
                          <th className="py-2.5 pr-4">Paystack Ref</th>
                          <th className="py-2.5 pr-4">Paid Date</th>
                          <th className="py-2.5 text-right">Amount</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-white/5">
                        {payments.map((p) => (
                          <tr key={p.id} className="hover:bg-white/5">
                            <td className="py-3 pr-4 font-bold text-white">{p.restaurantName}</td>
                            <td className="py-3 pr-4 text-amber-300 font-semibold">
                              {p.billingMonthLabel || formatMonthLabel(p.billingMonth)}
                            </td>
                            <td className="py-3 pr-4 capitalize text-white/75">
                              {p.vehicleType} × {p.units}
                            </td>
                            <td className="py-3 pr-4 font-mono text-white/60">{p.paystackReference}</td>
                            <td className="py-3 pr-4 text-white/60">
                              {new Date(p.paidAt).toLocaleDateString('en-ZA')}
                            </td>
                            <td className="py-3 text-right font-mono font-black text-emerald-300">
                              {formatCurrency(p.amount)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </motion.div>
          )}

          {activeTab === 'management' && (
            <motion.div
              key="management"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              className="max-w-3xl space-y-6"
            >
              <form
                onSubmit={handleSavePricingAndSettings}
                className="bg-white/5 border border-white/10 rounded-3xl p-6 sm:p-8 space-y-6"
              >
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-white/10 pb-4">
                  <div>
                    <h2 className="text-xl font-black uppercase tracking-tight">
                      Rental Pricing &amp; Contractor Management
                    </h2>
                    <p className="text-xs text-white/55 mt-1">
                      Configure your monthly transport rental pricing (defaulted to R200) and contact details. Changes update restaurant payment gateways immediately.
                    </p>
                  </div>
                  <span className="px-3 py-1 rounded-full bg-amber-500/15 border border-amber-500/30 text-amber-300 text-[10px] font-black uppercase tracking-wider self-start">
                    Paid Once / Month
                  </span>
                </div>

                {saveMessage && (
                  <div
                    className={cn(
                      'p-3.5 rounded-xl text-xs font-bold border flex items-center justify-between',
                      saveMessage.type === 'success'
                        ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300'
                        : 'bg-red-500/15 border-red-500/30 text-red-300'
                    )}
                  >
                    <span>{saveMessage.text}</span>
                    <button
                      type="button"
                      onClick={() => setSaveMessage(null)}
                      className="text-white/50 hover:text-white cursor-pointer"
                    >
                      ✕
                    </button>
                  </div>
                )}

                <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                  {(activeContractor.transportType === 'bicycle' ||
                    activeContractor.transportType === 'both') && (
                    <div className="bg-black/30 border border-white/10 rounded-2xl p-4 space-y-2">
                      <label className="block text-[10px] font-black uppercase tracking-widest text-amber-300">
                        🚲 Bicycle Monthly Rental Price (R)
                      </label>
                      <input
                        type="number"
                        min="0"
                        step="1"
                        value={monthlyRateBicycle}
                        onChange={(e) => setMonthlyRateBicycle(e.target.value)}
                        className="w-full px-4 py-2.5 rounded-xl bg-white/5 border border-white/15 text-base font-black font-mono text-white outline-none focus:border-[#f58220]"
                        placeholder="200"
                      />
                      <p className="text-[11px] text-white/45">
                        Default rate is R200 per bicycle per month.
                      </p>
                    </div>
                  )}

                  {(activeContractor.transportType === 'scooter' ||
                    activeContractor.transportType === 'both') && (
                    <div className="bg-black/30 border border-white/10 rounded-2xl p-4 space-y-2">
                      <label className="block text-[10px] font-black uppercase tracking-widest text-blue-300">
                        🛵 Scooter Monthly Rental Price (R)
                      </label>
                      <input
                        type="number"
                        min="0"
                        step="1"
                        value={monthlyRateScooter}
                        onChange={(e) => setMonthlyRateScooter(e.target.value)}
                        className="w-full px-4 py-2.5 rounded-xl bg-white/5 border border-white/15 text-base font-black font-mono text-white outline-none focus:border-[#f58220]"
                        placeholder="200"
                      />
                      <p className="text-[11px] text-white/45">
                        Default rate is R200 per scooter per month.
                      </p>
                    </div>
                  )}
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-2">
                  <div>
                    <label className="block text-[10px] font-black uppercase tracking-widest text-white/45 mb-1.5 flex items-center gap-1">
                      <User size={11} /> Contact Person
                    </label>
                    <input
                      type="text"
                      value={contactName}
                      onChange={(e) => setContactName(e.target.value)}
                      className="w-full px-3.5 py-2.5 rounded-xl bg-white/5 border border-white/10 text-xs font-bold text-white outline-none focus:border-[#f58220]"
                      placeholder="Full Name"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-black uppercase tracking-widest text-white/45 mb-1.5 flex items-center gap-1">
                      <Mail size={11} /> Portal Email
                    </label>
                    <input
                      type="email"
                      value={contactEmail}
                      onChange={(e) => setContactEmail(e.target.value)}
                      className="w-full px-3.5 py-2.5 rounded-xl bg-white/5 border border-white/10 text-xs font-bold text-white outline-none focus:border-[#f58220]"
                      placeholder="contractor@gmail.com"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-black uppercase tracking-widest text-white/45 mb-1.5 flex items-center gap-1">
                      <Phone size={11} /> Contact Phone
                    </label>
                    <input
                      type="text"
                      value={contactPhone}
                      onChange={(e) => setContactPhone(e.target.value)}
                      className="w-full px-3.5 py-2.5 rounded-xl bg-white/5 border border-white/10 text-xs font-bold text-white outline-none focus:border-[#f58220]"
                      placeholder="082 000 0000"
                    />
                  </div>
                </div>

                <div className="p-4 rounded-2xl bg-black/35 border border-white/10 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <div className="text-[10px] font-black uppercase tracking-widest text-white/45">
                      Registered Paystack Subaccount
                    </div>
                    <div className="text-sm font-black font-mono text-emerald-300 mt-0.5">
                      {activeContractor.paystackSubaccountCode || 'Pending Subaccount'}
                    </div>
                    <p className="text-[11px] text-white/45 mt-0.5">
                      Managed by the Platform Owner in Owner Portal &gt; Settings &gt; Transport Rental Service.
                    </p>
                  </div>
                  <button
                    type="submit"
                    disabled={isSavingSettings}
                    className="px-6 py-3 rounded-xl bg-[#f58220] hover:opacity-90 text-white font-black text-xs uppercase tracking-wider flex items-center justify-center gap-2 transition-all cursor-pointer disabled:opacity-50 shrink-0"
                  >
                    {isSavingSettings ? <Loader2 size={15} className="animate-spin" /> : <Save size={15} />}
                    {isSavingSettings ? 'Saving...' : 'Save Prices & Settings'}
                  </button>
                </div>
              </form>
            </motion.div>
          )}
        </AnimatePresence>
      </main>
    </div>
  );
}
