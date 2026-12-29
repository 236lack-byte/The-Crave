import { doc, onSnapshot, setDoc, getDoc } from 'firebase/firestore';
import { db } from '../firebase';
import { Order } from '../types';
import type { DeliveryPricingConfig } from '../lib/payouts';
import {
  ExpenseRecord,
  PayrollRecord,
  BankTransactionRecord,
  calculateAccountingData,
} from './accountingEngine';
import { authFetch } from './apiClient';

export interface IncomeTaxBracket {
  bracket_id: string | number;
  minimum_earnings: number;
  maximum_earnings: number | null;
  base_tax_amount: number;
  tax_rate_percentage: number;
}

export interface SarsTaxRules {
  effective_tax_year: string | number;
  effective_date: string | null;
  income_tax_brackets: IncomeTaxBracket[];
  rebates: {
    primary: number | null;
    secondary_65_and_older: number | null;
    tertiary_75_and_older: number | null;
  };
  thresholds: {
    under_65: number | null;
    age_65_and_older: number | null;
    age_75_and_older: number | null;
  };
  medical_aid_credits: {
    first_dependent_amount: number | null;
    second_dependent_amount: number | null;
    additional_dependents_amount: number | null;
  };
  updatedAt?: string;
}

export interface SarsComplianceStatus {
  cumulativeTurnover: number; // Platform Earned Fees Only (Service + Commissions + 5% Delivery + 15% Tip)
  grossGmvProcessed?: number; // Total customer checkout GMV (informational only; NOT Platform Turnover)
  restaurantSubaccountPassThroughExcluded?: number; // Settled direct to merchant Paystack subaccounts
  driverContractorPassThroughExcluded?: number; // Independent contractor #2010 SARS 3616 (95% del + 85% tip - 5% COD)
  platformFeeBreakdown?: {
    serviceFees: number;
    merchantCommissions: number;
    deliveryFees5Percent: number;
    tipFees15Percent: number;
  };
  paystackPlatformNetFeesDeducted?: number; // Platform's net Paystack fee expense (100% absorbed going forward; 65% historical)
  vatThresholdAmount: number; // Mandatory R1,000,000
  voluntaryVatThreshold: number; // R50,000
  isVatRegistrationMandatory: boolean;
  vatStatus: 'VOLUNTARY_EXEMPT' | 'VOLUNTARY_REGISTERED' | 'MANDATORY_REGISTERED';
  isTaxPayingEntity: boolean; // Flag indicating if tax payments/remittances are currently active
  taxFilingStatusNote: string;
  vatRatePercentage: number; // 15%
  vatOutputAccrued: number;
  vatInputAccrued: number;
  netVatPayable: number;
  payeAccrued: number;
  uifAccrued: number;
  sdlAccrued: number;
  corporateIncomeTaxRate: number; // 27%
  netProfitBeforeTax: number;
  corporateIncomeTaxProvision: number;
  totalTaxLiability: number;
  activeTaxRemittanceDue: number; // 0 if non-tax paying entity
  activeRulesTaxYear: string | number;
  lastUpdated: string;
}

// Default 2026/2027 SARS Official Baseline Rates for South Africa
export const DEFAULT_SARS_RULES: SarsTaxRules = {
  effective_tax_year: '2026/2027',
  effective_date: '2026-03-01',
  income_tax_brackets: [
    { bracket_id: '1', minimum_earnings: 0, maximum_earnings: 237100, base_tax_amount: 0, tax_rate_percentage: 18 },
    { bracket_id: '2', minimum_earnings: 237101, maximum_earnings: 370500, base_tax_amount: 42678, tax_rate_percentage: 26 },
    { bracket_id: '3', minimum_earnings: 370501, maximum_earnings: 512800, base_tax_amount: 77362, tax_rate_percentage: 31 },
    { bracket_id: '4', minimum_earnings: 512801, maximum_earnings: 673000, base_tax_amount: 121475, tax_rate_percentage: 36 },
    { bracket_id: '5', minimum_earnings: 673001, maximum_earnings: 857900, base_tax_amount: 179147, tax_rate_percentage: 39 },
    { bracket_id: '6', minimum_earnings: 857901, maximum_earnings: 1817000, base_tax_amount: 251258, tax_rate_percentage: 41 },
    { bracket_id: '7', minimum_earnings: 1817001, maximum_earnings: null, base_tax_amount: 644489, tax_rate_percentage: 45 }
  ],
  rebates: {
    primary: 17235,
    secondary_65_and_older: 9444,
    tertiary_75_and_older: 3145
  },
  thresholds: {
    under_65: 95750,
    age_65_and_older: 148217,
    age_75_and_older: 165689
  },
  medical_aid_credits: {
    first_dependent_amount: 364,
    second_dependent_amount: 364,
    additional_dependents_amount: 246
  }
};

/**
 * Extracts structural SARS tax rules using Gemini AI system prompt
 */
export async function extractSarsTaxRulesFromDoc(documentText: string): Promise<{ success: boolean; data?: SarsTaxRules; error?: string }> {
  try {
    const res = await authFetch('/api/sars/extract-tax-rules', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ documentText })
    });

    const result = await res.json();
    if (!res.ok || !result.success) {
      return { success: false, error: result.error || 'Failed to extract SARS rules' };
    }

    return { success: true, data: result.data };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Network error extracting SARS rules' };
  }
}

/**
 * Computes SARS Tax compliance, turnover threshold progress, and accrued liabilities across Crave & ERP.
 * Unified strictly on Platform Earned Fees (Service Fees + Merchant Commissions + 5% Delivery Fees + 15% Tip Fees).
 * Excludes Restaurant Paystack subaccount food payouts and Independent Contractor (#2010 SARS 3616) driver pass-throughs.
 */
export function calculateSarsCompliance(
  orders: Order[] = [],
  expenses: ExpenseRecord[] = [],
  payrollRecords: PayrollRecord[] = [],
  customRules?: SarsTaxRules,
  bankTxs: BankTransactionRecord[] = [],
  deliveryPricing?: DeliveryPricingConfig
): SarsComplianceStatus {
  const activeRules = customRules || DEFAULT_SARS_RULES;

  // 1. Derive unified Platform Fee-Only Revenue & Agency Exclusions via canonical accountingEngine
  const accounting = calculateAccountingData(
    orders,
    expenses,
    payrollRecords,
    bankTxs,
    0,
    undefined,
    deliveryPricing
  );

  // Platform SARS Taxable Turnover strictly includes Platform Earned Fees (excludes Merchant Subaccounts & Driver 95%/85%)
  const cumulativeTurnover = accounting.totalRevenue;

  // 2. Evaluate SARS VAT Threshold (Mandatory = R1,000,000 platform fee turnover)
  const vatThresholdAmount = 1000000;
  const voluntaryVatThreshold = 50000;
  const isVatRegistrationMandatory = cumulativeTurnover >= vatThresholdAmount;

  let vatStatus: 'VOLUNTARY_EXEMPT' | 'VOLUNTARY_REGISTERED' | 'MANDATORY_REGISTERED' = 'VOLUNTARY_EXEMPT';
  if (isVatRegistrationMandatory) {
    vatStatus = 'MANDATORY_REGISTERED';
  } else if (cumulativeTurnover >= voluntaryVatThreshold) {
    vatStatus = 'VOLUNTARY_REGISTERED';
  }

  // 3. VAT201 (15% strictly on Platform Fee Turnover minus Input VAT on Platform Operating Expenses & Bank Fees)
  const vatOutputAccrued = accounting.vatOutput15Percent;
  const vatInputAccrued = accounting.vatInput15Percent;
  const netVatPayable = accounting.vatNetPayable;

  // 4. EMP201 Payroll Taxes (Strictly Salaried Employees #2020 — Independent Contractor Drivers #2010 carry 0 PAYE/UIF/SDL)
  const payeAccrued = accounting.payeTaxWithheld;
  const uifAccrued = accounting.uifTotalDeductions;
  const sdlAccrued = accounting.sdlTaxLiability;

  // 5. ITR14 Corporate Income Tax (27% on Platform Net Operating Profit before Tax)
  const netProfitBeforeTax = accounting.netOperatingProfitBeforeTax;
  const corporateIncomeTaxProvision = Number(accounting.estimatedCorporateTax27Percent.toFixed(2));

  // 6. Aggregate Total SARS Liabilities
  const totalTaxLiability = Number(accounting.sarsTaxLiabilityTotal.toFixed(2));

  // 7. Pre-Threshold Exemption Status (below R1,000,000 mandatory turnover)
  const isTaxPayingEntity = isVatRegistrationMandatory;
  const activeTaxRemittanceDue = isTaxPayingEntity ? totalTaxLiability : 0;
  const taxFilingStatusNote = isVatRegistrationMandatory
    ? "Mandatory SARS VAT Registration Active (Platform fee turnover reached R1,000,000+)"
    : "Non-Tax Paying Entity / Pre-Tax Exemption Active (Platform fee turnover excludes merchant food & contractor driver pass-throughs; below R1m threshold)";

  return {
    cumulativeTurnover,
    grossGmvProcessed: accounting.grossCustomerPayments,
    restaurantSubaccountPassThroughExcluded: accounting.restaurantSubaccountPassThrough,
    driverContractorPassThroughExcluded: accounting.driverAgencyPassThrough,
    platformFeeBreakdown: {
      serviceFees: accounting.platformServiceFees,
      merchantCommissions: accounting.merchantCommissions,
      deliveryFees5Percent: accounting.deliveryFeesRevenue,
      tipFees15Percent: accounting.platformTipFees,
    },
    paystackPlatformNetFeesDeducted: accounting.paystackProcessingFees,
    vatThresholdAmount,
    voluntaryVatThreshold,
    isVatRegistrationMandatory,
    vatStatus,
    isTaxPayingEntity,
    taxFilingStatusNote,
    vatRatePercentage: 15,
    vatOutputAccrued,
    vatInputAccrued,
    netVatPayable,
    payeAccrued,
    uifAccrued,
    sdlAccrued,
    corporateIncomeTaxRate: 27,
    netProfitBeforeTax,
    corporateIncomeTaxProvision,
    totalTaxLiability,
    activeTaxRemittanceDue,
    activeRulesTaxYear: activeRules.effective_tax_year,
    lastUpdated: new Date().toISOString()
  };
}

/**
 * Persists updated SARS compliance status to shared Firestore document
 */
export async function syncSarsComplianceToFirestore(status: SarsComplianceStatus): Promise<void> {
  try {
    const statusRef = doc(db, 'sars_compliance_status', 'current_status');
    await setDoc(statusRef, status, { merge: true });
  } catch (err) {
    console.warn('Error syncing SARS compliance to Firestore:', err);
  }
}

/**
 * Subscribes to shared SARS compliance status in Firestore
 */
export function subscribeToSarsCompliance(callback: (status: SarsComplianceStatus | null) => void) {
  const statusRef = doc(db, 'sars_compliance_status', 'current_status');
  return onSnapshot(statusRef, (snapshot) => {
    if (snapshot.exists()) {
      callback(snapshot.data() as SarsComplianceStatus);
    } else {
      callback(null);
    }
  }, (err) => {
    console.warn('Error listening to SARS compliance snapshot:', err);
  });
}

/**
 * Subscribes to shared SARS active tax rules in Firestore
 */
export function subscribeToSarsTaxRules(callback: (rules: SarsTaxRules | null) => void) {
  const rulesRef = doc(db, 'sars_tax_rules', 'active_rules');
  return onSnapshot(rulesRef, (snapshot) => {
    if (snapshot.exists()) {
      callback(snapshot.data() as SarsTaxRules);
    } else {
      callback(null);
    }
  }, (err) => {
    console.warn('Error listening to SARS tax rules snapshot:', err);
  });
}
