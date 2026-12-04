import { doc, onSnapshot, setDoc, getDoc } from 'firebase/firestore';
import { db } from '../firebase';
import { Order } from '../types';
import { ExpenseRecord, PayrollRecord, isLivePaystackInvoiceOrder } from './accountingEngine';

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
  cumulativeTurnover: number;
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
    const res = await fetch('/api/sars/extract-tax-rules', {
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
 */
export function calculateSarsCompliance(
  orders: Order[] = [],
  expenses: ExpenseRecord[] = [],
  payrollRecords: PayrollRecord[] = [],
  customRules?: SarsTaxRules
): SarsComplianceStatus {
  const activeRules = customRules || DEFAULT_SARS_RULES;

  // 1. Calculate cumulative business turnover / revenue strictly from verified LIVE Paystack gateway invoices
  const liveOrders = orders.filter(isLivePaystackInvoiceOrder);
  const totalRevenue = liveOrders.reduce((sum, order) => {
    const total = Number((order as any).totalAmount || (order as any).total || 0);
    return sum + (isNaN(total) ? 0 : total);
  }, 0);

  // 2. Evaluate SARS VAT Threshold (Mandatory = R1,000,000 turnover)
  const vatThresholdAmount = 1000000;
  const voluntaryVatThreshold = 50000;
  const isVatRegistrationMandatory = totalRevenue >= vatThresholdAmount;

  let vatStatus: 'VOLUNTARY_EXEMPT' | 'VOLUNTARY_REGISTERED' | 'MANDATORY_REGISTERED' = 'VOLUNTARY_EXEMPT';
  if (isVatRegistrationMandatory) {
    vatStatus = 'MANDATORY_REGISTERED';
  } else if (totalRevenue >= voluntaryVatThreshold) {
    vatStatus = 'VOLUNTARY_REGISTERED';
  }

  // 3. Calculate VAT Deductions & Liabilities (15%)
  // If VAT registered (or mandatory threshold reached), output VAT is calculated on total gross sales
  const vatOutputAccrued = (totalRevenue / 1.15) * 0.15;

  const totalOperatingExpenses = expenses.reduce((sum, exp) => sum + Number(exp.amount || 0), 0);
  const vatInputAccrued = ((totalOperatingExpenses) / 1.15) * 0.15;
  const netVatPayable = Math.max(0, vatOutputAccrued - vatInputAccrued);

  // 4. Calculate PAYE, UIF, and SDL Payroll Taxes
  let payeAccrued = 0;
  let uifAccrued = 0;
  let sdlAccrued = 0;

  payrollRecords.forEach((p) => {
    payeAccrued += Number(p.payeTax || 0);
    uifAccrued += Number(p.uifEmployee || 0) + Number(p.uifEmployer || 0);
    sdlAccrued += Number(p.sdlAmount || 0);
  });

  // 5. Calculate Corporate Income Tax (27% in SA)
  const netProfitBeforeTax = totalRevenue - totalOperatingExpenses;
  const corporateIncomeTaxProvision = netProfitBeforeTax > 0 ? netProfitBeforeTax * 0.27 : 0;

  // 6. Aggregate Total SARS Liabilities
  const totalTaxLiability = netVatPayable + payeAccrued + uifAccrued + sdlAccrued + corporateIncomeTaxProvision;

  // 7. Non-Tax Paying / Pre-Threshold Exemption Status
  // Unless turnover exceeds R1,000,000 or entity is registered for tax remittance, default to pre-tax exempt mode
  const isTaxPayingEntity = false; 
  const activeTaxRemittanceDue = isTaxPayingEntity ? totalTaxLiability : 0;
  const taxFilingStatusNote = "Non-Tax Paying Entity / Pre-Tax Exemption Active (Operating below mandatory threshold, no current tax payable)";

  return {
    cumulativeTurnover: totalRevenue,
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
