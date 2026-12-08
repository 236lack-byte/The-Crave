import React, { useState, useEffect, useMemo, useRef } from 'react';
import { Order } from '../types';
import { formatCurrency, cn } from '../lib/utils';
import { 
  SarsTaxRules, SarsComplianceStatus, DEFAULT_SARS_RULES, 
  extractSarsTaxRulesFromDoc, calculateSarsCompliance, 
  syncSarsComplianceToFirestore, subscribeToSarsCompliance, subscribeToSarsTaxRules 
} from '../utils/sarsTaxComplianceEngine';
import { ExpenseRecord, PayrollRecord, BankTransactionRecord } from '../utils/accountingEngine';
import type { DeliveryPricingConfig } from '../lib/payouts';
import { 
  ShieldCheck, Sparkles, FileText, AlertTriangle, CheckCircle2, 
  TrendingUp, Percent, DollarSign, RefreshCw, Upload, Lock, Cpu, Table, ArrowRight, Download
} from 'lucide-react';

const EMPTY_ORDERS: Order[] = [];
const EMPTY_EXPENSES: ExpenseRecord[] = [];
const EMPTY_PAYROLLS: PayrollRecord[] = [];
const EMPTY_BANK_TXS: BankTransactionRecord[] = [];

interface SarsTaxCompliancePanelProps {
  orders: Order[];
  expenses?: ExpenseRecord[];
  payrollRecords?: PayrollRecord[];
  bankTxs?: BankTransactionRecord[];
  deliveryPricing?: DeliveryPricingConfig;
  isErpView?: boolean;
}

export default function SarsTaxCompliancePanel({
  orders = EMPTY_ORDERS,
  expenses = EMPTY_EXPENSES,
  payrollRecords = EMPTY_PAYROLLS,
  bankTxs = EMPTY_BANK_TXS,
  deliveryPricing,
  isErpView = false
}: SarsTaxCompliancePanelProps) {
  const [activeTab, setActiveTab] = useState<'monitor' | 'ai_extractor' | 'rules_viewer'>('monitor');
  const [sarsRules, setSarsRules] = useState<SarsTaxRules>(DEFAULT_SARS_RULES);
  const [complianceStatus, setComplianceStatus] = useState<SarsComplianceStatus | null>(null);

  // AI Extractor state
  const [documentText, setDocumentText] = useState<string>('');
  const [isExtracting, setIsExtracting] = useState<boolean>(false);
  const [extractSuccess, setExtractSuccess] = useState<string | null>(null);
  const [extractError, setExtractError] = useState<string | null>(null);
  const [extractedJsonResult, setExtractedJsonResult] = useState<any | null>(null);

  // Sample official SARS notice for quick testing
  const SAMPLE_SARS_NOTICE = `SOUTH AFRICAN REVENUE SERVICE (SARS) TAX RATES & THRESHOLDS NOTICE 2026/2027
Effective Date: 2026-03-01
Effective Tax Year: 2026/2027

INCOME TAX RATES FOR INDIVIDUALS AND TRUSTS:
Taxable Income (R) -> Rate of Tax (R)
0 - 237,100: 18% of taxable income
237,101 - 370,500: R42,678 + 26% of taxable income above R237,100
370,501 - 512,800: R77,362 + 31% of taxable income above R370,500
512,801 - 673,000: R121,475 + 36% of taxable income above R512,800
673,001 - 857,900: R179,147 + 39% of taxable income above R673,000
857,901 - 1,817,000: R251,258 + 41% of taxable income above R857,900
1,817,001 and above: R644,489 + 45% of taxable income above R1,817,000

TAX REBATES:
Primary Rebate: R17,235
Secondary Rebate (65 and older): R9,444
Tertiary Rebate (75 and older): R3,145

TAX THRESHOLDS:
Person under 65: R95,750
Person 65 to 74: R148,217
Person 75 and older: R165,689

MEDICAL SCHEME FEES TAX CREDITS:
For the taxpayer who paid the medical scheme contributions: R364 per month
For the first dependent: R364 per month
For each additional dependent: R246 per month`;

  const lastSyncRef = useRef<string>('');
  const lastStateSignatureRef = useRef<string>('');

  // 1. Subscribe to Firestore SARS Rules and Compliance Status
  useEffect(() => {
    const unsubscribeRules = subscribeToSarsTaxRules((rules) => {
      if (rules) {
        setSarsRules(rules);
      }
    });

    const unsubscribeCompliance = subscribeToSarsCompliance((status) => {
      if (status) {
        setComplianceStatus(status);
      }
    });

    return () => {
      unsubscribeRules();
      unsubscribeCompliance();
    };
  }, []);

  const computedCompliance = useMemo(
    () => calculateSarsCompliance(orders, expenses, payrollRecords, sarsRules, bankTxs, deliveryPricing),
    [orders, expenses, payrollRecords, sarsRules, bankTxs, deliveryPricing]
  );

  // 2. Re-calculate compliance dynamically only when actual computed metrics change
  useEffect(() => {
    const signature = `${computedCompliance.cumulativeTurnover.toFixed(2)}_${computedCompliance.netVatPayable.toFixed(2)}_${computedCompliance.payeAccrued.toFixed(2)}_${computedCompliance.corporateIncomeTaxProvision.toFixed(2)}_${computedCompliance.vatStatus}_${computedCompliance.activeRulesTaxYear}`;
    if (lastStateSignatureRef.current !== signature) {
      lastStateSignatureRef.current = signature;
      setComplianceStatus(computedCompliance);
    }

    // Only write to Firestore if the calculated numbers actually changed to prevent re-render / snapshot loops
    const syncSignature = `${computedCompliance.cumulativeTurnover.toFixed(2)}_${computedCompliance.netVatPayable.toFixed(2)}_${computedCompliance.payeAccrued.toFixed(2)}_${computedCompliance.vatStatus}`;
    if (lastSyncRef.current !== syncSignature) {
      lastSyncRef.current = syncSignature;
      syncSarsComplianceToFirestore(computedCompliance);
    }
  }, [computedCompliance]);

  const handleDownloadSarsCsv = () => {
    if (!complianceStatus) return;
    const rows = [
      ['SOUTH AFRICAN REVENUE SERVICE (SARS) eFILING RETURN SUMMARY'],
      ['Generated Date', new Date().toISOString()],
      ['Tax Year', complianceStatus.activeRulesTaxYear],
      [''],
      ['--- PLATFORM FEE-ONLY TURNOVER & AGENCY PASS-THROUGH EXCLUSIONS ---'],
      ['Customer Checkout GMV Processed (Informational Only)', (complianceStatus.grossGmvProcessed || 0).toFixed(2)],
      ['Excluded: Restaurant Paystack Subaccount Food Share', (complianceStatus.restaurantSubaccountPassThroughExcluded || 0).toFixed(2)],
      ['Excluded: Independent Contractor Drivers #2010 SARS 3616 (95% Del + 85% Tip - 5% COD)', (complianceStatus.driverContractorPassThroughExcluded || 0).toFixed(2)],
      ['Platform Service Fees (R2.70 / R3.00)', (complianceStatus.platformFeeBreakdown?.serviceFees || 0).toFixed(2)],
      ['Platform Merchant Commissions (7%-9% / 5%-6.9% + 10% Extras)', (complianceStatus.platformFeeBreakdown?.merchantCommissions || 0).toFixed(2)],
      ['Platform 5% Delivery Fees (Online, COD & In-House >R10)', (complianceStatus.platformFeeBreakdown?.deliveryFees5Percent || 0).toFixed(2)],
      ['Platform 15% Tip Fees', (complianceStatus.platformFeeBreakdown?.tipFees15Percent || 0).toFixed(2)],
      ['Platform Net Paystack Gateway Fees Deducted (65% Share)', (complianceStatus.paystackPlatformNetFeesDeducted || 0).toFixed(2)],
      [''],
      ['--- SARS VAT201 RETURN (VALUE ADDED TAX ON PLATFORM FEES ONLY) ---'],
      ['Platform Taxable Turnover (ZAR)', complianceStatus.cumulativeTurnover.toFixed(2)],
      ['VAT Threshold Status', complianceStatus.vatStatus],
      ['Standard Rate Output VAT (15%)', complianceStatus.vatOutputAccrued.toFixed(2)],
      ['Input VAT Claimable', complianceStatus.vatInputAccrued.toFixed(2)],
      ['NET VAT PAYABLE TO SARS', complianceStatus.netVatPayable.toFixed(2)],
      [''],
      ['--- SARS EMP201 RETURN (SALARIED STAFF ONLY — CONTRACTORS #2010 EXCLUDED) ---'],
      ['PAYE Employees Income Tax Withheld', complianceStatus.payeAccrued.toFixed(2)],
      ['UIF Statutory Contributions (2%)', complianceStatus.uifAccrued.toFixed(2)],
      ['Skills Development Levy (SDL 1%)', complianceStatus.sdlAccrued.toFixed(2)],
      ['TOTAL EMP201 PAYABLE TO SARS', (complianceStatus.payeAccrued + complianceStatus.uifAccrued + complianceStatus.sdlAccrued).toFixed(2)],
      [''],
      ['--- SARS ITR14 CORPORATE INCOME TAX (27% ON PLATFORM NET PROFIT) ---'],
      ['Net Profit Before Tax', complianceStatus.netProfitBeforeTax.toFixed(2)],
      ['Corporate Tax Rate', '27%'],
      ['ESTIMATED CORPORATE TAX PROVISION', complianceStatus.corporateIncomeTaxProvision.toFixed(2)],
      [''],
      ['TOTAL ACCRUED SARS TAX LIABILITY', complianceStatus.totalTaxLiability.toFixed(2)]
    ];

    const csvContent = 'data:text/csv;charset=utf-8,' + rows.map(e => e.map(cell => `"${cell}"`).join(',')).join('\n');
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement('a');
    link.setAttribute('href', encodedUri);
    link.setAttribute('download', `SARS_eFiling_Return_Summary_${new Date().toISOString().slice(0, 10)}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  // Execute Gemini AI Extraction using user's system prompt
  const handleExtractTaxRules = async () => {
    if (!documentText.trim()) return;
    setIsExtracting(true);
    setExtractSuccess(null);
    setExtractError(null);
    setExtractedJsonResult(null);

    const result = await extractSarsTaxRulesFromDoc(documentText);
    setIsExtracting(false);

    if (result.success && result.data) {
      setExtractedJsonResult(result.data);
      setSarsRules(result.data);
      setExtractSuccess(`Successfully extracted SARS Tax Rules for Year ${result.data.effective_tax_year}! Synced to shared Crave & ERP Firestore rules.`);
    } else {
      setExtractError(result.error || 'Failed to extract structural SARS tax rules.');
    }
  };

  const cumulativeTurnover = complianceStatus?.cumulativeTurnover || 0;
  const vatThreshold = complianceStatus?.vatThresholdAmount || 1000000;
  const thresholdPercentage = Math.min(100, (cumulativeTurnover / vatThreshold) * 100);
  const isMandatoryVat = complianceStatus?.isVatRegistrationMandatory || false;

  return (
    <div className="bg-slate-900 border border-slate-800 rounded-3xl p-6 text-white shadow-2xl relative overflow-hidden">
      {/* Background Subtle Accent */}
      <div className="absolute top-0 right-0 w-96 h-96 bg-primary/10 rounded-full blur-3xl pointer-events-none -mr-20 -mt-20" />

      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-6 border-b border-slate-800 relative z-10">
        <div className="flex items-center gap-3">
          <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-emerald-500/20 to-primary/20 border border-emerald-500/30 text-emerald-400 flex items-center justify-center shadow-lg">
            <ShieldCheck size={26} />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <span className="text-xs font-black uppercase tracking-widest text-emerald-400 bg-emerald-500/10 px-2.5 py-0.5 rounded-full border border-emerald-500/20">
                SARS Tax & Compliance Engine
              </span>
              {isErpView && (
                <span className="text-xs font-bold uppercase tracking-wider text-amber-400 bg-amber-500/10 px-2 py-0.5 rounded-full border border-amber-500/20">
                  ERP Shared Engine
                </span>
              )}
            </div>
            <h2 className="text-2xl font-black text-white mt-1">
              South African Revenue Service (SARS) Automated Compliance
            </h2>
          </div>
        </div>

        {/* Navigation Tabs */}
        <div className="flex items-center bg-slate-800/80 p-1.5 rounded-2xl border border-slate-700/60 self-start lg:self-auto">
          <button
            onClick={() => setActiveTab('monitor')}
            className={cn(
              "px-4 py-2 rounded-xl text-xs font-bold transition-all flex items-center gap-2",
              activeTab === 'monitor' 
                ? "bg-primary text-white shadow-lg" 
                : "text-slate-400 hover:text-white"
            )}
          >
            <TrendingUp size={14} />
            <span>Threshold & Liabilities</span>
          </button>

          <button
            onClick={() => setActiveTab('ai_extractor')}
            className={cn(
              "px-4 py-2 rounded-xl text-xs font-bold transition-all flex items-center gap-2",
              activeTab === 'ai_extractor' 
                ? "bg-primary text-white shadow-lg" 
                : "text-slate-400 hover:text-white"
            )}
          >
            <Sparkles size={14} className="text-amber-300" />
            <span>AI SARS Prompt Extractor</span>
          </button>

          <button
            onClick={() => setActiveTab('rules_viewer')}
            className={cn(
              "px-4 py-2 rounded-xl text-xs font-bold transition-all flex items-center gap-2",
              activeTab === 'rules_viewer' 
                ? "bg-primary text-white shadow-lg" 
                : "text-slate-400 hover:text-white"
            )}
          >
            <Table size={14} />
            <span>Active Tax Brackets</span>
          </button>
        </div>
      </div>

      {/* TAB 1: Real-time SARS Threshold & Tax Liability Monitor */}
      {activeTab === 'monitor' && (
        <div className="mt-6 space-y-6 relative z-10">
          {/* Prominent Non-Tax Paying Entity Notice Banner */}
          <div className="bg-emerald-950/40 border border-emerald-500/40 p-5 rounded-2xl flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
            <div className="flex items-center gap-3.5">
              <div className="w-10 h-10 rounded-xl bg-emerald-500/20 text-emerald-400 flex items-center justify-center font-black flex-shrink-0">
                <ShieldCheck size={22} />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <span className="text-xs font-black uppercase tracking-widest text-emerald-400">
                    Accounting Tax Payment Status
                  </span>
                  <span className="px-2 py-0.5 rounded-md bg-emerald-500/20 text-emerald-300 text-[10px] font-black uppercase border border-emerald-500/30">
                    Non-Tax Paying Entity (Active Exemption)
                  </span>
                </div>
                <p className="text-xs text-slate-300 font-medium mt-0.5">
                  {complianceStatus?.isVatRegistrationMandatory
                    ? 'Platform fee turnover has exceeded the R1,000,000 mandatory threshold. Restaurant food subaccounts & independent contractor driver pass-throughs remain excluded.'
                    : 'Operating below the SARS mandatory R1,000,000 platform-fee turnover threshold. Merchant subaccount food shares & independent contractor driver payouts (95% del + 85% tips) are excluded from taxable turnover.'}
                </p>
              </div>
            </div>

            <div className="px-3.5 py-1.5 rounded-xl bg-slate-900/80 border border-slate-700/80 text-[11px] text-slate-300 font-mono font-bold flex items-center gap-2">
              <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
              <span>Current Remittance Due: {formatCurrency(complianceStatus?.activeTaxRemittanceDue || 0)}</span>
            </div>
          </div>

          {/* VAT Registration Threshold Tracker Card */}
          <div className="bg-slate-800/80 border border-slate-700/70 p-6 rounded-2xl">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 mb-4">
              <div>
                <span className="text-xs font-bold text-slate-400 uppercase tracking-widest block">SARS VAT Registration Threshold Monitor (Platform Earned Fees Only)</span>
                <div className="flex items-baseline gap-2 mt-1">
                  <span className="text-3xl font-mono font-black text-white">{formatCurrency(cumulativeTurnover)}</span>
                  <span className="text-slate-400 text-sm font-semibold">/ {formatCurrency(vatThreshold)} Platform Fee Turnover</span>
                </div>
              </div>

              <div className="flex items-center gap-3">
                {isMandatoryVat ? (
                  <div className="px-4 py-2 rounded-2xl bg-red-500/15 border border-red-500/40 text-red-400 text-xs font-black flex items-center gap-2 animate-pulse">
                    <AlertTriangle size={18} />
                    <span>MANDATORY SARS VAT REGISTERED (R1m+ Turnover)</span>
                  </div>
                ) : (
                  <div className="px-4 py-2 rounded-2xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-400 text-xs font-bold flex items-center gap-2">
                    <CheckCircle2 size={16} />
                    <span>VOLUNTARY VAT STATUS (Under R1m Mandatory Threshold)</span>
                  </div>
                )}
              </div>
            </div>

            {/* Progress Bar */}
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs font-bold text-slate-300">
                <span>R0 (Voluntary: R50k)</span>
                <span>{thresholdPercentage.toFixed(1)}% of Mandatory Threshold</span>
                <span>SARS Mandatory: R1,000,000</span>
              </div>
              <div className="w-full bg-slate-900 h-3.5 rounded-full overflow-hidden p-0.5 border border-slate-700">
                <div 
                  className={cn(
                    "h-full rounded-full transition-all duration-500",
                    isMandatoryVat 
                      ? "bg-gradient-to-r from-emerald-500 via-amber-500 to-red-500" 
                      : "bg-gradient-to-r from-emerald-500 to-primary"
                  )}
                  style={{ width: `${thresholdPercentage}%` }}
                />
              </div>
              <p className="text-xs text-slate-400 leading-relaxed pt-1">
                📌 <strong>SARS Principal vs. Agency Rule:</strong> Under Section 23 of the SA Value-Added Tax Act 89 of 1991, The Crave's taxable turnover strictly measures <strong>Platform Earned Fees</strong> (Service Fees, Merchant Commissions, 5% Delivery Fees, and 15% Tip Fees). Food revenue settled to Restaurants via Paystack Subaccounts and earnings paid to Independent Contractor Drivers (#2010 SARS 3616) are agency pass-throughs excluded from Platform VAT &amp; Income Tax.
              </p>
            </div>
          </div>

          {/* Platform Fee-Only Tax Basis & Agency Exclusions Breakdown */}
          <div className="bg-slate-900/90 border border-emerald-500/25 p-5 rounded-2xl grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="space-y-2">
              <span className="text-[10px] font-black uppercase tracking-widest text-emerald-400 block">
                Taxable Platform Earned Revenue Breakdown
              </span>
              <div className="grid grid-cols-2 gap-2 text-xs font-mono">
                <div className="bg-slate-800/70 p-2.5 rounded-xl border border-slate-700/60">
                  <span className="text-[10px] text-slate-400 block">Service Fees (R2.70 / R3)</span>
                  <strong className="text-white">{formatCurrency(complianceStatus?.platformFeeBreakdown?.serviceFees || 0)}</strong>
                </div>
                <div className="bg-slate-800/70 p-2.5 rounded-xl border border-slate-700/60">
                  <span className="text-[10px] text-slate-400 block">Merchant Commissions</span>
                  <strong className="text-white">{formatCurrency(complianceStatus?.platformFeeBreakdown?.merchantCommissions || 0)}</strong>
                </div>
                <div className="bg-slate-800/70 p-2.5 rounded-xl border border-slate-700/60">
                  <span className="text-[10px] text-slate-400 block">5% Delivery Cut (All Modes)</span>
                  <strong className="text-white">{formatCurrency(complianceStatus?.platformFeeBreakdown?.deliveryFees5Percent || 0)}</strong>
                </div>
                <div className="bg-slate-800/70 p-2.5 rounded-xl border border-slate-700/60">
                  <span className="text-[10px] text-slate-400 block">15% Platform Tip Fee</span>
                  <strong className="text-white">{formatCurrency(complianceStatus?.platformFeeBreakdown?.tipFees15Percent || 0)}</strong>
                </div>
              </div>
            </div>

            <div className="space-y-2">
              <span className="text-[10px] font-black uppercase tracking-widest text-amber-400 block">
                Non-Taxable Agency Pass-Throughs Excluded from SARS
              </span>
              <div className="space-y-2 text-xs font-mono">
                <div className="flex items-center justify-between bg-slate-800/70 p-2.5 rounded-xl border border-slate-700/60">
                  <span className="text-slate-300">Restaurant Subaccount Food Split (Direct Payout)</span>
                  <strong className="text-amber-300">{formatCurrency(complianceStatus?.restaurantSubaccountPassThroughExcluded || 0)}</strong>
                </div>
                <div className="flex items-center justify-between bg-slate-800/70 p-2.5 rounded-xl border border-slate-700/60">
                  <span className="text-slate-300">Contractor Drivers #2010 SARS 3616 (0% PAYE/UIF)</span>
                  <strong className="text-amber-300">{formatCurrency(complianceStatus?.driverContractorPassThroughExcluded || 0)}</strong>
                </div>
                <div className="flex items-center justify-between bg-slate-800/40 px-2.5 py-1.5 rounded-lg text-[11px] text-slate-400">
                  <span>Customer Checkout GMV Processed (Informational):</span>
                  <span className="font-bold text-slate-300">{formatCurrency(complianceStatus?.grossGmvProcessed || 0)}</span>
                </div>
              </div>
            </div>
          </div>

          {/* Accrued SARS Tax Liabilities Grid */}
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-5 gap-4">
            {/* 1. VAT201 Net VAT */}
            <div className="bg-slate-800/60 p-5 rounded-2xl border border-slate-700/60 flex flex-col justify-between">
              <div>
                <span className="text-[10px] font-black text-slate-400 uppercase tracking-widest block mb-1">SARS VAT201 Return</span>
                <span className="text-xl font-mono font-black text-white block">
                  {formatCurrency(complianceStatus?.netVatPayable || 0)}
                </span>
                <span className="text-xs text-slate-400 mt-1 block">
                  Output (15%): {formatCurrency(complianceStatus?.vatOutputAccrued || 0)} <br />
                  Input VAT: -{formatCurrency(complianceStatus?.vatInputAccrued || 0)}
                </span>
              </div>
              <div className="mt-3 pt-3 border-t border-slate-700/50 flex items-center justify-between text-[11px] text-slate-400 font-medium">
                <span>Value-Added Tax</span>
                <span className="text-emerald-400 font-bold">15% Standard</span>
              </div>
            </div>

            {/* 2. EMP201 PAYE */}
            <div className="bg-slate-800/60 p-5 rounded-2xl border border-slate-700/60 flex flex-col justify-between">
              <div>
                <span className="text-[10px] font-black text-slate-400 uppercase tracking-widest block mb-1">SARS EMP201 PAYE</span>
                <span className="text-xl font-mono font-black text-white block">
                  {formatCurrency(complianceStatus?.payeAccrued || 0)}
                </span>
                <span className="text-xs text-slate-400 mt-1 block">
                  Salaried Staff #2020 Only (Independent Drivers #2010 Excluded)
                </span>
              </div>
              <div className="mt-3 pt-3 border-t border-slate-700/50 flex items-center justify-between text-[11px] text-slate-400 font-medium">
                <span>PAYE Tax</span>
                <span className="text-primary font-bold">Sliding Brackets</span>
              </div>
            </div>

            {/* 3. EMP201 UIF & SDL */}
            <div className="bg-slate-800/60 p-5 rounded-2xl border border-slate-700/60 flex flex-col justify-between">
              <div>
                <span className="text-[10px] font-black text-slate-400 uppercase tracking-widest block mb-1">SARS EMP201 UIF & SDL</span>
                <span className="text-xl font-mono font-black text-white block">
                  {formatCurrency((complianceStatus?.uifAccrued || 0) + (complianceStatus?.sdlAccrued || 0))}
                </span>
                <span className="text-xs text-slate-400 mt-1 block">
                  UIF (2%): {formatCurrency(complianceStatus?.uifAccrued || 0)} <br />
                  SDL (1%): {formatCurrency(complianceStatus?.sdlAccrued || 0)}
                </span>
              </div>
              <div className="mt-3 pt-3 border-t border-slate-700/50 flex items-center justify-between text-[11px] text-slate-400 font-medium">
                <span>Payroll Statutory</span>
                <span className="text-amber-400 font-bold">3% Total</span>
              </div>
            </div>

            {/* 4. ITR14 Corporate Income Tax */}
            <div className="bg-slate-800/60 p-5 rounded-2xl border border-slate-700/60 flex flex-col justify-between">
              <div>
                <span className="text-[10px] font-black text-slate-400 uppercase tracking-widest block mb-1">SARS ITR14 Corporate Tax</span>
                <span className="text-xl font-mono font-black text-white block">
                  {formatCurrency(complianceStatus?.corporateIncomeTaxProvision || 0)}
                </span>
                <span className="text-xs text-slate-400 mt-1 block">
                  27% Provision on Net Profit ({formatCurrency(complianceStatus?.netProfitBeforeTax || 0)})
                </span>
              </div>
              <div className="mt-3 pt-3 border-t border-slate-700/50 flex items-center justify-between text-[11px] text-slate-400 font-medium">
                <span>Corporate Tax</span>
                <span className="text-cyan-400 font-bold">27.0% Flat</span>
              </div>
            </div>

            {/* 5. SARS Dividends Tax (DWT 20%) */}
            <div className="bg-slate-800/60 p-5 rounded-2xl border border-slate-700/60 flex flex-col justify-between">
              <div>
                <span className="text-[10px] font-black text-slate-400 uppercase tracking-widest block mb-1">SARS Dividends Tax (DWT)</span>
                <span className="text-xl font-mono font-black text-emerald-400 block">
                  R0.00
                </span>
                <span className="text-xs text-slate-400 mt-1 block">
                  20% Tax On Declared Dividend Distributions
                </span>
              </div>
              <div className="mt-3 pt-3 border-t border-slate-700/50 flex items-center justify-between text-[11px] text-slate-400 font-medium">
                <span>Dividends Tax</span>
                <span className="text-emerald-400 font-bold">R0.00 (Exempt / Retained)</span>
              </div>
            </div>
          </div>

          {/* SARS Dividends Tax Legal Rule Explanation Banner */}
          <div className="bg-slate-900/90 border border-slate-800 p-4 rounded-2xl flex items-start gap-3">
            <div className="w-8 h-8 rounded-lg bg-emerald-500/10 text-emerald-400 flex items-center justify-center font-bold flex-shrink-0 mt-0.5">
              💡
            </div>
            <div className="text-xs text-slate-300 leading-relaxed">
              <strong className="text-white block mb-0.5">SARS Dividends Tax Rule (Section 64E of SA Income Tax Act):</strong>
              Earning a profit in any given month does <strong>NOT</strong> automatically trigger Dividends Tax. Monthly profits remain in the company as <strong>Retained Earnings</strong> to fund operations, expansion, or reserves. Dividends Tax (20%) is <strong>only payable if and when the board or owners explicitly declare and pay out a dividend distribution</strong> to shareholders.
            </div>
          </div>

          {/* Grand Total Tax Liability Banner */}
          <div className="p-5 rounded-2xl bg-gradient-to-r from-slate-950 via-slate-900 to-slate-950 border border-slate-700 flex flex-col md:flex-row items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-primary/20 text-primary flex items-center justify-center font-bold">
                <DollarSign size={20} />
              </div>
              <div>
                <span className="text-[10px] font-black uppercase tracking-widest text-slate-400">Total Accrued SARS Tax Liability</span>
                <span className="text-2xl font-mono font-black text-white block">
                  {formatCurrency(complianceStatus?.totalTaxLiability || 0)}
                </span>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <button
                onClick={handleDownloadSarsCsv}
                className="px-4 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-600 text-slate-950 font-black text-xs transition-all shadow-lg flex items-center gap-2 cursor-pointer"
              >
                <Download size={16} />
                <span>Export SARS eFiling CSV Return</span>
              </button>
              <span className="text-xs text-slate-400 font-medium">
                Firestore Listener: <strong className="text-emerald-400">LIVE SYNC ACTIVE</strong>
              </span>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: AI SARS Legal Document Prompt Extractor */}
      {activeTab === 'ai_extractor' && (
        <div className="mt-6 space-y-5 relative z-10">
          <div className="bg-slate-800/70 border border-slate-700 p-5 rounded-2xl">
            <div className="flex items-start justify-between gap-4 mb-3">
              <div>
                <span className="text-xs font-black text-amber-400 uppercase tracking-widest flex items-center gap-1.5">
                  <Sparkles size={16} /> Legal & Financial Data Extraction Prompt
                </span>
                <h3 className="text-lg font-bold text-white mt-1">
                  Extract SARS Tax Rules, Brackets & Thresholds via Gemini AI
                </h3>
              </div>
              <button
                onClick={() => setDocumentText(SAMPLE_SARS_NOTICE)}
                className="px-3 py-1.5 rounded-xl bg-slate-700 hover:bg-slate-600 text-white text-xs font-bold transition-all flex items-center gap-1.5"
              >
                <FileText size={14} />
                <span>Load Sample SARS Notice</span>
              </button>
            </div>

            <p className="text-xs text-slate-400 leading-relaxed mb-4">
              Paste official text or document legal notices from the South African Revenue Service (SARS). Gemini AI will parse structural tax brackets, thresholds, rebates, and medical credits, returning a strict JSON payload and updating active rules across Crave & ERP.
            </p>

            <textarea
              value={documentText}
              onChange={(e) => setDocumentText(e.target.value)}
              placeholder="Paste official SARS tax update notice or legal document text here..."
              className="w-full h-44 bg-slate-950 border border-slate-800 rounded-xl p-4 text-xs font-mono text-slate-200 focus:outline-none focus:border-primary transition-all placeholder:text-slate-600"
            />

            <div className="flex items-center justify-between mt-4">
              <span className="text-[11px] text-slate-400">
                Rule Engine: <strong className="text-slate-300">Zero Hallucination Strict Schema</strong>
              </span>

              <button
                onClick={handleExtractTaxRules}
                disabled={isExtracting || !documentText.trim()}
                className="px-6 py-3 rounded-xl bg-gradient-to-r from-primary to-orange-600 hover:opacity-95 text-white text-xs font-bold transition-all shadow-lg flex items-center gap-2 disabled:opacity-50"
              >
                {isExtracting ? (
                  <>
                    <RefreshCw size={16} className="animate-spin" />
                    <span>Gemini Parsing SARS Notice...</span>
                  </>
                ) : (
                  <>
                    <Sparkles size={16} />
                    <span>Extract & Sync SARS Rules</span>
                  </>
                )}
              </button>
            </div>

            {extractSuccess && (
              <div className="mt-4 p-4 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-400 text-xs font-semibold flex items-center gap-2">
                <CheckCircle2 size={16} />
                <span>{extractSuccess}</span>
              </div>
            )}

            {extractError && (
              <div className="mt-4 p-4 rounded-xl bg-red-500/10 border border-red-500/30 text-red-400 text-xs font-semibold flex items-center gap-2">
                <AlertTriangle size={16} />
                <span>{extractError}</span>
              </div>
            )}
          </div>

          {/* Extracted JSON Schema Preview */}
          {extractedJsonResult && (
            <div className="bg-slate-950 border border-slate-800 p-5 rounded-2xl">
              <span className="text-xs font-bold text-slate-400 uppercase tracking-widest block mb-2">
                Parsed JSON Payload (Strict Gemini Output Format):
              </span>
              <pre className="bg-slate-900 p-4 rounded-xl text-[11px] font-mono text-emerald-300 overflow-x-auto border border-slate-800">
                {JSON.stringify(extractedJsonResult, null, 2)}
              </pre>
            </div>
          )}
        </div>
      )}

      {/* TAB 3: Active Tax Brackets & Rules Viewer */}
      {activeTab === 'rules_viewer' && (
        <div className="mt-6 space-y-5 relative z-10">
          <div className="flex items-center justify-between">
            <h3 className="text-base font-bold text-white flex items-center gap-2">
              <Table size={18} className="text-primary" />
              Active SARS Individual & Employee Income Tax Brackets ({sarsRules.effective_tax_year})
            </h3>
            <span className="text-xs text-slate-400 font-mono">Effective: {sarsRules.effective_date || 'Current Tax Year'}</span>
          </div>

          <div className="bg-slate-800/80 border border-slate-700/80 rounded-2xl overflow-hidden">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-900/90 text-slate-400 font-bold uppercase tracking-wider text-[10px] border-b border-slate-700">
                <tr>
                  <th className="p-3">Bracket ID</th>
                  <th className="p-3">Minimum Earnings (ZAR)</th>
                  <th className="p-3">Maximum Earnings (ZAR)</th>
                  <th className="p-3">Base Tax Amount (ZAR)</th>
                  <th className="p-3">Tax Rate (%)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-700/50 font-mono text-slate-300">
                {sarsRules.income_tax_brackets.map((b, idx) => (
                  <tr key={idx} className="hover:bg-slate-700/30 transition-colors">
                    <td className="p-3 font-bold text-white">#{b.bracket_id || idx + 1}</td>
                    <td className="p-3 text-emerald-400">{formatCurrency(b.minimum_earnings)}</td>
                    <td className="p-3 text-amber-400">{b.maximum_earnings !== null ? formatCurrency(b.maximum_earnings) : 'No Limit'}</td>
                    <td className="p-3">{formatCurrency(b.base_tax_amount)}</td>
                    <td className="p-3 text-primary font-bold">{b.tax_rate_percentage}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Rebates & Thresholds Summary Grid */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="bg-slate-800/60 p-4 rounded-xl border border-slate-700/60">
              <span className="text-[10px] font-bold text-slate-400 uppercase tracking-widest block mb-2">Primary Tax Rebates</span>
              <ul className="text-xs space-y-1.5 text-slate-300">
                <li className="flex justify-between"><span>Primary (All):</span> <strong className="font-mono text-emerald-400">{formatCurrency(sarsRules.rebates.primary || 0)}</strong></li>
                <li className="flex justify-between"><span>Secondary (65+):</span> <strong className="font-mono text-emerald-400">{formatCurrency(sarsRules.rebates.secondary_65_and_older || 0)}</strong></li>
                <li className="flex justify-between"><span>Tertiary (75+):</span> <strong className="font-mono text-emerald-400">{formatCurrency(sarsRules.rebates.tertiary_75_and_older || 0)}</strong></li>
              </ul>
            </div>

            <div className="bg-slate-800/60 p-4 rounded-xl border border-slate-700/60">
              <span className="text-[10px] font-bold text-slate-400 uppercase tracking-widest block mb-2">Tax Thresholds</span>
              <ul className="text-xs space-y-1.5 text-slate-300">
                <li className="flex justify-between"><span>Under 65:</span> <strong className="font-mono text-amber-400">{formatCurrency(sarsRules.thresholds.under_65 || 0)}</strong></li>
                <li className="flex justify-between"><span>65 to 74:</span> <strong className="font-mono text-amber-400">{formatCurrency(sarsRules.thresholds.age_65_and_older || 0)}</strong></li>
                <li className="flex justify-between"><span>75 and older:</span> <strong className="font-mono text-amber-400">{formatCurrency(sarsRules.thresholds.age_75_and_older || 0)}</strong></li>
              </ul>
            </div>

            <div className="bg-slate-800/60 p-4 rounded-xl border border-slate-700/60">
              <span className="text-[10px] font-bold text-slate-400 uppercase tracking-widest block mb-2">Medical Aid Tax Credits</span>
              <ul className="text-xs space-y-1.5 text-slate-300">
                <li className="flex justify-between"><span>Main Member:</span> <strong className="font-mono text-cyan-400">{formatCurrency(sarsRules.medical_aid_credits.first_dependent_amount || 0)}/mo</strong></li>
                <li className="flex justify-between"><span>First Dependent:</span> <strong className="font-mono text-cyan-400">{formatCurrency(sarsRules.medical_aid_credits.second_dependent_amount || 0)}/mo</strong></li>
                <li className="flex justify-between"><span>Additional:</span> <strong className="font-mono text-cyan-400">{formatCurrency(sarsRules.medical_aid_credits.additional_dependents_amount || 0)}/mo</strong></li>
              </ul>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
