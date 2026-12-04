import React, { useState } from 'react';
import { 
  Calculator, 
  User, 
  Store, 
  Plus, 
  Trash2, 
  RefreshCw, 
  TrendingUp, 
  HelpCircle, 
  ChevronDown,
  ChevronUp,
  Info
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { PAYSTACK_PLATFORM_FEE_SHARE_RATIO, PAYSTACK_RESTAURANT_FEE_SHARE_RATIO } from '../lib/payouts';

// Custom format helper for Rands (ZAR)
const formatZAR = (amount: number) => {
  return new Intl.NumberFormat('en-ZA', {
    style: 'currency',
    currency: 'ZAR',
  }).format(amount);
};

interface OrderInput {
  id: number;
  subtotal: number;
  deliveryFee: number;
  serviceFee: number;
  paymentMethod: 'online' | 'cash';
}

export default function FormulaCalculator() {
  // ==========================================
  // 1. UNIFIED ONE-SOURCE ORDERS STATE
  // ==========================================
  const [orders, setOrders] = useState<OrderInput[]>([
    { id: 1, subtotal: 160, deliveryFee: 15, serviceFee: 10, paymentMethod: 'online' },
    { id: 2, subtotal: 280, deliveryFee: 15, serviceFee: 10, paymentMethod: 'online' },
  ]);

  const [distance, setDistance] = useState<number>(5.5);
  const [driverKmRate, setDriverKmRate] = useState<number>(6);
  const [driverKmAllowance, setDriverKmAllowance] = useState<number>(3);

  // ==========================================
  // 2. RESTAURANT CONFIGURATION VARIABLES
  // ==========================================
  const [restCommissionRate, setRestCommissionRate] = useState<number>(18);
  const [restBatchDiscount, setRestBatchDiscount] = useState<number>(3);
  const [applyBatchDiscount, setApplyBatchDiscount] = useState<boolean>(true);
  const [restCardFeeMode, setRestCardFeeMode] = useState<'percentage' | 'paystack' | 'none'>('paystack');
  const [restMerchantCardRate, setRestMerchantCardRate] = useState<number>(2.5); // Optional flat merchant fee mode
  
  // Paystack parameters (Default to Ozow EFT & Capitec Pay: 2.0% + R0.00 flat fee, excl. 15% VAT)
  const [paystackPercentage, setPaystackPercentage] = useState<number>(2.0);
  const [paystackFlat, setPaystackFlat] = useState<number>(0);
  const [paystackVat, setPaystackVat] = useState<number>(15);
  const [paystackRestaurantSplitPct, setPaystackRestaurantSplitPct] = useState<number>(
    Math.round(PAYSTACK_RESTAURANT_FEE_SHARE_RATIO * 100)
  );
  const paystackPlatformSplitPct = Math.max(0, 100 - paystackRestaurantSplitPct);

  // ==========================================
  // 3. COURIER (DRIVER) CONFIGURATION VARIABLES
  // ==========================================
  const [driverSingleSmallBase, setDriverSingleSmallBase] = useState<number>(25);
  const [driverSingleLargeBase, setDriverSingleLargeBase] = useState<number>(30);
  const [driverBatchBase, setDriverBatchBase] = useState<number>(30);
  const [driverBatchIncrement, setDriverBatchIncrement] = useState<number>(15);
  const [driverSmallOrderBonus, setDriverSmallOrderBonus] = useState<number>(5);
  const [driverSmallOrderThreshold, setDriverSmallOrderThreshold] = useState<number>(150);
  const [driverPremiumBonus, setDriverPremiumBonus] = useState<number>(5);
  const [driverPremiumThreshold, setDriverPremiumThreshold] = useState<number>(242);

  // Accordion Toggles
  const [restaurantSettingsOpen, setRestaurantSettingsOpen] = useState<boolean>(true);
  const [driverSettingsOpen, setDriverSettingsOpen] = useState<boolean>(false);

  // Selected Detail Tab on the Right Panel
  const [activeReportTab, setActiveReportTab] = useState<'platform' | 'restaurant' | 'driver'>('platform');

  // ==========================================
  // 4. ACTION HANDLERS FOR UNIFIED ORDERS
  // ==========================================
  const addOrder = () => {
    const nextId = orders.length > 0 ? Math.max(...orders.map(o => o.id)) + 1 : 1;
    setOrders([
      ...orders,
      { id: nextId, subtotal: 150, deliveryFee: 15, serviceFee: 10, paymentMethod: 'online' }
    ]);
  };

  const removeOrder = (id: number) => {
    if (orders.length <= 1) return;
    setOrders(orders.filter(o => o.id !== id));
  };

  const updateOrder = (id: number, field: keyof OrderInput, value: any) => {
    setOrders(orders.map(o => {
      if (o.id === id) {
        return { ...o, [field]: value };
      }
      return o;
    }));
  };

  // ==========================================
  // 5. CALCULATIONS CORE ENGINE (ONE SOURCE)
  // ==========================================
  
  // Paystack transaction cost calculator
  const calculatePaystackFeeValue = (amount: number) => {
    if (amount <= 0) return 0;
    const baseFee = amount * (paystackPercentage / 100) + paystackFlat;
    const withVat = baseFee * (1 + paystackVat / 100);
    return Math.round(withVat * 100) / 100;
  };

  const extraKm = Math.max(0, distance - driverKmAllowance);
  const extraDistancePayout = extraKm * driverKmRate;
  const orderExtraDistance = orders.length > 0 ? (extraDistancePayout / orders.length) : 0;

  // RESTAURANT CALCULATIONS
  const calculateRestaurantPayouts = () => {
    const activeCommissionRate = (applyBatchDiscount && orders.length > 1)
      ? Math.max(0, restCommissionRate - restBatchDiscount)
      : restCommissionRate;

    const orderPayouts = orders.map(order => {
      const commissionAmount = order.subtotal * (activeCommissionRate / 100);
      
      let cardFee = 0;
      if (order.paymentMethod === 'online') {
        if (restCardFeeMode === 'percentage') {
          cardFee = order.subtotal * (restMerchantCardRate / 100);
        } else if (restCardFeeMode === 'paystack') {
          // Paystack charges on the entire transaction (subtotal + deliveryFee + serviceFee + orderExtraDistance)
          // Current live split: 65% Platform / 35% Restaurant (configurable via paystackRestaurantSplitPct)
          const fullGatewayFee = calculatePaystackFeeValue(order.subtotal + order.deliveryFee + order.serviceFee + orderExtraDistance);
          cardFee = Math.round(fullGatewayFee * (paystackRestaurantSplitPct / 100) * 100) / 100;
        }
      }

      const netPayout = Math.max(0, order.subtotal - commissionAmount - cardFee);

      return {
        orderId: order.id,
        subtotal: order.subtotal,
        deliveryFee: order.deliveryFee,
        serviceFee: order.serviceFee,
        commissionAmount,
        cardFee,
        netPayout
      };
    });

    const totalRestaurantPayout = orderPayouts.reduce((sum, o) => sum + o.netPayout, 0);
    const totalCommissionsEarned = orderPayouts.reduce((sum, o) => sum + o.commissionAmount, 0);
    const totalMerchantCardFees = orderPayouts.reduce((sum, o) => sum + o.cardFee, 0);

    return {
      activeCommissionRate,
      orderPayouts,
      totalRestaurantPayout,
      totalCommissionsEarned,
      totalMerchantCardFees
    };
  };

  const restResult = calculateRestaurantPayouts();

  // DRIVER (COURIER) CALCULATIONS
  const calculateDriverPayout = () => {
    let basePayout = 0;
    let smallOrderBonus = 0;
    let premiumBonus = 0;
    
    const n = orders.length;
    if (n === 1) {
      const sub = orders[0]?.subtotal || 0;
      basePayout = sub < driverSmallOrderThreshold ? driverSingleSmallBase : driverSingleLargeBase;
    } else if (n > 1) {
      basePayout = driverBatchBase + driverBatchIncrement * (n - 1);
      
      const hasSmallOrder = orders.some(o => o.subtotal < driverSmallOrderThreshold);
      const hasPremiumOrder = orders.some(o => o.subtotal >= driverPremiumThreshold);
      
      if (hasSmallOrder) smallOrderBonus = driverSmallOrderBonus;
      if (hasPremiumOrder) premiumBonus = driverPremiumBonus;
    }

    const totalDriverPayout = basePayout + smallOrderBonus + premiumBonus + extraDistancePayout;

    return {
      basePayout,
      smallOrderBonus,
      premiumBonus,
      extraKm,
      extraDistancePayout,
      totalDriverPayout
    };
  };

  const driverResult = calculateDriverPayout();

  // PLATFORM & WATERFALL CALCULATIONS
  const calculatePlatformLeftover = () => {
    const totalCustomerPaid = orders.reduce((sum, o) => sum + o.subtotal + o.deliveryFee + o.serviceFee + orderExtraDistance, 0);
    
    // Gateway real costs (what Paystack actually charges the platform for all online payments)
    const totalPaystackGatewayCost = orders.reduce((sum, o) => {
      if (o.paymentMethod === 'online') {
        return sum + calculatePaystackFeeValue(o.subtotal + o.deliveryFee + o.serviceFee + orderExtraDistance);
      }
      return sum;
    }, 0);

    // Platform Net Leftover formula:
    // Total Customer Paid - Restaurant Payout - Driver Payout - Paystack Gateway Cost
    const platformLeftover = totalCustomerPaid - restResult.totalRestaurantPayout - driverResult.totalDriverPayout - totalPaystackGatewayCost;

    return {
      totalCustomerPaid,
      totalPaystackGatewayCost,
      platformLeftover
    };
  };

  const platformResult = calculatePlatformLeftover();

  return (
    <div className="max-w-7xl mx-auto px-4 py-8 md:py-12" id="formula-calculator-container">
      {/* Title & Header Banner */}
      <div className="mb-10 text-center md:text-left flex flex-col md:flex-row md:items-center justify-between gap-6 border-b border-stone-200 pb-8">
        <div>
          <div className="inline-flex items-center gap-2 px-3 py-1 bg-[#f58220]/10 text-[#f58220] rounded-full text-xs font-black tracking-wider uppercase mb-3">
            <Calculator size={14} /> Master Billing Calculator
          </div>
          <h1 className="text-3xl md:text-4xl font-extrabold tracking-tight text-stone-900">
            Formula <span className="text-[#f58220]">Calculator</span>
          </h1>
          <p className="text-sm text-stone-500 mt-1.5 max-w-2xl">
            A single unified ledger engine. Enter your restaurant order subtotals and delivery runs once; watch the amount flow dynamically through restaurant commissions, driver bonuses, and gateway rules to verify exact platform leftovers instantly.
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        {/* Left Column: Variable Configuration Panels */}
        <div className="lg:col-span-7 space-y-6">
          
          {/* Section 1: Unified Restaurant Orders Setup (THE ONE SOURCE) */}
          <div className="bg-white rounded-2xl border border-stone-200 shadow-sm overflow-hidden">
            <div className="bg-stone-50 border-b border-stone-200 px-6 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Store size={18} className="text-[#f58220]" />
                <h2 className="font-bold text-sm text-stone-800 uppercase tracking-wider">Restaurant Orders Setup (Source of Truth)</h2>
              </div>
              <div className="flex items-center justify-between sm:justify-end gap-4 w-full sm:w-auto">
                {/* Batch Toggle */}
                <label className="flex items-center gap-2 cursor-pointer text-xs font-bold text-stone-600 select-none bg-stone-100 px-3 py-1.5 rounded-xl border border-stone-200/60 hover:bg-stone-200/50 transition-colors">
                  <input
                    type="checkbox"
                    checked={applyBatchDiscount}
                    onChange={e => setApplyBatchDiscount(e.target.checked)}
                    className="w-4 h-4 rounded text-[#f58220] accent-[#f58220] cursor-pointer"
                  />
                  <span>Batch Orders {applyBatchDiscount && orders.length > 1 ? `(Active: -${restBatchDiscount}%)` : ''}</span>
                </label>
                <button 
                  onClick={addOrder}
                  className="flex items-center gap-1.5 px-3 py-1.5 bg-[#f58220] text-white text-xs font-bold rounded-xl hover:opacity-90 transition-opacity shadow-sm shrink-0"
                >
                  <Plus size={14} /> Add Order
                </button>
              </div>
            </div>

            <div className="p-6 space-y-4">
              {orders.map((order, idx) => (
                <div 
                  key={order.id} 
                  className="p-4 bg-stone-50/60 rounded-xl border border-stone-100 relative group flex flex-col md:flex-row gap-4 items-center justify-between"
                >
                  <div className="absolute top-3 left-3 bg-stone-200 text-stone-700 text-[10px] font-black w-5 h-5 rounded-full flex items-center justify-center">
                    {idx + 1}
                  </div>

                  <div className="w-full grid grid-cols-1 sm:grid-cols-4 gap-3 pl-6 pt-1 flex-1">
                    <div>
                      <label className="block text-[10px] font-bold text-stone-500 uppercase mb-1">Subtotal (Food ZAR)</label>
                      <div className="relative">
                        <span className="absolute left-2 top-2.5 text-stone-400 text-xs font-bold">R</span>
                        <input
                          type="number"
                          value={order.subtotal}
                          onChange={e => updateOrder(order.id, 'subtotal', Math.max(0, Number(e.target.value)))}
                          className="w-full pl-5 pr-1 py-2 border border-stone-200 rounded-lg text-xs font-bold focus:border-[#f58220] outline-none bg-white"
                        />
                      </div>
                    </div>
                    <div>
                      <label className="block text-[10px] font-bold text-stone-500 uppercase mb-1">Delivery Fee</label>
                      <div className="relative">
                        <span className="absolute left-2 top-2.5 text-stone-400 text-xs font-bold">R</span>
                        <input
                          type="number"
                          value={order.deliveryFee}
                          onChange={e => updateOrder(order.id, 'deliveryFee', Math.max(0, Number(e.target.value)))}
                          className="w-full pl-5 pr-1 py-2 border border-stone-200 rounded-lg text-xs font-bold focus:border-[#f58220] outline-none bg-white"
                        />
                      </div>
                    </div>
                    <div>
                      <label className="block text-[10px] font-bold text-stone-500 uppercase mb-1" title="Platform service fee per order">Service Fee</label>
                      <div className="relative">
                        <span className="absolute left-2 top-2.5 text-stone-400 text-xs font-bold">R</span>
                        <input
                          type="number"
                          value={order.serviceFee}
                          onChange={e => updateOrder(order.id, 'serviceFee', Math.max(0, Number(e.target.value)))}
                          className="w-full pl-5 pr-1 py-2 border border-stone-200 rounded-lg text-xs font-bold focus:border-[#f58220] outline-none bg-white"
                        />
                      </div>
                    </div>
                    <div>
                      <label className="block text-[10px] font-bold text-stone-500 uppercase mb-1">Payment Method</label>
                      <select
                        value={order.paymentMethod}
                        onChange={e => updateOrder(order.id, 'paymentMethod', e.target.value as any)}
                        className="w-full px-1 py-2 border border-stone-200 rounded-lg text-xs font-bold focus:border-[#f58220] outline-none bg-white cursor-pointer h-[34px]"
                      >
                        <option value="online">Online (Paystack)</option>
                        <option value="cash">Cash</option>
                      </select>
                    </div>
                  </div>

                  {orders.length > 1 && (
                    <button
                      onClick={() => removeOrder(order.id)}
                      className="p-2 text-stone-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg transition-colors md:self-end mt-2 md:mt-0"
                      title="Remove Order"
                    >
                      <Trash2 size={16} />
                    </button>
                  )}
                </div>
              ))}

              {/* Shared Travel Run Parameters */}
              <div className="border-t border-stone-100 pt-5 mt-2">
                <h3 className="text-xs font-bold text-stone-700 uppercase mb-3 tracking-wider">Delivery Distance & Rates</h3>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  <div>
                    <label className="block text-[10px] font-bold text-stone-500 mb-1 uppercase">Run Distance (km)</label>
                    <input
                      type="number"
                      step="0.1"
                      value={distance}
                      onChange={e => setDistance(Math.max(0, Number(e.target.value)))}
                      className="w-full px-3 py-2 border border-stone-200 rounded-xl text-xs font-bold focus:border-[#f58220] outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold text-stone-500 mb-1 uppercase" title="Charged directly to the customer as distance surcharge past the free km allowance">Driver KM Rate (ZAR)</label>
                    <input
                      type="number"
                      value={driverKmRate}
                      onChange={e => setDriverKmRate(Math.max(0, Number(e.target.value)))}
                      className="w-full px-3 py-2 border border-stone-200 rounded-xl text-xs font-bold focus:border-[#f58220] outline-none"
                    />
                    <p className="text-[9px] text-stone-400 mt-1 leading-normal font-semibold">Charged to customer as extra distance surcharge.</p>
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold text-stone-500 mb-1 uppercase">Free KM Allowance</label>
                    <input
                      type="number"
                      value={driverKmAllowance}
                      onChange={e => setDriverKmAllowance(Math.max(0, Number(e.target.value)))}
                      className="w-full px-3 py-2 border border-stone-200 rounded-xl text-xs font-bold focus:border-[#f58220] outline-none"
                    />
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Section 2: Collapsible Restaurant & Gateway Settings */}
          <div className="bg-white rounded-2xl border border-stone-200 shadow-sm overflow-hidden">
            <button
              onClick={() => setRestaurantSettingsOpen(!restaurantSettingsOpen)}
              className="w-full bg-stone-50 border-b border-stone-200 px-6 py-4 flex items-center justify-between text-left focus:outline-none"
            >
              <div className="flex items-center gap-2">
                <TrendingUp size={18} className="text-[#f58220]" />
                <h2 className="font-bold text-sm text-stone-800 uppercase tracking-wider">Restaurant & Gateway Conditions</h2>
              </div>
              <span className="text-stone-400">
                {restaurantSettingsOpen ? <ChevronUp size={18} /> : <ChevronDown size={18} />}
              </span>
            </button>

            <AnimatePresence initial={false}>
              {restaurantSettingsOpen && (
                <motion.div
                  initial={{ height: 0, opacity: 0 }}
                  animate={{ height: "auto", opacity: 1 }}
                  exit={{ height: 0, opacity: 0 }}
                  transition={{ duration: 0.2 }}
                  className="overflow-hidden"
                >
                  <div className="p-6 space-y-6">
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                      <div>
                        <label className="block text-[11px] font-bold text-stone-500 uppercase mb-1.5 flex items-center justify-between">
                          <span>Base Commission (%)</span>
                          <span className="text-[#f58220] font-black">{restCommissionRate}%</span>
                        </label>
                        <div className="flex gap-2">
                          <input 
                            type="range" 
                            min="5" 
                            max="25" 
                            step="0.5"
                            value={restCommissionRate} 
                            onChange={e => setRestCommissionRate(Number(e.target.value))}
                            className="w-full h-1.5 bg-stone-100 rounded-lg appearance-none cursor-pointer accent-[#f58220] mt-2"
                          />
                          <input
                            type="number"
                            value={restCommissionRate}
                            onChange={e => setRestCommissionRate(Number(e.target.value))}
                            className="w-16 text-center border border-stone-200 rounded-lg text-xs font-bold py-1 outline-none focus:border-[#f58220]"
                          />
                        </div>
                        <div className="flex gap-1.5 mt-2">
                          <button
                            type="button"
                            onClick={() => setRestCommissionRate(18)}
                            className={`px-2 py-1 text-[10px] font-bold rounded-lg transition-all ${restCommissionRate === 18 ? 'bg-stone-900 text-white' : 'bg-stone-100 text-stone-600 hover:bg-stone-200'}`}
                          >
                            18% Basic
                          </button>
                          <button
                            type="button"
                            onClick={() => setRestCommissionRate(16)}
                            className={`px-2 py-1 text-[10px] font-bold rounded-lg transition-all ${restCommissionRate === 16 ? 'bg-[#f58220] text-white' : 'bg-stone-100 text-stone-600 hover:bg-stone-200'}`}
                          >
                            16% Silver (R160+)
                          </button>
                          <button
                            type="button"
                            onClick={() => setRestCommissionRate(13)}
                            className={`px-2 py-1 text-[10px] font-bold rounded-lg transition-all ${restCommissionRate === 13 ? 'bg-amber-600 text-white' : 'bg-stone-100 text-stone-600 hover:bg-stone-200'}`}
                          >
                            13% Basic (R220+)
                          </button>
                        </div>
                      </div>

                      <div>
                        <div className="flex items-center justify-between mb-1">
                          <span className="text-[11px] font-bold text-stone-500 uppercase">Apply Batch Discount Commission</span>
                          <input
                            type="checkbox"
                            id="applyBatchDiscount"
                            checked={applyBatchDiscount}
                            onChange={e => setApplyBatchDiscount(e.target.checked)}
                            className="w-4 h-4 rounded text-[#f58220] accent-[#f58220] cursor-pointer"
                          />
                        </div>
                        <div className="flex gap-2 items-center">
                          <div className="flex-1">
                            <div className="flex justify-between text-[10px] text-stone-400 mb-1">
                              <span>Batch Commission Discount</span>
                              <span className="text-emerald-600 font-bold">-{restBatchDiscount}%</span>
                            </div>
                            <input 
                              type="range" 
                              min="0" 
                              max="10" 
                              step="0.5"
                              disabled={!applyBatchDiscount}
                              value={restBatchDiscount} 
                              onChange={e => setRestBatchDiscount(Number(e.target.value))}
                              className="w-full h-1.5 bg-stone-100 rounded-lg appearance-none cursor-pointer accent-[#f58220] disabled:opacity-40"
                            />
                          </div>
                          <input
                            type="number"
                            disabled={!applyBatchDiscount}
                            value={restBatchDiscount}
                            onChange={e => setRestBatchDiscount(Number(e.target.value))}
                            className="w-16 text-center border border-stone-200 rounded-lg text-xs font-bold py-1 outline-none focus:border-[#f58220] disabled:opacity-40"
                          />
                        </div>
                      </div>
                    </div>

                    <div className="border-t border-stone-100 pt-5">
                      <label className="block text-xs font-bold text-stone-600 uppercase mb-3">Merchant Payment Gateway Deduction Mode</label>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                        <button
                          onClick={() => setRestCardFeeMode('percentage')}
                          className={`p-3 rounded-xl border text-center transition-all ${
                            restCardFeeMode === 'percentage'
                              ? 'border-[#f58220] bg-[#f58220]/5 font-black text-stone-800 text-xs shadow-sm'
                              : 'border-stone-200 text-stone-500 text-xs hover:bg-stone-50 font-medium'
                          }`}
                        >
                          Flat {restMerchantCardRate}% Fee
                        </button>
                        <button
                          onClick={() => setRestCardFeeMode('paystack')}
                          className={`p-3 rounded-xl border text-center transition-all flex flex-col items-center justify-center gap-0.5 ${
                            restCardFeeMode === 'paystack'
                              ? 'border-[#f58220] bg-[#f58220]/5 font-black text-stone-800 text-xs shadow-sm'
                              : 'border-stone-200 text-stone-500 text-xs hover:bg-stone-50 font-medium'
                          }`}
                          title={`The actual Paystack transaction cost is split ${paystackPlatformSplitPct}% Platform / ${paystackRestaurantSplitPct}% Restaurant.`}
                        >
                          <span>True Paystack Fee</span>
                          <span className="text-[9px] font-black text-[#f58220]">({paystackPlatformSplitPct}/{paystackRestaurantSplitPct} Split)</span>
                        </button>
                        <button
                          onClick={() => setRestCardFeeMode('none')}
                          className={`p-3 rounded-xl border text-center transition-all ${
                            restCardFeeMode === 'none'
                              ? 'border-[#f58220] bg-[#f58220]/5 font-black text-stone-800 text-xs shadow-sm'
                              : 'border-stone-200 text-stone-500 text-xs hover:bg-stone-50 font-medium'
                          }`}
                        >
                          No Fee (Absorbed)
                        </button>
                      </div>

                      {restCardFeeMode === 'percentage' && (
                        <div className="mt-4 bg-stone-50 p-4 rounded-xl border border-stone-200">
                          <label className="block text-[10px] font-bold text-stone-500 uppercase mb-1">Merchant card processing rate (%)</label>
                          <input
                            type="number"
                            step="0.1"
                            value={restMerchantCardRate}
                            onChange={e => setRestMerchantCardRate(Number(e.target.value))}
                            className="w-32 px-2.5 py-1.5 border border-stone-200 rounded-lg text-xs font-bold focus:border-[#f58220] outline-none"
                          />
                        </div>
                      )}
                    </div>

                    {/* Paystack constants */}
                    <div className="border-t border-stone-100 pt-5">
                      <label className="block text-[10px] font-black text-stone-400 uppercase tracking-wider mb-1">
                        Paystack Gateway Base Constants (Platform Cost / True Merchant Fee)
                      </label>
                      <p className="text-[10px] text-stone-500 mb-3 leading-normal font-semibold">
                        💡 <strong>{paystackPlatformSplitPct}/{paystackRestaurantSplitPct} Split Active:</strong> Using <strong>Ozow EFT &amp; Capitec Pay ({paystackPercentage}% + R{paystackFlat.toFixed(2)} + {paystackVat}% VAT)</strong>, the platform absorbs <strong>{paystackPlatformSplitPct}%</strong> and the restaurant pays <strong>{paystackRestaurantSplitPct}%</strong> when <strong>True Paystack Fee</strong> mode is active.
                      </p>

                      {/* Presets Row */}
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 mb-3">
                        <button
                          type="button"
                          onClick={() => {
                            setPaystackPercentage(2.0);
                            setPaystackFlat(0);
                            setPaystackVat(15);
                          }}
                          className={`py-1.5 px-3 rounded-lg border text-xs font-bold transition-all text-center ${
                            paystackPercentage === 2.0 && paystackFlat === 0
                              ? 'bg-[#f58220] border-[#f58220] text-white shadow-sm'
                              : 'bg-white border-stone-200 text-stone-600 hover:bg-stone-50'
                          }`}
                        >
                          🏦 Ozow / Capitec Pay (2.0% + R0)
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setPaystackPercentage(2.9);
                            setPaystackFlat(1.00);
                            setPaystackVat(15);
                          }}
                          className={`py-1.5 px-3 rounded-lg border text-xs font-bold transition-all text-center ${
                            paystackPercentage === 2.9 && paystackFlat === 1.00
                              ? 'bg-stone-900 border-stone-900 text-white shadow-sm'
                              : 'bg-white border-stone-200 text-stone-600 hover:bg-stone-50'
                          }`}
                        >
                          🇿🇦 SA Local Card (2.9% + R1.00)
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setPaystackPercentage(3.9);
                            setPaystackFlat(1.00);
                            setPaystackVat(15);
                          }}
                          className={`py-1.5 px-3 rounded-lg border text-xs font-bold transition-all text-center ${
                            paystackPercentage === 3.9 && paystackFlat === 1.00
                              ? 'bg-stone-900 border-stone-900 text-white shadow-sm'
                              : 'bg-white border-stone-200 text-stone-600 hover:bg-stone-50'
                          }`}
                        >
                          🌐 International Card (3.9% + R1.00)
                        </button>
                      </div>

                      <div className="grid grid-cols-3 gap-3 bg-stone-50 p-3 rounded-xl border border-stone-100">
                        <div>
                          <label className="block text-[9px] font-bold text-stone-500 mb-1 uppercase">Percentage (%)</label>
                          <input
                            type="number"
                            step="0.1"
                            value={paystackPercentage}
                            onChange={e => setPaystackPercentage(Math.max(0, Number(e.target.value)))}
                            className="w-full px-2 py-1.5 border border-stone-200 rounded-lg text-xs font-bold focus:border-[#f58220] outline-none bg-white"
                          />
                        </div>
                        <div>
                          <label className="block text-[9px] font-bold text-stone-500 mb-1 uppercase">Flat Fee (ZAR)</label>
                          <input
                            type="number"
                            step="0.1"
                            value={paystackFlat}
                            onChange={e => setPaystackFlat(Math.max(0, Number(e.target.value)))}
                            className="w-full px-2 py-1.5 border border-stone-200 rounded-lg text-xs font-bold focus:border-[#f58220] outline-none bg-white"
                          />
                        </div>
                        <div>
                          <label className="block text-[9px] font-bold text-stone-500 mb-1 uppercase">VAT on Fees (%)</label>
                          <input
                            type="number"
                            step="0.5"
                            value={paystackVat}
                            onChange={e => setPaystackVat(Math.max(0, Number(e.target.value)))}
                            className="w-full px-2 py-1.5 border border-stone-200 rounded-lg text-xs font-bold focus:border-[#f58220] outline-none bg-white"
                          />
                        </div>
                      </div>

                      {/* Paystack Split Ratio Control */}
                      <div className="mt-3 bg-stone-50 p-3 rounded-xl border border-stone-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div>
                          <span className="block text-[10px] font-black text-stone-600 uppercase">Paystack Gateway Fee Split</span>
                          <span className="text-[10px] text-stone-500 font-semibold">
                            Platform Share: <strong className="text-stone-800">{paystackPlatformSplitPct}%</strong> &bull; Restaurant Share: <strong className="text-[#f58220]">{paystackRestaurantSplitPct}%</strong>
                          </span>
                        </div>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => setPaystackRestaurantSplitPct(Math.round(PAYSTACK_RESTAURANT_FEE_SHARE_RATIO * 100))}
                            className={`px-2.5 py-1 rounded-lg text-[10px] font-bold border transition-all ${
                              paystackRestaurantSplitPct === Math.round(PAYSTACK_RESTAURANT_FEE_SHARE_RATIO * 100)
                                ? 'bg-stone-900 border-stone-900 text-white'
                                : 'bg-white border-stone-200 text-stone-600 hover:bg-stone-100'
                            }`}
                          >
                            {Math.round(PAYSTACK_PLATFORM_FEE_SHARE_RATIO * 100)}/{Math.round(PAYSTACK_RESTAURANT_FEE_SHARE_RATIO * 100)} Current
                          </button>
                          <button
                            type="button"
                            onClick={() => setPaystackRestaurantSplitPct(50)}
                            className={`px-2.5 py-1 rounded-lg text-[10px] font-bold border transition-all ${
                              paystackRestaurantSplitPct === 50
                                ? 'bg-stone-900 border-stone-900 text-white'
                                : 'bg-white border-stone-200 text-stone-600 hover:bg-stone-100'
                            }`}
                          >
                            50/50
                          </button>
                          <input
                            type="number"
                            min={0}
                            max={100}
                            step={1}
                            value={paystackRestaurantSplitPct}
                            onChange={e => setPaystackRestaurantSplitPct(Math.min(100, Math.max(0, Number(e.target.value))))}
                            className="w-16 px-2 py-1 border border-stone-200 rounded-lg text-xs font-bold text-center focus:border-[#f58220] outline-none bg-white"
                            title="Restaurant Paystack Fee Share (%)"
                          />
                        </div>
                      </div>
                    </div>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          {/* Section 3: Collapsible Courier / Driver Formula Settings */}
          <div className="bg-white rounded-2xl border border-stone-200 shadow-sm overflow-hidden">
            <button
              onClick={() => setDriverSettingsOpen(!driverSettingsOpen)}
              className="w-full bg-stone-50 border-b border-stone-200 px-6 py-4 flex items-center justify-between text-left focus:outline-none"
            >
              <div className="flex items-center gap-2">
                <User size={18} className="text-[#f58220]" />
                <h2 className="font-bold text-sm text-stone-800 uppercase tracking-wider">Courier Base Formulas & Thresholds</h2>
              </div>
              <span className="text-stone-400">
                {driverSettingsOpen ? <ChevronUp size={18} /> : <ChevronDown size={18} />}
              </span>
            </button>

            <AnimatePresence initial={false}>
              {driverSettingsOpen && (
                <motion.div
                  initial={{ height: 0, opacity: 0 }}
                  animate={{ height: "auto", opacity: 1 }}
                  exit={{ height: 0, opacity: 0 }}
                  transition={{ duration: 0.2 }}
                  className="overflow-hidden"
                >
                  <div className="p-6 space-y-4 grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-[10px] font-bold text-stone-500 uppercase mb-1">Single Run Small Order Base (ZAR)</label>
                      <input
                        type="number"
                        value={driverSingleSmallBase}
                        onChange={e => setDriverSingleSmallBase(Number(e.target.value))}
                        className="w-full px-3 py-2 border border-stone-200 rounded-xl text-xs font-semibold focus:border-[#f58220] outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-bold text-stone-500 uppercase mb-1">Single Run Large Order Base (ZAR)</label>
                      <input
                        type="number"
                        value={driverSingleLargeBase}
                        onChange={e => setDriverSingleLargeBase(Number(e.target.value))}
                        className="w-full px-3 py-2 border border-stone-200 rounded-xl text-xs font-semibold focus:border-[#f58220] outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-bold text-stone-500 uppercase mb-1">Small Order Threshold (ZAR)</label>
                      <input
                        type="number"
                        value={driverSmallOrderThreshold}
                        onChange={e => setDriverSmallOrderThreshold(Number(e.target.value))}
                        className="w-full px-3 py-2 border border-stone-200 rounded-xl text-xs font-semibold focus:border-[#f58220] outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-bold text-stone-500 uppercase mb-1">Batch Starting Base Pay (ZAR)</label>
                      <input
                        type="number"
                        value={driverBatchBase}
                        onChange={e => setDriverBatchBase(Number(e.target.value))}
                        className="w-full px-3 py-2 border border-stone-200 rounded-xl text-xs font-semibold focus:border-[#f58220] outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-bold text-stone-500 uppercase mb-1">Batch Increment per Extra Order (ZAR)</label>
                      <input
                        type="number"
                        value={driverBatchIncrement}
                        onChange={e => setDriverBatchIncrement(Number(e.target.value))}
                        className="w-full px-3 py-2 border border-stone-200 rounded-xl text-xs font-semibold focus:border-[#f58220] outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-bold text-stone-500 uppercase mb-1">Small Order Recovery Bonus (ZAR)</label>
                      <input
                        type="number"
                        value={driverSmallOrderBonus}
                        onChange={e => setDriverSmallOrderBonus(Number(e.target.value))}
                        className="w-full px-3 py-2 border border-stone-200 rounded-xl text-xs font-semibold focus:border-[#f58220] outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-bold text-stone-500 uppercase mb-1">Premium High-Volume Threshold (ZAR)</label>
                      <input
                        type="number"
                        value={driverPremiumThreshold}
                        onChange={e => setDriverPremiumThreshold(Number(e.target.value))}
                        className="w-full px-3 py-2 border border-stone-200 rounded-xl text-xs font-semibold focus:border-[#f58220] outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-bold text-stone-500 uppercase mb-1">Premium High-Volume Bonus (ZAR)</label>
                      <input
                        type="number"
                        value={driverPremiumBonus}
                        onChange={e => setDriverPremiumBonus(Number(e.target.value))}
                        className="w-full px-3 py-2 border border-stone-200 rounded-xl text-xs font-semibold focus:border-[#f58220] outline-none"
                      />
                    </div>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </div>

        {/* Right Column: Real-time Live Payout Breakdown Result Panel */}
        <div className="lg:col-span-5">
          <div className="sticky top-6 bg-[#1a1917] text-white rounded-3xl p-6 md:p-8 border border-stone-800 shadow-2xl relative overflow-hidden">
            
            {/* Background design accents */}
            <div className="absolute top-0 right-0 w-48 h-48 bg-[#f58220]/10 rounded-full filter blur-3xl -mr-16 -mt-16 pointer-events-none"></div>

            <div className="flex items-center justify-between border-b border-stone-800/80 pb-5 mb-6">
              <div>
                <h3 className="font-extrabold text-base tracking-tight">Unified Live Margins</h3>
                <p className="text-[10px] text-stone-400 font-bold uppercase tracking-widest mt-0.5">Calculated in Real-Time</p>
              </div>
              <div className="p-2 bg-stone-800/80 text-[#f58220] rounded-xl border border-stone-700/60">
                <RefreshCw size={16} className="animate-spin-slow" style={{ animationDuration: '6s' }} />
              </div>
            </div>

            {/* ==========================================
                UNIFIED FINANCIAL SUMMARY MATRIX (ALWAYS VISIBLE)
               ========================================== */}
            <div className="grid grid-cols-2 gap-3.5 mb-6">
              <div className="bg-stone-900/60 border border-stone-800 p-3.5 rounded-2xl">
                <span className="text-[9px] text-stone-400 font-bold uppercase tracking-wider block">Total Customer Paid</span>
                <span className="text-lg font-black text-stone-200 block mt-1">{formatZAR(platformResult.totalCustomerPaid)}</span>
              </div>
              
              <div className="bg-stone-900/60 border border-stone-800 p-3.5 rounded-2xl">
                <span className="text-[9px] text-stone-400 font-bold uppercase tracking-wider block">Restaurant Remittance</span>
                <span className="text-lg font-black text-stone-200 block mt-1">{formatZAR(restResult.totalRestaurantPayout)}</span>
              </div>

              <div className="bg-stone-900/60 border border-stone-800 p-3.5 rounded-2xl">
                <span className="text-[9px] text-stone-400 font-bold uppercase tracking-wider block">Courier Earnings</span>
                <span className="text-lg font-black text-stone-200 block mt-1">{formatZAR(driverResult.totalDriverPayout)}</span>
              </div>

              <div className="bg-[#f58220]/10 border border-[#f58220]/30 p-3.5 rounded-2xl relative overflow-hidden">
                <div className="absolute right-1 bottom-1 text-[#f58220]/5 pointer-events-none font-bold text-5xl">R</div>
                <span className="text-[9px] text-[#f58220] font-black uppercase tracking-wider block">Platform Leftover</span>
                <span className={`text-xl font-black block mt-1 ${
                  platformResult.platformLeftover >= 0 ? 'text-[#f58220]' : 'text-rose-500'
                }`}>
                  {formatZAR(platformResult.platformLeftover)}
                </span>
              </div>
            </div>

            {/* ==========================================
                DETAILED REPORTS AUDIT TABS
               ========================================== */}
            <div className="flex border-b border-stone-800 pb-3 mb-5 gap-2">
              <button
                onClick={() => setActiveReportTab('platform')}
                className={`text-xs px-3 py-1.5 rounded-lg font-black transition-all ${
                  activeReportTab === 'platform'
                    ? 'bg-[#f58220] text-white shadow-sm'
                    : 'text-stone-400 hover:text-white hover:bg-stone-800/50'
                }`}
              >
                Platform Margin
              </button>
              <button
                onClick={() => setActiveReportTab('restaurant')}
                className={`text-xs px-3 py-1.5 rounded-lg font-black transition-all ${
                  activeReportTab === 'restaurant'
                    ? 'bg-[#f58220] text-white shadow-sm'
                    : 'text-stone-400 hover:text-white hover:bg-stone-800/50'
                }`}
              >
                Restaurant
              </button>
              <button
                onClick={() => setActiveReportTab('driver')}
                className={`text-xs px-3 py-1.5 rounded-lg font-black transition-all ${
                  activeReportTab === 'driver'
                    ? 'bg-[#f58220] text-white shadow-sm'
                    : 'text-stone-400 hover:text-white hover:bg-stone-800/50'
                }`}
              >
                Courier (Driver)
              </button>
            </div>

            {/* Report Tab: Platform Net Margin Waterfall */}
            {activeReportTab === 'platform' && (
              <div className="space-y-4">
                <div className="text-xs text-stone-400 leading-relaxed bg-stone-900/40 p-3.5 rounded-xl border border-stone-800/50">
                  <div className="flex items-center gap-1 text-[#f58220] font-bold uppercase text-[10px] mb-1.5">
                    <Info size={12} />
                    Platform Waterfall Logic
                  </div>
                  The platform receives client payments, then pays out the restaurant (minus commissions and transaction fees), funds the courier payout, and covers gateway processing fees.
                </div>

                <div className="space-y-3 pt-2">
                  <div className="flex justify-between items-center text-sm">
                    <span className="text-stone-400 flex items-center gap-1">
                      Total Customer paid
                    </span>
                    <span className="font-bold text-white">{formatZAR(platformResult.totalCustomerPaid)}</span>
                  </div>

                  <div className="flex justify-between items-center text-sm">
                    <span className="text-stone-400">Total Paid to Restaurants</span>
                    <span className="font-bold text-stone-300">-{formatZAR(restResult.totalRestaurantPayout)}</span>
                  </div>

                  <div className="flex justify-between items-center text-sm">
                    <span className="text-stone-400">Total Paid to Couriers</span>
                    <span className="font-bold text-stone-300">-{formatZAR(driverResult.totalDriverPayout)}</span>
                  </div>

                  <div className="flex justify-between items-center text-sm">
                    <span className="text-stone-400">Gateway Processing Cost</span>
                    <span className="font-bold text-stone-300">-{formatZAR(platformResult.totalPaystackGatewayCost)}</span>
                  </div>

                  <div className="border-t border-stone-800 pt-3.5 flex justify-between items-center text-base font-bold">
                    <span className="text-[#f58220]">Net Platform Leftover</span>
                    <span className={platformResult.platformLeftover >= 0 ? 'text-[#f58220]' : 'text-rose-500'}>
                      {formatZAR(platformResult.platformLeftover)}
                    </span>
                  </div>
                </div>

                {/* Platform Summary Analytics */}
                <div className="bg-stone-900/80 p-4 rounded-xl border border-stone-800/60 mt-4 space-y-2 text-xs">
                  <div className="font-bold text-stone-300 uppercase text-[9px] tracking-wider border-b border-stone-800 pb-1.5 mb-2">
                    Ledger Metrics
                  </div>
                  <div className="flex justify-between text-stone-400">
                    <span>Platform Commission Earned</span>
                    <span className="font-bold text-emerald-400">+{formatZAR(restResult.totalCommissionsEarned)}</span>
                  </div>
                  <div className="flex justify-between text-stone-400">
                    <span>Customer Service Fees collected</span>
                    <span className="font-bold text-emerald-400">+{formatZAR(orders.reduce((sum, o) => sum + o.serviceFee, 0))}</span>
                  </div>
                  <div className="flex justify-between text-stone-400 border-t border-stone-800/60 pt-2 mt-1">
                    <span>Commissions Paid by Merchant</span>
                    <span className="font-bold text-white">{formatZAR(restResult.totalCommissionsEarned)}</span>
                  </div>
                  <div className="flex justify-between text-stone-400">
                    <span>
                      Gateway Fees Charged to Restaurant ({restCardFeeMode === 'paystack' ? `${paystackRestaurantSplitPct}% split` : restCardFeeMode === 'percentage' ? `${restMerchantCardRate}%` : '0%'})
                    </span>
                    <span className="font-bold text-white">{formatZAR(restResult.totalMerchantCardFees)}</span>
                  </div>
                  <div className="flex justify-between text-stone-400">
                    <span>Net Gateway Cost Absorbed by Platform</span>
                    <span className="font-bold text-rose-400">
                      -{formatZAR(Math.max(0, platformResult.totalPaystackGatewayCost - restResult.totalMerchantCardFees))}
                    </span>
                  </div>
                  <div className="flex justify-between text-stone-400">
                    <span>Total Gateway Fees Paid to Paystack ({paystackPercentage}% + R{paystackFlat.toFixed(2)} + {paystackVat}% VAT)</span>
                    <span className="font-bold text-white">{formatZAR(platformResult.totalPaystackGatewayCost)}</span>
                  </div>
                </div>
              </div>
            )}

            {/* Report Tab: Restaurant Statement Breakdown */}
            {activeReportTab === 'restaurant' && (
              <div className="space-y-4">
                <div>
                  <span className="text-[10px] text-stone-400 font-bold uppercase tracking-wider block">Estimated Restaurant Remittance</span>
                  <div className="text-3xl font-black text-stone-100 mt-0.5">
                    {formatZAR(restResult.totalRestaurantPayout)}
                  </div>
                  <p className="text-[11px] text-stone-400 mt-1">
                    Combined net pay transferred to the merchant for all orders after platform commissions ({restResult.activeCommissionRate}%) and gateway deductions.
                  </p>
                </div>

                <div className="border-t border-stone-800 pt-3.5 space-y-3">
                  <h4 className="text-[10px] font-black text-[#f58220] uppercase tracking-wider mb-2">Itemized Orders Ledger</h4>
                  <div className="space-y-2 max-h-[180px] overflow-y-auto pr-1">
                    {restResult.orderPayouts.map((o, idx) => (
                      <div key={o.orderId} className="bg-stone-900/50 p-3 rounded-xl border border-stone-800/40 text-xs flex justify-between items-center">
                        <div className="flex-1 min-w-0 pr-2">
                          <span className="font-bold text-stone-300 block">Order #{idx + 1} (Subtotal: {formatZAR(o.subtotal)})</span>
                          <span className="text-[10px] text-stone-500 block">
                            Comm ({restResult.activeCommissionRate}%): -{formatZAR(o.commissionAmount)} | Gateway ({restCardFeeMode === 'paystack' ? `${paystackRestaurantSplitPct}% split` : restCardFeeMode === 'percentage' ? `${restMerchantCardRate}%` : '0%'}): -{formatZAR(o.cardFee)}
                          </span>
                          <span className="text-[9px] text-stone-500 block italic leading-normal">
                            Cust paid: {formatZAR(o.subtotal + o.deliveryFee + o.serviceFee + orderExtraDistance)} (incl. Delivery Base: {formatZAR(o.deliveryFee)}, Extra Dist: {formatZAR(orderExtraDistance)}, Service: {formatZAR(o.serviceFee)})
                          </span>
                        </div>
                        <span className="font-bold text-white shrink-0">{formatZAR(o.netPayout)}</span>
                      </div>
                    ))}
                  </div>

                  <div className="bg-stone-900/80 p-4 rounded-xl border border-stone-800/60 mt-3 space-y-2 text-xs">
                    <div className="flex justify-between text-stone-400">
                      <span>Total Food Subtotal</span>
                      <span className="font-bold text-white">
                        {formatZAR(orders.reduce((sum, o) => sum + o.subtotal, 0))}
                      </span>
                    </div>
                    <div className="flex justify-between text-stone-400">
                      <span>Total Commissions Deducted</span>
                      <span className="font-bold text-rose-400">-{formatZAR(restResult.totalCommissionsEarned)}</span>
                    </div>
                    <div className="flex justify-between text-stone-400">
                      <span>Total Gateway Fees Deducted ({restCardFeeMode === 'paystack' ? `${paystackRestaurantSplitPct}% split` : restCardFeeMode === 'percentage' ? `${restMerchantCardRate}%` : '0%'})</span>
                      <span className="font-bold text-rose-400">-{formatZAR(restResult.totalMerchantCardFees)}</span>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* Report Tab: Courier Statement Breakdown */}
            {activeReportTab === 'driver' && (
              <div className="space-y-4">
                <div>
                  <span className="text-[10px] text-stone-400 font-bold uppercase tracking-wider block">Estimated Courier Earnings</span>
                  <div className="text-3xl font-black text-stone-100 mt-0.5">
                    {formatZAR(driverResult.totalDriverPayout)}
                  </div>
                  <p className="text-[11px] text-stone-400 mt-1">
                    Total payout remitted to the driver for completing this run of {orders.length} order{orders.length > 1 ? 's' : ''}.
                  </p>
                </div>

                <div className="space-y-3 pt-3.5 border-t border-stone-800">
                  <div className="flex justify-between items-center text-xs">
                    <span className="text-stone-400">Base Rate Pay</span>
                    <span className="font-bold text-white">{formatZAR(driverResult.basePayout)}</span>
                  </div>

                  <div className="flex justify-between items-center text-xs">
                    <span className="text-stone-400">Extra Distance ({driverResult.extraKm.toFixed(1)} km)</span>
                    <span className="font-bold text-white">+{formatZAR(driverResult.extraDistancePayout)}</span>
                  </div>

                  {driverResult.smallOrderBonus > 0 && (
                    <div className="flex justify-between items-center text-xs">
                      <span className="text-stone-400">Small Order Recovery Bonus</span>
                      <span className="font-bold text-emerald-400">+{formatZAR(driverResult.smallOrderBonus)}</span>
                    </div>
                  )}

                  {driverResult.premiumBonus > 0 && (
                    <div className="flex justify-between items-center text-xs">
                      <span className="text-stone-400">Premium High-Volume Bonus</span>
                      <span className="font-bold text-emerald-400">+{formatZAR(driverResult.premiumBonus)}</span>
                    </div>
                  )}

                  <div className="bg-stone-900/80 p-3.5 rounded-xl border border-stone-800/60 mt-3 text-[11px] text-stone-400 leading-relaxed">
                    <div className="font-bold text-[#f58220] uppercase text-[9px] tracking-wider mb-1.5">
                      How Courier Pay is Derived
                    </div>
                    {orders.length === 1 ? (
                      <p>
                        Single order base rate is <strong>{formatZAR(driverSingleSmallBase)}</strong> (small order) or <strong>{formatZAR(driverSingleLargeBase)}</strong> (large order) depending on whether the food subtotal is under {formatZAR(driverSmallOrderThreshold)}.
                      </p>
                    ) : (
                      <p>
                        Batch delivery run base rate is <strong>{formatZAR(driverBatchBase)}</strong> base + <strong>{formatZAR(driverBatchIncrement)}</strong> per extra order.
                      </p>
                    )}
                    <p className="mt-1.5">
                      Drivers are compensated <strong>{formatZAR(driverKmRate)}/km</strong> for travel exceeding the <strong>{driverKmAllowance} km</strong> free allowance.
                    </p>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
