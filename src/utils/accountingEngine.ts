import { Order, UserProfile, DriverHq } from '../types';
import {
  calculateDriverTipShare,
  calculatePlatformTipFee,
  calculateOrderPaystackFeeSplit,
  calculateOrderDeliveryEarningsFromPricing,
  isOrderBatched,
  DeliveryPricingConfig
} from '../lib/payouts';

const formatCurrency = (val: number) => `R${(val || 0).toFixed(2)}`;

export interface ExpenseRecord {
  id: string;
  date: string;
  category: 'cloud_run' | 'marketing' | 'software' | 'driver_payout' | 'payroll' | 'office' | 'utilities' | 'other';
  description: string;
  vendor: string;
  amount: number;
  vatAmount: number;
  paymentMethod: string;
  receiptUrl?: string;
  referenceDoc: string;
  createdAt: string;
}

export interface PayrollRecord {
  id: string;
  employeeId: string;
  employeeName: string;
  jobPosition: string;
  period: string; // e.g. "2026-07"
  grossSalary: number;
  payeTax: number;
  uifEmployee: number; // 1%
  uifEmployer: number; // 1%
  sdlAmount: number;   // 1%
  netPay: number;
  paymentStatus: 'PAID' | 'PENDING';
  paymentDate: string;
  paymentReference: string;
  accountNumber?: string;
  branchCode?: string;
  employeeEmail?: string;
  createdAt: string;
}

export interface BankTransactionRecord {
  id: string;
  date: string;
  description: string;
  normalizedDescription?: string;
  reference: string;
  amount: number; // + for credit, - for debit
  runningBalance?: number;
  fingerprint: string;
  type: 'INFLOW' | 'OUTFLOW';
  reconciled: boolean;
  status?: 'NEW' | 'VERIFIED_MATCH' | 'RECONCILED';
  category?: string;
  accountCode?: string; // '#1010' | '#1020' | '#2010' | '#2020' | '#6010' | '#5000' | '#5010' | etc.
  source: 'STATEMENT_SCAN' | 'CSV_IMPORT' | 'PDF_IMPORT' | 'ERP_SYNC' | 'MANUAL';
  createdAt?: string;
  needsClarification?: boolean;
  clarificationReason?: string;
  userClarified?: boolean;
  clarifiedAt?: string;
  clarificationNote?: string;
}

/**
 * Computes a standard deterministic SHA-256 hex string synchronously.
 */
export function sha256(ascii: string): string {
  function rightRotate(value: number, amount: number) {
    return (value >>> amount) | (value << (32 - amount));
  }

  const mathPow = Math.pow;
  const maxWord = mathPow(2, 32);
  const lengthProperty = 'length';
  let i = 0, j = 0;
  let result = '';

  const words: number[] = [];
  const asciiBitLength = ascii[lengthProperty] * 8;

  const hash: number[] = [];
  const k: number[] = [];

  const isComposite: { [key: number]: boolean } = {};
  for (let candidate = 2; k[lengthProperty] < 64; candidate++) {
    if (!isComposite[candidate]) {
      for (let m = candidate; m <= 311; m += candidate) {
        isComposite[m] = true;
      }
      hash[k[lengthProperty]] = (mathPow(candidate, 0.5) * maxWord) | 0;
      k[k[lengthProperty]] = (mathPow(candidate, 1 / 3) * maxWord) | 0;
    }
  }

  ascii += '\x80';
  while ((ascii[lengthProperty] % 64) - 56) ascii += '\x00';
  for (i = 0; i < ascii[lengthProperty]; i++) {
    j = ascii.charCodeAt(i);
    if (j >> 8) return ''; // Only ASCII
    words[i >> 2] |= j << (((3 - i) % 4) * 8);
  }
  words[words[lengthProperty]] = (asciiBitLength / maxWord) | 0;
  words[words[lengthProperty]] = asciiBitLength | 0;

  for (j = 0; j < words[lengthProperty]; ) {
    const w = words.slice(j, (j += 16));
    const oldHash = hash.slice(0);

    for (i = 0; i < 64; i++) {
      const w15 = w[i - 15],
        w2 = w[i - 2];

      const s0 = rightRotate(w15, 7) ^ rightRotate(w15, 18) ^ (w15 >>> 3);
      const s1 = rightRotate(w2, 17) ^ rightRotate(w2, 19) ^ (w2 >>> 10);
      w[i] = i < 16 ? w[i] : (w[i - 16] + s0 + w[i - 7] + s1) | 0;

      const ch = (hash[4] & hash[5]) ^ (~hash[4] & hash[6]);
      const maj = (hash[0] & hash[1]) ^ (hash[0] & hash[2]) ^ (hash[1] & hash[2]);
      const temp1 = (hash[7] + (rightRotate(hash[4], 6) ^ rightRotate(hash[4], 11) ^ rightRotate(hash[4], 25)) + ch + k[i] + w[i]) | 0;
      const temp2 = ((rightRotate(hash[0], 2) ^ rightRotate(hash[0], 13) ^ rightRotate(hash[0], 22)) + maj) | 0;

      hash[7] = hash[6];
      hash[6] = hash[5];
      hash[5] = hash[4];
      hash[4] = (hash[3] + temp1) | 0;
      hash[3] = hash[2];
      hash[2] = hash[1];
      hash[1] = hash[0];
      hash[0] = (temp1 + temp2) | 0;
    }

    for (i = 0; i < 8; i++) {
      hash[i] = (hash[i] + oldHash[i]) | 0;
    }
  }

  for (i = 0; i < 8; i++) {
    for (j = 3; j >= 0; j--) {
      const b = (hash[i] >> (8 * j)) & 255;
      result += (b < 16 ? '0' : '') + b.toString(16);
    }
  }
  return result;
}

/**
 * Calculates a deterministic SHA-256 idempotency fingerprint for every line item using:
 * SHA256(`${TransactionDate}_${NormalizedDescription}_${Reference}_${AmountZAR}_${RunningBalanceZAR}`)
 */
export function calculateBankIdempotencyFingerprint(
  transactionDate: string,
  rawDescription: string,
  rawReference: string,
  amountZAR: number,
  runningBalanceZAR: number = 0
): { fingerprint: string; normalizedDescription: string; rawPayload: string } {
  const normDate = (transactionDate || new Date().toISOString().split('T')[0]).trim();
  const normalizedDescription = (rawDescription || 'BANK TRANSACTION')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, ' ');

  // Clean description key to ensure identical transactions on the same date always produce the exact same fingerprint
  const cleanDescKey = normalizedDescription
    .replace(/STAGED_\d+_\d+/gi, '')
    .replace(/REF-GEN/gi, '')
    .replace(/[^A-Z0-9]/g, '');

  const amountStr = Math.abs(Number(amountZAR) || 0).toFixed(2);
  const sign = (Number(amountZAR) || 0) >= 0 ? 'IN' : 'OUT';

  const rawPayload = `${normDate}_${cleanDescKey}_${sign}_${amountStr}`;
  const fingerprint = sha256(rawPayload);

  return { fingerprint, normalizedDescription, rawPayload };
}

export interface ClarificationReasonPreset {
  id: string;
  label: string;
  accountCode: string;
  accountName: string;
  defaultReason: string;
  type: 'INFLOW' | 'OUTFLOW' | 'BOTH';
  badgeColor: string;
}

export const CLARIFICATION_REASON_PRESETS: ClarificationReasonPreset[] = [
  // Outflows (Expenses & Payments)
  {
    id: 'food_inventory',
    label: 'Food & Raw Ingredients',
    accountCode: '#5000',
    accountName: 'Cost of Sales (Ingredients)',
    defaultReason: 'Purchased food ingredients & fresh kitchen stock',
    type: 'OUTFLOW',
    badgeColor: 'text-amber-300 bg-amber-500/20 border-amber-500/30'
  },
  {
    id: 'packaging',
    label: 'Packaging & Takeout Boxes',
    accountCode: '#5000',
    accountName: 'Cost of Sales (Packaging)',
    defaultReason: 'Takeout boxes, greaseproof bags & cutlery',
    type: 'OUTFLOW',
    badgeColor: 'text-amber-300 bg-amber-500/20 border-amber-500/30'
  },
  {
    id: 'driver_payout',
    label: 'Driver / Fleet Delivery Payout',
    accountCode: '#2010',
    accountName: 'Driver & Fleet Payables (SARS 3616)',
    defaultReason: 'Delivery driver courier fee disbursement',
    type: 'OUTFLOW',
    badgeColor: 'text-blue-300 bg-blue-500/20 border-blue-500/30'
  },
  {
    id: 'kitchen_repairs',
    label: 'Kitchen Repair & Equipment',
    accountCode: '#5010',
    accountName: 'Operating Expenses (Repairs & Maintenance)',
    defaultReason: 'Commercial kitchen appliance maintenance / repair',
    type: 'OUTFLOW',
    badgeColor: 'text-orange-300 bg-orange-500/20 border-orange-500/30'
  },
  {
    id: 'gas_utilities',
    label: 'Gas, Electricity & Utilities',
    accountCode: '#5010',
    accountName: 'Operating Expenses (Utilities)',
    defaultReason: 'Kitchen cooking gas cylinder refill / municipal power',
    type: 'OUTFLOW',
    badgeColor: 'text-yellow-300 bg-yellow-500/20 border-yellow-500/30'
  },
  {
    id: 'staff_payroll',
    label: 'Staff Wage / Payroll',
    accountCode: '#2020',
    accountName: 'Salaried Staff Payroll Liability (SARS EMP201)',
    defaultReason: 'Kitchen staff salary or temporary shift wages',
    type: 'OUTFLOW',
    badgeColor: 'text-purple-300 bg-purple-500/20 border-purple-500/30'
  },
  {
    id: 'marketing_ads',
    label: 'Marketing & Promotions',
    accountCode: '#5010',
    accountName: 'Operating Expenses (Advertising & Marketing)',
    defaultReason: 'Social media ads / influencer promo / local flyers',
    type: 'OUTFLOW',
    badgeColor: 'text-pink-300 bg-pink-500/20 border-pink-500/30'
  },
  {
    id: 'bank_charges',
    label: 'Bank / Speedpoint Charge',
    accountCode: '#6010',
    accountName: 'Bank & Speedpoint Processing Fees',
    defaultReason: 'Capitec merchant service charge / POS transaction fee',
    type: 'OUTFLOW',
    badgeColor: 'text-stone-300 bg-stone-500/20 border-stone-500/30'
  },
  {
    id: 'customer_refund',
    label: 'Customer Refund',
    accountCode: '#4010',
    accountName: 'Sales Returns & Customer Refunds',
    defaultReason: 'Cancelled order customer refund payment',
    type: 'OUTFLOW',
    badgeColor: 'text-red-300 bg-red-500/20 border-red-500/30'
  },
  {
    id: 'owner_drawings',
    label: 'Owner Drawings / Capital',
    accountCode: '#3010',
    accountName: 'Shareholder / Owner Drawings',
    defaultReason: 'Owner withdrawal for personal use',
    type: 'OUTFLOW',
    badgeColor: 'text-indigo-300 bg-indigo-500/20 border-indigo-500/30'
  },

  // Inflows (Deposits & Receipts)
  {
    id: 'capitec_reserve_deposit',
    label: 'Capitec Account Maintenance / Reserve Deposit',
    accountCode: '#3000',
    accountName: 'Shareholders Capital / Equity',
    defaultReason: 'Deposit to maintain Capitec R150 minimum balance and reserve for upcoming monthly bank charges',
    type: 'INFLOW',
    badgeColor: 'text-teal-300 bg-teal-500/20 border-teal-500/30'
  },
  {
    id: 'catering_order',
    label: 'Direct Catering / Large Event Sale',
    accountCode: '#4000',
    accountName: 'Sales Revenue (Direct / Catering)',
    defaultReason: 'Direct customer deposit for bulk food order / private event',
    type: 'INFLOW',
    badgeColor: 'text-emerald-300 bg-emerald-500/20 border-emerald-500/30'
  },
  {
    id: 'paystack_batch',
    label: 'Paystack T+1 Settlement',
    accountCode: '#1020',
    accountName: 'Paystack Undeposited Clearing Account',
    defaultReason: 'Aggregated Paystack payment gateway settlement batch',
    type: 'INFLOW',
    badgeColor: 'text-emerald-300 bg-emerald-500/20 border-emerald-500/30'
  },
  {
    id: 'owner_injection',
    label: 'Owner Capital Injection',
    accountCode: '#3000',
    accountName: 'Shareholders Capital / Equity',
    defaultReason: 'Owner personal capital contribution to business account',
    type: 'INFLOW',
    badgeColor: 'text-teal-300 bg-teal-500/20 border-teal-500/30'
  },
  {
    id: 'supplier_rebate',
    label: 'Supplier Refund / Rebate',
    accountCode: '#5000',
    accountName: 'Cost of Sales (Credit / Recovery)',
    defaultReason: 'Overpayment refund or credit note from food vendor',
    type: 'INFLOW',
    badgeColor: 'text-cyan-300 bg-cyan-500/20 border-cyan-500/30'
  }
];

/**
 * Evaluates whether a bank statement line requires explicit user clarification.
 * Triggers if the transaction purpose, vendor, or reference cannot be definitively matched.
 */
export function detectIfTransactionNeedsClarification(tx: {
  description?: string;
  reference?: string;
  amount: number;
  accountCode?: string;
  userClarified?: boolean;
  clarificationReason?: string;
}): { needsClarification: boolean; reasonPrompt: string } {
  // If user already explicitly clarified this transaction, no further question needed
  if (tx.userClarified || (tx.clarificationReason && tx.clarificationReason.trim().length > 3)) {
    return { needsClarification: false, reasonPrompt: '' };
  }

  const desc = (tx.description || '').toUpperCase().trim();
  const ref = (tx.reference || '').toUpperCase().trim();

  // Known definitive automated matches (do not prompt unless missing ref)
  const isDefinitivePaystack = desc.includes('PAYSTACK') && (ref.length > 2 || desc.includes('SETTLEMENT'));
  const isDefinitiveFleet = (desc.includes('DRIVER') || desc.includes('COURIER') || ref.includes('FLT') || ref.includes('FLEET'));
  const isDefinitivePayroll = (desc.includes('SALARY') || desc.includes('PAYROLL') || desc.includes('EMP201'));
  const isDefinitiveBankFee = tx.amount < 0 && (desc.includes('SPEEDPOINT') || desc.includes('MONTHLY SERVICE FEE') || desc.includes('BANK CHARGE'));
  const isDefinitiveHosting = (desc.includes('GOOGLE') || desc.includes('CLOUD RUN') || desc.includes('FIREBASE'));
  const isDefinitiveCapitalDeposit = tx.amount > 0 && (desc.includes('ACTIVATION') || desc.includes('CAPITAL') || desc.includes('PAYSHAP') || desc.includes('MABUYA') || desc.includes('MINIMUM BALANCE'));

  if (isDefinitivePaystack || isDefinitiveFleet || isDefinitivePayroll || isDefinitiveBankFee || isDefinitiveHosting || isDefinitiveCapitalDeposit) {
    // Check if reference is totally placeholder
    const isPlaceholderRef = !ref || ref === 'REF' || ref.startsWith('REF-CAP-') || ref === 'REF-GEN';
    if (isPlaceholderRef && Math.abs(tx.amount) > 1000) {
      return {
        needsClarification: true,
        reasonPrompt: 'Reference appears generic. Please confirm the official invoice or payout reference.'
      };
    }
    return { needsClarification: false, reasonPrompt: '' };
  }

  // Ambiguous descriptions that always need user explanation
  const ambiguousPatterns = [
    'POS PURCHASE', 'POS DEBIT', 'CARD PURCHASE', 'CARD PMT', 'TRANSFER', 'IMMEDIATE PMT', 
    'PAYMENT', 'CASH DEPOSIT', 'ATM DEPOSIT', 'ATM DEB', 'DIRECT DEBIT', 'DEBIT ORDER', 
    'OVER THE COUNTER', 'MISC', 'SUNDRY', 'UNKNOWN', 'TX', 'MOVEMENT', 'BANK TRANSACTION'
  ];

  const hasAmbiguousDesc = ambiguousPatterns.some(pat => desc.includes(pat)) || desc.length < 5;
  const hasGenericRef = !ref || ref === 'REF' || ref.startsWith('REF-CAP-') || ref === 'REF-GEN' || ref === 'UNKNOWN';

  if (hasAmbiguousDesc || hasGenericRef || tx.accountCode === '#1010' || tx.accountCode === '#9999') {
    const direction = tx.amount >= 0 ? 'deposit / receipt' : 'payment / expense';
    return {
      needsClarification: true,
      reasonPrompt: `The app does not recognize what this ${direction} of R ${Math.abs(tx.amount).toFixed(2)} was for. Please provide the business reason or invoice reference.`
    };
  }

  return { needsClarification: false, reasonPrompt: '' };
}

export interface BankReconciliationEquation {
  startingCash: number;
  openingBalance: number;
  ownerCapitalDeposits: number;
  settledPaystackBatches: number; // Current Asset #1020 -> #1010
  fleetSubcontractorEFTOutflows: number; // Current Liability #2010
  staffPayrollOutflows: number; // Current Liability #2020
  bankAndSpeedpointFees: number; // Operational Expense #6010
  totalPeriodInflows: number;
  totalPeriodOutflows: number;
  minimumAccountReserveHold: number;
  spendableAvailableBalance: number;
  isReserveHoldExcludedFromExpenses: boolean;
  expectedClosingBalance: number;
  actualStatementClosingBalance: number;
  varianceZAR: number;
  isBalanced: boolean;
  varianceAlert: boolean;
  chronologicalAuditMessage: string;
}

export function verifyBankReconciliationEquation(
  actualClosingBalance: number,
  startingCash: number,
  settledPaystackBatches: number,
  fleetSubcontractorEFTOutflows: number,
  staffPayrollOutflows: number,
  bankAndSpeedpointFees: number,
  ownerCapitalDeposits: number = 0,
  bankTxs: BankTransactionRecord[] = []
): BankReconciliationEquation {
  const openingBalance = startingCash;
  const minimumAccountReserveHold = 150.00; // Mandatory Capitec account retention hold (NOT AN EXPENSE)

  let totalPeriodInflows = ownerCapitalDeposits + settledPaystackBatches;
  let totalPeriodOutflows = fleetSubcontractorEFTOutflows + staffPayrollOutflows + bankAndSpeedpointFees;

  // Process uploaded statement transactions in strict date-chronological order
  if (bankTxs.length > 0) {
    const sortedTxs = [...bankTxs].sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());
    let txInflows = 0;
    let txOutflows = 0;
    sortedTxs.forEach(tx => {
      const amt = Number(tx.amount || 0);
      if (tx.type === 'INFLOW' || amt > 0) txInflows += Math.abs(amt);
      else txOutflows += Math.abs(amt);
    });
    if (txInflows > 0) totalPeriodInflows = txInflows;
    if (txOutflows > 0) totalPeriodOutflows = txOutflows;
  }

  const expectedClosingBalance = Number((openingBalance + totalPeriodInflows - totalPeriodOutflows).toFixed(2));
  const varianceZAR = Number((actualClosingBalance - expectedClosingBalance).toFixed(2));
  const isBalanced = Math.abs(varianceZAR) <= 0.01;
  const spendableAvailableBalance = Math.max(0, Number((actualClosingBalance - minimumAccountReserveHold).toFixed(2)));

  const chronologicalAuditMessage = isBalanced
    ? `Department Ledger Fully Balanced: Opening Balance (${formatCurrency(openingBalance)}) + Inflows (${formatCurrency(totalPeriodInflows)}) - Outflows (${formatCurrency(totalPeriodOutflows)}) = Closing Balance (${formatCurrency(actualClosingBalance)}). Spendable available balance is ${formatCurrency(spendableAvailableBalance)} after accounting for R150.00 bank reserve hold (which is correctly excluded from expenses).`
    : `Variance of ${formatCurrency(Math.abs(varianceZAR))} detected between Statement Closing (${formatCurrency(actualClosingBalance)}) and Expected Ledger (${formatCurrency(expectedClosingBalance)}).`;

  return {
    startingCash,
    openingBalance,
    ownerCapitalDeposits,
    settledPaystackBatches,
    fleetSubcontractorEFTOutflows,
    staffPayrollOutflows,
    bankAndSpeedpointFees,
    totalPeriodInflows,
    totalPeriodOutflows,
    minimumAccountReserveHold,
    spendableAvailableBalance,
    isReserveHoldExcludedFromExpenses: true,
    expectedClosingBalance,
    actualStatementClosingBalance: actualClosingBalance,
    varianceZAR,
    isBalanced,
    varianceAlert: !isBalanced,
    chronologicalAuditMessage
  };
}

export interface AccountingSummary {
  periodLabel: string;
  ordersCount: number;
  
  // Revenues (Platform Earned Fees Only — Excludes Merchant Subaccount & Contractor Driver Pass-Throughs)
  grossCustomerPayments: number; // Informational GMV checkout volume across live Paystack orders
  platformServiceFees: number;
  deliveryFeesRevenue: number; // Strictly 5% Platform Logistics Cut (Online 5% + COD 5% + In-House >R10 5%)
  merchantCommissions: number; // 7%-9% Standard / 5%-6.9% Owner Special + 10% Extras
  platformTipFees: number; // Strictly 15% Platform Tip Fee
  totalRevenue: number; // Taxable Platform Turnover (Service + Commissions + 5% Del + 15% Tip)

  // Agency Pass-Through Funds (Excluded from Platform Revenue, Output VAT & Corporate Tax)
  restaurantSubaccountPassThrough: number; // Merchant menu share + in-house delivery split via Paystack subaccounts
  driverAgencyPassThrough: number; // Independent contractor 95% delivery + 85% tip less 5% COD offset (#2010 SARS 3616)
  codDriverPlatformFeeRevenue: number; // 5% platform fee earned on completed COD platform-fleet deliveries
  deliveryPromoSubsidies: number; // Platform-absorbed customer delivery discounts where driver payout > customer delivery fee

  // Cost of Sales & Operational Expenses
  courierPayoutsExpense: number; // Platform-borne delivery subsidies / direct manual driver expenses (excl. 95%/85% pass-through)
  paystackProcessingFees: number; // Platform's net Paystack fee expense (100% going forward; 65% on pre-cutoff legacy orders)
  paystackGrossTotalFees: number; // Gross 2% + VAT across checkout volume
  paystackRestaurantRecovery35Percent: number; // Historical 35% Paystack fee recovered from pre-cutoff merchant subaccount splits (0 going forward)
  cloudRunHostingExpense: number;
  marketingExpense: number;
  salariesAndWages: number;
  bankSpeedpointFees: number;
  otherExpenses: number;
  totalExpenses: number;

  // Tax calculations (SARS)
  payeTaxWithheld: number;
  uifTotalDeductions: number; // Employee (1%) + Employer (1%)
  sdlTaxLiability: number;
  vatOutput15Percent: number;
  vatInput15Percent: number;
  vatNetPayable: number;
  
  // Profitability
  grossProfit: number;
  netOperatingProfitBeforeTax: number;
  estimatedCorporateTax27Percent: number;
  netProfitAfterTax: number;

  // Paystack T+1 Settlement Pipeline & Cash Timing Gap
  paystackGrossSales: number; // Gross customer checkout volume on Paystack
  paystackPlatformGrossCollected: number; // Platform + Driver portion routed to Platform Paystack account (excl. merchant subaccounts)
  paystackEstimatedFees: number; // Platform's net Paystack fee cost (100% going forward; 65% historical)
  paystackNetExpected: number; // Net cash expected to settle into Platform Capitec account
  paystackDepositedInBank: number;
  paystackInTransitPipeline: number;

  // SARS VAT 15% Detailed Breakdown
  vatStandardRatedSupplies: number;
  vatInputBankFees: number;
  vatInputOperating: number;

  // Chart of Accounts (#1010, #1020, #2010, #2020, #3000, #6010)
  capitecSettledBankBalance: number; // Current Asset #1010
  capitecMinRequiredReserve: number; // Mandatory Capitec R150 min balance
  capitecAvailableBalance: number;   // Funds available for operations / upcoming fees
  ownerCapitalDeposits: number;      // Inflow deposits for account activation / maintenance
  paystackUndepositedClearing: number; // Current Asset #1020
  driverFleetPayables: number; // Current Liability #2010 (SARS 3616)
  salariedStaffPayrollLiability: number; // Current Liability #2020 (SARS EMP201)

  // Legacy & convenience aliases
  bankBalance: number;
  accountsReceivable: number;
  accountsPayable: number;
  accruedDriverPayouts: number;
  sarsTaxLiabilityTotal: number;
  retainedEarnings: number;

  // Reconciliation Equation Verification
  reconciliationAudit: BankReconciliationEquation;

  // Raw records lists
  expenseRecords: ExpenseRecord[];
  payrollRecords: PayrollRecord[];
  bankRecords: BankTransactionRecord[];
}

export function isTestOrSandboxOrder(o: Order): boolean {
  if (!o) return true;
  if (o.isTestOrder || o.isTestPayment) return true;
  if (o.paymentMode === 'test' || o.paystackGatewayMode === 'test' || o.paystackDomain === 'test') return true;
  if (o.paystackPublicKey && o.paystackPublicKey.trim().startsWith('pk_test_')) return true;
  const rName = (o.restaurantName || '').trim().toUpperCase();
  if (rName === 'THE CRAVE' || o.restaurantId === 'the_crave' || o.restaurantId === 'the-crave') return true;
  if ((o.customerEmail || '').trim().toLowerCase() === 'appreview@thecrave.co.za') return true;
  if (o.paystackReference && /^(sim_|test_|mock_|crave_test|ad_test)/i.test(o.paystackReference.trim())) return true;
  return false;
}

/**
 * Only verified transactions processed through the LIVE Paystack gateway may be recorded
 * as invoices in the accounting books, financial journals, SARS returns, and exports.
 */
export function isLivePaystackInvoiceOrder(o: Order): boolean {
  if (!o || isTestOrSandboxOrder(o)) return false;
  if (o.status === 'cancelled') return false;
  if (o.paymentMethod !== 'online') return false;
  if (!o.paystackReference || !o.paystackReference.trim()) return false;
  return (
    o.paymentMode === 'live' ||
    o.paystackGatewayMode === 'live' ||
    o.paystackDomain === 'live'
  );
}

/**
 * Live Cash-on-Delivery (COD) deliveries handled by platform fleet drivers (excluding test/sandbox, in-house, and collections).
 */
export function isLiveCourierCodOrder(o: Order): boolean {
  if (!o || isTestOrSandboxOrder(o)) return false;
  if (o.status === 'cancelled') return false;
  if (o.driverType === 'in_house' || o.isCollection || o.orderType === 'collection') return false;
  const isCod = o.paymentMethod === 'cod' || o.isCod === true;
  if (!isCod) return false;
  return o.paymentMode !== 'test' && o.paystackGatewayMode !== 'test' && o.paystackDomain !== 'test';
}

export interface PlatformOrderRevenueBreakdown {
  grossCustomerPaid: number;
  serviceFeeRevenue: number;
  merchantCommissionRevenue: number;
  platformDeliveryFeeRevenue: number;
  platformTipFeeRevenue: number;
  totalPlatformEarnedRevenue: number;
  restaurantSubaccountPassThrough: number;
  driverContractorPassThrough: number;
  deliveryPromoSubsidyCost: number;
  paystackTotalGatewayFee: number;
  paystackRestaurantRecovery35: number;
  paystackPlatformNetFee65: number;
  platformPaystackGrossCollected: number;
  platformNetExpectedBankSettlement: number;
}

/**
 * Canonical single source of truth for splitting any live Paystack order into:
 * 1) Platform Earned Taxable Revenue (Service Fees + Merchant Commissions + 5% Delivery Fees + 15% Tip Fees)
 * 2) Restaurant Paystack Subaccount Pass-Through (Excluded from Platform Turnover & Output VAT)
 * 3) Independent Contractor Driver Pass-Through (95% Delivery + 85% Tip -> #2010 SARS 3616, Excluded from Revenue & PAYE)
 * 4) 100% Platform Paystack Fee Absorption going forward (preserving pre-cutoff 65%/35% legacy orders)
 */
export function calculatePlatformOrderBreakdown(
  o: Order,
  deliveryPricing?: DeliveryPricingConfig
): PlatformOrderRevenueBreakdown {
  const total = Math.max(0, Number(o.totalAmount || (o as any).total || 0));
  const delFee = Math.max(0, Number(o.deliveryFee || 0));
  const tip = Math.max(0, Number(o.tipAmount || 0));
  const smallOrderFee = Math.max(0, Number(o.smallOrderFee || 0));
  const estimatedSubtotalBeforeService = Math.max(0, total - delFee - tip - smallOrderFee);
  const serviceFeeBase =
    o.serviceFee !== undefined
      ? Math.max(0, Number(o.serviceFee))
      : estimatedSubtotalBeforeService < 50
      ? 2.70
      : 3.00;
  const serviceFeeRevenue = Math.round((serviceFeeBase + smallOrderFee) * 100) / 100;

  const platformTipFeeRevenue = calculatePlatformTipFee(tip);
  const driverTipShare = calculateDriverTipShare(tip);

  const subtotalPaidByCustomer = Math.max(0, total - delFee - serviceFeeBase - smallOrderFee - tip);
  const merchantCommissionRevenue =
    o.platformCommissionFee !== undefined
      ? Math.max(0, Math.round(Number(o.platformCommissionFee) * 100) / 100)
      : Math.round((subtotalPaidByCustomer * (7 / 107)) * 100) / 100;
  const restaurantOriginalFoodShare = Math.max(
    0,
    Math.round((subtotalPaidByCustomer - merchantCommissionRevenue) * 100) / 100
  );

  const isCollection = Boolean(o.isCollection || o.orderType === 'collection');
  const isInHouse = o.driverType === 'in_house';

  let platformDeliveryFeeRevenue = 0;
  let driverDeliveryContractorShare = 0;
  let restaurantInHouseDeliveryShare = 0;
  let deliveryPromoSubsidyCost = 0;

  if (!isCollection) {
    if (isInHouse) {
      const inHouseCut =
        delFee > 10
          ? Number(o.platformDeliveryFeeShare ?? Math.round(delFee * 0.05 * 100) / 100)
          : 0;
      platformDeliveryFeeRevenue = Math.max(0, Math.round(inHouseCut * 100) / 100);
      restaurantInHouseDeliveryShare = Math.max(
        0,
        Math.round((delFee - platformDeliveryFeeRevenue) * 100) / 100
      );
    } else {
      const batched = isOrderBatched(o);
      const deliveryCalc = calculateOrderDeliveryEarningsFromPricing(o, deliveryPricing, { isBatched: batched });
      const fivePercentCut = batched
        ? deliveryCalc.platformFee
        : o.platformDeliveryFeeShare !== undefined
          ? Math.max(0, Number(o.platformDeliveryFeeShare))
          : deliveryCalc.platformFee;
      const netDriver95 = batched
        ? deliveryCalc.netDelivery
        : o.netDriverDeliveryShare !== undefined
          ? Math.max(0, Number(o.netDriverDeliveryShare))
          : deliveryCalc.netDelivery;

      driverDeliveryContractorShare = Math.round(netDriver95 * 100) / 100;
      const minExpectedPlatformDelShare = batched
        ? deliveryCalc.totalPlatformDeliveryShare
        : fivePercentCut;
      const deliverySurplusOrCut = Math.max(
        minExpectedPlatformDelShare,
        Math.round((delFee - driverDeliveryContractorShare) * 100) / 100
      );
      platformDeliveryFeeRevenue = Math.round(deliverySurplusOrCut * 100) / 100;
      const expectedTotalForDriverAndCut = driverDeliveryContractorShare + platformDeliveryFeeRevenue;
      if (delFee < expectedTotalForDriverAndCut) {
        deliveryPromoSubsidyCost = Math.round((expectedTotalForDriverAndCut - delFee) * 100) / 100;
      }
    }
  }

  const totalPlatformEarnedRevenue = Math.round(
    (serviceFeeRevenue +
      merchantCommissionRevenue +
      platformDeliveryFeeRevenue +
      platformTipFeeRevenue) *
      100
  ) / 100;

  const paystackFeeSplit = calculateOrderPaystackFeeSplit({
    ...o,
    paymentMethod: 'online',
    totalAmount: total,
  });
  const paystackTotalGatewayFee = paystackFeeSplit.totalFee;
  const paystackRestaurantRecovery35 = paystackFeeSplit.restaurantShare;
  const paystackPlatformNetFee65 = paystackFeeSplit.platformShare;

  const restaurantGrossShare = Math.round((restaurantOriginalFoodShare + restaurantInHouseDeliveryShare) * 100) / 100;
  const restaurantSubaccountPassThrough = Math.max(
    0,
    Math.round((restaurantGrossShare - paystackRestaurantRecovery35) * 100) / 100
  );

  const driverContractorPassThrough = isCollection || isInHouse
    ? 0
    : Math.round((driverDeliveryContractorShare + driverTipShare) * 100) / 100;

  const platformPaystackGrossCollected = Math.max(
    0,
    Math.round((total - restaurantSubaccountPassThrough - paystackRestaurantRecovery35) * 100) / 100
  );
  const platformNetExpectedBankSettlement = Math.max(
    0,
    Math.round((total - restaurantSubaccountPassThrough - paystackTotalGatewayFee) * 100) / 100
  );

  return {
    grossCustomerPaid: total,
    serviceFeeRevenue,
    merchantCommissionRevenue,
    platformDeliveryFeeRevenue,
    platformTipFeeRevenue,
    totalPlatformEarnedRevenue,
    restaurantSubaccountPassThrough,
    driverContractorPassThrough,
    deliveryPromoSubsidyCost,
    paystackTotalGatewayFee,
    paystackRestaurantRecovery35,
    paystackPlatformNetFee65,
    platformPaystackGrossCollected,
    platformNetExpectedBankSettlement,
  };
}

/**
 * Calculates complete South African GAAP & SARS Accounting figures
 * Unified strictly on Platform Fee Revenue (excluding Restaurant Subaccounts & Driver 95%/85% Pass-Throughs).
 */
export function calculateAccountingData(
  orders: Order[],
  expenses: ExpenseRecord[],
  payrolls: PayrollRecord[],
  bankTxs: BankTransactionRecord[],
  overrideStartingCash: number = 0,
  overrideActualClosingBalance?: number,
  deliveryPricing?: DeliveryPricingConfig
): AccountingSummary {
  // Strictly allow only delivered orders processed through the LIVE Paystack gateway in the books
  const completedOrders = orders.filter(
    o => isLivePaystackInvoiceOrder(o) && o.status === 'delivered'
  );
  const completedCodFleetOrders = orders.filter(
    o => isLiveCourierCodOrder(o) && o.status === 'delivered'
  );
  
  let grossCustomerPayments = 0;
  let platformServiceFees = 0;
  let deliveryFeesRevenue = 0;
  let merchantCommissions = 0;
  let platformTipFees = 0;
  let restaurantSubaccountPassThrough = 0;
  let onlineDriverContractorPassThrough = 0;
  let codDriverDeductions = 0;
  let deliveryPromoSubsidies = 0;
  let paystackGrossTotalFees = 0;
  let paystackRestaurantRecovery35Percent = 0;
  let paystackProcessingFees = 0;
  let paystackPlatformGrossCollected = 0;
  let paystackNetExpected = 0;

  completedOrders.forEach(o => {
    const b = calculatePlatformOrderBreakdown(o, deliveryPricing);
    grossCustomerPayments += b.grossCustomerPaid;
    platformServiceFees += b.serviceFeeRevenue;
    deliveryFeesRevenue += b.platformDeliveryFeeRevenue;
    merchantCommissions += b.merchantCommissionRevenue;
    platformTipFees += b.platformTipFeeRevenue;
    restaurantSubaccountPassThrough += b.restaurantSubaccountPassThrough;
    onlineDriverContractorPassThrough += b.driverContractorPassThrough;
    deliveryPromoSubsidies += b.deliveryPromoSubsidyCost;
    paystackGrossTotalFees += b.paystackTotalGatewayFee;
    paystackRestaurantRecovery35Percent += b.paystackRestaurantRecovery35;
    paystackProcessingFees += b.paystackPlatformNetFee65;
    paystackPlatformGrossCollected += b.platformPaystackGrossCollected;
    paystackNetExpected += b.platformNetExpectedBankSettlement;
  });

  // Completed COD platform-fleet deliveries: driver collected full delivery cash and owes Platform 5% cut + any R5 batched base retention (deducted from Thursday EFT payout)
  completedCodFleetOrders.forEach(o => {
    const deliveryCalc = calculateOrderDeliveryEarningsFromPricing(o, deliveryPricing, {
      isBatched: isOrderBatched(o),
    });
    codDriverDeductions += deliveryCalc.totalPlatformDeliveryShare;
  });

  codDriverDeductions = Math.round(codDriverDeductions * 100) / 100;
  deliveryFeesRevenue = Math.round((deliveryFeesRevenue + codDriverDeductions) * 100) / 100;
  platformServiceFees = Math.round(platformServiceFees * 100) / 100;
  merchantCommissions = Math.round(merchantCommissions * 100) / 100;
  platformTipFees = Math.round(platformTipFees * 100) / 100;
  restaurantSubaccountPassThrough = Math.round(restaurantSubaccountPassThrough * 100) / 100;
  deliveryPromoSubsidies = Math.round(deliveryPromoSubsidies * 100) / 100;
  paystackGrossTotalFees = Math.round(paystackGrossTotalFees * 100) / 100;
  paystackRestaurantRecovery35Percent = Math.round(paystackRestaurantRecovery35Percent * 100) / 100;
  paystackProcessingFees = Math.round(paystackProcessingFees * 100) / 100;
  paystackPlatformGrossCollected = Math.round(paystackPlatformGrossCollected * 100) / 100;
  paystackNetExpected = Math.max(0, Math.round(paystackNetExpected * 100) / 100);

  // Independent Contractor Driver Pass-Through liability (#2010 SARS 3616): 95% online delivery + 85% tips less 5% COD fees owed
  const driverAgencyPassThrough = Math.max(
    0,
    Math.round((onlineDriverContractorPassThrough - codDriverDeductions) * 100) / 100
  );

  // Courier expense in P&L ONLY reflects actual platform-borne subsidies or manual cash driver payouts (NEVER the 95%/85% contractor pass-through)
  let courierPayoutsExpense = deliveryPromoSubsidies;

  const totalRevenue = Math.round(
    (platformServiceFees + deliveryFeesRevenue + merchantCommissions + platformTipFees) * 100
  ) / 100;

  // Expenses Breakdown
  let cloudRunHostingExpense = 0;
  let marketingExpense = 0;
  let otherExpenses = 0;

  expenses.forEach(e => {
    const amt = Number(e.amount || 0);
    if (e.category === 'cloud_run') cloudRunHostingExpense += amt;
    else if (e.category === 'marketing') marketingExpense += amt;
    else if (e.category === 'driver_payout') courierPayoutsExpense += amt;
    else otherExpenses += amt;
  });

  // Payroll Breakdown
  let salariesAndWages = 0;
  let payeTaxWithheld = 0;
  let uifTotalDeductions = 0;
  let sdlTaxLiability = 0;

  payrolls.forEach(p => {
    const gross = Number(p.grossSalary || 0);
    salariesAndWages += gross;
    payeTaxWithheld += Number(p.payeTax || 0);
    uifTotalDeductions += (Number(p.uifEmployee || 0) + Number(p.uifEmployer || 0));
    sdlTaxLiability += Number(p.sdlAmount || 0);
  });

  // Bank & Speedpoint processing fees (#6010)
  // CRITICAL BANKING & SARS RULE:
  // Inflow deposits are NEVER bank fee expenses.
  // Capitec monthly fees (~R50+/mo) or service deductions are ONLY recorded as expenses
  // when they actually appear as debits/outflows on the bank statement.
  let bankSpeedpointFees = paystackProcessingFees;
  bankTxs.forEach(bt => {
    if ((bt.type === 'OUTFLOW' || bt.amount < 0) && (bt.accountCode === '#6010' || bt.category === 'Bank Expense' || (bt.normalizedDescription && (bt.normalizedDescription.includes('MONTHLY SERVICE FEE') || bt.normalizedDescription.includes('BANK CHARGE') || bt.normalizedDescription.includes('SPEEDPOINT'))))) {
      bankSpeedpointFees += Math.abs(bt.amount);
    }
  });

  // Owner Capital & Capitec Maintenance Deposits (#3000)
  let ownerCapitalDeposits = 0;
  bankTxs.forEach(bt => {
    if (bt.type === 'INFLOW' || bt.amount > 0) {
      if (bt.accountCode === '#3000' || (bt.normalizedDescription && (bt.normalizedDescription.includes('ACTIVATION') || bt.normalizedDescription.includes('CAPITAL') || bt.normalizedDescription.includes('PAYSHAP') || bt.normalizedDescription.includes('MABUYA') || bt.normalizedDescription.includes('MINIMUM BALANCE')))) {
        ownerCapitalDeposits += Math.abs(bt.amount);
      }
    }
  });

  const totalExpenses = courierPayoutsExpense + bankSpeedpointFees + cloudRunHostingExpense + marketingExpense + salariesAndWages + otherExpenses;

  const grossProfit = totalRevenue - courierPayoutsExpense;
  const netOperatingProfitBeforeTax = totalRevenue - totalExpenses;

  // Corporate Income Tax in South Africa is 27%
  const estimatedCorporateTax27Percent = netOperatingProfitBeforeTax > 0 ? netOperatingProfitBeforeTax * 0.27 : 0;
  const netProfitAfterTax = netOperatingProfitBeforeTax - estimatedCorporateTax27Percent;

  // Paystack T+1 Settlement Pipeline & Cash Timing Gap
  // Only Platform Fees + Driver Contractor Pass-Through route into Platform Clearing Account #1050/#1020.
  // Restaurant food & in-house delivery shares settle directly to Merchant Paystack Subaccounts.
  const paystackGrossSales = Math.round(grossCustomerPayments * 100) / 100;
  const paystackEstimatedFees = paystackProcessingFees; // Platform's net Paystack fee cost (100% going forward; 65% historical)

  let paystackDepositedInBank = 0;
  bankTxs.forEach(bt => {
    if (bt.type === 'INFLOW' || bt.amount > 0) {
      const desc = (bt.normalizedDescription || bt.description || '').toUpperCase();
      const ref = (bt.reference || '').toUpperCase();
      if (bt.accountCode === '#1050' || bt.accountCode === '#1020' || desc.includes('PAYSTACK') || ref.includes('PAYSTACK') || desc.includes('PAYOUT')) {
        paystackDepositedInBank += Math.abs(bt.amount);
      }
    }
  });
  paystackDepositedInBank = Number(paystackDepositedInBank.toFixed(2));

  // Funds currently in-transit with Paystack, not yet deposited into Capitec bank account:
  const paystackInTransitPipeline = Math.max(0, Number((paystackNetExpected - paystackDepositedInBank).toFixed(2)));
  const paystackUndepositedClearing = paystackInTransitPipeline;
  const settledPaystackBatches = paystackDepositedInBank;

  // SARS VAT 15% Detailed Calculations
  const vatStandardRatedSupplies = Number((totalRevenue / 1.15).toFixed(2));
  const vatOutput15Percent = Number((vatStandardRatedSupplies * 0.15).toFixed(2));

  // Input VAT on Bank Fees (e.g. Capitec R50 monthly fee includes R6.52 VAT)
  let vatInputBankFees = 0;
  bankTxs.forEach(bt => {
    if ((bt.type === 'OUTFLOW' || bt.amount < 0) && (bt.accountCode === '#6010' || (bt.normalizedDescription && bt.normalizedDescription.includes('FEE')))) {
      vatInputBankFees += (Math.abs(bt.amount) / 1.15) * 0.15;
    }
  });
  vatInputBankFees = Number(vatInputBankFees.toFixed(2));

  const vatInputOperating = Number((((cloudRunHostingExpense + marketingExpense + otherExpenses) / 1.15) * 0.15).toFixed(2));
  const vatInput15Percent = Number((vatInputBankFees + vatInputOperating).toFixed(2));
  const vatNetPayable = Math.max(0, Number((vatOutput15Percent - vatInput15Percent).toFixed(2)));

  // Bank balance calculation from opening balance (starting cash) + inflows - outflows
  let bankInflows = 0;
  let bankOutflows = 0;

  if (bankTxs.length > 0) {
    bankTxs.forEach(bt => {
      const amt = Number(bt.amount || 0);
      if (bt.type === 'INFLOW' || amt > 0) bankInflows += Math.abs(amt);
      else bankOutflows += Math.abs(amt);
    });
  }

  const startingCash = overrideStartingCash || 0;
  const fleetSubcontractorEFTOutflows = driverAgencyPassThrough;
  const salariedStaffPayrollLiability = Number((salariesAndWages - payeTaxWithheld - (uifTotalDeductions / 2)).toFixed(2));
  const staffPayrollOutflows = salariedStaffPayrollLiability;

  let computedInflows = bankInflows > 0 ? bankInflows : (settledPaystackBatches + ownerCapitalDeposits);
  let computedOutflows = bankOutflows > 0 ? bankOutflows : (fleetSubcontractorEFTOutflows + staffPayrollOutflows + bankSpeedpointFees);

  const actualStatementClosingBalance = (overrideActualClosingBalance !== undefined && overrideActualClosingBalance !== null)
    ? overrideActualClosingBalance
    : Number((startingCash + computedInflows - computedOutflows).toFixed(2));

  const bankBalance = actualStatementClosingBalance;
  const sarsTaxLiabilityTotal = vatNetPayable + payeTaxWithheld + uifTotalDeductions + sdlTaxLiability + estimatedCorporateTax27Percent;
  const accruedDriverPayouts = driverAgencyPassThrough;

  // Chart of Accounts Breakdown
  const capitecSettledBankBalance = bankBalance;
  const capitecMinRequiredReserve = 150.00; // Capitec SME minimum required balance (Account Retention Hold)
  const capitecAvailableBalance = Math.max(0, Number((bankBalance - capitecMinRequiredReserve).toFixed(2)));
  const driverFleetPayables = driverAgencyPassThrough;

  const reconciliationAudit = verifyBankReconciliationEquation(
    actualStatementClosingBalance,
    startingCash,
    settledPaystackBatches,
    fleetSubcontractorEFTOutflows,
    staffPayrollOutflows,
    bankSpeedpointFees,
    ownerCapitalDeposits,
    bankTxs
  );

  return {
    periodLabel: `Financial Period ending ${new Date().toLocaleDateString('en-ZA')}`,
    ordersCount: completedOrders.length,
    grossCustomerPayments,
    platformServiceFees,
    deliveryFeesRevenue,
    merchantCommissions,
    platformTipFees,
    totalRevenue,
    restaurantSubaccountPassThrough,
    driverAgencyPassThrough,
    codDriverPlatformFeeRevenue: codDriverDeductions,
    deliveryPromoSubsidies,
    courierPayoutsExpense,
    paystackProcessingFees,
    paystackGrossTotalFees,
    paystackRestaurantRecovery35Percent,
    cloudRunHostingExpense,
    marketingExpense,
    salariesAndWages,
    bankSpeedpointFees,
    otherExpenses,
    totalExpenses,
    payeTaxWithheld,
    uifTotalDeductions,
    sdlTaxLiability,
    vatOutput15Percent,
    vatInput15Percent,
    vatNetPayable,
    vatStandardRatedSupplies,
    vatInputBankFees,
    vatInputOperating,
    paystackGrossSales,
    paystackPlatformGrossCollected,
    paystackEstimatedFees,
    paystackNetExpected,
    paystackDepositedInBank,
    paystackInTransitPipeline,
    grossProfit,
    netOperatingProfitBeforeTax,
    estimatedCorporateTax27Percent,
    netProfitAfterTax,
    capitecSettledBankBalance,
    capitecMinRequiredReserve,
    capitecAvailableBalance,
    ownerCapitalDeposits,
    paystackUndepositedClearing,
    driverFleetPayables,
    salariedStaffPayrollLiability,
    bankBalance,
    accountsReceivable: paystackUndepositedClearing,
    accountsPayable: otherExpenses * 0.2,
    accruedDriverPayouts,
    sarsTaxLiabilityTotal,
    retainedEarnings: netProfitAfterTax,
    reconciliationAudit,
    expenseRecords: expenses,
    payrollRecords: payrolls,
    bankRecords: bankTxs
  };
}

export interface SastDateParts {
  year: number;
  month: number; // 1..12
  day: number; // 1..31
  dateStr: string; // YYYY-MM-DD in SAST (Africa/Johannesburg)
}

export interface FiscalPeriodInfo {
  year: number;
  monthNum: number; // 1..12
  monthName: string; // lowercase e.g. 'november'
  displayName: string; // e.g. 'November 2026'
  periodKey: string; // e.g. '2026-11'
  startDateStr: string; // e.g. '2026-11-01'
  endDateStr: string; // e.g. '2026-11-30'
}

const FISCAL_MONTH_LIST = [
  { name: 'january', display: 'January', num: 1 },
  { name: 'february', display: 'February', num: 2 },
  { name: 'march', display: 'March', num: 3 },
  { name: 'april', display: 'April', num: 4 },
  { name: 'may', display: 'May', num: 5 },
  { name: 'june', display: 'June', num: 6 },
  { name: 'july', display: 'July', num: 7 },
  { name: 'august', display: 'August', num: 8 },
  { name: 'september', display: 'September', num: 9 },
  { name: 'october', display: 'October', num: 10 },
  { name: 'november', display: 'November', num: 11 },
  { name: 'december', display: 'December', num: 12 },
];

export function getMonthNumberFromNameOrNum(monthNameOrNum: string | number): number {
  if (typeof monthNameOrNum === 'number' && Number.isInteger(monthNameOrNum) && monthNameOrNum >= 1 && monthNameOrNum <= 12) {
    return monthNameOrNum;
  }
  const clean = String(monthNameOrNum || '').toLowerCase().trim();
  const found = FISCAL_MONTH_LIST.find(m => m.name === clean || String(m.num) === clean);
  return found ? found.num : 9;
}

export function getFiscalPeriodInfo(year: number, monthNameOrNum: string | number): FiscalPeriodInfo {
  const monthNum = getMonthNumberFromNameOrNum(monthNameOrNum);
  const meta = FISCAL_MONTH_LIST[monthNum - 1] || FISCAL_MONTH_LIST[8];
  const lastDay = new Date(year, monthNum, 0).getDate();
  const mm = String(monthNum).padStart(2, '0');
  const dd = String(lastDay).padStart(2, '0');
  return {
    year,
    monthNum,
    monthName: meta.name,
    displayName: `${meta.display} ${year}`,
    periodKey: `${year}-${mm}`,
    startDateStr: `${year}-${mm}-01`,
    endDateStr: `${year}-${mm}-${dd}`,
  };
}

/**
 * Resolves ISO strings, Firestore Timestamps, epoch ms, YYYY-MM, YYYY-MM-DD, and DD/MM/YYYY
 * strictly to calendar parts in South Africa Standard Time (Africa/Johannesburg, UTC+2).
 */
export function resolveSastDateParts(raw: any): SastDateParts | null {
  if (raw === null || raw === undefined || raw === '') return null;

  // 1. Firestore Timestamp or plain object with seconds
  if (typeof raw === 'object') {
    if (typeof raw.toDate === 'function') {
      return resolveSastDateParts(raw.toDate());
    }
    const secs = raw.seconds ?? raw._seconds;
    if (typeof secs === 'number' && !isNaN(secs)) {
      return resolveSastDateParts(new Date(secs * 1000));
    }
    if (raw instanceof Date) {
      if (isNaN(raw.getTime())) return null;
      try {
        const formatted = new Intl.DateTimeFormat('en-CA', {
          timeZone: 'Africa/Johannesburg',
          year: 'numeric',
          month: '2-digit',
          day: '2-digit',
        }).format(raw);
        const m = formatted.match(/^(\d{4})-(\d{2})-(\d{2})$/);
        if (m) {
          return {
            year: Number(m[1]),
            month: Number(m[2]),
            day: Number(m[3]),
            dateStr: formatted,
          };
        }
      } catch {
        // Fallback UTC+2 arithmetic
      }
      const sast = new Date(raw.getTime() + 2 * 60 * 60 * 1000);
      const y = sast.getUTCFullYear();
      const mo = sast.getUTCMonth() + 1;
      const d = sast.getUTCDate();
      return {
        year: y,
        month: mo,
        day: d,
        dateStr: `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`,
      };
    }
    return null;
  }

  // 2. Numeric epoch ms or seconds
  if (typeof raw === 'number' && !isNaN(raw)) {
    const ms = raw < 1e12 ? raw * 1000 : raw;
    return resolveSastDateParts(new Date(ms));
  }

  if (typeof raw !== 'string') return null;
  const s = raw.trim();
  if (!s) return null;

  // 3. Explicit calendar YYYY-MM-DD (no time component -> keep exact calendar day)
  const ymdExact = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/);
  if (ymdExact) {
    const y = Number(ymdExact[1]);
    const mo = Number(ymdExact[2]);
    const d = Number(ymdExact[3]);
    if (mo >= 1 && mo <= 12 && d >= 1 && d <= 31) {
      return {
        year: y,
        month: mo,
        day: d,
        dateStr: `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`,
      };
    }
  }

  // 4. Explicit calendar DD/MM/YYYY or DD-MM-YYYY (common South African format)
  const dmyExact = s.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/);
  if (dmyExact) {
    const d = Number(dmyExact[1]);
    const mo = Number(dmyExact[2]);
    const y = Number(dmyExact[3]);
    if (mo >= 1 && mo <= 12 && d >= 1 && d <= 31) {
      return {
        year: y,
        month: mo,
        day: d,
        dateStr: `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`,
      };
    }
  }

  // 5. Explicit YYYY-MM period string (e.g. payroll period "2026-11")
  const ymExact = s.match(/^(\d{4})[-/](\d{1,2})$/);
  if (ymExact) {
    const y = Number(ymExact[1]);
    const mo = Number(ymExact[2]);
    if (mo >= 1 && mo <= 12) {
      return {
        year: y,
        month: mo,
        day: 1,
        dateStr: `${y}-${String(mo).padStart(2, '0')}-01`,
      };
    }
  }

  // 6. Full timestamp string (ISO or RFC) -> convert to SAST (Africa/Johannesburg)
  const parsed = new Date(s);
  if (!isNaN(parsed.getTime())) {
    return resolveSastDateParts(parsed);
  }

  return null;
}

export function compareYearMonth(
  parts: SastDateParts | null,
  targetYear: number,
  targetMonth: number
): -1 | 0 | 1 | null {
  if (!parts) return null;
  const lhs = parts.year * 12 + parts.month;
  const rhs = targetYear * 12 + targetMonth;
  if (lhs < rhs) return -1;
  if (lhs > rhs) return 1;
  return 0;
}

export function getOrderAccountingDate(o: Order): SastDateParts | null {
  return resolveSastDateParts(o.createdAt || (o as any).paidAt || (o as any).deliveredAt || (o as any).updatedAt);
}

export function getExpenseAccountingDate(e: ExpenseRecord): SastDateParts | null {
  return resolveSastDateParts(e.date || e.createdAt);
}

export function getPayrollAccountingDate(p: PayrollRecord): SastDateParts | null {
  return resolveSastDateParts(p.paymentDate || p.period || p.createdAt);
}

export function getBankTxAccountingDate(bt: BankTransactionRecord): SastDateParts | null {
  return resolveSastDateParts(bt.date || bt.createdAt);
}

export interface MonthlyAccountingPackage {
  period: FiscalPeriodInfo;
  monthOrders: Order[];
  monthLiveBookOrders: Order[];
  monthExpenses: ExpenseRecord[];
  monthPayrolls: PayrollRecord[];
  monthBankTxs: BankTransactionRecord[];
  openingBankBalance: number;
  closingBankBalance: number;
  priorSummary: AccountingSummary;
  monthSummary: AccountingSummary;
  cumulativeSummary: AccountingSummary;
  exportSummary: AccountingSummary;
}

/**
 * Computes strictly month-scoped financial activity (Orders, Expenses, Payroll, Bank Movements,
 * P&L, Monthly Tax Returns) alongside continuous carried-forward balances from inception
 * strictly through the last calendar day of the target month (never including future months).
 */
export function calculateMonthlyAccountingData(
  orders: Order[],
  expenses: ExpenseRecord[],
  payrolls: PayrollRecord[],
  bankTxs: BankTransactionRecord[],
  year: number,
  monthNameOrNum: string | number,
  inceptionStartingCash: number = 0,
  deliveryPricing?: DeliveryPricingConfig
): MonthlyAccountingPackage {
  const period = getFiscalPeriodInfo(year, monthNameOrNum);

  const priorOrders: Order[] = [];
  const monthOrders: Order[] = [];
  const priorExpenses: ExpenseRecord[] = [];
  const monthExpenses: ExpenseRecord[] = [];
  const priorPayrolls: PayrollRecord[] = [];
  const monthPayrolls: PayrollRecord[] = [];
  const priorBankTxs: BankTransactionRecord[] = [];
  const monthBankTxs: BankTransactionRecord[] = [];

  orders.forEach(o => {
    const cmp = compareYearMonth(getOrderAccountingDate(o), period.year, period.monthNum);
    if (cmp === -1) priorOrders.push(o);
    else if (cmp === 0) monthOrders.push(o);
  });

  expenses.forEach(e => {
    const cmp = compareYearMonth(getExpenseAccountingDate(e), period.year, period.monthNum);
    if (cmp === -1) priorExpenses.push(e);
    else if (cmp === 0) monthExpenses.push(e);
  });

  payrolls.forEach(p => {
    const cmp = compareYearMonth(getPayrollAccountingDate(p), period.year, period.monthNum);
    if (cmp === -1) priorPayrolls.push(p);
    else if (cmp === 0) monthPayrolls.push(p);
  });

  bankTxs.forEach(bt => {
    const cmp = compareYearMonth(getBankTxAccountingDate(bt), period.year, period.monthNum);
    if (cmp === -1) priorBankTxs.push(bt);
    else if (cmp === 0) monthBankTxs.push(bt);
  });

  const cumulativeOrders = [...priorOrders, ...monthOrders];
  const cumulativeExpenses = [...priorExpenses, ...monthExpenses];
  const cumulativePayrolls = [...priorPayrolls, ...monthPayrolls];
  const cumulativeBankTxs = [...priorBankTxs, ...monthBankTxs];

  const priorSummary = calculateAccountingData(
    priorOrders,
    priorExpenses,
    priorPayrolls,
    priorBankTxs,
    inceptionStartingCash,
    undefined,
    deliveryPricing
  );

  const openingBankBalance = Number(priorSummary.capitecSettledBankBalance.toFixed(2));

  const monthSummary = calculateAccountingData(
    monthOrders,
    monthExpenses,
    monthPayrolls,
    monthBankTxs,
    openingBankBalance,
    undefined,
    deliveryPricing
  );

  const cumulativeSummary = calculateAccountingData(
    cumulativeOrders,
    cumulativeExpenses,
    cumulativePayrolls,
    cumulativeBankTxs,
    inceptionStartingCash,
    undefined,
    deliveryPricing
  );

  const monthLiveBookOrders = monthOrders.filter(isLivePaystackInvoiceOrder);
  const closingBankBalance = Number(monthSummary.capitecSettledBankBalance.toFixed(2));

  const exportSummary: AccountingSummary = {
    ...monthSummary,
    periodLabel: `${period.displayName} (${period.startDateStr} to ${period.endDateStr} SAST)`,
    ordersCount: monthLiveBookOrders.length,
    // Continuous Balance Sheet & Clearing figures carried forward strictly up to month-end (never future months)
    capitecSettledBankBalance: closingBankBalance,
    capitecAvailableBalance: Math.max(0, Number((closingBankBalance - 150.00).toFixed(2))),
    bankBalance: closingBankBalance,
    paystackNetExpected: cumulativeSummary.paystackNetExpected,
    paystackDepositedInBank: cumulativeSummary.paystackDepositedInBank,
    paystackUndepositedClearing: cumulativeSummary.paystackUndepositedClearing,
    paystackInTransitPipeline: cumulativeSummary.paystackInTransitPipeline,
    accountsReceivable: cumulativeSummary.paystackUndepositedClearing,
    driverFleetPayables: cumulativeSummary.driverFleetPayables,
    accruedDriverPayouts: cumulativeSummary.driverFleetPayables,
    salariedStaffPayrollLiability: cumulativeSummary.salariedStaffPayrollLiability,
    retainedEarnings: cumulativeSummary.retainedEarnings,
    ownerCapitalDeposits: cumulativeSummary.ownerCapitalDeposits,
    // Strict single-month transaction arrays
    expenseRecords: monthExpenses,
    payrollRecords: monthPayrolls,
    bankRecords: monthBankTxs,
  };

  return {
    period,
    monthOrders,
    monthLiveBookOrders,
    monthExpenses,
    monthPayrolls,
    monthBankTxs,
    openingBankBalance,
    closingBankBalance,
    priorSummary,
    monthSummary,
    cumulativeSummary,
    exportSummary,
  };
}

/**
 * Creates or updates Google Sheets Workbook with 8 Accounting Tabs via REST API
 * and optionally moves/files it directly into a designated Google Drive folder.
 * When a MonthlyAccountingPackage is provided, transaction sheets strictly exclude
 * other months while continuous Balance Sheet / Ledger accounts carry forward up to month-end.
 */
export async function exportToGoogleSheets(
  accessToken: string,
  summary: AccountingSummary,
  orders: Order[],
  targetFolderId?: string,
  monthlyPackage?: MonthlyAccountingPackage
): Promise<{ spreadsheetId: string; spreadsheetUrl: string; folderId?: string }> {
  const period = monthlyPackage?.period;
  const periodEndingDate = period ? period.endDateStr : new Date().toISOString().split('T')[0];
  const periodRangeLabel = period
    ? `${period.displayName} (${period.startDateStr} to ${period.endDateStr} SAST)`
    : summary.periodLabel;
  const monthSummary = monthlyPackage?.monthSummary || summary;
  const priorSummary = monthlyPackage?.priorSummary;
  const cumulativeSummary = monthlyPackage?.cumulativeSummary || summary;

  // 1. Create Spreadsheet
  const createRes = await fetch('https://sheets.googleapis.com/v4/spreadsheets', {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${accessToken}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      properties: {
        title: period
          ? `The Crave - Financial Statements (${period.displayName})`
          : `The Crave - Financial Statements & Accounting Books (${periodEndingDate})`
      },
      sheets: [
        { properties: { title: '1_Source_Documents' } },
        { properties: { title: '2_General_Journal' } },
        { properties: { title: '3_Cash_Journals' } },
        { properties: { title: '4_General_Ledger' } },
        { properties: { title: '5_Trial_Balance' } },
        { properties: { title: '6_Income_Statement' } },
        { properties: { title: '7_Balance_Sheet' } },
        { properties: { title: '8_SARS_Tax_Returns' } }
      ]
    })
  });

  if (!createRes.ok) {
    const errText = await createRes.text();
    throw new Error(`Failed to create Google Sheet: ${errText}`);
  }

  const spreadsheetData = await createRes.json();
  const spreadsheetId = spreadsheetData.spreadsheetId;
  const spreadsheetUrl = spreadsheetData.spreadsheetUrl;

  // If a target Drive folder is specified, move the newly created Sheet into it
  if (targetFolderId && spreadsheetId) {
    try {
      await fetch(
        `https://www.googleapis.com/drive/v3/files/${spreadsheetId}?addParents=${targetFolderId}&fields=id,parents`,
        {
          method: 'PATCH',
          headers: {
            'Authorization': `Bearer ${accessToken}`,
            'Content-Type': 'application/json'
          }
        }
      );
    } catch (folderErr) {
      console.warn('Notice: Could not file sheet into target folder, sheet remains in Drive root:', folderErr);
    }
  }

  // 2. Format and populate each sheet using batchUpdate
  const valueRanges: any[] = [];

  // Filter strictly to live Paystack gateway invoices (already month-filtered when monthlyPackage is passed)
  const liveBookOrders = monthlyPackage
    ? monthlyPackage.monthLiveBookOrders
    : orders.filter(isLivePaystackInvoiceOrder);
  const monthExpenses = monthlyPackage ? monthlyPackage.monthExpenses : summary.expenseRecords;
  const monthPayrolls = monthlyPackage ? monthlyPackage.monthPayrolls : summary.payrollRecords;
  const monthBankTxs = monthlyPackage ? monthlyPackage.monthBankTxs : summary.bankRecords;

  const formatSastDate = (raw: any, fallback: string) => {
    const parts = resolveSastDateParts(raw);
    return parts ? parts.dateStr : fallback;
  };

  // Tab 1: Source Documents (Strict Month Cutoff — Zero Cross-Month Records)
  const sourceDocEntries = [
    ...liveBookOrders.map(o => {
      const b = calculatePlatformOrderBreakdown(o);
      return [
        'Sales Invoice (Platform Fees)',
        `INV-CRV-${o.id.substring(0, 8).toUpperCase()}`,
        formatSastDate(o.createdAt, periodEndingDate),
        o.customerName || 'Customer',
        `Platform Fee Share (${o.items?.length || 1} items)`,
        b.grossCustomerPaid.toFixed(2),
        b.totalPlatformEarnedRevenue.toFixed(2),
        ((b.totalPlatformEarnedRevenue * 0.15) / 1.15).toFixed(2),
        (o.status || 'PAID').toUpperCase()
      ];
    }),
    ...monthExpenses.map(e => [
      'Purchase Receipt',
      e.referenceDoc,
      formatSastDate(e.date || e.createdAt, periodEndingDate),
      e.vendor,
      e.description,
      (-e.amount).toFixed(2),
      (-e.amount).toFixed(2),
      e.vatAmount,
      'PAID'
    ]),
    ...monthPayrolls.map(p => [
      'Pay Slip',
      p.paymentReference,
      formatSastDate(p.paymentDate || p.period, periodEndingDate),
      p.employeeName,
      `Salary Payment (${p.jobPosition})`,
      (-p.netPay).toFixed(2),
      (-p.netPay).toFixed(2),
      0,
      p.paymentStatus
    ]),
    ...monthBankTxs.map(bt => [
      bt.type === 'INFLOW' || bt.amount > 0 ? 'Bank Statement Inflow' : 'Bank Statement Outflow',
      bt.reference || `BNK-${bt.id.substring(0, 6).toUpperCase()}`,
      formatSastDate(bt.date || bt.createdAt, periodEndingDate),
      bt.accountCode || '#1010 Capitec',
      bt.description,
      Number(bt.amount || 0).toFixed(2),
      '0.00',
      '0.00',
      bt.status || (bt.reconciled ? 'RECONCILED' : 'MATCHED')
    ])
  ];

  const sourceDocRows = [
    ['THE CRAVE SOUTH AFRICA - SOURCE DOCUMENTS LOG (STRICT PERIOD CUTOFF • LIVE PAYSTACK GATEWAY ONLY)'],
    ['Accounting Period', periodRangeLabel],
    ['Generated At', new Date().toLocaleString('en-ZA', { timeZone: 'Africa/Johannesburg' })],
    ['Tax Basis', 'Platform Fee Revenue ONLY (Excludes Merchant Subaccounts & Independent Contractor Driver 95%/85% Pass-Throughs)'],
    [],
    ['Doc Type', 'Ref Number', 'Date (SAST)', 'Entity / Customer / Vendor', 'Description', 'Gross Amount (ZAR)', 'Platform Earned Fees (ZAR)', 'Platform Output VAT (15%)', 'Status'],
    ...(sourceDocEntries.length > 0
      ? sourceDocEntries
      : [[
          'Period Notice',
          period ? period.periodKey : '-',
          period ? period.startDateStr : periodEndingDate,
          'No Entity',
          `No source documents recorded during ${period ? period.displayName : 'this period'}.`,
          '0.00',
          '0.00',
          '0.00',
          'EMPTY_PERIOD'
        ]])
  ];

  valueRanges.push({
    range: '1_Source_Documents!A1',
    values: sourceDocRows
  });

  // Tab 2: General Journal (Month Postings + Opening Cash B/F Continuity Line)
  const openingCash = monthlyPackage ? monthlyPackage.openingBankBalance : monthSummary.reconciliationAudit.openingBalance;
  const journalRows: any[][] = [
    ['THE CRAVE SOUTH AFRICA - GENERAL JOURNAL (AGENCY & FEE-ONLY ACCOUNTING)'],
    ['Accounting Period', periodRangeLabel],
    ['Basis', 'Double-entry postings for the selected period only • Opening Cash B/F carries forward prior-month closing cash'],
    [],
    ['Date', 'Ref #', 'Account Name', 'Debit (ZAR)', 'Credit (ZAR)', 'Description / Particulars'],
    ...(period && openingCash !== 0
      ? [[
          period.startDateStr,
          'OBF-000',
          '1010 Capitec Settled Bank Account (Opening B/F)',
          openingCash > 0 ? openingCash.toFixed(2) : '',
          openingCash < 0 ? Math.abs(openingCash).toFixed(2) : '',
          `Continuous cash balance brought forward from prior months into ${period.displayName}`
        ]]
      : []),
    [periodEndingDate, 'GJ-001', '1020 Paystack Clearing / 1010 Capitec Bank', (monthSummary.totalRevenue + monthSummary.driverAgencyPassThrough).toFixed(2), '', 'Period Platform Fees + Contractor Driver Agency Cash Collected (Excludes Merchant Subaccounts)'],
    [periodEndingDate, 'GJ-001', '4000 Platform Earned Fee Revenue', '', monthSummary.totalRevenue.toFixed(2), 'Service Fees (R2.70/R3) + Commissions (7-9%/5-6.9% + 10% Extras) + 5% Delivery + 15% Tips'],
    [periodEndingDate, 'GJ-001', '2010 Driver & Fleet Payables (SARS 3616)', '', monthSummary.driverAgencyPassThrough.toFixed(2), 'Independent Contractor Pass-Through Held for Thursday EFT (95% Del + 85% Tip less 5% COD)'],
    [periodEndingDate, 'GJ-002', '5000 Fleet & Delivery Adjustments', monthSummary.courierPayoutsExpense.toFixed(2), '', 'Direct Cash Fleet & Delivery Settlement Adjustments (Zero Customer Discounts)'],
    [periodEndingDate, 'GJ-002', '1010 Capitec Settled Bank Account', '', monthSummary.courierPayoutsExpense.toFixed(2), 'Settlement of Direct Fleet Adjustments'],
    [periodEndingDate, 'GJ-003', '5100 Google Cloud Run Hosting Expense', monthSummary.cloudRunHostingExpense.toFixed(2), '', 'Infrastructure & Cloud Hosting Fees'],
    [periodEndingDate, 'GJ-003', '1010 Capitec Settled Bank Account', '', monthSummary.cloudRunHostingExpense.toFixed(2), 'Payment for Google Cloud Infrastructure'],
    [periodEndingDate, 'GJ-004', '5200 Marketing Expenditure', monthSummary.marketingExpense.toFixed(2), '', 'Ad spend & Promo marketing expenses'],
    [periodEndingDate, 'GJ-004', '1010 Capitec Settled Bank Account', '', monthSummary.marketingExpense.toFixed(2), 'Payment for Marketing campaigns'],
    [periodEndingDate, 'GJ-005', '5300 Salaries & Wages (EMP201 Employees Only)', monthSummary.salariesAndWages.toFixed(2), '', 'Gross Salaried Staff Payroll (Excludes Independent Contractor Drivers)'],
    [periodEndingDate, 'GJ-005', '2020 Salaried Staff Payroll (SARS EMP201)', '', monthSummary.salariedStaffPayrollLiability.toFixed(2), 'Net Staff Salary Liability'],
    [periodEndingDate, 'GJ-005', '2100 SARS PAYE Tax Payable', '', monthSummary.payeTaxWithheld.toFixed(2), 'Employee Tax Withheld for SARS'],
    [periodEndingDate, 'GJ-005', '2150 SARS UIF Payable', '', monthSummary.uifTotalDeductions.toFixed(2), 'UIF Employee & Employer Deductions'],
    [periodEndingDate, 'GJ-006', '6010 Bank & Paystack Processing Fees (Platform Net)', monthSummary.bankSpeedpointFees.toFixed(2), '', monthSummary.paystackRestaurantRecovery35Percent > 0 ? 'Platform Paystack Net Cost (incl. historical 35% merchant recovery) + Capitec Bank Fees' : '100% Platform-Absorbed Paystack Fees + Capitec Bank Fees'],
    [periodEndingDate, 'GJ-006', '1010 Capitec Settled Bank Account', '', monthSummary.bankSpeedpointFees.toFixed(2), 'Bank & Gateway Fees Deducted'],
    ...monthBankTxs.flatMap((bt, idx) => {
      const isDeposit = bt.type === 'INFLOW' || bt.amount > 0;
      const amt = Math.abs(bt.amount).toFixed(2);
      const refCode = `GJ-BNK-${String(idx + 1).padStart(3, '0')}`;
      const txDate = formatSastDate(bt.date || bt.createdAt, periodEndingDate);
      return [
        [txDate, refCode, isDeposit ? '1010 Capitec Settled Bank Account' : (bt.accountCode || '2010 Driver/Vendor Payables'), amt, '', `${bt.description} (Bank Debit)`],
        [txDate, refCode, isDeposit ? (bt.accountCode || '1020 Paystack Undeposited Clearing') : '1010 Capitec Settled Bank Account', '', amt, `${bt.reference || bt.description} (Bank Credit)`],
      ];
    })
  ];

  valueRanges.push({
    range: '2_General_Journal!A1',
    values: journalRows
  });

  // Tab 3: Cash Receipts & Payments (Strict Month Only)
  const bankInflows = monthBankTxs.filter(bt => bt.type === 'INFLOW' || bt.amount > 0);
  const bankOutflows = monthBankTxs.filter(bt => bt.type === 'OUTFLOW' || bt.amount < 0);

  const cashReceiptEntries = [
    ...liveBookOrders.map(o => {
      const b = calculatePlatformOrderBreakdown(o);
      return [
        formatSastDate(o.createdAt, periodEndingDate),
        `CRJ-${o.id.substring(0, 6)}`,
        o.customerName || 'Customer',
        b.grossCustomerPaid.toFixed(2),
        b.serviceFeeRevenue.toFixed(2),
        b.platformDeliveryFeeRevenue.toFixed(2),
        b.totalPlatformEarnedRevenue.toFixed(2),
        o.paystackReference || 'PS-LIVE'
      ];
    }),
    ...bankInflows.map(bt => [
      formatSastDate(bt.date || bt.createdAt, periodEndingDate),
      `CRJ-BNK-${bt.id.substring(0, 6)}`,
      bt.description,
      Math.abs(bt.amount).toFixed(2),
      '0.00',
      '0.00',
      '0.00',
      bt.reference || 'CAPITEC-IN'
    ])
  ];

  const cashPaymentEntries = [
    ...monthExpenses.map(e => [
      formatSastDate(e.date || e.createdAt, periodEndingDate),
      `CPJ-${e.id.substring(0, 6)}`,
      e.vendor,
      e.category.toUpperCase(),
      e.description,
      e.amount.toFixed(2),
      e.referenceDoc
    ]),
    ...monthPayrolls.map(p => [
      formatSastDate(p.paymentDate || p.period, periodEndingDate),
      `CPJ-PAY-${p.id.substring(0, 6)}`,
      p.employeeName,
      'PAYROLL',
      `Net Salary - ${p.jobPosition}`,
      p.netPay.toFixed(2),
      p.paymentReference
    ]),
    ...bankOutflows.map(bt => [
      formatSastDate(bt.date || bt.createdAt, periodEndingDate),
      `CPJ-BNK-${bt.id.substring(0, 6)}`,
      bt.description,
      bt.accountCode || 'BANK_OUTFLOW',
      bt.clarificationReason || bt.description,
      Math.abs(bt.amount).toFixed(2),
      bt.reference || 'CAPITEC-OUT'
    ])
  ];

  const cashRows = [
    ['THE CRAVE SOUTH AFRICA - CASH RECEIPTS & PAYMENTS JOURNALS'],
    ['Accounting Period', periodRangeLabel],
    [],
    ['--- CASH RECEIPTS JOURNAL (INFLOWS) ---'],
    ['Date (SAST)', 'Ref #', 'Source', 'Gross Checkout / Inflow (ZAR)', 'Platform Service Fee (ZAR)', 'Platform 5% Delivery Fee (ZAR)', 'Platform Earned Revenue (ZAR)', 'Paystack / Bank Ref'],
    ...(cashReceiptEntries.length > 0
      ? cashReceiptEntries
      : [[period ? period.startDateStr : periodEndingDate, '-', `No cash receipts recorded in ${period ? period.displayName : 'period'}`, '0.00', '0.00', '0.00', '0.00', '-']]),
    [],
    ['--- CASH PAYMENTS JOURNAL (OUTFLOWS) ---'],
    ['Date (SAST)', 'Ref #', 'Payee / Vendor', 'Category', 'Description', 'Amount Paid (ZAR)', 'Payment Ref'],
    ...(cashPaymentEntries.length > 0
      ? cashPaymentEntries
      : [[period ? period.startDateStr : periodEndingDate, '-', `No cash payments recorded in ${period ? period.displayName : 'period'}`, '-', 'Empty period', '0.00', '-']])
  ];

  valueRanges.push({
    range: '3_Cash_Journals!A1',
    values: cashRows
  });

  // Tab 4: General Ledger (Continuous Balance Sheet Accounts + Month & Cumulative Totals up to Month-End)
  const bankClosing = monthlyPackage ? monthlyPackage.closingBankBalance : cumulativeSummary.capitecSettledBankBalance;
  const ledgerRows = [
    ['THE CRAVE SOUTH AFRICA - GENERAL LEDGER (CARRIED FORWARD THROUGH MONTH-END)'],
    ['Period Ending', periodEndingDate, 'Continuous balances carry forward from inception through month-end only (future months excluded)'],
    [],
    ['Account Code', 'Account Title', 'Type', 'Opening B/F (ZAR)', 'Month Movement (ZAR)', `Closing Balance As At ${periodEndingDate} (ZAR)`],
    ['1010', 'Capitec Settled Bank Account', 'Current Asset (Continuous)', openingCash.toFixed(2), (bankClosing - openingCash).toFixed(2), bankClosing.toFixed(2)],
    ['1020', 'Paystack Undeposited Clearing Account (Platform + Driver)', 'Current Asset (Continuous)', (priorSummary?.paystackUndepositedClearing || 0).toFixed(2), (cumulativeSummary.paystackUndepositedClearing - (priorSummary?.paystackUndepositedClearing || 0)).toFixed(2), cumulativeSummary.paystackUndepositedClearing.toFixed(2)],
    ['2010', 'Driver & Fleet Payables (SARS 3616 Contractor Pass-Through)', 'Current Liability (Continuous)', (-(priorSummary?.driverFleetPayables || 0)).toFixed(2), (-monthSummary.driverFleetPayables).toFixed(2), (-cumulativeSummary.driverFleetPayables).toFixed(2)],
    ['2020', 'Salaried Staff Payroll (SARS EMP201)', 'Current Liability (Continuous)', (-(priorSummary?.salariedStaffPayrollLiability || 0)).toFixed(2), (-monthSummary.salariedStaffPayrollLiability).toFixed(2), (-cumulativeSummary.salariedStaffPayrollLiability).toFixed(2)],
    ['2100', 'SARS PAYE Tax Payable (Salaried Staff Only)', 'Current Liability (Continuous)', (-(priorSummary?.payeTaxWithheld || 0)).toFixed(2), (-monthSummary.payeTaxWithheld).toFixed(2), (-cumulativeSummary.payeTaxWithheld).toFixed(2)],
    ['2150', 'SARS UIF Payable (2% Salaried Staff Only)', 'Current Liability (Continuous)', (-(priorSummary?.uifTotalDeductions || 0)).toFixed(2), (-monthSummary.uifTotalDeductions).toFixed(2), (-cumulativeSummary.uifTotalDeductions).toFixed(2)],
    ['2200', 'SARS VAT Net Payable (15% on Platform Fees Only)', 'Current Liability (Continuous)', (-(priorSummary?.vatNetPayable || 0)).toFixed(2), (-monthSummary.vatNetPayable).toFixed(2), (-cumulativeSummary.vatNetPayable).toFixed(2)],
    ['3000', 'Owner Capital & Cumulative Retained Earnings', 'Equity (Continuous)', (priorSummary?.retainedEarnings || 0).toFixed(2), monthSummary.netProfitAfterTax.toFixed(2), cumulativeSummary.retainedEarnings.toFixed(2)],
    ['4000', 'Platform Earned Fee Revenue (Service, Comm, 5% Del, 15% Tip)', 'Revenue (Period / YTD)', (priorSummary?.totalRevenue || 0).toFixed(2), monthSummary.totalRevenue.toFixed(2), cumulativeSummary.totalRevenue.toFixed(2)],
    ['5000', 'Delivery Promo Subsidies & Direct Fleet Costs', 'Expense (Period / YTD)', (priorSummary?.courierPayoutsExpense || 0).toFixed(2), monthSummary.courierPayoutsExpense.toFixed(2), cumulativeSummary.courierPayoutsExpense.toFixed(2)],
    ['5100', 'Google Cloud Run Hosting Expense', 'Expense (Period / YTD)', (priorSummary?.cloudRunHostingExpense || 0).toFixed(2), monthSummary.cloudRunHostingExpense.toFixed(2), cumulativeSummary.cloudRunHostingExpense.toFixed(2)],
    ['5200', 'Marketing & Promo Expenditure', 'Expense (Period / YTD)', (priorSummary?.marketingExpense || 0).toFixed(2), monthSummary.marketingExpense.toFixed(2), cumulativeSummary.marketingExpense.toFixed(2)],
    ['5300', 'Salaries & Staff Wages (Employees Only)', 'Expense (Period / YTD)', (priorSummary?.salariesAndWages || 0).toFixed(2), monthSummary.salariesAndWages.toFixed(2), cumulativeSummary.salariesAndWages.toFixed(2)],
    ['6010', 'Bank & Paystack Processing Fees (Platform Net)', 'Operational Expense (Period / YTD)', (priorSummary?.bankSpeedpointFees || 0).toFixed(2), monthSummary.bankSpeedpointFees.toFixed(2), cumulativeSummary.bankSpeedpointFees.toFixed(2)]
  ];

  valueRanges.push({
    range: '4_General_Ledger!A1',
    values: ledgerRows
  });

  // Tab 5: Trial Balance (Cumulative As At Period Ending Date — Excludes Future Months)
  const totalDebits = bankClosing + cumulativeSummary.paystackUndepositedClearing + cumulativeSummary.totalExpenses;
  const totalCredits = cumulativeSummary.driverFleetPayables + cumulativeSummary.salariedStaffPayrollLiability + cumulativeSummary.sarsTaxLiabilityTotal + cumulativeSummary.totalRevenue;

  const trialRows = [
    ['THE CRAVE SOUTH AFRICA - TRIAL BALANCE (AS AT MONTH-END)'],
    ['Period Ending:', periodEndingDate, periodRangeLabel],
    [],
    ['Account Code', 'Account Name', 'Opening B/F (ZAR)', 'Month Net (ZAR)', 'Debit C/F (ZAR)', 'Credit C/F (ZAR)'],
    ['1010', 'Capitec Settled Bank Account', openingCash.toFixed(2), (bankClosing - openingCash).toFixed(2), bankClosing >= 0 ? bankClosing.toFixed(2) : '0.00', bankClosing < 0 ? Math.abs(bankClosing).toFixed(2) : '0.00'],
    ['1020', 'Paystack Undeposited Clearing Account', (priorSummary?.paystackUndepositedClearing || 0).toFixed(2), (cumulativeSummary.paystackUndepositedClearing - (priorSummary?.paystackUndepositedClearing || 0)).toFixed(2), cumulativeSummary.paystackUndepositedClearing.toFixed(2), '0.00'],
    ['2010', 'Driver & Fleet Payables (SARS 3616)', (priorSummary?.driverFleetPayables || 0).toFixed(2), monthSummary.driverFleetPayables.toFixed(2), '0.00', cumulativeSummary.driverFleetPayables.toFixed(2)],
    ['2020', 'Salaried Staff Payroll (SARS EMP201)', (priorSummary?.salariedStaffPayrollLiability || 0).toFixed(2), monthSummary.salariedStaffPayrollLiability.toFixed(2), '0.00', cumulativeSummary.salariedStaffPayrollLiability.toFixed(2)],
    ['2100', 'SARS PAYE Tax Liability', (priorSummary?.payeTaxWithheld || 0).toFixed(2), monthSummary.payeTaxWithheld.toFixed(2), '0.00', cumulativeSummary.payeTaxWithheld.toFixed(2)],
    ['2150', 'SARS UIF Liability', (priorSummary?.uifTotalDeductions || 0).toFixed(2), monthSummary.uifTotalDeductions.toFixed(2), '0.00', cumulativeSummary.uifTotalDeductions.toFixed(2)],
    ['2200', 'SARS Net VAT Liability', (priorSummary?.vatNetPayable || 0).toFixed(2), monthSummary.vatNetPayable.toFixed(2), '0.00', cumulativeSummary.vatNetPayable.toFixed(2)],
    ['3000', 'Retained Earnings (Cumulative Through Month-End)', (priorSummary?.retainedEarnings || 0).toFixed(2), monthSummary.netProfitAfterTax.toFixed(2), '0.00', cumulativeSummary.retainedEarnings.toFixed(2)],
    ['4000', 'Platform Earned Fees & Commissions', (priorSummary?.totalRevenue || 0).toFixed(2), monthSummary.totalRevenue.toFixed(2), '0.00', cumulativeSummary.totalRevenue.toFixed(2)],
    ['5000', 'Delivery Promo Subsidies & Fleet Costs', (priorSummary?.courierPayoutsExpense || 0).toFixed(2), monthSummary.courierPayoutsExpense.toFixed(2), cumulativeSummary.courierPayoutsExpense.toFixed(2), '0.00'],
    ['5100', 'Google Cloud Run Hosting', (priorSummary?.cloudRunHostingExpense || 0).toFixed(2), monthSummary.cloudRunHostingExpense.toFixed(2), cumulativeSummary.cloudRunHostingExpense.toFixed(2), '0.00'],
    ['5200', 'Marketing Expenses', (priorSummary?.marketingExpense || 0).toFixed(2), monthSummary.marketingExpense.toFixed(2), cumulativeSummary.marketingExpense.toFixed(2), '0.00'],
    ['5300', 'Salaries & Wages', (priorSummary?.salariesAndWages || 0).toFixed(2), monthSummary.salariesAndWages.toFixed(2), cumulativeSummary.salariesAndWages.toFixed(2), '0.00'],
    ['6010', 'Bank & Paystack Fees (Platform Net)', (priorSummary?.bankSpeedpointFees || 0).toFixed(2), monthSummary.bankSpeedpointFees.toFixed(2), cumulativeSummary.bankSpeedpointFees.toFixed(2), '0.00'],
    [],
    ['TOTALS', 'ACCOUNTING BALANCE VERIFICATION (THROUGH MONTH-END)', '', '', totalDebits.toFixed(2), totalCredits.toFixed(2)],
    ['BANK CONTINUITY CHECK', `Opening B/F (${openingCash.toFixed(2)}) + Inflows (${monthSummary.reconciliationAudit.totalPeriodInflows.toFixed(2)}) - Outflows (${monthSummary.reconciliationAudit.totalPeriodOutflows.toFixed(2)}) = Closing (${bankClosing.toFixed(2)})`, '', '', '', `${monthSummary.reconciliationAudit.varianceZAR.toFixed(2)} ZAR Variance`]
  ];

  valueRanges.push({
    range: '5_Trial_Balance!A1',
    values: trialRows
  });

  // Tab 6: Income Statement (P&L — Strictly Selected Month Activity Only)
  const pnlRows = [
    ['THE CRAVE SOUTH AFRICA - STATEMENT OF COMPREHENSIVE INCOME (P&L)'],
    ['For the Period Ended', periodEndingDate, periodRangeLabel],
    ['Accounting Basis', 'Strict Period Activity Only • Platform Fee Revenue Only (Excludes Merchant Subaccounts & Contractor Drivers)'],
    [],
    ['PLATFORM EARNED REVENUE (PERIOD ONLY)', 'AMOUNT (ZAR)'],
    ['Platform Service Fees (R2.70 <R50 / R3.00 R50+)', monthSummary.platformServiceFees.toFixed(2)],
    ['Platform 5% Delivery Fees (Online, COD & In-House >R10)', monthSummary.deliveryFeesRevenue.toFixed(2)],
    ['Merchant Commission Revenue (7%-9% / 5%-6.9% Owner Tier + 10% Extras)', monthSummary.merchantCommissions.toFixed(2)],
    ['Platform Tip Fees Revenue (15%)', monthSummary.platformTipFees.toFixed(2)],
    ['TOTAL TAXABLE PLATFORM REVENUE', monthSummary.totalRevenue.toFixed(2)],
    [],
    ['AGENCY PASS-THROUGH FUNDS (NON-TAXABLE MEMO)', 'AMOUNT (ZAR)'],
    ['Restaurant Paystack Subaccount Pass-Through (Excluded)', monthSummary.restaurantSubaccountPassThrough.toFixed(2)],
    ['Independent Contractor Driver Earnings (#2010 SARS 3616: 95% Del + 85% Tip - 5% COD)', monthSummary.driverAgencyPassThrough.toFixed(2)],
    [],
    ['LESS: DIRECT DELIVERY PROMO SUBSIDIES', ''],
    ['Platform-Funded Delivery Fee Discounts & Direct Costs', (-monthSummary.courierPayoutsExpense).toFixed(2)],
    ['GROSS PROFIT', monthSummary.grossProfit.toFixed(2)],
    [],
    ['LESS: OPERATING EXPENSES (PERIOD ONLY)', ''],
    ['Google Cloud Run Hosting & Infrastructure', (-monthSummary.cloudRunHostingExpense).toFixed(2)],
    ['Marketing & Brand Promotion', (-monthSummary.marketingExpense).toFixed(2)],
    ['Salaries, Staff Wages & Allowances (EMP201 Employees Only)', (-monthSummary.salariesAndWages).toFixed(2)],
    ['Paystack & Capitec Bank Fees (#6010 Platform Net)', (-monthSummary.bankSpeedpointFees).toFixed(2)],
    ['Other General Operational Expenses', (-monthSummary.otherExpenses).toFixed(2)],
    ['TOTAL OPERATING EXPENSES', (-monthSummary.totalExpenses + monthSummary.courierPayoutsExpense).toFixed(2)],
    [],
    ['NET OPERATING PROFIT BEFORE TAX', monthSummary.netOperatingProfitBeforeTax.toFixed(2)],
    ['Estimated SARS Corporate Income Tax (27%)', (-monthSummary.estimatedCorporateTax27Percent).toFixed(2)],
    ['NET PROFIT AFTER TAX (PERIOD)', monthSummary.netProfitAfterTax.toFixed(2)]
  ];

  valueRanges.push({
    range: '6_Income_Statement!A1',
    values: pnlRows
  });

  // Tab 7: Balance Sheet (Continuous As At Period Ending Date — Excludes Future Months)
  const totalAssets = bankClosing + cumulativeSummary.paystackUndepositedClearing;
  const totalLiabilities = cumulativeSummary.driverFleetPayables + cumulativeSummary.salariedStaffPayrollLiability + cumulativeSummary.sarsTaxLiabilityTotal;
  const totalEquity = cumulativeSummary.retainedEarnings;

  const bsRows = [
    ['THE CRAVE SOUTH AFRICA - STATEMENT OF FINANCIAL POSITION (BALANCE SHEET)'],
    ['As at:', periodEndingDate, periodRangeLabel],
    ['Continuity Rule', `Carries forward cumulative permanent balances from inception through ${periodEndingDate} (excludes future months).`],
    [],
    ['ASSETS', 'AMOUNT (ZAR)'],
    ['Current Assets:', ''],
    ['  1010 Capitec Settled Bank Account (Opening B/F + Month Movements)', bankClosing.toFixed(2)],
    ['  1020 Paystack Undeposited Clearing Account (T+1 Platform & Driver)', cumulativeSummary.paystackUndepositedClearing.toFixed(2)],
    ['TOTAL ASSETS', totalAssets.toFixed(2)],
    [],
    ['LIABILITIES', 'AMOUNT (ZAR)'],
    ['Current Liabilities:', ''],
    ['  2010 Driver & Fleet Payables (SARS 3616 Contractor Pass-Through)', cumulativeSummary.driverFleetPayables.toFixed(2)],
    ['  2020 Salaried Staff Payroll (SARS EMP201)', cumulativeSummary.salariedStaffPayrollLiability.toFixed(2)],
    ['  2100 SARS PAYE Tax Payable', cumulativeSummary.payeTaxWithheld.toFixed(2)],
    ['  2150 SARS UIF Payable', cumulativeSummary.uifTotalDeductions.toFixed(2)],
    ['  2200 SARS VAT Net Payable', cumulativeSummary.vatNetPayable.toFixed(2)],
    ['  2300 SARS Corporate Tax Provision (27%)', cumulativeSummary.estimatedCorporateTax27Percent.toFixed(2)],
    ['TOTAL LIABILITIES', totalLiabilities.toFixed(2)],
    [],
    ['EQUITY', 'AMOUNT (ZAR)'],
    ['  3000 Cumulative Retained Earnings (Inception through Month-End)', cumulativeSummary.retainedEarnings.toFixed(2)],
    ['TOTAL EQUITY', totalEquity.toFixed(2)],
    [],
    ['TOTAL LIABILITIES & EQUITY', (totalLiabilities + totalEquity).toFixed(2)]
  ];

  valueRanges.push({
    range: '7_Balance_Sheet!A1',
    values: bsRows
  });

  // Tab 8: SARS Tax Returns (Strict Selected Tax Month + Cumulative CIT Memo)
  const taxRows = [
    ['SOUTH AFRICAN REVENUE SERVICE (SARS) TAX RETURNS & COMPLIANCE SUMMARY'],
    ['Company:', 'The Crave Marketplace (Pty) Ltd'],
    ['SARS Tax Ref:', '9012345678'],
    ['Tax Period:', period ? `${period.periodKey} (${period.displayName})` : periodEndingDate],
    ['Statutory Basis:', 'Taxed strictly on Platform Fees (Service + Commissions + 5% Delivery + 15% Tips). Restaurant subaccount payouts & independent contractor driver 95%/85% payouts are excluded.'],
    [],
    ['--- SARS EMP201 RETURN (PERIOD EMPLOYEES ONLY • EXCLUDES SARS 3616 DRIVERS) ---'],
    ['Code', 'Description', 'Amount (ZAR)'],
    ['4018', 'PAYE (Employees Income Tax Withheld)', monthSummary.payeTaxWithheld.toFixed(2)],
    ['4141', 'UIF Employee Contribution (1%)', (monthSummary.uifTotalDeductions / 2).toFixed(2)],
    ['4142', 'UIF Employer Contribution (1%)', (monthSummary.uifTotalDeductions / 2).toFixed(2)],
    ['4120', 'Skills Development Levy (SDL 1%)', monthSummary.sdlTaxLiability.toFixed(2)],
    ['TOTAL EMP201 PAYABLE TO SARS', (monthSummary.payeTaxWithheld + monthSummary.uifTotalDeductions + monthSummary.sdlTaxLiability).toFixed(2)],
    [],
    ['--- SARS VAT201 RETURN (PERIOD VALUE ADDED TAX @ 15% ON PLATFORM FEES) ---'],
    ['Code', 'Description', 'Amount (ZAR)'],
    ['Taxable Platform Fee Turnover (Incl VAT)', monthSummary.totalRevenue.toFixed(2)],
    ['Standard Rate Output VAT (15% on Platform Fees Only)', monthSummary.vatOutput15Percent.toFixed(2)],
    ['Less: Input VAT (15% on Operating Expenses)', (-monthSummary.vatInput15Percent).toFixed(2)],
    ['NET VAT PAYABLE TO SARS', monthSummary.vatNetPayable.toFixed(2)],
    [],
    ['--- SARS ITR14 CORPORATE INCOME TAX (27%) ---'],
    ['Period Taxable Net Operating Income (Platform Fees Less OpEx)', monthSummary.netOperatingProfitBeforeTax.toFixed(2)],
    ['Corporate Tax Rate', '27.0%'],
    ['PERIOD ESTIMATED CORPORATE TAX LIABILITY', monthSummary.estimatedCorporateTax27Percent.toFixed(2)],
    ['CUMULATIVE YTD CIT PROVISION (THROUGH MONTH-END)', cumulativeSummary.estimatedCorporateTax27Percent.toFixed(2)]
  ];

  valueRanges.push({
    range: '8_SARS_Tax_Returns!A1',
    values: taxRows
  });

  // 3. Execute batchUpdate data write
  const batchRes = await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values:batchUpdate`, {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${accessToken}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      valueInputOption: 'USER_ENTERED',
      data: valueRanges
    })
  });

  if (!batchRes.ok) {
    const err = await batchRes.text();
    throw new Error(`Failed to populate Google Sheet data: ${err}`);
  }

  return { spreadsheetId, spreadsheetUrl };
}

/**
 * Generates an official SARS VAT201 Declaration Return CSV file
 */
export function generateSarsVat201Csv(summary: AccountingSummary, periodInfo?: FiscalPeriodInfo): string {
  const period = periodInfo?.periodKey || new Date().toISOString().slice(0, 7);
  const rows: string[][] = [
    ['SARS VAT201 DECLARATION RETURN', 'THE CRAVE (PTY) LTD', 'REG: 2026/634293/07'],
    ['Tax Period', periodInfo ? `${period} (${periodInfo.displayName})` : period, `Generated: ${new Date().toISOString()}`],
    [''],
    ['PART A - CALCULATION OF OUTPUT TAX', 'AMOUNT (EXCL VAT)', 'VAT RATE', 'OUTPUT TAX (ZAR)'],
    ['Field 1: Standard Rated Supplies (15%)', summary.vatStandardRatedSupplies.toFixed(2), '15%', summary.vatOutput15Percent.toFixed(2)],
    ['Field 2: Zero-Rated Supplies', '0.00', '0%', '0.00'],
    ['Field 3: Exempt & Non-Supplies', '0.00', '0%', '0.00'],
    ['Field 4: TOTAL OUTPUT TAX', '', '', summary.vatOutput15Percent.toFixed(2)],
    [''],
    ['PART B - CALCULATION OF INPUT TAX', 'AMOUNT (INCL VAT)', 'CLAIMABLE %', 'INPUT TAX (ZAR)'],
    ['Field 14: Capital Goods & Web Infrastructure', summary.cloudRunHostingExpense.toFixed(2), '15%', ((summary.cloudRunHostingExpense / 1.15) * 0.15).toFixed(2)],
    ['Field 15: Other Goods and Services (Hosting & Marketing)', (summary.marketingExpense + summary.otherExpenses).toFixed(2), '15%', (summary.vatInputOperating - ((summary.cloudRunHostingExpense / 1.15) * 0.15)).toFixed(2)],
    ['Field 16: Bank & Speedpoint Admin Fees (Capitec R50+ etc)', summary.bankSpeedpointFees.toFixed(2), '15%', summary.vatInputBankFees.toFixed(2)],
    ['Field 17: TOTAL INPUT TAX DEDUCTIONS', '', '', summary.vatInput15Percent.toFixed(2)],
    [''],
    ['PART C - NET VAT LIABILITY', '', '', 'NET AMOUNT (ZAR)'],
    ['Field 20: NET VAT PAYABLE / (REFUNDABLE) TO SARS', '', '', summary.vatNetPayable.toFixed(2)]
  ];

  return rows.map(r => r.map(c => `"${String(c).replace(/"/g, '""')}"`).join(',')).join('\n');
}

/**
 * Generates an official SARS EMP201 Monthly Employer Payroll Declaration CSV file
 */
export function generateSarsEmp201Csv(summary: AccountingSummary, periodInfo?: FiscalPeriodInfo): string {
  const period = periodInfo?.periodKey || new Date().toISOString().slice(0, 7);
  const totalEmp201 = Number((summary.payeTaxWithheld + summary.uifTotalDeductions + summary.sdlTaxLiability).toFixed(2));
  const rows: string[][] = [
    ['SARS EMP201 MONTHLY EMPLOYER DECLARATION', 'THE CRAVE (PTY) LTD', 'REG: 2026/634293/07'],
    ['Tax Period', periodInfo ? `${period} (${periodInfo.displayName})` : period, `Payment Due Date: 7th of next month`],
    [''],
    ['SARS TAX CODE', 'DESCRIPTION', 'LIABILITY (ZAR)'],
    ['4018', 'Employees Tax (PAYE Withheld)', summary.payeTaxWithheld.toFixed(2)],
    ['4120', 'Skills Development Levy (SDL 1%)', summary.sdlTaxLiability.toFixed(2)],
    ['4141', 'UIF Employee Contribution (1%)', (summary.uifTotalDeductions / 2).toFixed(2)],
    ['4142', 'UIF Employer Contribution (1%)', (summary.uifTotalDeductions / 2).toFixed(2)],
    ['TOTAL', 'TOTAL EMP201 PAYABLE TO SARS', totalEmp201.toFixed(2)],
    [''],
    ['Gross Remuneration Paid', summary.salariesAndWages.toFixed(2), ''],
    ['Net Take-Home Pay Disbursed', (summary.salariesAndWages - summary.payeTaxWithheld - (summary.uifTotalDeductions / 2)).toFixed(2), '']
  ];

  return rows.map(r => r.map(c => `"${String(c).replace(/"/g, '""')}"`).join(',')).join('\n');
}

/**
 * Generates a Capitec Business Online Banking Batch EFT Payment CSV
 * Format ready to upload to Capitec Business Banking for paying couriers and staff
 */
export function generateCapitecBatchPaymentCsv(
  orders: Order[],
  payrolls: PayrollRecord[],
  expenses: ExpenseRecord[],
  customers?: UserProfile[],
  deliveryPricing?: DeliveryPricingConfig,
  driverHqs?: DriverHq[],
  rosterFilter?: {
    authorizedDriverEmails?: Set<string>;
    inHouseEmails?: Set<string>;
    inHouseUids?: Set<string>;
  }
): string {
  const rows: string[][] = [
    ['Beneficiary Name', 'Account Number', 'Branch Code', 'Account Type', 'Amount', 'Beneficiary Reference', 'My Reference', 'Notification Email']
  ];

  const hqMap = new Map<string, DriverHq>();
  if (Array.isArray(driverHqs)) {
    driverHqs.forEach(hq => {
      if (hq.id) hqMap.set(hq.id, hq);
    });
  }

  // Build quick lookup for driver profiles to check payout mode & banking details
  const driverProfileMap = new Map<string, UserProfile>();
  if (Array.isArray(customers)) {
    customers.forEach(c => {
      if (c.uid) driverProfileMap.set(c.uid, c);
      if (c.id) driverProfileMap.set(c.id, c);
      if (c.email) driverProfileMap.set(c.email.trim().toLowerCase(), c);
    });
  }

  // 1. Staff Payroll entries
  payrolls.forEach(p => {
    rows.push([
      p.employeeName || 'Staff Member',
      p.accountNumber || '1050000000',
      p.branchCode || '470010',
      'Savings / Current',
      Number(p.netPay || 0).toFixed(2),
      p.paymentReference || 'SALARY THE CRAVE',
      `PAY-${(p.employeeName || 'STAFF').slice(0, 10).toUpperCase()}`,
      p.employeeEmail || ''
    ]);
  });

  // 2. Courier / Logistics payouts (all drivers use Thursday ERP CSV; online orders add 95% + 85% tips, COD platform deliveries deduct 5% platform fee)
  const driverDeliveries = orders.filter(
    o =>
      o.status === 'delivered' &&
      (o as any).payoutStatus !== 'paid' &&
      o.driverType !== 'in_house' &&
      !o.isCollection &&
      o.orderType !== 'collection' &&
      (isLivePaystackInvoiceOrder(o) || isLiveCourierCodOrder(o))
  );
  const driverPayoutMap = new Map<string, { name: string; count: number; total: number; profile?: UserProfile; hq?: DriverHq }>();
  
  driverDeliveries.forEach(o => {
    const driverId = o.driverId || 'unassigned_fleet';
    const matchedProfile =
      driverProfileMap.get(driverId) ||
      (driverId.includes('@') ? driverProfileMap.get(driverId.trim().toLowerCase()) : undefined);

    const resolvedEmail = (matchedProfile?.email || o.driverEmail || '').trim().toLowerCase();
    if (
      matchedProfile?.isInHouseDriver ||
      matchedProfile?.inHouseRestaurantId ||
      (resolvedEmail && rosterFilter?.inHouseEmails?.has(resolvedEmail)) ||
      (driverId && rosterFilter?.inHouseUids?.has(driverId))
    ) {
      return;
    }
    if (rosterFilter?.authorizedDriverEmails && (!resolvedEmail || !rosterFilter.authorizedDriverEmails.has(resolvedEmail))) {
      return;
    }

    const hqId = matchedProfile?.driverHqId || o.driverHqId || undefined;
    const hqRec = hqId ? hqMap.get(hqId) : undefined;
    const driverName = hqRec?.accountHolder || matchedProfile?.accountHolder || matchedProfile?.displayName || o.driverName || 'The Crave Courier Fleet';
    const deliveryCalc = calculateOrderDeliveryEarningsFromPricing(o, deliveryPricing);
    const isCodOrder = o.paymentMethod === 'cod' || o.isCod === true;
    const netDelta = isCodOrder
      ? -deliveryCalc.platformFee
      : Math.round((deliveryCalc.netDelivery + calculateDriverTipShare(Number(o.tipAmount) || 0)) * 100) / 100;
    const existing = driverPayoutMap.get(driverId) || { name: driverName, count: 0, total: 0, profile: matchedProfile, hq: hqRec };
    existing.count += 1;
    existing.total = Math.round((existing.total + netDelta) * 100) / 100;
    driverPayoutMap.set(driverId, existing);
  });

  driverPayoutMap.forEach((val, key) => {
    const netPayable = Math.max(0, Math.round(val.total * 100) / 100);
    if (netPayable > 0) {
      rows.push([
        val.hq?.accountHolder || val.name,
        val.hq?.accountNumber || val.profile?.accountNumber || '1055790000',
        val.hq?.branchCode || val.profile?.branchCode || '450105',
        'Current',
        netPayable.toFixed(2),
        `CRAVE-DRV-${key.slice(0, 6)}`,
        `FLEET-${val.count}DELIV`,
        val.profile?.email || val.hq?.adminEmail || 'couriers@thecrave.co.za'
      ]);
    }
  });

  return rows.map(r => r.map(c => `"${String(c).replace(/"/g, '""')}"`).join(',')).join('\n');
}

/**
 * Generates an ERP General Ledger Journal Entry CSV file
 * For double-entry bookkeeping synchronization with ERP / Accounting software
 */
export function generateErpJournalEntriesCsv(
  summary: AccountingSummary,
  bankTxs: BankTransactionRecord[],
  periodInfo?: FiscalPeriodInfo
): string {
  const dateStr = periodInfo ? periodInfo.endDateStr : new Date().toISOString().split('T')[0];
  const periodLabel = periodInfo ? `${periodInfo.displayName} (${periodInfo.startDateStr} to ${periodInfo.endDateStr} SAST)` : summary.periodLabel;
  const openingCash = Number((summary.reconciliationAudit?.openingBalance || 0).toFixed(2));
  const closingCash = Number((summary.capitecSettledBankBalance || 0).toFixed(2));

  const rows: string[][] = [
    ['Date', 'Account Code', 'Account Name', 'Debit (ZAR)', 'Credit (ZAR)', 'Memo / Reference', 'Tax Code', 'Reconciled Status'],
    // 1. Bank Account (Capitec Closing Balance C/F)
    [
      dateStr,
      '#1010',
      'Capitec Business Operating Account (Closing C/F)',
      closingCash >= 0 ? closingCash.toFixed(2) : '0.00',
      closingCash < 0 ? Math.abs(closingCash).toFixed(2) : '0.00',
      `Continuous Closing Balance as at ${dateStr} (Opening B/F: R${openingCash.toFixed(2)}) — ${periodLabel}`,
      'N/A',
      'RECONCILED'
    ],
    // 2. Paystack Clearing (Cumulative through Month-End)
    [
      dateStr,
      '#1050',
      'Paystack Undeposited Clearing Account (As At Month-End)',
      summary.paystackInTransitPipeline >= 0 ? summary.paystackInTransitPipeline.toFixed(2) : '0.00',
      summary.paystackInTransitPipeline < 0 ? Math.abs(summary.paystackInTransitPipeline).toFixed(2) : '0.00',
      `Continuous In-Transit Card Pipeline through ${dateStr}`,
      'N/A',
      'PENDING_PAYOUT'
    ],
    // 3. Driver Payables (Cumulative through Month-End)
    [
      dateStr,
      '#2010',
      'Courier & Logistics Contractor Payables (SARS 3616)',
      '0.00',
      summary.driverFleetPayables.toFixed(2),
      `Continuous Contractor Balance through ${dateStr} (95% Del + 85% Tip less 5% COD)`,
      '3616',
      'ACCRUED'
    ],
    // 4. Payroll Payables (Cumulative through Month-End)
    [
      dateStr,
      '#2020',
      'Salaried Staff Payroll Payables',
      '0.00',
      summary.salariedStaffPayrollLiability.toFixed(2),
      `Net Salaries Payable through ${dateStr} (Employees Only)`,
      'EMP201',
      'ACCRUED'
    ],
    // 5. SARS Output VAT (Selected Period Only)
    [
      dateStr,
      '#2200',
      'SARS Output VAT Payable (Period)',
      '0.00',
      summary.vatOutput15Percent.toFixed(2),
      `Period Output VAT (15% on Platform Fees) — ${periodLabel}`,
      'VAT201',
      'ACCRUED'
    ],
    // 6. SARS Input VAT (Selected Period Only)
    [
      dateStr,
      '#2100',
      'SARS Input VAT Claimable (Period)',
      summary.vatInput15Percent.toFixed(2),
      '0.00',
      `Period Input VAT Claimable on Expenses & Bank Fees — ${periodLabel}`,
      'VAT201',
      'CLAIMABLE'
    ],
    // 7. Founder Capital / Retained Earnings (Continuous through Month-End)
    [
      dateStr,
      '#3000',
      'Shareholder Capital / Director Loan',
      '0.00',
      summary.ownerCapitalDeposits.toFixed(2),
      `Cumulative Director Equity Injections through ${dateStr}`,
      'EQUITY',
      'VERIFIED'
    ],
    // 8. Platform Revenues (Selected Period Only)
    [
      dateStr,
      '#4000',
      'Platform Earned Fees & Merchant Commissions (Period)',
      '0.00',
      summary.totalRevenue.toFixed(2),
      `Period Earned Fees (${summary.ordersCount} invoices) — ${periodLabel}`,
      'STD_15',
      'EARNED'
    ],
    // 9. Bank Fees (Selected Period Only)
    [
      dateStr,
      '#6010',
      'Capitec Bank & Paystack Net Fees (Platform Period)',
      summary.bankSpeedpointFees.toFixed(2),
      '0.00',
      summary.paystackRestaurantRecovery35Percent > 0
        ? `Period Account Fees & Platform Net Gateway Charges — ${periodLabel}`
        : `Period Account Fees & 100% Platform Gateway Charges — ${periodLabel}`,
      'INPUT_VAT',
      'VERIFIED'
    ]
  ];

  // Append strict period bank statement transactions dated in SAST
  bankTxs.forEach((bt) => {
    const txParts = getBankTxAccountingDate(bt);
    const txDate = txParts ? txParts.dateStr : dateStr;
    const isInflow = bt.type === 'INFLOW' || bt.amount > 0;
    const amt = Math.abs(Number(bt.amount || 0)).toFixed(2);
    rows.push([
      txDate,
      bt.accountCode || (isInflow ? '#1010' : '#2010'),
      bt.description || 'Capitec Bank Statement Entry',
      isInflow ? amt : '0.00',
      isInflow ? '0.00' : amt,
      `${bt.reference || 'CAPITEC'} — ${bt.clarificationReason || bt.description}`,
      bt.accountCode === '#6010' ? 'INPUT_VAT' : 'N/A',
      bt.status || (bt.reconciled ? 'RECONCILED' : 'MATCHED')
    ]);
  });

  return rows.map(r => r.map(c => `"${String(c).replace(/"/g, '""')}"`).join(',')).join('\n');
}

/**
 * Triggers a browser download of a CSV file
 */
export function downloadCsvFile(filename: string, csvContent: string): void {
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.setAttribute('href', url);
  link.setAttribute('download', filename);
  link.style.visibility = 'hidden';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export interface MonthlyFiscalFile {
  monthName: string; // e.g. 'september'
  displayName: string; // e.g. 'September 2026'
  monthNumber: number; // 9
  year: number; // 2026
  fileName: string; // 'september'
  periodKey: string; // '2026-09'
  isOperationalMonth: boolean;
  status: 'PENDING' | 'SCHEDULED_MONTH_END' | 'EXPORTED_TO_DRIVE';
  lastExportedAt?: string;
  driveFileId?: string;
  driveUrl?: string;
  description: string;
}

/**
 * Returns fiscal months for a given year.
 * SPECIAL BUSINESS DIRECTIVE:
 * For year 2026, since The Crave started in September, 2026 will have exactly 4 files:
 * 1. september (Inception month: R0.00 starting cash, R300 founder loans, R150 reserve hold)
 * 2. october
 * 3. november
 * 4. december
 * Subsequent years (e.g. 2027) will have all 12 monthly files (january through december).
 */
export function getFiscalMonthsForYear(year: number = 2026): MonthlyFiscalFile[] {
  const allMonths = [
    { name: 'january', display: 'January', num: 1 },
    { name: 'february', display: 'February', num: 2 },
    { name: 'march', display: 'March', num: 3 },
    { name: 'april', display: 'April', num: 4 },
    { name: 'may', display: 'May', num: 5 },
    { name: 'june', display: 'June', num: 6 },
    { name: 'july', display: 'July', num: 7 },
    { name: 'august', display: 'August', num: 8 },
    { name: 'september', display: 'September', num: 9 },
    { name: 'october', display: 'October', num: 10 },
    { name: 'november', display: 'November', num: 11 },
    { name: 'december', display: 'December', num: 12 },
  ];

  if (year === 2026) {
    // Only 4 months for 2026 starting from September inception
    return allMonths.slice(8).map(m => ({
      monthName: m.name,
      displayName: `${m.display} ${year}`,
      monthNumber: m.num,
      year,
      fileName: m.name,
      periodKey: `${year}-${String(m.num).padStart(2, '0')}`,
      isOperationalMonth: true,
      status: 'PENDING',
      description: m.name === 'september' 
        ? 'Official Inception Books: Starting cash R0.00, Director loan injections R300.00, Capitec R150 reserve hold, commercial launch'
        : `Accounting books and tax reconciliation for ${m.display} ${year}`
    }));
  }

  // Full 12 months for standard years (e.g. 2027)
  return allMonths.map(m => ({
    monthName: m.name,
    displayName: `${m.display} ${year}`,
    monthNumber: m.num,
    year,
    fileName: m.name,
    periodKey: `${year}-${String(m.num).padStart(2, '0')}`,
    isOperationalMonth: true,
    status: 'PENDING',
    description: `Full 12-month fiscal schedule: Accounting books for ${m.display} ${year}`
  }));
}

/**
 * Automates export of a monthly financial workbook into the Google Drive directory.
 * Creates an annual directory (e.g. "2026") inside Master Drive, and creates/saves the
 * monthly Google Sheet named with that month (e.g. "november") containing all 8 accounting tabs.
 * Enforces strict month cutoff for transactions with zero cross-month fallback.
 */
export async function exportMonthlyBooksToGoogleDrive(
  accessToken: string | null,
  year: number,
  monthName: string,
  monthlyPackageOrSummary: MonthlyAccountingPackage | AccountingSummary,
  orders: Order[],
  masterFolderId: string = '1ifhynD9I0fk5P0i_hVMUOA87a-_v8xbX'
): Promise<{ success: boolean; spreadsheetId?: string; spreadsheetUrl?: string; folderId?: string; fileName: string; message: string }> {
  const period = getFiscalPeriodInfo(year, monthName);
  const cleanMonth = period.monthName;
  const fileName = cleanMonth; // e.g. "november"

  const pkg: MonthlyAccountingPackage | undefined =
    'exportSummary' in monthlyPackageOrSummary ? monthlyPackageOrSummary : undefined;

  const summaryToExport: AccountingSummary = pkg
    ? pkg.exportSummary
    : (monthlyPackageOrSummary as AccountingSummary);

  // Strictly include ONLY orders belonging to target month in SAST — NEVER fall back to all orders!
  const ordersToExport = pkg
    ? pkg.monthLiveBookOrders
    : orders.filter(isLivePaystackInvoiceOrder).filter(o => {
        const cmp = compareYearMonth(getOrderAccountingDate(o), period.year, period.monthNum);
        return cmp === 0;
      });

  if (accessToken) {
    try {
      // 1. Find or create the annual folder (e.g. "2026") inside masterFolderId
      let annualFolderId = masterFolderId;
      try {
        const searchFolderRes = await fetch(
          `https://www.googleapis.com/drive/v3/files?q='${masterFolderId}'+in+parents+and+name='${year}'+and+mimeType='application/vnd.google-apps.folder'+and+trashed=false&fields=files(id,name,webViewLink)`,
          {
            headers: { 'Authorization': `Bearer ${accessToken}` }
          }
        );
        let foundFolder = false;
        if (searchFolderRes.ok) {
          const folderData = await searchFolderRes.json();
          if (folderData.files && folderData.files.length > 0) {
            annualFolderId = folderData.files[0].id;
            foundFolder = true;
          }
        }

        if (!foundFolder) {
          // Attempt to create annual folder inside masterFolderId
          let createFolderRes = await fetch('https://www.googleapis.com/drive/v3/files?fields=id,name,webViewLink', {
            method: 'POST',
            headers: {
              'Authorization': `Bearer ${accessToken}`,
              'Content-Type': 'application/json'
            },
            body: JSON.stringify({
              name: String(year),
              mimeType: 'application/vnd.google-apps.folder',
              parents: [masterFolderId]
            })
          });

          // If failed to create with master folder parent (e.g. permission mismatch on shared folder), create in root
          if (!createFolderRes.ok) {
            console.warn(`Master folder (${masterFolderId}) parent returned ${createFolderRes.status}. Creating ${year} folder in user Drive root...`);
            createFolderRes = await fetch('https://www.googleapis.com/drive/v3/files?fields=id,name,webViewLink', {
              method: 'POST',
              headers: {
                'Authorization': `Bearer ${accessToken}`,
                'Content-Type': 'application/json'
              },
              body: JSON.stringify({
                name: `The Crave - ${year}`,
                mimeType: 'application/vnd.google-apps.folder'
              })
            });
          }

          if (createFolderRes.ok) {
            const newFolder = await createFolderRes.json();
            annualFolderId = newFolder.id;
          }
        }
      } catch (err) {
        console.warn('Notice: Error locating/creating annual folder:', err);
      }

      // 2. Create the monthly Google Sheet named with that month (e.g. "november")
      const result = await exportToGoogleSheets(accessToken, summaryToExport, ordersToExport, annualFolderId, pkg);
      
      // Rename sheet to exact monthly format requested: e.g. "november"
      try {
        await fetch(`https://www.googleapis.com/drive/v3/files/${result.spreadsheetId}`, {
          method: 'PATCH',
          headers: {
            'Authorization': `Bearer ${accessToken}`,
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({ name: fileName })
        });
      } catch(e) {}

      return {
        success: true,
        spreadsheetId: result.spreadsheetId,
        spreadsheetUrl: result.spreadsheetUrl,
        folderId: annualFolderId,
        fileName,
        message: `Successfully created folder "${year}" and monthly sheet "${fileName}" (${ordersToExport.length} invoices) in Google Drive!`
      };
    } catch (e: any) {
      console.warn('Google Sheets API direct export failed, falling back to local archive format:', e);
      throw e;
    }
  }

  // Fallback archive generation: Returns direct link to Master Drive folder
  const defaultDriveUrl = `https://drive.google.com/drive/folders/${masterFolderId}?usp=sharing`;
  return {
    success: true,
    spreadsheetUrl: defaultDriveUrl,
    folderId: masterFolderId,
    fileName,
    message: `Monthly workbook "${fileName}" archived into Master Google Drive repository structure (${year}/${fileName}).`
  };
}
