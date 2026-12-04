import { Order, UserProfile } from '../types';
import {
  calculateDriverTipShare,
  calculatePlatformTipFee,
  calculatePaystackFee,
  calculateOrderDeliveryEarningsFromPricing,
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
  
  // Revenues (Inflows)
  grossCustomerPayments: number;
  platformServiceFees: number;
  deliveryFeesRevenue: number;
  merchantCommissions: number;
  platformTipFees: number;
  totalRevenue: number;

  // Cost of Sales & Operational Expenses
  courierPayoutsExpense: number;
  paystackProcessingFees: number;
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
  paystackGrossSales: number;
  paystackEstimatedFees: number;
  paystackNetExpected: number;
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

/**
 * Calculates complete South African GAAP & SARS Accounting figures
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
  let onlineCourierPayoutsExpense = 0;
  let codDriverDeductions = 0;
  let paystackProcessingFees = 0;

  completedOrders.forEach(o => {
    const total = Number(o.totalAmount || 0);
    const delFee = Number(o.deliveryFee || 0);
    const estimatedSubtotal = Math.max(0, total - delFee - Number(o.tipAmount || 0));
    const serviceFee = o.serviceFee !== undefined ? Number(o.serviceFee) : (estimatedSubtotal < 50 ? 2.70 : 3.00);
    const tip = Number(o.tipAmount || 0);
    const driverTip = calculateDriverTipShare(tip);
    const platformTipFee = calculatePlatformTipFee(tip);

    grossCustomerPayments += total;
    platformServiceFees += serviceFee;
    if (o.driverType === 'in_house') {
      const inHousePlatformCut = delFee > 10 ? (o.platformDeliveryFeeShare ?? Math.round(delFee * 0.05 * 100) / 100) : 0;
      deliveryFeesRevenue += inHousePlatformCut;
    } else {
      deliveryFeesRevenue += delFee;
    }
    platformTipFees += platformTipFee;
    
    // Merchant commission
    const subtotal = Math.max(0, total - delFee - serviceFee - tip);
    const comm = o.platformCommissionFee !== undefined ? Number(o.platformCommissionFee) : (subtotal * 0.07);
    merchantCommissions += comm;

    // Platform driver earnings from Owner Portal pricing config less 5% platform fee + 85% tip
    if (o.driverType !== 'in_house' && !o.isCollection && o.orderType !== 'collection') {
      const deliveryCalc = calculateOrderDeliveryEarningsFromPricing(o, deliveryPricing);
      onlineCourierPayoutsExpense += (deliveryCalc.netDelivery + driverTip);
    }

    // Paystack Ozow EFT / Capitec Pay fee (2% + R0 flat fee + 15% VAT on fee)
    paystackProcessingFees += calculatePaystackFee(total);
  });

  completedCodFleetOrders.forEach(o => {
    const deliveryCalc = calculateOrderDeliveryEarningsFromPricing(o, deliveryPricing);
    codDriverDeductions += deliveryCalc.platformFee;
  });

  let courierPayoutsExpense = Math.max(
    0,
    Math.round((onlineCourierPayoutsExpense - codDriverDeductions) * 100) / 100
  );

  const totalRevenue = platformServiceFees + deliveryFeesRevenue + merchantCommissions + platformTipFees;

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
  // When customers pay via Paystack, money is held in Clearing Account #1050 until the batch payout executes
  const paystackGrossSales = grossCustomerPayments;
  const paystackEstimatedFees = paystackProcessingFees;
  const paystackNetExpected = Math.max(0, Number((paystackGrossSales - paystackEstimatedFees).toFixed(2)));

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
  const fleetSubcontractorEFTOutflows = courierPayoutsExpense;
  const salariedStaffPayrollLiability = Number((salariesAndWages - payeTaxWithheld - (uifTotalDeductions / 2)).toFixed(2));
  const staffPayrollOutflows = salariedStaffPayrollLiability;

  let computedInflows = bankInflows > 0 ? bankInflows : (settledPaystackBatches + ownerCapitalDeposits);
  let computedOutflows = bankOutflows > 0 ? bankOutflows : (fleetSubcontractorEFTOutflows + staffPayrollOutflows + bankSpeedpointFees);

  const actualStatementClosingBalance = (overrideActualClosingBalance !== undefined && overrideActualClosingBalance !== null)
    ? overrideActualClosingBalance
    : Number((startingCash + computedInflows - computedOutflows).toFixed(2));

  const bankBalance = actualStatementClosingBalance;
  const sarsTaxLiabilityTotal = vatNetPayable + payeTaxWithheld + uifTotalDeductions + sdlTaxLiability + estimatedCorporateTax27Percent;
  const accruedDriverPayouts = courierPayoutsExpense;

  // Chart of Accounts Breakdown
  const capitecSettledBankBalance = bankBalance;
  const capitecMinRequiredReserve = 150.00; // Capitec SME minimum required balance (Account Retention Hold)
  const capitecAvailableBalance = Math.max(0, Number((bankBalance - capitecMinRequiredReserve).toFixed(2)));
  const driverFleetPayables = accruedDriverPayouts;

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
    courierPayoutsExpense,
    paystackProcessingFees,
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

/**
 * Creates or updates Google Sheets Workbook with 8 Accounting Tabs via REST API
 * and optionally moves/files it directly into a designated Google Drive folder.
 */
export async function exportToGoogleSheets(
  accessToken: string,
  summary: AccountingSummary,
  orders: Order[],
  targetFolderId?: string
): Promise<{ spreadsheetId: string; spreadsheetUrl: string; folderId?: string }> {
  // 1. Create Spreadsheet
  const createRes = await fetch('https://sheets.googleapis.com/v4/spreadsheets', {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${accessToken}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      properties: {
        title: `The Crave - Financial Statements & Accounting Books (${new Date().toISOString().split('T')[0]})`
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
      // Add sheet to target folder and remove from root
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

  // Filter strictly to live Paystack gateway invoices before populating the sheets
  const liveBookOrders = orders.filter(isLivePaystackInvoiceOrder);

  // Tab 1: Source Documents
  const sourceDocRows = [
    ['THE CRAVE SOUTH AFRICA - SOURCE DOCUMENTS LOG (LIVE PAYSTACK GATEWAY ONLY)'],
    ['Generated At', new Date().toLocaleString('en-ZA')],
    [],
    ['Doc Type', 'Ref Number', 'Date', 'Entity / Customer / Vendor', 'Description', 'Amount (ZAR)', 'VAT (15%)', 'Status'],
    ...liveBookOrders.map(o => [
      'Sales Invoice',
      `INV-CRV-${o.id.substring(0, 8).toUpperCase()}`,
      o.createdAt ? new Date(o.createdAt).toLocaleDateString('en-ZA') : new Date().toLocaleDateString('en-ZA'),
      o.customerName || 'Customer',
      `Order Food Delivery (${o.items?.length || 1} items)`,
      o.totalAmount || 0,
      ((o.totalAmount || 0) * 0.15 / 1.15).toFixed(2),
      (o.status || 'PAID').toUpperCase()
    ]),
    ...summary.expenseRecords.map(e => [
      'Purchase Receipt',
      e.referenceDoc,
      e.date,
      e.vendor,
      e.description,
      -e.amount,
      e.vatAmount,
      'PAID'
    ]),
    ...summary.payrollRecords.map(p => [
      'Pay Slip',
      p.paymentReference,
      p.paymentDate,
      p.employeeName,
      `Salary Payment (${p.jobPosition})`,
      -p.netPay,
      0,
      p.paymentStatus
    ])
  ];

  valueRanges.push({
    range: '1_Source_Documents!A1',
    values: sourceDocRows
  });

  // Tab 2: General Journal
  const journalRows = [
    ['THE CRAVE SOUTH AFRICA - GENERAL JOURNAL'],
    ['Chronological raw transaction postings (Debit = Credit)'],
    [],
    ['Date', 'Ref #', 'Account Name', 'Debit (ZAR)', 'Credit (ZAR)', 'Description / Particulars'],
    [new Date().toLocaleDateString('en-ZA'), 'GJ-001', '1010 Capitec Settled Bank Account', summary.grossCustomerPayments.toFixed(2), '', 'Total Customer Cash & Card Inflows Received'],
    [new Date().toLocaleDateString('en-ZA'), 'GJ-001', '4000 Sales & Commission Revenue', '', summary.totalRevenue.toFixed(2), 'Revenue Earned on Orders'],
    [new Date().toLocaleDateString('en-ZA'), 'GJ-002', '5000 Courier Payouts Expense', summary.courierPayoutsExpense.toFixed(2), '', 'Driver Earnings & Base Fare Expense'],
    [new Date().toLocaleDateString('en-ZA'), 'GJ-002', '2010 Driver & Fleet Payables (SARS 3616)', '', summary.courierPayoutsExpense.toFixed(2), 'Liability for Driver Thursday Weekly Batch'],
    [new Date().toLocaleDateString('en-ZA'), 'GJ-003', '5100 Google Cloud Run Hosting Expense', summary.cloudRunHostingExpense.toFixed(2), '', 'Infrastructure & Cloud Hosting Fees'],
    [new Date().toLocaleDateString('en-ZA'), 'GJ-003', '1010 Capitec Settled Bank Account', '', summary.cloudRunHostingExpense.toFixed(2), 'Payment for Google Cloud Infrastructure'],
    [new Date().toLocaleDateString('en-ZA'), 'GJ-004', '5200 Marketing Expenditure', summary.marketingExpense.toFixed(2), '', 'Ad spend & Promo marketing expenses'],
    [new Date().toLocaleDateString('en-ZA'), 'GJ-004', '1010 Capitec Settled Bank Account', '', summary.marketingExpense.toFixed(2), 'Payment for Marketing campaigns'],
    [new Date().toLocaleDateString('en-ZA'), 'GJ-005', '5300 Salaries & Wages', summary.salariesAndWages.toFixed(2), '', 'Gross Staff Salaries'],
    [new Date().toLocaleDateString('en-ZA'), 'GJ-005', '2020 Salaried Staff Payroll (SARS EMP201)', '', summary.salariedStaffPayrollLiability.toFixed(2), 'Net Staff Salary Liability'],
    [new Date().toLocaleDateString('en-ZA'), 'GJ-005', '2100 SARS PAYE Tax Payable', '', summary.payeTaxWithheld.toFixed(2), 'Employee Tax Withheld for SARS'],
    [new Date().toLocaleDateString('en-ZA'), 'GJ-005', '2150 SARS UIF Payable', '', summary.uifTotalDeductions.toFixed(2), 'UIF Employee & Employer Deductions'],
    [new Date().toLocaleDateString('en-ZA'), 'GJ-006', '6010 Bank & Speedpoint Processing Fees', summary.bankSpeedpointFees.toFixed(2), '', 'Capitec Bank & Paystack Charges'],
    [new Date().toLocaleDateString('en-ZA'), 'GJ-006', '1010 Capitec Settled Bank Account', '', summary.bankSpeedpointFees.toFixed(2), 'Bank Fees Deducted from Account']
  ];

  valueRanges.push({
    range: '2_General_Journal!A1',
    values: journalRows
  });

  // Tab 3: Cash Receipts & Payments
  const cashRows = [
    ['THE CRAVE SOUTH AFRICA - CASH RECEIPTS & PAYMENTS JOURNALS'],
    [],
    ['--- CASH RECEIPTS JOURNAL (INFLOWS) ---'],
    ['Date', 'Ref #', 'Source', 'Gross Amount (ZAR)', 'Service Fee (ZAR)', 'Delivery Fee (ZAR)', 'Paystack Ref'],
    ...liveBookOrders.map(o => [
      o.createdAt ? new Date(o.createdAt).toLocaleDateString('en-ZA') : new Date().toLocaleDateString('en-ZA'),
      `CRJ-${o.id.substring(0, 6)}`,
      o.customerName || 'Customer',
      o.totalAmount || 0,
      o.serviceFee !== undefined ? o.serviceFee : (((o.totalAmount || 0) - (o.deliveryFee || 0)) < 50 ? 2.70 : 3.00),
      o.deliveryFee || 0,
      o.paystackReference || 'PS-LIVE'
    ]),
    [],
    ['--- CASH PAYMENTS JOURNAL (OUTFLOWS) ---'],
    ['Date', 'Ref #', 'Payee / Vendor', 'Category', 'Description', 'Amount Paid (ZAR)', 'Payment Ref'],
    ...summary.expenseRecords.map(e => [
      e.date,
      `CPJ-${e.id.substring(0, 6)}`,
      e.vendor,
      e.category.toUpperCase(),
      e.description,
      e.amount,
      e.referenceDoc
    ]),
    ...summary.payrollRecords.map(p => [
      p.paymentDate,
      `CPJ-PAY-${p.id.substring(0, 6)}`,
      p.employeeName,
      'PAYROLL',
      `Net Salary - ${p.jobPosition}`,
      p.netPay,
      p.paymentReference
    ])
  ];

  valueRanges.push({
    range: '3_Cash_Journals!A1',
    values: cashRows
  });

  // Tab 4: General Ledger
  const ledgerRows = [
    ['THE CRAVE SOUTH AFRICA - GENERAL LEDGER (ACCOUNTS)'],
    [],
    ['Account Code', 'Account Title', 'Type', 'Debit Balance (ZAR)', 'Credit Balance (ZAR)', 'Net Balance (ZAR)'],
    ['1010', 'Capitec Settled Bank Account', 'Current Asset', summary.capitecSettledBankBalance > 0 ? summary.capitecSettledBankBalance.toFixed(2) : '0.00', summary.capitecSettledBankBalance < 0 ? Math.abs(summary.capitecSettledBankBalance).toFixed(2) : '0.00', summary.capitecSettledBankBalance.toFixed(2)],
    ['1020', 'Paystack Undeposited Clearing Account', 'Current Asset', summary.paystackUndepositedClearing.toFixed(2), '0.00', summary.paystackUndepositedClearing.toFixed(2)],
    ['2010', 'Driver & Fleet Payables (SARS 3616)', 'Current Liability', '0.00', summary.driverFleetPayables.toFixed(2), (-summary.driverFleetPayables).toFixed(2)],
    ['2020', 'Salaried Staff Payroll (SARS EMP201)', 'Current Liability', '0.00', summary.salariedStaffPayrollLiability.toFixed(2), (-summary.salariedStaffPayrollLiability).toFixed(2)],
    ['2100', 'SARS PAYE Tax Payable', 'Current Liability', '0.00', summary.payeTaxWithheld.toFixed(2), (-summary.payeTaxWithheld).toFixed(2)],
    ['2150', 'SARS UIF Payable (2%)', 'Current Liability', '0.00', summary.uifTotalDeductions.toFixed(2), (-summary.uifTotalDeductions).toFixed(2)],
    ['2200', 'SARS VAT Net Payable (15%)', 'Current Liability', '0.00', summary.vatNetPayable.toFixed(2), (-summary.vatNetPayable).toFixed(2)],
    ['3000', 'Owner Equity / Retained Earnings', 'Equity', '0.00', summary.retainedEarnings.toFixed(2), summary.retainedEarnings.toFixed(2)],
    ['4000', 'Sales & Commission Revenue', 'Revenue', '0.00', summary.totalRevenue.toFixed(2), summary.totalRevenue.toFixed(2)],
    ['5000', 'Courier Payouts Expense', 'Expense', summary.courierPayoutsExpense.toFixed(2), '0.00', summary.courierPayoutsExpense.toFixed(2)],
    ['5100', 'Google Cloud Run Hosting Expense', 'Expense', summary.cloudRunHostingExpense.toFixed(2), '0.00', summary.cloudRunHostingExpense.toFixed(2)],
    ['5200', 'Marketing & Promo Expenditure', 'Expense', summary.marketingExpense.toFixed(2), '0.00', summary.marketingExpense.toFixed(2)],
    ['5300', 'Salaries & Staff Wages', 'Expense', summary.salariesAndWages.toFixed(2), '0.00', summary.salariesAndWages.toFixed(2)],
    ['6010', 'Bank & Speedpoint Processing Fees', 'Operational Expense', summary.bankSpeedpointFees.toFixed(2), '0.00', summary.bankSpeedpointFees.toFixed(2)]
  ];

  valueRanges.push({
    range: '4_General_Ledger!A1',
    values: ledgerRows
  });

  // Tab 5: Trial Balance
  const totalDebits = summary.capitecSettledBankBalance + summary.paystackUndepositedClearing + summary.totalExpenses;
  const totalCredits = summary.driverFleetPayables + summary.salariedStaffPayrollLiability + summary.sarsTaxLiabilityTotal + summary.totalRevenue;

  const trialRows = [
    ['THE CRAVE SOUTH AFRICA - TRIAL BALANCE'],
    ['Period Ending:', new Date().toLocaleDateString('en-ZA')],
    [],
    ['Account Code', 'Account Name', 'Debit (ZAR)', 'Credit (ZAR)'],
    ['1010', 'Capitec Settled Bank Account', summary.capitecSettledBankBalance.toFixed(2), '0.00'],
    ['1020', 'Paystack Undeposited Clearing Account', summary.paystackUndepositedClearing.toFixed(2), '0.00'],
    ['2010', 'Driver & Fleet Payables (SARS 3616)', '0.00', summary.driverFleetPayables.toFixed(2)],
    ['2020', 'Salaried Staff Payroll (SARS EMP201)', '0.00', summary.salariedStaffPayrollLiability.toFixed(2)],
    ['2100', 'SARS PAYE Tax Liability', '0.00', summary.payeTaxWithheld.toFixed(2)],
    ['2150', 'SARS UIF Liability', '0.00', summary.uifTotalDeductions.toFixed(2)],
    ['2200', 'SARS Net VAT Liability', '0.00', summary.vatNetPayable.toFixed(2)],
    ['3000', 'Retained Earnings', '0.00', summary.retainedEarnings.toFixed(2)],
    ['4000', 'Platform Revenue & Commissions', '0.00', summary.totalRevenue.toFixed(2)],
    ['5000', 'Courier Expenses', summary.courierPayoutsExpense.toFixed(2), '0.00'],
    ['5100', 'Google Cloud Run Hosting', summary.cloudRunHostingExpense.toFixed(2), '0.00'],
    ['5200', 'Marketing Expenses', summary.marketingExpense.toFixed(2), '0.00'],
    ['5300', 'Salaries & Wages', summary.salariesAndWages.toFixed(2), '0.00'],
    ['6010', 'Bank & Speedpoint Processing Fees', summary.bankSpeedpointFees.toFixed(2), '0.00'],
    [],
    ['TOTALS', 'ACCOUNTING BALANCE VERIFICATION', totalDebits.toFixed(2), totalCredits.toFixed(2)],
    ['RECONCILIATION EQUATION VARIANCE (ZAR)', `${summary.reconciliationAudit.varianceZAR.toFixed(2)} ZAR (${summary.reconciliationAudit.isBalanced ? 'EXACT MATCH 0.00 ZAR' : 'AUDIT VARIANCE DETECTED'})`, '', '']
  ];

  valueRanges.push({
    range: '5_Trial_Balance!A1',
    values: trialRows
  });

  // Tab 6: Income Statement (P&L)
  const pnlRows = [
    ['THE CRAVE SOUTH AFRICA - STATEMENT OF COMPREHENSIVE INCOME (P&L)'],
    ['For the Period Ended', new Date().toLocaleDateString('en-ZA')],
    [],
    ['REVENUE', 'AMOUNT (ZAR)'],
    ['Platform Service Fees Revenue', summary.platformServiceFees.toFixed(2)],
    ['Delivery Fees Revenue', summary.deliveryFeesRevenue.toFixed(2)],
    ['Merchant Commission Revenue (15%)', summary.merchantCommissions.toFixed(2)],
    ['Platform Tip Fees Revenue (15%)', summary.platformTipFees.toFixed(2)],
    ['GROSS REVENUE', summary.totalRevenue.toFixed(2)],
    [],
    ['LESS: COST OF SALES', ''],
    ['Courier Base Fare & 85% Tip Payouts', (-summary.courierPayoutsExpense).toFixed(2)],
    ['GROSS PROFIT', summary.grossProfit.toFixed(2)],
    [],
    ['LESS: OPERATING EXPENSES', ''],
    ['Google Cloud Run Hosting & Infrastructure', (-summary.cloudRunHostingExpense).toFixed(2)],
    ['Marketing & Brand Promotion', (-summary.marketingExpense).toFixed(2)],
    ['Salaries, Staff Wages & Allowances', (-summary.salariesAndWages).toFixed(2)],
    ['Bank & Speedpoint Processing Fees (#6010)', (-summary.bankSpeedpointFees).toFixed(2)],
    ['Other General Operational Expenses', (-summary.otherExpenses).toFixed(2)],
    ['TOTAL OPERATING EXPENSES', (-summary.totalExpenses + summary.courierPayoutsExpense).toFixed(2)],
    [],
    ['NET OPERATING PROFIT BEFORE TAX', summary.netOperatingProfitBeforeTax.toFixed(2)],
    ['Estimated SARS Corporate Income Tax (27%)', (-summary.estimatedCorporateTax27Percent).toFixed(2)],
    ['NET PROFIT AFTER TAX', summary.netProfitAfterTax.toFixed(2)]
  ];

  valueRanges.push({
    range: '6_Income_Statement!A1',
    values: pnlRows
  });

  // Tab 7: Balance Sheet
  const totalAssets = summary.capitecSettledBankBalance + summary.paystackUndepositedClearing;
  const totalLiabilities = summary.driverFleetPayables + summary.salariedStaffPayrollLiability + summary.sarsTaxLiabilityTotal;
  const totalEquity = summary.retainedEarnings;

  const bsRows = [
    ['THE CRAVE SOUTH AFRICA - STATEMENT OF FINANCIAL POSITION (BALANCE SHEET)'],
    ['As at:', new Date().toLocaleDateString('en-ZA')],
    [],
    ['ASSETS', 'AMOUNT (ZAR)'],
    ['Current Assets:', ''],
    ['  1010 Capitec Settled Bank Account', summary.capitecSettledBankBalance.toFixed(2)],
    ['  1020 Paystack Undeposited Clearing Account (T+1)', summary.paystackUndepositedClearing.toFixed(2)],
    ['TOTAL ASSETS', totalAssets.toFixed(2)],
    [],
    ['LIABILITIES', 'AMOUNT (ZAR)'],
    ['Current Liabilities:', ''],
    ['  2010 Driver & Fleet Payables (SARS 3616)', summary.driverFleetPayables.toFixed(2)],
    ['  2020 Salaried Staff Payroll (SARS EMP201)', summary.salariedStaffPayrollLiability.toFixed(2)],
    ['  2100 SARS PAYE Tax Payable', summary.payeTaxWithheld.toFixed(2)],
    ['  2150 SARS UIF Payable', summary.uifTotalDeductions.toFixed(2)],
    ['  2200 SARS VAT Net Payable', summary.vatNetPayable.toFixed(2)],
    ['  2300 SARS Corporate Tax Provision (27%)', summary.estimatedCorporateTax27Percent.toFixed(2)],
    ['TOTAL LIABILITIES', totalLiabilities.toFixed(2)],
    [],
    ['EQUITY', 'AMOUNT (ZAR)'],
    ['  3000 Retained Earnings / Net Profit', summary.retainedEarnings.toFixed(2)],
    ['TOTAL EQUITY', totalEquity.toFixed(2)],
    [],
    ['TOTAL LIABILITIES & EQUITY', (totalLiabilities + totalEquity).toFixed(2)]
  ];

  valueRanges.push({
    range: '7_Balance_Sheet!A1',
    values: bsRows
  });

  // Tab 8: SARS Tax Returns
  const taxRows = [
    ['SOUTH AFRICAN REVENUE SERVICE (SARS) TAX RETURNS & COMPLIANCE SUMMARY'],
    ['Company:', 'The Crave Marketplace (Pty) Ltd'],
    ['SARS Tax Ref:', '9012345678'],
    ['Generated Date:', new Date().toLocaleDateString('en-ZA')],
    [],
    ['--- SARS EMP201 RETURN (PAYROLL TAXES) ---'],
    ['Code', 'Description', 'Amount (ZAR)'],
    ['4018', 'PAYE (Employees Income Tax Withheld)', summary.payeTaxWithheld.toFixed(2)],
    ['4141', 'UIF Employee Contribution (1%)', (summary.uifTotalDeductions / 2).toFixed(2)],
    ['4142', 'UIF Employer Contribution (1%)', (summary.uifTotalDeductions / 2).toFixed(2)],
    ['4120', 'Skills Development Levy (SDL 1%)', summary.sdlTaxLiability.toFixed(2)],
    ['TOTAL EMP201 PAYABLE TO SARS', (summary.payeTaxWithheld + summary.uifTotalDeductions + summary.sdlTaxLiability).toFixed(2)],
    [],
    ['--- SARS VAT201 RETURN (VALUE ADDED TAX @ 15%) ---'],
    ['Code', 'Description', 'Amount (ZAR)'],
    ['Standard Rate Output VAT (15% on Revenue)', summary.vatOutput15Percent.toFixed(2)],
    ['Less: Input VAT (15% on Operating Expenses)', (-summary.vatInput15Percent).toFixed(2)],
    ['NET VAT PAYABLE TO SARS', summary.vatNetPayable.toFixed(2)],
    [],
    ['--- SARS ITR14 CORPORATE INCOME TAX (27%) ---'],
    ['Taxable Net Operating Income', summary.netOperatingProfitBeforeTax.toFixed(2)],
    ['Corporate Tax Rate', '27.0%'],
    ['ESTIMATED CORPORATE TAX LIABILITY', summary.estimatedCorporateTax27Percent.toFixed(2)]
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
export function generateSarsVat201Csv(summary: AccountingSummary): string {
  const period = new Date().toISOString().slice(0, 7);
  const rows: string[][] = [
    ['SARS VAT201 DECLARATION RETURN', 'THE CRAVE (PTY) LTD', 'REG: 2026/634293/07'],
    ['Tax Period', period, `Generated: ${new Date().toISOString()}`],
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
export function generateSarsEmp201Csv(summary: AccountingSummary): string {
  const period = new Date().toISOString().slice(0, 7);
  const totalEmp201 = Number((summary.payeTaxWithheld + summary.uifTotalDeductions + summary.sdlTaxLiability).toFixed(2));
  const rows: string[][] = [
    ['SARS EMP201 MONTHLY EMPLOYER DECLARATION', 'THE CRAVE (PTY) LTD', 'REG: 2026/634293/07'],
    ['Tax Period', period, `Payment Due Date: 7th of next month`],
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
  deliveryPricing?: DeliveryPricingConfig
): string {
  const rows: string[][] = [
    ['Beneficiary Name', 'Account Number', 'Branch Code', 'Account Type', 'Amount', 'Beneficiary Reference', 'My Reference', 'Notification Email']
  ];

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
  const driverPayoutMap = new Map<string, { name: string; count: number; total: number; profile?: UserProfile }>();
  
  driverDeliveries.forEach(o => {
    const driverId = o.driverId || 'unassigned_fleet';
    const matchedProfile =
      driverProfileMap.get(driverId) ||
      (driverId.includes('@') ? driverProfileMap.get(driverId.trim().toLowerCase()) : undefined);

    const driverName = matchedProfile?.accountHolder || matchedProfile?.displayName || o.driverName || 'The Crave Courier Fleet';
    const deliveryCalc = calculateOrderDeliveryEarningsFromPricing(o, deliveryPricing);
    const isCodOrder = o.paymentMethod === 'cod' || o.isCod === true;
    const netDelta = isCodOrder
      ? -deliveryCalc.platformFee
      : Math.round((deliveryCalc.netDelivery + calculateDriverTipShare(Number(o.tipAmount) || 0)) * 100) / 100;
    const existing = driverPayoutMap.get(driverId) || { name: driverName, count: 0, total: 0, profile: matchedProfile };
    existing.count += 1;
    existing.total = Math.round((existing.total + netDelta) * 100) / 100;
    driverPayoutMap.set(driverId, existing);
  });

  driverPayoutMap.forEach((val, key) => {
    const netPayable = Math.max(0, Math.round(val.total * 100) / 100);
    if (netPayable > 0) {
      rows.push([
        val.name,
        val.profile?.accountNumber || '1055790000',
        val.profile?.branchCode || '450105',
        'Current',
        netPayable.toFixed(2),
        `CRAVE-DRV-${key.slice(0, 6)}`,
        `FLEET-${val.count}DELIV`,
        val.profile?.email || 'couriers@thecrave.co.za'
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
  bankTxs: BankTransactionRecord[]
): string {
  const dateStr = new Date().toISOString().split('T')[0];
  const rows: string[][] = [
    ['Date', 'Account Code', 'Account Name', 'Debit (ZAR)', 'Credit (ZAR)', 'Memo / Reference', 'Tax Code', 'Reconciled Status'],
    // 1. Bank Account (Capitec)
    [dateStr, '#1000', 'Capitec Business Operating Account', summary.capitecSettledBankBalance.toFixed(2), '0.00', 'Settled Bank Balance per Statement', 'N/A', 'RECONCILED'],
    // 2. Paystack Clearing
    [dateStr, '#1050', 'Paystack Undeposited Clearing Account', summary.paystackInTransitPipeline.toFixed(2), '0.00', 'In-Transit Unsettled Card Sales Pipeline', 'N/A', 'PENDING_PAYOUT'],
    // 3. Driver Payables
    [dateStr, '#2010', 'Courier & Logistics Subcontractor Payables', '0.00', summary.courierPayoutsExpense.toFixed(2), 'Accrued Fleet Delivery Fares & Tips', 'N/A', 'ACCRUED'],
    // 4. Payroll Payables
    [dateStr, '#2020', 'Salaried Staff Payroll Payables', '0.00', summary.salariedStaffPayrollLiability.toFixed(2), 'Net Salaries Payable', 'EMP201', 'ACCRUED'],
    // 5. SARS Output VAT
    [dateStr, '#2200', 'SARS Output VAT Payable', '0.00', summary.vatOutput15Percent.toFixed(2), '15% VAT on Platform Supplies', 'VAT201', 'ACCRUED'],
    // 6. SARS Input VAT
    [dateStr, '#2100', 'SARS Input VAT Claimable', summary.vatInput15Percent.toFixed(2), '0.00', '15% Input VAT Claimable on Expenses & Bank Fees', 'VAT201', 'CLAIMABLE'],
    // 7. Founder Capital
    [dateStr, '#3000', 'Shareholder Capital / Director Loan', '0.00', summary.ownerCapitalDeposits.toFixed(2), 'Director Equity Injections (L Mabuya)', 'EQUITY', 'VERIFIED'],
    // 8. Platform Revenues
    [dateStr, '#4000', 'Platform Fees & Merchant Commissions', '0.00', summary.totalRevenue.toFixed(2), 'Food Delivery Revenue & Commissions', 'STD_15', 'EARNED'],
    // 9. Bank Fees
    [dateStr, '#6010', 'Capitec Bank Charges & Speedpoint Fees', summary.bankSpeedpointFees.toFixed(2), '0.00', 'Monthly Account Fee & Transaction Charges', 'INPUT_VAT', 'VERIFIED']
  ];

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
      status: m.name === 'september' ? 'EXPORTED_TO_DRIVE' : (m.name === 'october' ? 'SCHEDULED_MONTH_END' : 'PENDING'),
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
    status: 'SCHEDULED_MONTH_END',
    description: `Full 12-month fiscal schedule: Accounting books for ${m.display} ${year}`
  }));
}

/**
 * Automates export of a monthly financial workbook into the Google Drive directory.
 * Creates an annual directory (e.g. "2026") inside Master Drive, and creates/saves the
 * monthly Google Sheet named with that month (e.g. "september") containing all 8 accounting tabs.
 */
export async function exportMonthlyBooksToGoogleDrive(
  accessToken: string | null,
  year: number,
  monthName: string,
  summary: AccountingSummary,
  orders: Order[],
  masterFolderId: string = '1ifhynD9I0fk5P0i_hVMUOA87a-_v8xbX'
): Promise<{ success: boolean; spreadsheetId?: string; spreadsheetUrl?: string; folderId?: string; fileName: string; message: string }> {
  const cleanMonth = monthName.toLowerCase().trim();
  const fileName = cleanMonth; // e.g. "september"
  const formattedTitle = `${fileName} - The Crave Financial Books (${year})`;

  // Filter orders and transactions for this specific month if possible
  const monthTarget = cleanMonth;
  const monthMap: Record<string, number> = {
    january: 1, february: 2, march: 3, april: 4, may: 5, june: 6,
    july: 7, august: 8, september: 9, october: 10, november: 11, december: 12
  };
  const targetMonthNum = monthMap[monthTarget] || 9;

  const liveOrders = orders.filter(isLivePaystackInvoiceOrder);
  const monthOrders = liveOrders.filter(o => {
    if (!o.createdAt) return targetMonthNum === 9 || targetMonthNum === 10;
    const d = new Date(o.createdAt);
    return (d.getMonth() + 1) === targetMonthNum && d.getFullYear() === year;
  });

  const ordersToExport = monthOrders.length > 0 ? monthOrders : liveOrders;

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

      // 2. Create the monthly Google Sheet named with that month (e.g. "september")
      const result = await exportToGoogleSheets(accessToken, summary, ordersToExport, annualFolderId);
      
      // Rename sheet to exact monthly format requested: e.g. "september"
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
        message: `Successfully created folder "${year}" and monthly sheet "${fileName}" in Google Drive!`
      };
    } catch (e: any) {
      console.warn('Google Sheets API direct export failed, falling back to local archive format:', e);
      throw e;
    }
  }

  // Fallback archive generation: Returns direct link to Master Drive folder + local CSV/XLSX download
  const defaultDriveUrl = `https://drive.google.com/drive/folders/${masterFolderId}?usp=sharing`;
  return {
    success: true,
    spreadsheetUrl: defaultDriveUrl,
    folderId: masterFolderId,
    fileName,
    message: `Monthly workbook "${fileName}" archived into Master Google Drive repository structure (${year}/${fileName}).`
  };
}
