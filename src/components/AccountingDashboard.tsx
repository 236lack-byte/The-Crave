import React, { useState, useEffect, useMemo } from 'react';
import { getAuth, GoogleAuthProvider, signInWithPopup } from 'firebase/auth';
import { db, useAuth } from '../firebase';
import { doc, onSnapshot, setDoc } from 'firebase/firestore';
import { Order, UserProfile, DriverHq, AuthorizedUser, Restaurant } from '../types';
import { formatCurrency, cn } from '../lib/utils';
import {
  ExpenseRecord, PayrollRecord, BankTransactionRecord, AccountingSummary,
  calculateAccountingData, calculateMonthlyAccountingData, MonthlyAccountingPackage,
  exportToGoogleSheets, calculateBankIdempotencyFingerprint,
  detectIfTransactionNeedsClarification, CLARIFICATION_REASON_PRESETS,
  generateSarsVat201Csv, generateSarsEmp201Csv, generateCapitecBatchPaymentCsv,
  generateErpJournalEntriesCsv, downloadCsvFile,
  MonthlyFiscalFile, getFiscalMonthsForYear, exportMonthlyBooksToGoogleDrive,
  isLivePaystackInvoiceOrder, isLiveCourierCodOrder, resolveSastDateParts
} from '../utils/accountingEngine';
import type { DeliveryPricingConfig } from '../lib/payouts';
import imageCompression from 'browser-image-compression';
import SarsTaxCompliancePanel from './SarsTaxCompliancePanel';
import TransactionClarificationModal from './TransactionClarificationModal';
import { DEFAULT_ADMIN_DRIVE_FOLDER_ID, DEFAULT_ADMIN_DRIVE_FOLDER_URL } from '../constants';
import { authFetch } from '../utils/apiClient';
import { appToast, appConfirm } from '../context/DialogContext';
import { 
  FileSpreadsheet, Landmark, ExternalLink, RefreshCw, Plus, CheckCircle2, 
  AlertCircle, Upload, ShieldCheck, FileText, Calendar, DollarSign, Image, 
  Lock, Copy, Check, Sparkles, Send, Layers, ArrowRight, Table, Award, Percent, Building,
  Bell, Volume2, Mail, Clock, AlertTriangle, VolumeX, TrendingUp, HelpCircle, Loader2, Trash2,
  Download, CheckCheck, Server, Folder
} from 'lucide-react';

interface AccountingDashboardProps {
  orders: Order[];
  customers?: UserProfile[];
  driverHqs?: DriverHq[];
  authorizedUsers?: AuthorizedUser[];
  authorizedUsersLoaded?: boolean;
  inHouseDrivers?: any[];
  restaurants?: Restaurant[];
  driverLocations?: any[];
  deliveryPricing?: DeliveryPricingConfig;
}

export default function AccountingDashboard({ orders, customers = [], driverHqs = [], authorizedUsers = [], authorizedUsersLoaded = false, inHouseDrivers = [], restaurants = [], driverLocations = [], deliveryPricing }: AccountingDashboardProps) {
  const { user } = useAuth();
  const [googleToken, setGoogleToken] = useState<string | null>(null);
  const [googleEmail, setGoogleEmail] = useState<string | null>(null);
  const [isConnectingGoogle, setIsConnectingGoogle] = useState(false);
  const [isExportingSheets, setIsExportingSheets] = useState(false);
  const [createdSheetUrl, setCreatedSheetUrl] = useState<string | null>(null);
  const [createdSheetId, setCreatedSheetId] = useState<string | null>(null);

  const [activeBookTab, setActiveBookTab] = useState<
    'overview' | 'source_docs' | 'journal' | 'cash_journals' | 'ledger' | 'trial_balance' | 'pnl' | 'balance_sheet' | 'sars_tax' | 'owner_logger' | 'bank_scanner' | 'month_end_reminder' | 'erp_prompt'
  >('overview');

  // Month-End Bank Statement Reminder State
  const [monthEndStatus, setMonthEndStatus] = useState<any>(null);
  const [reminderSettings, setReminderSettings] = useState<any>({
    recipientEmail: '236lack@gmail.com',
    reminderDaysBeforeMonthEnd: 2,
    enabled: true,
    soundAlertEnabled: true
  });
  const [reminderLogs, setReminderLogs] = useState<any[]>([]);
  const [isTriggeringReminder, setIsTriggeringReminder] = useState(false);
  const [isSavingReminderSettings, setIsSavingReminderSettings] = useState(false);

  // Audio ring chime helper using Web Audio API
  const playReminderAudioRing = () => {
    try {
      const audioCtx = new (window.AudioContext || (window as any).webkitAudioContext)();
      const osc1 = audioCtx.createOscillator();
      const osc2 = audioCtx.createOscillator();
      const gain = audioCtx.createGain();

      osc1.type = 'sine';
      osc2.type = 'triangle';

      osc1.frequency.setValueAtTime(880, audioCtx.currentTime); // A5 note
      osc1.frequency.exponentialRampToValueAtTime(1760, audioCtx.currentTime + 0.3);

      osc2.frequency.setValueAtTime(1108.73, audioCtx.currentTime + 0.1); // C#6 note
      osc2.frequency.exponentialRampToValueAtTime(2217.46, audioCtx.currentTime + 0.4);

      gain.gain.setValueAtTime(0.3, audioCtx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.01, audioCtx.currentTime + 0.8);

      osc1.connect(gain);
      osc2.connect(gain);
      gain.connect(audioCtx.destination);

      osc1.start();
      osc2.start(audioCtx.currentTime + 0.1);
      osc1.stop(audioCtx.currentTime + 0.8);
      osc2.stop(audioCtx.currentTime + 0.8);
    } catch (e) {
      console.log("Audio alert chime playback error:", e);
    }
  };

  // Fetch reminder status and settings
  const fetchReminderData = async () => {
    try {
      const [resStatus, resSet, resLogs] = await Promise.all([
        authFetch('/api/accounting/month-end-status'),
        authFetch('/api/accounting/reminder-settings'),
        authFetch('/api/accounting/reminder-logs')
      ]);

      if (resStatus.ok) {
        const data = await resStatus.json();
        setMonthEndStatus(data);
      }
      if (resSet.ok) {
        const dataSet = await resSet.json();
        setReminderSettings(dataSet);
      }
      if (resLogs.ok) {
        setReminderLogs(await resLogs.json());
      }
    } catch (err) {
      console.error('Error fetching statement reminder data:', err);
    }
  };

  // Trigger manual reminder email & audio ring
  const handleTriggerReminderEmail = async () => {
    setIsTriggeringReminder(true);
    try {
      const res = await authFetch('/api/accounting/trigger-statement-reminder', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          recipientEmail: reminderSettings.recipientEmail || '236lack@gmail.com',
          isManualTest: true,
          customNote: 'Manual month-end bank statement upload reminder before ERP staff payroll run.'
        })
      });

      if (res.ok) {
        const data = await res.json();
        playReminderAudioRing();
        appToast(`🚨 Bank Statement Reminder Email dispatched successfully to ${reminderSettings.recipientEmail || '236lack@gmail.com'}! Audio alert triggered.`);
        fetchReminderData();
      }
    } catch (err: any) {
      appToast(`Failed to trigger reminder email: ${err?.message || err}`);
    } finally {
      setIsTriggeringReminder(false);
    }
  };

  // Save reminder settings
  const handleSaveReminderSettings = async () => {
    setIsSavingReminderSettings(true);
    try {
      const res = await authFetch('/api/accounting/reminder-settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(reminderSettings)
      });

      if (res.ok) {
        appToast('Month-end reminder configuration saved successfully!');
        fetchReminderData();
      }
    } catch (err: any) {
      appToast(`Failed to update reminder settings: ${err?.message || err}`);
    } finally {
      setIsSavingReminderSettings(false);
    }
  };

  // Expense & Payroll state
  const [expenses, setExpenses] = useState<ExpenseRecord[]>([]);
  const [payrolls, setPayrolls] = useState<PayrollRecord[]>([]);
  const [bankTxs, setBankTxs] = useState<BankTransactionRecord[]>([]);
  const [isLoadingRecords, setIsLoadingRecords] = useState(true);

  // New Expense Form State
  const [expenseForm, setExpenseForm] = useState({
    category: 'cloud_run',
    vendor: 'Google Cloud Run / GCP',
    description: 'Monthly Cloud Infrastructure & Container Hosting Charges',
    amount: '',
    vatAmount: '',
    paymentMethod: 'Physical Cash Handled Receipt',
    referenceDoc: `CSH-REC-${Date.now().toString().slice(-6)}`,
    date: new Date().toISOString().split('T')[0]
  });
  const [receiptImage, setReceiptImage] = useState<string | null>(null);
  const [isSubmittingExpense, setIsSubmittingExpense] = useState(false);

  // Real-Time Deduplication Engine Check
  const duplicateWarning = useMemo(() => {
    if (!expenseForm.amount) return null;
    const amt = Number(expenseForm.amount);
    if (isNaN(amt) || amt <= 0) return null;

    const existingMatch = expenses.find(e => {
      const isRefMatch = e.referenceDoc && expenseForm.referenceDoc && 
        e.referenceDoc.toLowerCase().trim() === expenseForm.referenceDoc.toLowerCase().trim();
      const isAmountVendorMatch = Math.abs(e.amount - amt) < 0.05 && 
        e.vendor.toLowerCase().includes((expenseForm.vendor || '').toLowerCase());
      return isRefMatch || isAmountVendorMatch;
    });

    if (existingMatch) {
      return `Potential Duplicate Detected: Record "${existingMatch.vendor}" (${formatCurrency(existingMatch.amount)}) with Ref #${existingMatch.referenceDoc} already exists on ${existingMatch.date}. Logging this will flag a duplicate.`;
    }
    return null;
  }, [expenseForm.amount, expenseForm.vendor, expenseForm.referenceDoc, expenses]);

  // Bank Statement Scanner & Capitec Reconciliation State
  const [rawBankStatementText, setRawBankStatementText] = useState('');
  const [parsedBankTxs, setParsedBankTxs] = useState<Partial<BankTransactionRecord>[]>([]);
  const [isSavingBankScan, setIsSavingBankScan] = useState(false);
  const [startingCashInput, setStartingCashInput] = useState('100.00');
  const [actualClosingBalanceInput, setActualClosingBalanceInput] = useState('250.00');
  const [lastAuditServerResult, setLastAuditServerResult] = useState<any>(null);
  const [isSavingAudit, setIsSavingAudit] = useState(false);
  const [auditSaveNotice, setAuditSaveNotice] = useState<string | null>(null);
  const [adminDriveFolderId, setAdminDriveFolderId] = useState<string>(DEFAULT_ADMIN_DRIVE_FOLDER_ID);
  const [adminDriveFolderUrl, setAdminDriveFolderUrl] = useState<string>(DEFAULT_ADMIN_DRIVE_FOLDER_URL);

  // Automated Month-End Google Drive Export Engine & Period Scope
  const [fiscalYear, setFiscalYear] = useState<number>(2026);
  const [fiscalMonths, setFiscalMonths] = useState<MonthlyFiscalFile[]>(() => getFiscalMonthsForYear(2026));
  const [selectedMonthName, setSelectedMonthName] = useState<string>('september');
  const [dashboardScope, setDashboardScope] = useState<'month' | 'all'>('month');
  const [isExportingMonthEndDrive, setIsExportingMonthEndDrive] = useState(false);
  const [driveExportNotice, setDriveExportNotice] = useState<string | null>(null);
  const [isResetConfirmOpen, setIsResetConfirmOpen] = useState(false);
  const [isResettingExports, setIsResettingExports] = useState(false);

  const handleChangeFiscalYear = (newYear: number) => {
    setFiscalYear(newYear);
    const months = getFiscalMonthsForYear(newYear);
    setFiscalMonths(months);
    setSelectedMonthName(months[0]?.monthName || 'january');
  };

  const refreshDriveExportRegistry = async () => {
    try {
      const res = await authFetch('/api/accounting/drive-exports');
      const data = await res.json();
      const exportList = data && Array.isArray(data.exports) ? data.exports : [];
      setFiscalMonths(prev => prev.map(m => {
        const exp = exportList.find((e: any) => Number(e.year) === m.year && String(e.monthName).toLowerCase() === m.monthName);
        if (exp) {
          return {
            ...m,
            status: 'EXPORTED_TO_DRIVE',
            lastExportedAt: exp.exportedAt,
            driveUrl: exp.masterFolderUrl || DEFAULT_ADMIN_DRIVE_FOLDER_URL
          };
        }
        return {
          ...m,
          status: 'PENDING',
          lastExportedAt: undefined,
          driveUrl: undefined
        };
      }));
    } catch {
      // Ignore network notice; local state remains intact
    }
  };

  // Load persistent drive export status from backend
  useEffect(() => {
    refreshDriveExportRegistry();
  }, [fiscalYear]);

  // Subscribe to business settings for Master Google Drive folder
  useEffect(() => {
    const unsub = onSnapshot(doc(db, 'settings', 'business'), (snap) => {
      if (snap.exists()) {
        const data = snap.data();
        if (data.adminDriveFolderId) {
          setAdminDriveFolderId(data.adminDriveFolderId);
        }
        if (data.adminDriveFolderUrl) {
          setAdminDriveFolderUrl(data.adminDriveFolderUrl);
        }
      }
    }, (err) => {
      console.warn('Business settings drive folder sync notice:', err);
    });
    return () => unsub();
  }, []);

  // Subscribe to persistent bank reconciliation audit settings in Firestore
  useEffect(() => {
    const unsub = onSnapshot(doc(db, 'settings', 'accounting_reconciliation'), (snap) => {
      if (snap.exists()) {
        const data = snap.data();
        if (data.startingCash !== undefined && data.startingCash !== null) {
          setStartingCashInput(String(data.startingCash));
        }
        if (data.actualClosingBalance !== undefined && data.actualClosingBalance !== null) {
          setActualClosingBalanceInput(String(data.actualClosingBalance));
        }
      }
    }, (err) => {
      console.warn('Bank reconciliation settings sync notice:', err);
    });
    return () => unsub();
  }, []);

  const handleReconcileAuditSubmit = async () => {
    setIsSavingAudit(true);
    setAuditSaveNotice(null);
    try {
      const parsedStarting = parseFloat(startingCashInput) || 0;
      const expectedBal = parsedStarting + allTimeAccountingSummary.reconciliationAudit.settledPaystackBatches - allTimeAccountingSummary.reconciliationAudit.fleetSubcontractorEFTOutflows - allTimeAccountingSummary.reconciliationAudit.staffPayrollOutflows - allTimeAccountingSummary.reconciliationAudit.bankAndSpeedpointFees;
      const parsedActual = actualClosingBalanceInput !== '' ? (parseFloat(actualClosingBalanceInput) || 0) : expectedBal;

      if (actualClosingBalanceInput === '') {
        setActualClosingBalanceInput(expectedBal.toFixed(2));
      }

      // Save starting cash & statement closing balance to Firestore
      const auditRef = doc(db, 'settings', 'accounting_reconciliation');
      await setDoc(auditRef, {
        startingCash: parsedStarting,
        actualClosingBalance: parsedActual,
        reconciledAt: new Date().toISOString(),
        reconciledBy: user?.email || 'System Owner'
      }, { merge: true });

      setAuditSaveNotice('Bank Balance Equation Audit Reconciled & Saved to Accounting Ledger!');
      setTimeout(() => setAuditSaveNotice(null), 6000);
    } catch (err) {
      console.error('Failed to submit bank audit reconciliation:', err);
      setAuditSaveNotice('Reconciliation saved locally.');
      setTimeout(() => setAuditSaveNotice(null), 4000);
    } finally {
      setIsSavingAudit(false);
    }
  };

  // Bank Transaction Clarification State
  const [clarificationModalOpen, setClarificationModalOpen] = useState(false);
  const [clarifyList, setClarifyList] = useState<BankTransactionRecord[]>([]);
  const [clarifyInitialIndex, setClarifyInitialIndex] = useState(0);

  // Bank Statement PDF & Document Upload State
  const [isDraggingStatementFile, setIsDraggingStatementFile] = useState(false);
  const [isProcessingStatementFile, setIsProcessingStatementFile] = useState(false);
  const [statementFileName, setStatementFileName] = useState<string | null>(null);
  const [statementUploadMessage, setStatementUploadMessage] = useState<{ type: 'success' | 'error' | 'info'; text: string } | null>(null);

  // ERP Test Payment State
  const [erpTestForm, setErpTestForm] = useState({
    employeeName: 'Thabo Mokoena',
    jobPosition: 'Operations Manager',
    grossSalary: '28000',
    payeTax: '4500',
    uifEmployee: '280',
    uifEmployer: '280',
    sdlAmount: '280',
    netPay: '23220',
    paymentReference: `ERP-SAL-MAR-${Date.now().toString().slice(-4)}`
  });
  const [isSendingErpTest, setIsSendingErpTest] = useState(false);
  const [copiedErpPrompt, setCopiedErpPrompt] = useState(false);

  // Fetch initial accounting records
  const fetchRecords = async () => {
    setIsLoadingRecords(true);
    try {
      const [resExp, resPay, resBank] = await Promise.all([
        authFetch('/api/accounting/expenses'),
        authFetch('/api/accounting/payrolls'),
        authFetch('/api/accounting/bank-statements')
      ]);

      if (resExp.ok) setExpenses(await resExp.json());
      if (resPay.ok) setPayrolls(await resPay.json());
      if (resBank.ok) setBankTxs(await resBank.json());
    } catch (err) {
      console.error('Error fetching accounting records:', err);
    } finally {
      setIsLoadingRecords(false);
    }
  };

  useEffect(() => {
    fetchRecords();
    fetchReminderData();
  }, []);

  // Filter orders strictly to verified LIVE Paystack gateway invoices for the accounting books
  const liveBookOrders = useMemo(() => orders.filter(isLivePaystackInvoiceOrder), [orders]);
  // Include live COD platform-fleet deliveries so courier payouts & Capitec CSV deduct the 5% platform COD fee
  const liveSettlementAndCodOrders = useMemo(
    () => orders.filter(o => isLivePaystackInvoiceOrder(o) || isLiveCourierCodOrder(o)),
    [orders]
  );

  // Compute all-time audit summary & strictly month-scoped package (SAST UTC+2 cutoff + continuous carry-forward)
  const allTimeAccountingSummary: AccountingSummary = useMemo(
    () =>
      calculateAccountingData(
        liveSettlementAndCodOrders,
        expenses,
        payrolls,
        bankTxs,
        parseFloat(startingCashInput) || 0,
        actualClosingBalanceInput !== '' ? parseFloat(actualClosingBalanceInput) : undefined,
        deliveryPricing
      ),
    [liveSettlementAndCodOrders, expenses, payrolls, bankTxs, startingCashInput, actualClosingBalanceInput, deliveryPricing]
  );

  const selectedMonthPackage: MonthlyAccountingPackage = useMemo(
    () =>
      calculateMonthlyAccountingData(
        liveSettlementAndCodOrders,
        expenses,
        payrolls,
        bankTxs,
        fiscalYear,
        selectedMonthName,
        parseFloat(startingCashInput) || 0,
        deliveryPricing
      ),
    [liveSettlementAndCodOrders, expenses, payrolls, bankTxs, fiscalYear, selectedMonthName, startingCashInput, deliveryPricing]
  );

  const accountingSummary: AccountingSummary =
    dashboardScope === 'month' ? selectedMonthPackage.exportSummary : allTimeAccountingSummary;
  const scopedLiveBookOrders =
    dashboardScope === 'month' ? selectedMonthPackage.monthLiveBookOrders : liveBookOrders;
  const scopedSettlementAndCodOrders =
    dashboardScope === 'month' ? selectedMonthPackage.monthOrders : liveSettlementAndCodOrders;
  const scopedExpenses =
    dashboardScope === 'month' ? selectedMonthPackage.monthExpenses : expenses;
  const scopedPayrolls =
    dashboardScope === 'month' ? selectedMonthPackage.monthPayrolls : payrolls;
  const scopedBankTxs =
    dashboardScope === 'month' ? selectedMonthPackage.monthBankTxs : bankTxs;

  // Handle Google OAuth Authentication with Drive and Sheets scopes
  const handleConnectGoogleSheets = async (): Promise<string | null> => {
    setIsConnectingGoogle(true);
    try {
      const auth = getAuth();
      const provider = new GoogleAuthProvider();
      provider.addScope('https://www.googleapis.com/auth/spreadsheets');
      provider.addScope('https://www.googleapis.com/auth/drive.file');
      provider.addScope('https://www.googleapis.com/auth/drive');

      const result = await signInWithPopup(auth, provider);
      const credential = GoogleAuthProvider.credentialFromResult(result);

      if (!credential || !credential.accessToken) {
        throw new Error('Could not retrieve Google OAuth access token.');
      }

      setGoogleToken(credential.accessToken);
      setGoogleEmail(result.user.email);
      return credential.accessToken;
    } catch (err: any) {
      console.error('Google Sheets Auth Error:', err);
      setDriveExportNotice(`Google Auth Failed: ${err?.message || err}`);
      return null;
    } finally {
      setIsConnectingGoogle(false);
    }
  };

  // Export to Google Sheets (strictly respects selected period when scoped to month)
  const handleExportToGoogleSheets = async () => {
    let token = googleToken;
    if (!token) {
      token = await handleConnectGoogleSheets();
      if (!token) return;
    }

    setIsExportingSheets(true);
    try {
      const folderTarget = adminDriveFolderId || DEFAULT_ADMIN_DRIVE_FOLDER_ID;
      const pkg = dashboardScope === 'month' ? selectedMonthPackage : undefined;
      const result = await exportToGoogleSheets(
        token,
        pkg ? pkg.exportSummary : allTimeAccountingSummary,
        pkg ? pkg.monthLiveBookOrders : liveBookOrders,
        folderTarget,
        pkg
      );
      setCreatedSheetId(result.spreadsheetId);
      setCreatedSheetUrl(result.spreadsheetUrl);
      const count = pkg ? pkg.monthLiveBookOrders.length : liveBookOrders.length;
      const scopeName = pkg ? pkg.period.displayName : 'All Periods';
      setDriveExportNotice(`Created ${scopeName} Google Sheet with ${count} strictly period-scoped Paystack invoice records.`);
    } catch (err: any) {
      console.error('Google Sheets Export Error:', err);
      setDriveExportNotice(`Export Failed: ${err?.message || err}`);
    } finally {
      setIsExportingSheets(false);
    }
  };

  // Automated Month-End Google Drive Archival Handler (strict single-month transactions + continuous B/F)
  const handleRunMonthEndDriveExport = async (targetMonth?: string) => {
    const month = (targetMonth || selectedMonthName).toLowerCase();
    setIsExportingMonthEndDrive(true);
    setDriveExportNotice(null);
    try {
      let token = googleToken;
      if (!token) {
        token = await handleConnectGoogleSheets();
        if (!token) {
          setIsExportingMonthEndDrive(false);
          return;
        }
      }

      const folderTarget = adminDriveFolderId || DEFAULT_ADMIN_DRIVE_FOLDER_ID;
      const targetPkg = calculateMonthlyAccountingData(
        liveSettlementAndCodOrders,
        expenses,
        payrolls,
        bankTxs,
        fiscalYear,
        month,
        parseFloat(startingCashInput) || 0,
        deliveryPricing
      );

      // 1. Client-side Google Drive API upload (creates annual folder + monthly sheet with strict month cutoff)
      const clientResult = await exportMonthlyBooksToGoogleDrive(
        token,
        fiscalYear,
        month,
        targetPkg,
        targetPkg.monthLiveBookOrders,
        folderTarget
      );

      // 2. Transmit to server to log export and register in Drive exports registry
      await authFetch('/api/accounting/month-end-drive-export', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          year: fiscalYear,
          monthName: targetPkg.period.monthName,
          summary: targetPkg.exportSummary,
          ordersCount: targetPkg.monthLiveBookOrders.length
        })
      });

      // 3. Update local state
      setFiscalMonths(prev => prev.map(m => {
        if (m.monthName === targetPkg.period.monthName && m.year === fiscalYear) {
          return {
            ...m,
            status: 'EXPORTED_TO_DRIVE',
            lastExportedAt: new Date().toISOString(),
            driveUrl: clientResult.spreadsheetUrl || DEFAULT_ADMIN_DRIVE_FOLDER_URL
          };
        }
        return m;
      }));

      setDriveExportNotice(
        `Exported ${targetPkg.period.displayName} ("${targetPkg.period.monthName}") into ${fiscalYear}/ with ${targetPkg.monthLiveBookOrders.length} ${targetPkg.period.displayName} invoice(s).`
      );
      if (clientResult.spreadsheetUrl) {
        setCreatedSheetUrl(clientResult.spreadsheetUrl);
      }
      setTimeout(() => setDriveExportNotice(null), 9000);
    } catch (err: any) {
      console.error('Month-End Drive Export Error:', err);
      setDriveExportNotice(`Month-End Drive Export Error: ${err?.message || err}`);
    } finally {
      setIsExportingMonthEndDrive(false);
    }
  };

  // Reset Drive Export Statuses cleanly so user can delete existing sheets and re-export from scratch
  const handleConfirmResetDriveExports = async () => {
    setIsResettingExports(true);
    try {
      const res = await authFetch('/api/accounting/reset-drive-exports', { method: 'POST' });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || 'Failed to reset Drive export registry');
      }
      setFiscalMonths(getFiscalMonthsForYear(fiscalYear));
      setCreatedSheetUrl(null);
      setCreatedSheetId(null);
      setIsResetConfirmOpen(false);
      setDriveExportNotice(`All Drive export statuses for ${fiscalYear} reset to Pending. You can now re-export each month cleanly.`);
      setTimeout(() => setDriveExportNotice(null), 9000);
    } catch (err: any) {
      setDriveExportNotice(`Reset failed: ${err?.message || err}`);
    } finally {
      setIsResettingExports(false);
    }
  };

  // Download specific monthly financial workbook CSV (strict single-month cutoff)
  const handleDownloadMonthlyBooks = (month: string) => {
    const targetPkg = calculateMonthlyAccountingData(
      liveSettlementAndCodOrders,
      expenses,
      payrolls,
      bankTxs,
      fiscalYear,
      month,
      parseFloat(startingCashInput) || 0,
      deliveryPricing
    );
    const csvContent = generateErpJournalEntriesCsv(
      targetPkg.exportSummary,
      targetPkg.monthBankTxs,
      targetPkg.period
    );
    const filename = `TheCrave_Financial_Books_${fiscalYear}_${targetPkg.period.monthName}.csv`;
    downloadCsvFile(filename, csvContent);
  };

  // Handle Receipt Image Upload
  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    try {
      const options = { maxSizeMB: 0.5, maxWidthOrHeight: 1200, useWebWorker: true };
      const compressedFile = await imageCompression(file, options);
      const reader = new FileReader();
      reader.onloadend = () => setReceiptImage(reader.result as string);
      reader.readAsDataURL(compressedFile);
    } catch (error) {
      console.error('Image compression failed:', error);
    }
  };

  // Submit Expense Form
  const handleAddExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!expenseForm.amount) return;

    setIsSubmittingExpense(true);
    try {
      const res = await authFetch('/api/accounting/expenses', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...expenseForm,
          amount: Number(expenseForm.amount),
          vatAmount: Number(expenseForm.vatAmount || Number(expenseForm.amount) * 0.15 / 1.15),
          receiptUrl: receiptImage || ''
        })
      });

      if (res.ok) {
        appToast('Expense recorded successfully in accounting books!');
        setExpenseForm({
          category: 'cloud_run',
          vendor: 'Google Cloud Run / GCP',
          description: 'Monthly Cloud Infrastructure & Container Hosting Charges',
          amount: '',
          vatAmount: '',
          paymentMethod: 'Banking App / Debit Card',
          referenceDoc: `INV-GCP-${Date.now().toString().slice(-6)}`,
          date: new Date().toISOString().split('T')[0]
        });
        setReceiptImage(null);
        fetchRecords();
      }
    } catch (err) {
      appToast('Failed to log expense.');
    } finally {
      setIsSubmittingExpense(false);
    }
  };

  // Capitec Bank Statement Parser & Deterministic SHA-256 Idempotency Engine
  const handleParseBankStatement = (customText?: string) => {
    const textToParse = customText !== undefined ? customText : rawBankStatementText;
    if (!textToParse.trim()) return;

    const lines = textToParse.split('\n');
    const parsed: Partial<BankTransactionRecord>[] = [];

    lines.forEach((line, idx) => {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#') || trimmed.toLowerCase().startsWith('date')) return;

      // Check CSV or Tab delimited structure
      const isCsv = trimmed.includes(',');
      const parts = isCsv ? trimmed.split(',').map(p => p.trim()) : trimmed.split(/\t|\s{2,}/).map(p => p.trim());

      let dateStr = new Date().toISOString().split('T')[0];
      let desc = 'Capitec Bank Movement';
      let ref = `REF-CAP-${idx + 1}`;
      let amount = 0;
      let runningBalance = 0;

      if (parts.length >= 4) {
        dateStr = parts[0] || dateStr;
        desc = parts[1] || desc;
        ref = parts[2] || ref;
        amount = parseFloat(parts[3].replace(/[^\d.-]/g, '')) || 0;
        if (parts[4]) {
          runningBalance = parseFloat(parts[4].replace(/[^\d.-]/g, '')) || 0;
        }
      } else {
        // Fallback free-text extraction
        const dateMatch = trimmed.match(/\b\d{4}[-/]\d{2}[-/]\d{2}\b|\b\d{2}[-/]\d{2}[-/]\d{4}\b/);
        if (dateMatch) dateStr = dateMatch[0];

        // Match reference if exists
        const refMatch = trimmed.match(/\b(INV|REF|EFT|CAP|PS|TX|PAY)[-\w]+\b/i);
        if (refMatch) ref = refMatch[0].toUpperCase();

        const numbers = trimmed.match(/[-+]?\d[\d\s,]*\.\d{2}/g);
        if (numbers && numbers.length > 0) {
          if (numbers.length >= 2) {
            amount = parseFloat(numbers[0].replace(/[\s,]/g, '')) || 0;
            runningBalance = parseFloat(numbers[numbers.length - 1].replace(/[\s,]/g, '')) || 0;
          } else {
            amount = parseFloat(numbers[0].replace(/[\s,]/g, '')) || 0;
          }
          if (trimmed.toLowerCase().includes('debit') || trimmed.toLowerCase().includes('paid') || trimmed.toLowerCase().includes('fee') || trimmed.includes('-')) {
            amount = -Math.abs(amount);
          }
        }
        desc = trimmed.replace(/\b\d{4}[-/]\d{2}[-/]\d{2}\b|\b\d{2}[-/]\d{2}[-/]\d{4}\b/, '').replace(/[-+]?\d[\d\s,]*\.\d{2}/g, '').trim().substring(0, 60) || 'Capitec Transaction';
      }

      // Determine Chart of Accounts code according to directive
      let accountCode = '#1010';
      const upperDesc = (desc + ' ' + ref).toUpperCase();
      if (upperDesc.includes('PAYSTACK')) {
        accountCode = '#1020'; // Paystack Undeposited Clearing Account
      } else if (upperDesc.includes('DRIVER') || upperDesc.includes('COURIER') || upperDesc.includes('FLEET') || upperDesc.includes('SUBCONTRACTOR')) {
        accountCode = '#2010'; // Driver & Fleet Payables (SARS 3616)
      } else if (upperDesc.includes('SALARY') || upperDesc.includes('PAYROLL') || upperDesc.includes('EMP201')) {
        accountCode = '#2020'; // Salaried Staff Payroll (SARS EMP201)
      } else if (amount < 0 && (upperDesc.includes('FEE') || upperDesc.includes('SPEEDPOINT') || upperDesc.includes('SERVICE CHARGE') || upperDesc.includes('BANK CHARGE'))) {
        accountCode = '#6010'; // Bank & Speedpoint Processing Fees (debits only)
      } else if (amount >= 0 && (upperDesc.includes('ACTIVATION') || upperDesc.includes('CAPITAL') || upperDesc.includes('OWNER') || upperDesc.includes('MINIMUM BALANCE') || upperDesc.includes('DEPOSIT') || upperDesc.includes('PAYSHAP') || upperDesc.includes('MABUYA'))) {
        accountCode = '#3000'; // Owner Capital / Reserve Deposit
      }

      // Calculate SHA-256 fingerprint: SHA256(TransactionDate_NormalizedDescription_Reference_AmountZAR_RunningBalanceZAR)
      const { fingerprint, normalizedDescription } = calculateBankIdempotencyFingerprint(dateStr, desc, ref, amount, runningBalance);

      // Check if already in bankTxs
      const isAlreadyInLedger = bankTxs.some(b => b.fingerprint === fingerprint || (b.date === dateStr && Math.abs(b.amount - amount) < 0.01 && (b.reference === ref || b.description === desc)));

      // Detect if the app does not understand what the amount was for
      const { needsClarification, reasonPrompt } = detectIfTransactionNeedsClarification({
        description: desc,
        reference: ref,
        amount,
        accountCode,
        userClarified: false
      });

      parsed.push({
        id: `staged_${Date.now()}_${idx}`,
        date: dateStr,
        description: desc,
        normalizedDescription,
        reference: ref,
        amount,
        runningBalance,
        fingerprint,
        status: isAlreadyInLedger ? 'VERIFIED_MATCH' : 'NEW',
        accountCode,
        type: amount >= 0 ? 'INFLOW' : 'OUTFLOW',
        reconciled: true,
        category: amount >= 0 ? 'Capitec Inflow / Settlement' : 'Capitec Outflow / EFT Payout',
        needsClarification,
        clarificationNote: reasonPrompt,
        userClarified: false
      });
    });

    setParsedBankTxs(parsed);
  };

  // Handler when user clarifies or edits a transaction reason/reference
  const handleSaveClarification = async (updatedTx: BankTransactionRecord) => {
    // 1. Update in parsedBankTxs (staged)
    setParsedBankTxs(prev => prev.map(t => {
      if (t.id === updatedTx.id || t.fingerprint === updatedTx.fingerprint || (t.date === updatedTx.date && Math.abs((t.amount || 0) - updatedTx.amount) < 0.01 && t.description === updatedTx.description)) {
        return {
          ...t,
          ...updatedTx,
          userClarified: true,
          needsClarification: false
        };
      }
      return t;
    }));

    // 2. Update in bankTxs (committed in books)
    setBankTxs(prev => prev.map(b => {
      if (b.id === updatedTx.id || b.fingerprint === updatedTx.fingerprint) {
        return {
          ...b,
          ...updatedTx,
          userClarified: true,
          needsClarification: false
        };
      }
      return b;
    }));
  };

  // Handle Bank Statement File Upload (PDF, CSV, TXT)
  const handleBankStatementFileUpload = async (file: File) => {
    if (!file) return;
    setStatementFileName(file.name);
    setStatementUploadMessage(null);

    const isPdf = file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
    const isCsvOrText = file.type === 'text/csv' || file.type === 'text/plain' || file.name.toLowerCase().endsWith('.csv') || file.name.toLowerCase().endsWith('.txt');

    if (isCsvOrText) {
      setIsProcessingStatementFile(true);
      const reader = new FileReader();
      reader.onload = (event) => {
        const text = (event.target?.result as string) || '';
        setRawBankStatementText(text);
        handleParseBankStatement(text);
        setIsProcessingStatementFile(false);
        setStatementUploadMessage({
          type: 'success',
          text: `Loaded ${file.name} successfully. Review extracted transactions below.`
        });
      };
      reader.onerror = () => {
        setIsProcessingStatementFile(false);
        setStatementUploadMessage({
          type: 'error',
          text: `Failed to read ${file.name}.`
        });
      };
      reader.readAsText(file);
    } else if (isPdf || file.type.startsWith('image/')) {
      setIsProcessingStatementFile(true);
      setStatementUploadMessage({
        type: 'info',
        text: `Extracting transactions from ${file.name} using AI OCR engine...`
      });

      const reader = new FileReader();
      reader.onload = async (event) => {
        const base64Data = event.target?.result as string;
        try {
          const res = await authFetch('/api/accounting/parse-statement-file', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              fileBase64: base64Data,
              mimeType: file.type || (isPdf ? 'application/pdf' : 'image/png'),
              fileName: file.name
            })
          });

          const data = await res.json();
          setIsProcessingStatementFile(false);

          if (data.success && Array.isArray(data.transactions) && data.transactions.length > 0) {
            // Reconstruct clean CSV text format
            const lines = [
              '# Date, Normalized Description, Reference, Amount (ZAR), Running Balance (ZAR)',
              ...data.transactions.map((tx: any) => 
                `${tx.date || new Date().toISOString().split('T')[0]}, ${(tx.description || 'Movement').replace(/,/g, ' ')}, ${tx.reference || 'REF'}, ${Number(tx.amount || 0).toFixed(2)}, ${Number(tx.runningBalance || 0).toFixed(2)}`
              )
            ];
            const csvOutput = lines.join('\n');
            setRawBankStatementText(csvOutput);

            if (data.openingBalance !== undefined && data.openingBalance !== null) {
              setStartingCashInput(String(data.openingBalance));
            }

            if (data.closingBalance !== undefined && data.closingBalance !== null) {
              setActualClosingBalanceInput(String(data.closingBalance));
            }

            const isBusinessMatch = !data.accountHolder || data.accountHolder.toUpperCase().includes('CRAVE');
            const businessNotice = isBusinessMatch 
              ? ` [Verified Business Document: ${data.accountHolder || 'THE CRAVE (PTY) LTD'}]` 
              : ` [⚠️ Warning: Statement name "${data.accountHolder}" differs from THE CRAVE (PTY) LTD]`;

            handleParseBankStatement(csvOutput);

            setStatementUploadMessage({
              type: isBusinessMatch ? 'success' : 'info',
              text: `AI extracted ${data.transactions.length} transactions from ${file.name}${data.bankName ? ` (${data.bankName})` : ''}.${businessNotice}`
            });
          } else if (data.fallback) {
            setStatementUploadMessage({
              type: 'info',
              text: `PDF uploaded: ${data.message || 'Please paste your statement lines below or upload a CSV.'}`
            });
          } else {
            setStatementUploadMessage({
              type: 'error',
              text: data.error || 'Could not extract rows automatically from this PDF. You can paste statement text directly below.'
            });
          }
        } catch (err: any) {
          setIsProcessingStatementFile(false);
          setStatementUploadMessage({
            type: 'error',
            text: `Server error processing PDF: ${err.message || 'Network error'}`
          });
        }
      };
      reader.readAsDataURL(file);
    } else {
      setStatementUploadMessage({
        type: 'error',
        text: `Unsupported file type (${file.type || 'file'}). Please select a PDF, CSV, or TXT bank statement.`
      });
    }
  };

  // Save Scanned Bank Statement with Strict Idempotency & Reconciliation Verification
  const handleSaveScannedBankTxs = async () => {
    if (parsedBankTxs.length === 0) return;
    setIsSavingBankScan(true);
    try {
      const res = await authFetch('/api/accounting/bank-statements', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ 
          transactions: parsedBankTxs,
          startingCash: parseFloat(startingCashInput) || 0,
          actualClosingBalance: actualClosingBalanceInput ? parseFloat(actualClosingBalanceInput) : undefined
        })
      });

      if (res.ok) {
        const result = await res.json();
        setLastAuditServerResult(result);
        
        let message = `Capitec Ingestion Complete:\n` +
          `• ${result.newTransactionsCount} new transactions posted to ledger.\n` +
          `• ${result.verifiedMatchCount || result.duplicatesPrevented || 0} duplicate entries flagged as VERIFIED_MATCH (0 duplicate ledger creation).\n\n` +
          `Bank Balance Equation Verification:\n` +
          `• Expected Closing Balance: ${formatCurrency(result.expectedClosingBalance)}\n` +
          `• Actual Statement Balance: ${formatCurrency(result.actualClosingBalance)}\n` +
          `• Discrepancy Variance: ${formatCurrency(result.varianceZAR)}\n\n`;

        if (result.varianceAlert) {
          message += `🚨 VARIANCE ALERT: Variance of ${formatCurrency(result.varianceZAR)} detected for audit inspection!`;
        } else {
          message += `✅ RECONCILIATION VERIFIED: Exactly 0.00 ZAR discrepancy threshold met!`;
        }

        appToast(message);
        setRawBankStatementText('');
        setParsedBankTxs([]);
        fetchRecords();
      } else {
        const err = await res.json();
        appToast(`Error importing statements: ${err.error || 'Server error'}`);
      }
    } catch (err) {
      appToast('Failed to save bank statement transactions.');
    } finally {
      setIsSavingBankScan(false);
    }
  };

  // Reset & Clear Accounting Section & Financial Overview (Past 5 Days)
  const handleResetBankLedger = async () => {
    const confirmed = await appConfirm({
      title: 'Clear 5-Day Accounting Records',
      message: "Are you sure you want to clear EVERYTHING in the accounting section and financial overview recorded in the past 5 days? This will wipe expenses, payrolls, bank statement ledgers, and recent orders to give you a 100% clean slate.",
      destructive: true,
    });
    if (!confirmed) return;
    try {
      const res = await authFetch('/api/accounting/reset-bank-ledger', { method: 'POST' });
      if (res.ok) {
        setExpenses([]);
        setPayrolls([]);
        setBankTxs([]);
        setParsedBankTxs([]);
        setRawBankStatementText('');
        setStartingCashInput('0.00');
        setActualClosingBalanceInput('0.00');
        fetchRecords();
        appToast('All financial overview records, expenses, payrolls, and bank statement ledger entries from the past 5 days have been cleared completely! You now have a pristine slate.');
      } else {
        appToast('Failed to clear accounting records.');
      }
    } catch (e) {
      appToast('Error clearing accounting records.');
    }
  };
  const handleSendErpTest = async () => {
    setIsSendingErpTest(true);
    try {
      const res = await authFetch('/api/erp/payroll', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          employeeId: `emp_${Date.now().toString().slice(-4)}`,
          employeeName: erpTestForm.employeeName,
          jobPosition: erpTestForm.jobPosition,
          grossSalary: Number(erpTestForm.grossSalary),
          payeTax: Number(erpTestForm.payeTax),
          uifEmployee: Number(erpTestForm.uifEmployee),
          uifEmployer: Number(erpTestForm.uifEmployer),
          sdlAmount: Number(erpTestForm.sdlAmount),
          netPay: Number(erpTestForm.netPay),
          paymentStatus: 'PAID',
          paymentDate: new Date().toISOString().split('T')[0],
          paymentReference: erpTestForm.paymentReference
        })
      });

      if (res.ok) {
        appToast(`ERP Payroll Payment received and logged! Staff salary for ${erpTestForm.employeeName} recorded into General Ledger and PAYE/UIF tax registers.`);
        fetchRecords();
      }
    } catch (err) {
      appToast('ERP simulation failed.');
    } finally {
      setIsSendingErpTest(false);
    }
  };

  // ERP Transmissions State
  const [isSendingFinancialSummary, setIsSendingFinancialSummary] = useState(false);
  const [financialSummaryRes, setFinancialSummaryRes] = useState<any>(null);
  const [isSendingDriverWebhook, setIsSendingDriverWebhook] = useState(false);
  const [driverWebhookRes, setDriverWebhookRes] = useState<any>(null);

  // Transmit Monthly Financial Summary
  const handleSendFinancialSummary = async () => {
    setIsSendingFinancialSummary(true);
    setFinancialSummaryRes(null);
    try {
      const payload = {
        grossRevenue: accountingSummary.totalRevenue || 0,
        operatingExpenses: accountingSummary.totalExpenses || 0,
        period: dashboardScope === 'month' ? selectedMonthPackage.period.periodKey : new Date().toISOString().slice(0, 7),
        totalOrdersProcessed: scopedLiveBookOrders.length,
        currency: "ZAR",
        notes: "Bookkeeping verified and reconciled via Capitec H2H statement match (Live Paystack Gateway only)."
      };

      const res = await authFetch('/api/erp/financial-summary', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });

      if (res.ok) {
        const data = await res.json();
        setFinancialSummaryRes(data);
        appToast('Monthly Financial Summary transmitted to ERP Engine successfully!');
      }
    } catch (err: any) {
      appToast(`Transmission failed: ${err?.message || err}`);
    } finally {
      setIsSendingFinancialSummary(false);
    }
  };

  // Transmit Driver Settlement Webhook
  const handleSendDriverWebhook = async () => {
    setIsSendingDriverWebhook(true);
    setDriverWebhookRes(null);
    try {
      const periodKey = dashboardScope === 'month' ? selectedMonthPackage.period.periodKey : new Date().toISOString().slice(0, 7);
      const payload = {
        eventType: "COMMISSION_SETTLEMENT_PROCESSED",
        settlementReference: `SETTLE-${periodKey}-001`,
        period: periodKey,
        driverInvoices: [
          {
            invoiceNumber: `INV-${periodKey}-001`,
            driverId: "DRV-101",
            driverName: "Sipho Ndlovu",
            deliveriesCompleted: scopedLiveBookOrders.filter(o => o.status === 'delivered').length,
            totalDeliveryFeesZar: 4200.00,
            craveCommissionDeductedZar: 630.00,
            netPayoutOwedZar: 3570.00,
            bankingDetails: {
              bankName: "Capitec Bank",
              accountNumber: "1049281039",
              branchCode: "470010",
              isVerified: true,
              automatedPayoutEligible: true
            }
          }
        ]
      };

      const res = await authFetch('/api/erp/crave-webhook', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });

      if (res.ok) {
        const data = await res.json();
        setDriverWebhookRes(data);
        appToast('Driver Settlement Webhook transmitted to ERP Engine successfully!');
      }
    } catch (err: any) {
      appToast(`Transmission failed: ${err?.message || err}`);
    } finally {
      setIsSendingDriverWebhook(false);
    }
  };

  // Dedicated SARS, Banking & ERP CSV Export Handlers (strictly respect selected month when scoped)
  const handleDownloadSarsVat201 = () => {
    const period = dashboardScope === 'month' ? selectedMonthPackage.period : undefined;
    const csv = generateSarsVat201Csv(accountingSummary, period);
    const filename = `SARS_VAT201_TheCrave_${period ? period.periodKey : new Date().toISOString().slice(0, 7)}.csv`;
    downloadCsvFile(filename, csv);
  };

  const handleDownloadSarsEmp201 = () => {
    const period = dashboardScope === 'month' ? selectedMonthPackage.period : undefined;
    const csv = generateSarsEmp201Csv(accountingSummary, period);
    const filename = `SARS_EMP201_TheCrave_${period ? period.periodKey : new Date().toISOString().slice(0, 7)}.csv`;
    downloadCsvFile(filename, csv);
  };

  const handleDownloadCapitecBatch = () => {
    const authorizedDriverEmails = authorizedUsersLoaded
      ? new Set(
          authorizedUsers
            .filter(u => u.role === 'driver' && !u.isDriverHq && u.email)
            .map(u => u.email.trim().toLowerCase())
        )
      : undefined;
    const inHouseEmails = new Set<string>();
    const inHouseUids = new Set<string>();
    inHouseDrivers.forEach((d: any) => {
      if (d?.status !== 'revoked') {
        if (typeof d?.email === 'string' && d.email.trim()) inHouseEmails.add(d.email.trim().toLowerCase());
        if (typeof d?.uid === 'string' && d.uid) inHouseUids.add(d.uid);
      }
    });
    restaurants.forEach((r) => {
      (r.inHouseDrivers || []).forEach((d) => {
        const st = String(d?.status || '').toLowerCase();
        if (st !== 'revoked' && st !== 'inactive' && typeof d?.email === 'string' && d.email.trim()) {
          inHouseEmails.add(d.email.trim().toLowerCase());
        }
      });
    });
    driverLocations.forEach((loc: any) => {
      const locId = loc.driverId || loc.id || '';
      if (loc.isInHouseDriver || Boolean(loc.inHouseRestaurantId) || locId.startsWith('inhouse_')) {
        if (locId) inHouseUids.add(locId);
        if (typeof loc.driverEmail === 'string' && loc.driverEmail.trim()) {
          inHouseEmails.add(loc.driverEmail.trim().toLowerCase());
        }
      }
    });
    const csv = generateCapitecBatchPaymentCsv(scopedSettlementAndCodOrders, scopedPayrolls, scopedExpenses, customers, deliveryPricing, driverHqs, {
      authorizedDriverEmails,
      inHouseEmails,
      inHouseUids
    });
    const suffix = dashboardScope === 'month' ? selectedMonthPackage.period.periodKey : new Date().toISOString().split('T')[0];
    const filename = `Capitec_Batch_Payment_TheCrave_${suffix}.csv`;
    downloadCsvFile(filename, csv);
  };

  const handleDownloadErpJournal = () => {
    const period = dashboardScope === 'month' ? selectedMonthPackage.period : undefined;
    const csv = generateErpJournalEntriesCsv(accountingSummary, scopedBankTxs, period);
    const filename = `ERP_General_Ledger_TheCrave_${period ? period.periodKey : new Date().toISOString().split('T')[0]}.csv`;
    downloadCsvFile(filename, csv);
  };

  const [isSyncingErp, setIsSyncingErp] = useState(false);
  const [erpSyncNotice, setErpSyncNotice] = useState<string | null>(null);

  const handleSyncWithErp = async () => {
    setIsSyncingErp(true);
    setErpSyncNotice(null);
    try {
      const period = dashboardScope === 'month' ? selectedMonthPackage.period : undefined;
      const csv = generateErpJournalEntriesCsv(accountingSummary, scopedBankTxs, period);
      const rows = csv.split('\n').slice(1).map(line => {
        const parts = line.split(',').map(s => s.replace(/^"|"$/g, ''));
        return {
          date: parts[0],
          accountCode: parts[1],
          accountName: parts[2],
          debit: parseFloat(parts[3]) || 0,
          credit: parseFloat(parts[4]) || 0,
          memo: parts[5],
          taxCode: parts[6],
          reconciled: parts[7]
        };
      });

      const res = await authFetch('/api/erp/accounting-sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          summary: accountingSummary,
          journalEntries: rows,
          syncSource: period ? `ACCOUNTING_DASHBOARD_${period.periodKey}` : 'ACCOUNTING_DASHBOARD_LIVE_SYNC'
        })
      });

      if (res.ok) {
        setErpSyncNotice('Accounting ledger and Paystack pipeline synced to ERP successfully!');
        setTimeout(() => setErpSyncNotice(null), 5000);
      } else {
        appToast('ERP Sync returned an error.');
      }
    } catch (e: any) {
      appToast(`ERP Sync error: ${e?.message || e}`);
    } finally {
      setIsSyncingErp(false);
    }
  };

  const erpPromptText = `You are the Bookkeeping and Financial Accounting Engine for "The Crave". 

Your primary responsibility is to compile financial summaries, driver delivery invoice settlements, and bookkeeping telemetry after dealing with monthly accounting, and transmit this data via HTTP POST to the Delivery Fleet ERP Engine API Bridge.

Whenever you finalize accounting calculations for a period or receive delivery log settlements, send the following structured JSON payloads to the ERP Engine endpoints:

1. MONTHLY FINANCIAL SUMMARY (Platform Fee Revenue & Operating Expenses for Dividend & CIT Tax Calculation)
- Endpoint: POST /api/erp/financial-summary
- Purpose: Automatically pre-fills the ERP Dividend Distribution Engine and 27% SA Corporate Income Tax calculator using Platform Earned Revenue (Service Fees, Merchant Commissions, 5% Delivery Fees, 15% Tip Fees; excluding restaurant subaccount splits and #2010 contractor driver pass-throughs).
- Expected JSON Payload Structure:
{
  "grossRevenue": 480000.00,        // Platform earned fees & commissions in ZAR for the period
  "operatingExpenses": 125000.00,   // Platform OpEx (Cloud Run, Marketing, Salaried Staff #2020, Platform Paystack Fees)
  "period": "2026-07",               // Billing period formatted as YYYY-MM
  "totalOrdersProcessed": 1450,      // Total delivery orders completed across all stores
  "currency": "ZAR",
  "notes": "Bookkeeping verified and reconciled via Capitec H2H statement match."
}

2. DRIVER COMMISSION & DELIVERY SETTLEMENT LOGS
- Endpoint: POST /api/erp/crave-webhook
- Purpose: Auto-populates independent contractor driver (#2010 SARS 3616) delivery payouts (95% delivery + 85% tips less 5% COD fees) and verifies Capitec H2H Automated EFT eligibility.
- Expected JSON Payload Structure:
{
  "eventType": "COMMISSION_SETTLEMENT_PROCESSED",
  "settlementReference": "SETTLE-2026-07-001",
  "period": "2026-07",
  "driverInvoices": [
    {
      "invoiceNumber": "INV-2026-07-001",
      "driverId": "DRV-101",
      "driverName": "Sipho Ndlovu",
      "deliveriesCompleted": 48,
      "totalDeliveryFeesZar": 4200.00,
      "craveCommissionDeductedZar": 210.00,
      "netPayoutOwedZar": 3990.00,
      "bankingDetails": {
        "bankName": "Capitec Bank",
        "accountNumber": "1049281039",
        "branchCode": "470010",
        "isVerified": true,
        "automatedPayoutEligible": true
      }
    }
  ]
}

Ensure all monetary values are specified in South African Rand (ZAR) numbers without currency symbols in the raw JSON payload.`;

  return (
    <div className="space-y-8 animate-in fade-in duration-300">
      {/* Top Header & Google Sheets Sync Bar */}
      <div className="bg-gradient-to-r from-emerald-950/80 via-stone-900 to-amber-950/40 border border-emerald-500/30 rounded-[2.5rem] p-6 md:p-8 relative overflow-hidden shadow-2xl">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-6 relative z-10">
          <div className="space-y-2">
            <div className="flex items-center gap-2">
              <span className="px-3 py-1 rounded-full text-[10px] font-black uppercase tracking-widest bg-emerald-500 text-stone-950 flex items-center gap-1.5 shadow-md">
                <Landmark size={12} /> SA GAAP & SARS Accounting Engine
              </span>
              <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-amber-500/20 text-amber-300 border border-amber-500/30">
                Google Sheets Live Sync Enabled
              </span>
            </div>
            <h2 className="text-3xl font-black text-white italic uppercase tracking-tight flex items-center gap-2.5">
              <FileSpreadsheet className="text-emerald-400 shrink-0" size={32} />
              South African Professional Financial Statements
            </h2>
            <p className="text-white/70 text-xs leading-relaxed max-w-2xl font-medium">
              Automatically compiles raw sales, merchant commissions, courier payouts, Google Cloud Run expenses, and ERP staff payroll into full accounting books & SARS tax compliance returns (EMP201, VAT201, ITR14).
            </p>
          </div>

          {/* Master Google Drive & Automated Month-End Export Controller */}
          <div className="bg-[#0d0a09]/95 border border-emerald-500/40 rounded-3xl p-5 flex flex-col justify-between gap-4 shrink-0 lg:w-[28rem] shadow-2xl relative overflow-hidden">
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-black uppercase tracking-widest text-emerald-400 flex items-center gap-1.5">
                  <Landmark size={12} /> Google Account Integration
                </span>
                {googleToken ? (
                  <span className="text-[10px] font-black text-emerald-300 bg-emerald-500/20 border border-emerald-500/40 px-2.5 py-0.5 rounded-full flex items-center gap-1 shadow-sm">
                    <Check size={11} className="stroke-[3]" /> {googleEmail ? `Active: ${googleEmail.split('@')[0]}` : 'Drive Authorized'}
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={handleConnectGoogleSheets}
                    disabled={isConnectingGoogle}
                    className="text-[10px] font-black text-amber-300 bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/40 px-2.5 py-0.5 rounded-full flex items-center gap-1 shadow-sm transition-all cursor-pointer disabled:opacity-50"
                  >
                    {isConnectingGoogle ? <RefreshCw size={10} className="animate-spin" /> : <Lock size={10} />}
                    <span>Click to Authorize Drive</span>
                  </button>
                )}
              </div>

              <div>
                <a
                  href={adminDriveFolderUrl || DEFAULT_ADMIN_DRIVE_FOLDER_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="group flex items-center justify-between p-2.5 rounded-xl bg-white/[0.04] hover:bg-emerald-500/10 border border-white/10 hover:border-emerald-500/40 transition-all text-left cursor-pointer"
                >
                  <div className="min-w-0 pr-2">
                    <div className="text-[11px] font-bold text-white group-hover:text-emerald-300 transition-colors flex items-center gap-1.5">
                      <Folder size={14} className="text-amber-400 shrink-0" />
                      <span className="truncate">The Crave Master Drive Repository</span>
                    </div>
                    <p className="text-[10px] font-mono text-white/50 truncate mt-0.5">
                      Folder ID: {adminDriveFolderId || DEFAULT_ADMIN_DRIVE_FOLDER_ID}
                    </p>
                  </div>
                  <ExternalLink size={14} className="text-emerald-400 shrink-0 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 transition-transform" />
                </a>
              </div>
            </div>

            {/* Automated Month-End Export Engine Schedule & Fiscal Files */}
            <div className="space-y-3 pt-2 border-t border-white/10">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[10px] font-black uppercase tracking-wider text-amber-400 flex items-center gap-1">
                  <Sparkles size={12} /> Auto Month-End Drive Export
                </span>
                <div className="flex items-center gap-1">
                  {[2026, 2027].map((yr) => (
                    <button
                      key={yr}
                      type="button"
                      onClick={() => handleChangeFiscalYear(yr)}
                      className={cn(
                        "text-[10px] font-mono px-2 py-0.5 rounded border transition-all cursor-pointer",
                        fiscalYear === yr
                          ? "bg-amber-500 text-stone-950 font-black border-amber-400"
                          : "bg-white/5 text-white/60 border-white/10 hover:text-white"
                      )}
                    >
                      {yr}
                    </button>
                  ))}
                </div>
              </div>

              {/* Monthly Fiscal Files Chips */}
              <div className="grid grid-cols-4 gap-1.5 font-mono">
                {fiscalMonths.map((m) => {
                  const isSelected = selectedMonthName === m.monthName;
                  const isExported = m.status === 'EXPORTED_TO_DRIVE';
                  return (
                    <button
                      key={m.monthName}
                      type="button"
                      onClick={() => {
                        setSelectedMonthName(m.monthName);
                        setDashboardScope('month');
                      }}
                      className={cn(
                        "py-2 px-1 rounded-xl text-center transition-all border text-[10px] flex flex-col items-center justify-center gap-0.5 cursor-pointer",
                        isSelected
                          ? "bg-emerald-500 text-stone-950 font-black border-emerald-400 shadow-md shadow-emerald-500/20"
                          : isExported
                            ? "bg-emerald-950/40 text-emerald-300 border-emerald-500/30 hover:bg-emerald-900/40"
                            : "bg-stone-900/80 text-white/70 border-white/10 hover:border-white/20"
                      )}
                    >
                      <span className="uppercase font-bold tracking-tight text-[11px]">{m.monthName.slice(0, 4)}</span>
                      <span className={cn(
                        "text-[8px] font-sans font-medium px-1 rounded",
                        isSelected ? "text-stone-950 font-black" : isExported ? "text-emerald-400" : "text-white/40"
                      )}>
                        {isExported ? "✓ In Drive" : "Pending"}
                      </span>
                    </button>
                  );
                })}
              </div>

              {/* Unboxed Period Summary & Strict Month Counts */}
              <div className="px-1 py-1 text-[10px] font-mono tabular-nums text-white/60 flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                <span>
                  <strong className="text-emerald-300">{selectedMonthPackage.period.displayName}</strong>:{' '}
                  {selectedMonthPackage.monthLiveBookOrders.length} Inv · {selectedMonthPackage.monthExpenses.length} Exp · {selectedMonthPackage.monthPayrolls.length} Pay · {selectedMonthPackage.monthBankTxs.length} Bank
                </span>
                <span className="text-amber-300">
                  B/F {formatCurrency(selectedMonthPackage.openingBankBalance)} &rarr; C/F {formatCurrency(selectedMonthPackage.closingBankBalance)}
                </span>
              </div>

              {/* Selected Month Details & Direct CSV Link */}
              <div className="p-2.5 rounded-xl bg-stone-900/70 border border-white/5 text-[10px] text-white/70 flex items-center justify-between gap-2">
                <div className="truncate">
                  <strong className="text-white capitalize">{selectedMonthName} {fiscalYear}</strong>: {
                    selectedMonthName === 'september' && fiscalYear === 2026
                      ? 'Inception Books (strictly Sep transactions + continuous C/F)'
                      : `Strict ${selectedMonthPackage.period.displayName} activity + continuous B/F`
                  }
                </div>
                <button
                  type="button"
                  onClick={() => handleDownloadMonthlyBooks(selectedMonthName)}
                  className="text-amber-400 hover:text-amber-300 underline font-mono shrink-0 flex items-center gap-1 cursor-pointer"
                  title="Download CSV books for this month only"
                >
                  <Download size={11} /> CSV
                </button>
              </div>

              {driveExportNotice && (
                <div className="p-2.5 rounded-xl bg-emerald-500/20 border border-emerald-500/40 text-emerald-300 text-[11px] font-bold flex items-center gap-2 animate-in fade-in">
                  <CheckCircle2 size={14} className="text-emerald-400 shrink-0" />
                  <span>{driveExportNotice}</span>
                </div>
              )}

              {/* Month-End Drive Export Trigger, Drive Open & Reset Status */}
              <div className="space-y-2">
                <button
                  type="button"
                  onClick={() => handleRunMonthEndDriveExport(selectedMonthName)}
                  disabled={isExportingMonthEndDrive}
                  className="w-full py-2.5 rounded-xl bg-gradient-to-r from-emerald-500 via-teal-500 to-emerald-400 hover:from-emerald-400 hover:to-teal-300 text-stone-950 font-black text-xs uppercase tracking-wider transition-all flex items-center justify-center gap-2 shadow-lg shadow-emerald-500/20 disabled:opacity-50 cursor-pointer"
                >
                  {isExportingMonthEndDrive ? (
                    <>
                      <RefreshCw className="animate-spin" size={14} />
                      <span>Filing {selectedMonthName} into Google Drive...</span>
                    </>
                  ) : (
                    <>
                      <Sparkles size={14} />
                      <span>Run Month-End Drive Export ({selectedMonthName})</span>
                    </>
                  )}
                </button>

                <div className="flex items-center gap-2">
                  <a
                    href={adminDriveFolderUrl || DEFAULT_ADMIN_DRIVE_FOLDER_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex-1 py-2 px-3 rounded-xl bg-white/5 hover:bg-white/10 text-white/90 hover:text-white font-bold text-[11px] transition-all flex items-center justify-center gap-1.5 border border-white/10 cursor-pointer"
                  >
                    <ExternalLink size={12} className="text-emerald-400" />
                    <span>Open Drive ({fiscalYear}/)</span>
                  </a>
                  <button
                    type="button"
                    onClick={() => setIsResetConfirmOpen(true)}
                    className="py-2 px-3 rounded-xl bg-red-500/15 hover:bg-red-500/25 text-red-300 font-bold text-[11px] transition-all flex items-center justify-center gap-1.5 border border-red-500/30 cursor-pointer shrink-0"
                    title="Reset all Drive export statuses back to Pending so you can re-export cleanly from scratch"
                  >
                    <Trash2 size={12} />
                    <span>Reset Export Status</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Period View Scope Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 rounded-2xl bg-[#1c1917]/50 border border-white/10 text-xs">
        <div className="flex items-center gap-2 font-mono">
          <Calendar size={14} className="text-emerald-400" />
          <span className="text-white/60">Active Ledger Scope:</span>
          <strong className="text-white">
            {dashboardScope === 'month'
              ? `${selectedMonthPackage.period.displayName} (${selectedMonthPackage.period.startDateStr} to ${selectedMonthPackage.period.endDateStr} SAST)`
              : 'All Operational Periods Combined'}
          </strong>
        </div>
        <div className="flex items-center gap-1.5 bg-stone-950 p-1 rounded-xl border border-white/10">
          <button
            type="button"
            onClick={() => setDashboardScope('month')}
            className={cn(
              "px-3 py-1 rounded-lg text-[11px] font-bold transition-all cursor-pointer",
              dashboardScope === 'month' ? "bg-emerald-500 text-stone-950" : "text-white/60 hover:text-white"
            )}
          >
            Selected Month ({selectedMonthPackage.period.monthName.slice(0, 3).toUpperCase()} {fiscalYear})
          </button>
          <button
            type="button"
            onClick={() => setDashboardScope('all')}
            className={cn(
              "px-3 py-1 rounded-lg text-[11px] font-bold transition-all cursor-pointer",
              dashboardScope === 'all' ? "bg-amber-500 text-stone-950" : "text-white/60 hover:text-white"
            )}
          >
            All Periods
          </button>
        </div>
      </div>



      {/* Primary Navigation Tabs */}
      <div className="flex gap-2 overflow-x-auto pb-2 border-b border-white/10 text-xs font-bold">
        {[
          { id: 'overview', label: 'Financial Overview', icon: Landmark },
          { id: 'source_docs', label: '1. Source Documents', icon: FileText },
          { id: 'journal', label: '2. General Journal', icon: Table },
          { id: 'cash_journals', label: '3. Cash Receipts & Payments', icon: DollarSign },
          { id: 'ledger', label: '4. General Ledger', icon: Layers },
          { id: 'trial_balance', label: '5. Trial Balance', icon: Award },
          { id: 'pnl', label: '6. Income Statement (P&L)', icon: Percent },
          { id: 'balance_sheet', label: '7. Balance Sheet', icon: Building },
          { id: 'sars_tax', label: '8. SARS Tax Returns', icon: ShieldCheck },
          { id: 'owner_logger', label: 'Expense & Cloud Run Logger', icon: Plus },
          { id: 'bank_scanner', label: 'Bank Statement Scanner', icon: Upload },
          { id: 'month_end_reminder', label: 'Month-End Reminder Alarm', icon: Bell },
          { id: 'erp_prompt', label: 'ERP Payroll Prompt', icon: Sparkles },
        ].map((tab) => {
          const IconComponent = tab.icon;
          return (
            <button
              key={tab.id}
              onClick={() => setActiveBookTab(tab.id as any)}
              className={cn(
                "px-4 py-2.5 rounded-xl whitespace-nowrap transition-all flex items-center gap-2 shrink-0",
                activeBookTab === tab.id
                  ? "bg-emerald-500 text-stone-950 font-black shadow-lg shadow-emerald-500/20"
                  : "bg-white/5 text-white/70 hover:bg-white/10 hover:text-white"
              )}
            >
              <IconComponent size={14} />
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* TAB 1: OVERVIEW METRICS */}
      {activeBookTab === 'overview' && (
        <div className="space-y-6">

          <div className="grid grid-cols-1 md:grid-cols-4 gap-6">
            <div className="bg-[#1c1917]/60 border border-emerald-500/30 p-6 rounded-[2rem] space-y-2">
              <span className="text-[10px] font-black uppercase tracking-widest text-emerald-400 block">Platform Earned Turnover</span>
              <div className="text-3xl font-black italic tracking-tight text-white">
                {formatCurrency(accountingSummary.totalRevenue)}
              </div>
              <p className="text-[11px] text-white/50">Service fees, commissions, 5% del &amp; 15% tip fees</p>
            </div>

            <div className="bg-[#1c1917]/60 border border-amber-500/30 p-6 rounded-[2rem] space-y-2">
              <span className="text-[10px] font-black uppercase tracking-widest text-amber-400 block">Platform Operating Costs</span>
              <div className="text-3xl font-black italic tracking-tight text-white">
                {formatCurrency(accountingSummary.totalExpenses)}
              </div>
              <p className="text-[11px] text-white/50">Paystack fees, promos, Cloud Run &amp; salaried staff (drivers are #2010 liability)</p>
            </div>

            <div className="bg-[#1c1917]/60 border border-blue-500/30 p-6 rounded-[2rem] space-y-2">
              <span className="text-[10px] font-black uppercase tracking-widest text-blue-400 block">SARS Tax Liabilities</span>
              <div className="text-3xl font-black italic tracking-tight text-white">
                {formatCurrency(accountingSummary.sarsTaxLiabilityTotal)}
              </div>
              <p className="text-[11px] text-white/50">Platform VAT (15%) + CIT (27%) + EMP201 Staff Only</p>
            </div>

            <div className="bg-gradient-to-br from-emerald-900/40 to-stone-900 border border-emerald-500/40 p-6 rounded-[2rem] space-y-2">
              <span className="text-[10px] font-black uppercase tracking-widest text-emerald-300 block">Net Profit After Tax</span>
              <div className="text-3xl font-black italic tracking-tight text-emerald-400">
                {formatCurrency(accountingSummary.netProfitAfterTax)}
              </div>
              <p className="text-[11px] text-emerald-200/70">Retained Earnings for Business Equity</p>
            </div>
          </div>

          <div className="bg-[#1c1917]/40 border border-white/10 rounded-[2.5rem] p-6 space-y-4">
            <h3 className="text-lg font-black text-white italic uppercase tracking-tight flex items-center gap-2">
              <Sparkles className="text-emerald-400" size={20} />
              Key South African Accounting Ratios
            </h3>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
              <div className="bg-white/5 p-4 rounded-2xl border border-white/5">
                <span className="text-white/50 block mb-1">Platform Fee Margin Ratio</span>
                <span className="text-xl font-black text-white font-mono">
                  {accountingSummary.totalRevenue > 0 
                    ? ((accountingSummary.grossProfit / accountingSummary.totalRevenue) * 100).toFixed(1) + '%' 
                    : '100%'}
                </span>
                <p className="text-[10px] text-white/40 mt-1">Platform fees remaining after delivery promo subsidies</p>
              </div>

              <div className="bg-white/5 p-4 rounded-2xl border border-white/5">
                <span className="text-white/50 block mb-1">Net Income Margin</span>
                <span className="text-xl font-black text-emerald-400 font-mono">
                  {accountingSummary.totalRevenue > 0 
                    ? ((accountingSummary.netProfitAfterTax / accountingSummary.totalRevenue) * 100).toFixed(1) + '%' 
                    : '0%'}
                </span>
                <p className="text-[10px] text-white/40 mt-1">Net profitability after all expenses & 27% tax</p>
              </div>

              <div className="bg-white/5 p-4 rounded-2xl border border-white/5">
                <div className="flex items-center justify-between mb-1">
                  <span className="text-white/50 block">Capitec Settled Balance (#1010)</span>
                  <span className="text-[10px] px-2 py-0.5 rounded bg-amber-500/20 text-amber-300 font-mono font-bold">
                    Capitec SME
                  </span>
                </div>
                <div className="flex items-baseline gap-2">
                  <span className="text-xl font-black text-amber-400 font-mono">
                    {formatCurrency(accountingSummary.bankBalance)}
                  </span>
                </div>
                <div className="mt-2 pt-2 border-t border-white/5 flex items-center justify-between text-[10px]">
                  <span className="text-white/40">Min. Reserve Hold: <strong className="text-amber-300 font-mono">R 150.00</strong></span>
                  <span className="text-emerald-400 font-bold">Spendable Available: <strong className="font-mono">{formatCurrency(accountingSummary.capitecAvailableBalance)}</strong></span>
                </div>
                <p className="text-[9px] text-white/40 mt-1">R150.00 retention hold (not an expense) • {formatCurrency(accountingSummary.capitecAvailableBalance)} spendable funds</p>
              </div>

              <div className="bg-white/5 p-4 rounded-2xl border border-white/5">
                <span className="text-white/50 block mb-1">Reconciliation Verification (0.00 ZAR Rule)</span>
                <span className={cn("text-xl font-black font-mono flex items-center gap-1.5", accountingSummary.reconciliationAudit.isBalanced ? "text-emerald-400" : "text-red-400")}>
                  {accountingSummary.reconciliationAudit.isBalanced ? "0.00 ZAR Variance" : `Variance: ${formatCurrency(accountingSummary.reconciliationAudit.varianceZAR)}`}
                </span>
                <p className="text-[10px] text-white/40 mt-1 leading-relaxed">
                  {accountingSummary.reconciliationAudit.isBalanced 
                    ? `Verified match: Opening (${formatCurrency(accountingSummary.reconciliationAudit.startingCash)}) + Inflows (${formatCurrency(accountingSummary.reconciliationAudit.totalPeriodInflows)}) - Outflows (${formatCurrency(accountingSummary.reconciliationAudit.totalPeriodOutflows)}) = Statement Closing (${formatCurrency(accountingSummary.reconciliationAudit.actualStatementClosingBalance)})` 
                    : `Discrepancy detected: Expected ${formatCurrency(accountingSummary.reconciliationAudit.expectedClosingBalance)} vs Statement ${formatCurrency(accountingSummary.reconciliationAudit.actualStatementClosingBalance)}`}
                </p>
              </div>
            </div>
          </div>

          {/* Paystack T+1 Settlement Pipeline & Cash Timing Gap Panel */}
          <div className="bg-[#1c1917]/50 border border-teal-500/30 rounded-[2.5rem] p-6 space-y-4">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 pb-3 border-b border-white/5">
              <div>
                <h3 className="text-lg font-black text-white italic uppercase tracking-tight flex items-center gap-2">
                  <Landmark className="text-teal-400" size={20} />
                  Paystack Settlement Pipeline &amp; Cash Clearing (Account #1050)
                </h3>
                <p className="text-xs text-white/50">
                  Real-time tracking of online card receipts vs settled bank deposits. Cash remains in Clearing until Paystack's T+1 payout lands in Capitec.
                </p>
              </div>
              <span className="px-3 py-1 bg-teal-500/20 text-teal-300 border border-teal-500/30 rounded-xl text-xs font-mono font-bold self-start md:self-auto">
                T+1 Daily Payout Rail
              </span>
            </div>

            <div className="grid grid-cols-2 md:grid-cols-5 gap-3 font-mono text-xs">
              <div className="bg-stone-900/60 p-4 rounded-2xl border border-white/5 space-y-1">
                <span className="text-[10px] uppercase font-bold text-white/50 block">1. Platform Paystack Cut</span>
                <span className="text-base font-black text-white">{formatCurrency(accountingSummary.paystackPlatformGrossCollected)}</span>
                <span className="text-[9px] text-white/40 block mt-0.5">GMV: {formatCurrency(accountingSummary.paystackGrossSales)} (Excl. {formatCurrency(accountingSummary.restaurantSubaccountPassThrough)} Subaccounts)</span>
              </div>

              <div className="bg-stone-900/60 p-4 rounded-2xl border border-white/5 space-y-1">
                <span className="text-[10px] uppercase font-bold text-amber-400 block">2. Paystack Net Fees</span>
                <span className="text-base font-black text-amber-400">-{formatCurrency(accountingSummary.paystackEstimatedFees)}</span>
                <span className="text-[9px] text-amber-400/70 block mt-0.5">
                  {accountingSummary.paystackRestaurantRecovery35Percent > 0
                    ? `Incl. historical 35% recovery (${formatCurrency(accountingSummary.paystackRestaurantRecovery35Percent)})`
                    : '100% absorbed by platform (0% merchant)'}
                </span>
              </div>

              <div className="bg-stone-900/60 p-4 rounded-2xl border border-white/5 space-y-1">
                <span className="text-[10px] uppercase font-bold text-teal-300 block">3. Net Expected Payout</span>
                <span className="text-base font-black text-teal-300">{formatCurrency(accountingSummary.paystackNetExpected)}</span>
                <span className="text-[9px] text-teal-300/70 block mt-0.5">Platform fees + #2010 driver trust funds</span>
              </div>

              <div className="bg-stone-900/60 p-4 rounded-2xl border border-emerald-500/30 space-y-1">
                <span className="text-[10px] uppercase font-bold text-emerald-400 block">4. Settled in Capitec Bank</span>
                <span className="text-base font-black text-emerald-400">{formatCurrency(accountingSummary.paystackDepositedInBank)}</span>
                <span className="text-[9px] text-emerald-400/70 block mt-0.5">Matched per statement</span>
              </div>

              <div className="bg-teal-950/40 p-4 rounded-2xl border border-teal-500/40 space-y-1 col-span-2 md:col-span-1">
                <span className="text-[10px] uppercase font-black text-teal-300 block">5. In-Transit Pipeline</span>
                <span className="text-base font-black text-teal-200">{formatCurrency(accountingSummary.paystackInTransitPipeline)}</span>
                <span className="text-[9px] text-teal-300/80 block mt-0.5">Pending next bank batch</span>
              </div>
            </div>

            <div className="p-3 bg-teal-500/10 border border-teal-500/20 rounded-xl text-xs text-teal-200 flex items-start gap-2.5">
              <ShieldCheck size={16} className="text-teal-400 shrink-0 mt-0.5" />
              <div className="leading-relaxed text-[11px]">
                <strong>Subaccount &amp; Clearing Accounting Rule:</strong> Restaurant food shares settle straight to merchant Paystack subaccounts and never enter Platform taxable revenue. Only The Crave's earned fees plus independent contractor driver escrow funds (#2010 SARS 3616) pass through <strong>Paystack Clearing Account #1050</strong> to <strong>Capitec Business Account 1055795464</strong>.
              </div>
            </div>
          </div>

          {/* South African Statutory Compliance & CSV Export Centre */}
          <div className="bg-[#1c1917]/50 border border-purple-500/30 rounded-[2.5rem] p-6 space-y-4">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 pb-3 border-b border-white/5">
              <div>
                <h3 className="text-lg font-black text-white italic uppercase tracking-tight flex items-center gap-2">
                  <FileSpreadsheet className="text-purple-400" size={20} />
                  SARS Tax Compliance, Capitec Batch &amp; ERP CSV Export Centre
                </h3>
                <p className="text-xs text-white/50">
                  Generate official SARS VAT201 / EMP201 returns, Capitec Business EFT payment files, and sync journal entries directly to your ERP.
                </p>
              </div>
              <span className="px-3 py-1 bg-purple-500/20 text-purple-300 border border-purple-500/30 rounded-xl text-xs font-mono font-bold self-start md:self-auto">
                THE CRAVE (PTY) LTD • 2026/634293/07
              </span>
            </div>

            {erpSyncNotice && (
              <div className="p-3 rounded-xl bg-emerald-500/20 border border-emerald-500/40 text-emerald-300 text-xs font-bold flex items-center gap-2 animate-in fade-in">
                <CheckCircle2 size={16} className="text-emerald-400 shrink-0" />
                <span>{erpSyncNotice}</span>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 pt-1">
              {/* Button 1: SARS VAT201 Return CSV */}
              <button
                type="button"
                onClick={handleDownloadSarsVat201}
                className="p-4 rounded-2xl bg-stone-900/80 hover:bg-stone-800 border border-purple-500/30 hover:border-purple-500/60 transition-all text-left group flex flex-col justify-between space-y-3 cursor-pointer shadow-lg"
              >
                <div>
                  <div className="flex items-center justify-between mb-2">
                    <span className="text-[10px] font-black uppercase tracking-wider text-purple-400 bg-purple-950/60 px-2 py-0.5 rounded border border-purple-500/30">
                      SARS VAT201
                    </span>
                    <Download size={16} className="text-purple-400 group-hover:translate-y-0.5 transition-transform" />
                  </div>
                  <strong className="text-sm text-white block">Download VAT201 Return</strong>
                  <p className="text-[10px] text-white/50 mt-1 leading-relaxed">
                    15% Output VAT on revenue less Input VAT on Capitec bank fees &amp; hosting. Net: {formatCurrency(accountingSummary.vatNetPayable)}.
                  </p>
                </div>
                <span className="text-[10px] font-mono text-purple-300 font-bold flex items-center gap-1">
                  <span>Export SARS CSV</span> &rarr;
                </span>
              </button>

              {/* Button 2: SARS EMP201 Payroll Return CSV */}
              <button
                type="button"
                onClick={handleDownloadSarsEmp201}
                className="p-4 rounded-2xl bg-stone-900/80 hover:bg-stone-800 border border-blue-500/30 hover:border-blue-500/60 transition-all text-left group flex flex-col justify-between space-y-3 cursor-pointer shadow-lg"
              >
                <div>
                  <div className="flex items-center justify-between mb-2">
                    <span className="text-[10px] font-black uppercase tracking-wider text-blue-400 bg-blue-950/60 px-2 py-0.5 rounded border border-blue-500/30">
                      SARS EMP201
                    </span>
                    <Download size={16} className="text-blue-400 group-hover:translate-y-0.5 transition-transform" />
                  </div>
                  <strong className="text-sm text-white block">Download EMP201 Return</strong>
                  <p className="text-[10px] text-white/50 mt-1 leading-relaxed">
                    Staff PAYE (4018), SDL 1% (4120), and UIF 2% (4141/4142) employer tax declarations for eFiling.
                  </p>
                </div>
                <span className="text-[10px] font-mono text-blue-300 font-bold flex items-center gap-1">
                  <span>Export Payroll CSV</span> &rarr;
                </span>
              </button>

              {/* Button 3: Capitec Batch Payment CSV */}
              <button
                type="button"
                onClick={handleDownloadCapitecBatch}
                className="p-4 rounded-2xl bg-stone-900/80 hover:bg-stone-800 border border-emerald-500/30 hover:border-emerald-500/60 transition-all text-left group flex flex-col justify-between space-y-3 cursor-pointer shadow-lg"
              >
                <div>
                  <div className="flex items-center justify-between mb-2">
                    <span className="text-[10px] font-black uppercase tracking-wider text-emerald-400 bg-emerald-950/60 px-2 py-0.5 rounded border border-emerald-500/30">
                      Capitec Business
                    </span>
                    <Download size={16} className="text-emerald-400 group-hover:translate-y-0.5 transition-transform" />
                  </div>
                  <strong className="text-sm text-white block">Capitec Batch Payment File</strong>
                  <p className="text-[10px] text-white/50 mt-1 leading-relaxed">
                    Ready-to-upload EFT file for Thursday ERP CSV courier payouts and staff salaries (excludes Paystack Subaccount drivers).
                  </p>
                </div>
                <span className="text-[10px] font-mono text-emerald-300 font-bold flex items-center gap-1">
                  <span>Export Bank EFT CSV</span> &rarr;
                </span>
              </button>

              {/* Button 4: ERP Sync & General Ledger Export */}
              <div className="p-4 rounded-2xl bg-stone-900/80 border border-amber-500/30 transition-all text-left flex flex-col justify-between space-y-3 shadow-lg">
                <div>
                  <div className="flex items-center justify-between mb-2">
                    <span className="text-[10px] font-black uppercase tracking-wider text-amber-400 bg-amber-950/60 px-2 py-0.5 rounded border border-amber-500/30">
                      ERP Synchronizer
                    </span>
                    <Server size={16} className="text-amber-400" />
                  </div>
                  <strong className="text-sm text-white block">General Ledger &amp; ERP Sync</strong>
                  <p className="text-[10px] text-white/50 mt-1 leading-relaxed">
                    Double-entry debits/credits (#1000 Bank, #1050 Paystack, #2010 Courier, #2100 VAT, #3000 Capital).
                  </p>
                </div>
                <div className="flex flex-col gap-2 pt-1">
                  <button
                    type="button"
                    onClick={handleSyncWithErp}
                    disabled={isSyncingErp}
                    className="w-full py-2 bg-amber-500 hover:bg-amber-400 active:scale-95 text-stone-950 rounded-xl font-black text-[11px] uppercase tracking-wider flex items-center justify-center gap-1.5 transition-all cursor-pointer shadow-md disabled:opacity-50"
                  >
                    {isSyncingErp ? <RefreshCw className="animate-spin" size={13} /> : <CheckCheck size={14} />}
                    <span>{isSyncingErp ? 'Syncing...' : 'Sync Live to ERP'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleDownloadErpJournal}
                    className="text-[10px] font-mono text-white/60 hover:text-white transition-colors text-center underline cursor-pointer"
                  >
                    Download General Ledger CSV
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: SOURCE DOCUMENTS */}
      {activeBookTab === 'source_docs' && (
        <div className="bg-[#1c1917]/40 border border-white/10 rounded-[2.5rem] p-6 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-xl font-black text-white italic uppercase tracking-tight flex items-center gap-2">
                <FileText className="text-emerald-400" size={20} />
                Source Documents Log
              </h3>
              <p className="text-xs text-white/50">Verified live Paystack gateway sales invoices, purchase receipts, and pay slips recorded in the selected period.</p>
            </div>
            <div className="flex items-center gap-2">
              <span className="px-3 py-1 rounded-full bg-emerald-500/10 text-emerald-400 text-[11px] font-bold border border-emerald-500/20">
                {dashboardScope === 'month' ? selectedMonthPackage.period.displayName : 'Live Paystack Gateway Only'}
              </span>
              <span className="px-3 py-1 rounded-full bg-white/5 text-xs text-white/70 font-bold">
                {scopedLiveBookOrders.length + scopedExpenses.length + scopedPayrolls.length} Documents
              </span>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-white/10 text-white/40 uppercase text-[10px] font-black">
                  <th className="py-3 px-4">Doc Type</th>
                  <th className="py-3 px-4">Reference #</th>
                  <th className="py-3 px-4">Date (SAST)</th>
                  <th className="py-3 px-4">Entity</th>
                  <th className="py-3 px-4">Description</th>
                  <th className="py-3 px-4 text-right">Amount (ZAR)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5 font-mono">
                {scopedLiveBookOrders.map(o => (
                  <tr key={o.id} className="hover:bg-white/[0.02]">
                    <td className="py-3 px-4 font-bold text-emerald-400">Sales Invoice</td>
                    <td className="py-3 px-4 text-white">{`INV-CRV-${o.id.substring(0, 8).toUpperCase()}`}</td>
                    <td className="py-3 px-4 text-white/60">{resolveSastDateParts(o.createdAt)?.dateStr || '-'}</td>
                    <td className="py-3 px-4 text-white">{o.customerName || 'Customer'}</td>
                    <td className="py-3 px-4 text-white/60">{`Food Delivery (${o.items?.length || 1} items)`}</td>
                    <td className="py-3 px-4 text-right font-bold text-emerald-400">+{formatCurrency(o.totalAmount || 0)}</td>
                  </tr>
                ))}
                {scopedLiveBookOrders.length === 0 && scopedExpenses.length === 0 && scopedPayrolls.length === 0 && (
                  <tr>
                    <td colSpan={6} className="py-8 px-4 text-center text-white/40 italic">
                      No live Paystack gateway invoices or accounting documents recorded for {dashboardScope === 'month' ? selectedMonthPackage.period.displayName : 'this view'}.
                    </td>
                  </tr>
                )}
                {scopedExpenses.map(e => (
                  <tr key={e.id} className="hover:bg-white/[0.02]">
                    <td className="py-3 px-4 font-bold text-amber-400">Purchase Receipt</td>
                    <td className="py-3 px-4 text-white">{e.referenceDoc}</td>
                    <td className="py-3 px-4 text-white/60">{resolveSastDateParts(e.date || e.createdAt)?.dateStr || e.date}</td>
                    <td className="py-3 px-4 text-white">{e.vendor}</td>
                    <td className="py-3 px-4 text-white/60">{e.description}</td>
                    <td className="py-3 px-4 text-right font-bold text-amber-400">-{formatCurrency(e.amount)}</td>
                  </tr>
                ))}
                {scopedPayrolls.map(p => (
                  <tr key={p.id} className="hover:bg-white/[0.02]">
                    <td className="py-3 px-4 font-bold text-blue-400">Pay Slip</td>
                    <td className="py-3 px-4 text-white">{p.paymentReference}</td>
                    <td className="py-3 px-4 text-white/60">{resolveSastDateParts(p.paymentDate || p.period)?.dateStr || p.paymentDate}</td>
                    <td className="py-3 px-4 text-white">{p.employeeName}</td>
                    <td className="py-3 px-4 text-white/60">{`Salary (${p.jobPosition})`}</td>
                    <td className="py-3 px-4 text-right font-bold text-blue-400">-{formatCurrency(p.netPay)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 3: CASH RECEIPTS & PAYMENTS JOURNALS */}
      {activeBookTab === 'cash_journals' && (
        <div className="bg-[#1c1917]/40 border border-white/10 rounded-[2.5rem] p-6 space-y-6">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div>
              <div className="flex items-center gap-2 mb-1">
                <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-widest bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
                  H2H SFTP Automated Mode Active
                </span>
                <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-widest bg-amber-500/10 text-amber-300 border border-amber-500/20">
                  {dashboardScope === 'month' ? selectedMonthPackage.period.displayName : 'All Periods'}
                </span>
              </div>
              <h3 className="text-xl font-black text-white italic uppercase tracking-tight flex items-center gap-2">
                <DollarSign className="text-emerald-400" size={20} />
                Cash Receipts & Payments Journals (CRJ & CPJ)
              </h3>
              <p className="text-xs text-white/50 mt-1">
                With H2H SFTP active, electronic bank entries (Paystack, EFTs, card sales) auto-sync. Only physical cash receipts & COD handovers are manually recorded here.
              </p>
            </div>

            <div className="px-3.5 py-2 rounded-xl bg-stone-900 border border-stone-800 text-xs text-emerald-400 font-mono flex items-center gap-2">
              <CheckCircle2 size={14} />
              <span>Deduplication Engine: Active</span>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* CASH RECEIPTS JOURNAL (CRJ) */}
            <div className="bg-[#0d0a09] border border-stone-800 p-5 rounded-2xl space-y-4">
              <div className="flex items-center justify-between border-b border-stone-800 pb-3">
                <h4 className="font-extrabold text-xs uppercase tracking-wider text-emerald-400 flex items-center gap-2">
                  <TrendingUp size={14} /> Cash Receipts Journal (Inflows)
                </h4>
                <span className="text-[10px] font-mono font-bold text-white/60">
                  Total: {formatCurrency(
                    accountingSummary.grossCustomerPayments + 
                    scopedBankTxs.filter(bt => bt.type === 'INFLOW' || bt.amount > 0).reduce((acc, bt) => acc + Math.abs(bt.amount), 0)
                  )}
                </span>
              </div>

              <div className="space-y-2 max-h-80 overflow-y-auto">
                {/* Live Paystack Gateway Orders / Customer Payments */}
                {scopedLiveBookOrders.map((o, idx) => (
                  <div key={`order-${o.id || idx}`} className="p-3 bg-white/5 rounded-xl flex items-center justify-between text-xs">
                    <div>
                      <div className="font-bold text-white flex items-center gap-2">
                        <span>{`INV-CRV-${o.id.substring(0, 6).toUpperCase()}`}</span>
                        <span className="text-[9px] px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
                          Live Paystack Gateway
                        </span>
                      </div>
                      <span className="text-[10px] text-white/50">{o.customerName || 'Customer Order'} • {resolveSastDateParts(o.createdAt)?.dateStr || '-'}</span>
                    </div>
                    <span className="font-mono font-bold text-emerald-400">+{formatCurrency(o.totalAmount || 0)}</span>
                  </div>
                ))}

                {/* Inflow Transactions from Bank Statements & ERP Sync */}
                {scopedBankTxs.filter(bt => bt.type === 'INFLOW' || bt.amount > 0).map((bt, idx) => (
                  <div key={`bank-inflow-${idx}`} className="p-3 bg-emerald-950/30 border border-emerald-500/30 rounded-xl flex items-center justify-between text-xs">
                    <div>
                      <div className="font-bold text-white flex items-center gap-2">
                        <span>{bt.reference || `BNK-${bt.date}`}</span>
                        <span className="text-[9px] px-2 py-0.5 rounded bg-emerald-500/30 text-emerald-200 border border-emerald-400/40 font-mono">
                          #1010 Capitec Statement Inflow
                        </span>
                      </div>
                      <span className="text-[10px] text-white/60">{bt.description} • {resolveSastDateParts(bt.date || bt.createdAt)?.dateStr || bt.date}</span>
                    </div>
                    <span className="font-mono font-bold text-emerald-300">+{formatCurrency(Math.abs(bt.amount))}</span>
                  </div>
                ))}

                {scopedLiveBookOrders.length === 0 && scopedBankTxs.filter(bt => bt.type === 'INFLOW' || bt.amount > 0).length === 0 && (
                  <p className="text-xs text-white/40 italic p-4 text-center">No live Paystack cash receipts or bank inflows recorded in this period.</p>
                )}
              </div>
            </div>

            {/* CASH PAYMENTS JOURNAL (CPJ) */}
            <div className="bg-[#0d0a09] border border-stone-800 p-5 rounded-2xl space-y-4">
              <div className="flex items-center justify-between border-b border-stone-800 pb-3">
                <h4 className="font-extrabold text-xs uppercase tracking-wider text-amber-400 flex items-center gap-2">
                  <Upload size={14} /> Cash Payments Journal (Outflows)
                </h4>
                <span className="text-[10px] font-mono font-bold text-white/60">
                  Total: {formatCurrency(
                    accountingSummary.totalExpenses + 
                    scopedBankTxs.filter(bt => bt.type === 'OUTFLOW' || bt.amount < 0).reduce((acc, bt) => acc + Math.abs(bt.amount), 0)
                  )}
                </span>
              </div>

              <div className="space-y-2 max-h-80 overflow-y-auto">
                {/* Manual Expenses */}
                {scopedExpenses.map((e, idx) => (
                  <div key={`exp-${idx}`} className="p-3 bg-white/5 rounded-xl flex items-center justify-between text-xs">
                    <div>
                      <div className="font-bold text-white flex items-center gap-2">
                        <span>{e.vendor}</span>
                        <span className="text-[9px] px-2 py-0.5 rounded bg-amber-500/20 text-amber-300 border border-amber-500/30">
                          Physical Cash Receipt
                        </span>
                      </div>
                      <span className="text-[10px] text-white/50">{e.referenceDoc} • {resolveSastDateParts(e.date || e.createdAt)?.dateStr || e.date}</span>
                    </div>
                    <span className="font-mono font-bold text-amber-400">-{formatCurrency(e.amount)}</span>
                  </div>
                ))}

                {/* Bank Statement Outflows (EFT Payouts, Fees, Payroll) */}
                {scopedBankTxs.filter(bt => bt.type === 'OUTFLOW' || bt.amount < 0).map((bt, idx) => (
                  <div key={`bank-outflow-${idx}`} className="p-3 bg-amber-950/20 border border-amber-500/30 rounded-xl flex items-center justify-between text-xs">
                    <div>
                      <div className="font-bold text-white flex items-center gap-2">
                        <span>{bt.reference || `EFT-${bt.date}`}</span>
                        <span className="text-[9px] px-2 py-0.5 rounded bg-amber-500/30 text-amber-200 border border-amber-400/40 font-mono">
                          {bt.accountCode || '#2010'} Statement Outflow
                        </span>
                      </div>
                      <span className="text-[10px] text-white/60">{bt.description} • {resolveSastDateParts(bt.date || bt.createdAt)?.dateStr || bt.date}</span>
                    </div>
                    <span className="font-mono font-bold text-amber-300">-{formatCurrency(Math.abs(bt.amount))}</span>
                  </div>
                ))}

                {scopedExpenses.length === 0 && scopedBankTxs.filter(bt => bt.type === 'OUTFLOW' || bt.amount < 0).length === 0 && (
                  <p className="text-xs text-white/40 italic p-4 text-center">No cash payments or bank outflows logged in this period.</p>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: GENERAL JOURNAL */}
      {activeBookTab === 'journal' && (
        <div className="bg-[#1c1917]/40 border border-white/10 rounded-[2.5rem] p-6 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-xl font-black text-white italic uppercase tracking-tight flex items-center gap-2">
                <Table className="text-emerald-400" size={20} />
                General Journal (Double-Entry Postings)
              </h3>
              <p className="text-xs text-white/50">
                Chronological list of transactions for {dashboardScope === 'month' ? selectedMonthPackage.period.displayName : 'All Periods'} ensuring Debit = Credit.
              </p>
            </div>
            {scopedBankTxs.length > 0 && (
              <span className="px-3 py-1 rounded-full bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 text-[11px] font-mono">
                {scopedBankTxs.length} Bank Statement Double-Entries Synced
              </span>
            )}
          </div>

          <div className="overflow-x-auto max-h-[500px]">
            <table className="w-full text-left text-xs font-mono">
              <thead>
                <tr className="border-b border-white/10 text-white/40 uppercase text-[10px] font-black">
                  <th className="py-3 px-4">Date</th>
                  <th className="py-3 px-4">Ref #</th>
                  <th className="py-3 px-4">Account Name</th>
                  <th className="py-3 px-4 text-right">Debit (ZAR)</th>
                  <th className="py-3 px-4 text-right">Credit (ZAR)</th>
                  <th className="py-3 px-4">Particulars</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5">
                {dashboardScope === 'month' && selectedMonthPackage.openingBankBalance !== 0 && (
                  <tr className="hover:bg-white/[0.02] bg-emerald-950/20">
                    <td className="py-3 px-4 text-white/60">{selectedMonthPackage.period.startDateStr}</td>
                    <td className="py-3 px-4 text-emerald-300">OBF-000</td>
                    <td className="py-3 px-4 text-white font-bold">1010 Capitec Settled Bank Account (Opening B/F)</td>
                    <td className="py-3 px-4 text-right font-bold text-emerald-400">
                      {selectedMonthPackage.openingBankBalance > 0 ? formatCurrency(selectedMonthPackage.openingBankBalance) : '-'}
                    </td>
                    <td className="py-3 px-4 text-right font-bold text-amber-400">
                      {selectedMonthPackage.openingBankBalance < 0 ? formatCurrency(Math.abs(selectedMonthPackage.openingBankBalance)) : '-'}
                    </td>
                    <td className="py-3 px-4 text-white/60">Continuous bank balance brought forward into {selectedMonthPackage.period.displayName}</td>
                  </tr>
                )}
                {(() => {
                  const journalPeriodDate = dashboardScope === 'month'
                    ? selectedMonthPackage.period.endDateStr
                    : new Date().toLocaleDateString('en-ZA');
                  return (
                    <>
                      <tr className="hover:bg-white/[0.02]">
                        <td className="py-3 px-4 text-white/60">{journalPeriodDate}</td>
                        <td className="py-3 px-4 text-emerald-400">GJ-001</td>
                        <td className="py-3 px-4 text-white font-bold">1000 Bank Account</td>
                        <td className="py-3 px-4 text-right font-bold text-emerald-400">{formatCurrency(accountingSummary.grossCustomerPayments)}</td>
                        <td className="py-3 px-4 text-right text-white/20">-</td>
                        <td className="py-3 px-4 text-white/60">Total Customer Inflows Received</td>
                      </tr>
                      <tr className="hover:bg-white/[0.02]">
                        <td className="py-3 px-4 text-white/60">{journalPeriodDate}</td>
                        <td className="py-3 px-4 text-emerald-400">GJ-001</td>
                        <td className="py-3 px-4 text-white font-bold">4000 Platform Earned Revenue &amp; Fees</td>
                        <td className="py-3 px-4 text-right text-white/20">-</td>
                        <td className="py-3 px-4 text-right font-bold text-emerald-400">{formatCurrency(accountingSummary.totalRevenue)}</td>
                        <td className="py-3 px-4 text-white/60">Service Fees, Commissions, 5% Del &amp; 15% Tip Fees</td>
                      </tr>
                      <tr className="hover:bg-white/[0.02]">
                        <td className="py-3 px-4 text-white/60">{journalPeriodDate}</td>
                        <td className="py-3 px-4 text-amber-400">GJ-002</td>
                        <td className="py-3 px-4 text-white font-bold">1020 Paystack Clearing (Agency Trust Funds)</td>
                        <td className="py-3 px-4 text-right font-bold text-amber-400">{formatCurrency(accountingSummary.driverAgencyPassThrough)}</td>
                        <td className="py-3 px-4 text-right text-white/20">-</td>
                        <td className="py-3 px-4 text-white/60">Contractor Driver 95% Del + 85% Tips Held in Trust</td>
                      </tr>
                      <tr className="hover:bg-white/[0.02]">
                        <td className="py-3 px-4 text-white/60">{journalPeriodDate}</td>
                        <td className="py-3 px-4 text-amber-400">GJ-002</td>
                        <td className="py-3 px-4 text-white font-bold">2010 Driver &amp; Fleet Payables (SARS 3616)</td>
                        <td className="py-3 px-4 text-right text-white/20">-</td>
                        <td className="py-3 px-4 text-right font-bold text-amber-400">{formatCurrency(accountingSummary.driverAgencyPassThrough)}</td>
                        <td className="py-3 px-4 text-white/60">Independent Contractor Thursday Batch Liability (Excl. PAYE)</td>
                      </tr>
                      <tr className="hover:bg-white/[0.02]">
                        <td className="py-3 px-4 text-white/60">{journalPeriodDate}</td>
                        <td className="py-3 px-4 text-blue-400">GJ-003</td>
                        <td className="py-3 px-4 text-white font-bold">5100 Cloud Run Hosting Expense</td>
                        <td className="py-3 px-4 text-right font-bold text-blue-400">{formatCurrency(accountingSummary.cloudRunHostingExpense)}</td>
                        <td className="py-3 px-4 text-right text-white/20">-</td>
                        <td className="py-3 px-4 text-white/60">Google Cloud Run Infrastructure</td>
                      </tr>
                      <tr className="hover:bg-white/[0.02]">
                        <td className="py-3 px-4 text-white/60">{journalPeriodDate}</td>
                        <td className="py-3 px-4 text-blue-400">GJ-003</td>
                        <td className="py-3 px-4 text-white font-bold">1000 Bank Account</td>
                        <td className="py-3 px-4 text-right text-white/20">-</td>
                        <td className="py-3 px-4 text-right font-bold text-blue-400">{formatCurrency(accountingSummary.cloudRunHostingExpense)}</td>
                        <td className="py-3 px-4 text-white/60">Payment for Hosting Charges</td>
                      </tr>
                    </>
                  );
                })()}

                {/* Dynamically Ingested Bank Statement Double-Entries (strictly period-scoped) */}
                {scopedBankTxs.map((bt, idx) => {
                  const isDeposit = bt.type === 'INFLOW' || bt.amount > 0;
                  const amt = Math.abs(bt.amount);
                  const refCode = `GJ-BNK-${String(idx + 1).padStart(3, '0')}`;
                  const txDate = resolveSastDateParts(bt.date || bt.createdAt)?.dateStr || bt.date;
                  return (
                    <React.Fragment key={`gj-bank-${idx}`}>
                      <tr className="hover:bg-white/[0.02] bg-emerald-950/10">
                        <td className="py-3 px-4 text-white/60">{txDate}</td>
                        <td className="py-3 px-4 text-emerald-400">{refCode}</td>
                        <td className="py-3 px-4 text-white font-bold">
                          {isDeposit ? '#1010 Capitec Settled Bank Account' : (bt.accountCode || '#2010 Driver/Vendor Payables')}
                        </td>
                        <td className="py-3 px-4 text-right font-bold text-emerald-400">{formatCurrency(amt)}</td>
                        <td className="py-3 px-4 text-right text-white/20">-</td>
                        <td className="py-3 px-4 text-white/60">{bt.description} (Debit)</td>
                      </tr>
                      <tr className="hover:bg-white/[0.02] bg-amber-950/10">
                        <td className="py-3 px-4 text-white/60">{txDate}</td>
                        <td className="py-3 px-4 text-emerald-400">{refCode}</td>
                        <td className="py-3 px-4 text-white font-bold pl-8">
                          {isDeposit ? (bt.accountCode || '#1020 Paystack Undeposited Clearing') : '#1010 Capitec Settled Bank Account'}
                        </td>
                        <td className="py-3 px-4 text-right text-white/20">-</td>
                        <td className="py-3 px-4 text-right font-bold text-amber-400">{formatCurrency(amt)}</td>
                        <td className="py-3 px-4 text-white/60">{bt.reference || bt.description} (Credit)</td>
                      </tr>
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 4: GENERAL LEDGER */}
      {activeBookTab === 'ledger' && (
        <div className="bg-[#1c1917]/40 border border-white/10 rounded-[2.5rem] p-6 space-y-4">
          <h3 className="text-xl font-black text-white italic uppercase tracking-tight flex items-center gap-2">
            <Layers className="text-emerald-400" size={20} />
            General Ledger (Sorted Accounts)
          </h3>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs font-mono">
              <thead>
                <tr className="border-b border-white/10 text-white/40 uppercase text-[10px] font-black">
                  <th className="py-3 px-4">Code</th>
                  <th className="py-3 px-4">Account Title</th>
                  <th className="py-3 px-4">Category</th>
                  <th className="py-3 px-4 text-right">Debit (ZAR)</th>
                  <th className="py-3 px-4 text-right">Credit (ZAR)</th>
                  <th className="py-3 px-4 text-right">Net Balance</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5">
                {[
                  { code: '1000', title: 'Bank Account (Commercial)', cat: 'Asset', dr: accountingSummary.bankBalance > 0 ? accountingSummary.bankBalance : 0, cr: accountingSummary.bankBalance < 0 ? Math.abs(accountingSummary.bankBalance) : 0, net: accountingSummary.bankBalance },
                  { code: '1100', title: 'Accounts Receivable (Paystack)', cat: 'Asset', dr: accountingSummary.accountsReceivable, cr: 0, net: accountingSummary.accountsReceivable },
                  { code: '2000', title: 'Accounts Payable (Trade)', cat: 'Liability', dr: 0, cr: accountingSummary.accountsPayable, net: -accountingSummary.accountsPayable },
                  { code: '2010', title: 'Driver & Fleet Payables (SARS 3616)', cat: 'Liability', dr: 0, cr: accountingSummary.accruedDriverPayouts, net: -accountingSummary.accruedDriverPayouts },
                  { code: '2100', title: 'SARS PAYE Tax Payable (Salaried Staff)', cat: 'Liability', dr: 0, cr: accountingSummary.payeTaxWithheld, net: -accountingSummary.payeTaxWithheld },
                  { code: '2150', title: 'SARS UIF Payable (2% Staff Only)', cat: 'Liability', dr: 0, cr: accountingSummary.uifTotalDeductions, net: -accountingSummary.uifTotalDeductions },
                  { code: '2200', title: 'SARS VAT Net Payable (Platform Fees)', cat: 'Liability', dr: 0, cr: accountingSummary.vatNetPayable, net: -accountingSummary.vatNetPayable },
                  { code: '3000', title: 'Owner Equity / Retained Profit', cat: 'Equity', dr: 0, cr: accountingSummary.retainedEarnings, net: accountingSummary.retainedEarnings },
                  { code: '4000', title: 'Platform Earned Fees & Commissions', cat: 'Revenue', dr: 0, cr: accountingSummary.totalRevenue, net: accountingSummary.totalRevenue },
                  { code: '5000', title: 'Delivery Promo Subsidies & Fleet Costs', cat: 'Expense', dr: accountingSummary.courierPayoutsExpense, cr: 0, net: accountingSummary.courierPayoutsExpense },
                  { code: '5100', title: 'Google Cloud Run Hosting', cat: 'Expense', dr: accountingSummary.cloudRunHostingExpense, cr: 0, net: accountingSummary.cloudRunHostingExpense },
                  { code: '5200', title: 'Marketing Expenses', cat: 'Expense', dr: accountingSummary.marketingExpense, cr: 0, net: accountingSummary.marketingExpense },
                  { code: '5300', title: 'Salaries & Staff Wages (EMP201)', cat: 'Expense', dr: accountingSummary.salariesAndWages, cr: 0, net: accountingSummary.salariesAndWages },
                  { code: '5400', title: 'Paystack Processing Fees (Platform Net Cost)', cat: 'Expense', dr: accountingSummary.paystackProcessingFees, cr: 0, net: accountingSummary.paystackProcessingFees }
                ].map((row) => (
                  <tr key={row.code} className="hover:bg-white/[0.02]">
                    <td className="py-3 px-4 text-emerald-400 font-bold">{row.code}</td>
                    <td className="py-3 px-4 text-white font-bold">{row.title}</td>
                    <td className="py-3 px-4 text-white/50">{row.cat}</td>
                    <td className="py-3 px-4 text-right text-emerald-300">{row.dr > 0 ? formatCurrency(row.dr) : '-'}</td>
                    <td className="py-3 px-4 text-right text-amber-300">{row.cr > 0 ? formatCurrency(row.cr) : '-'}</td>
                    <td className="py-3 px-4 text-right font-bold text-white">{formatCurrency(row.net)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 5: TRIAL BALANCE */}
      {activeBookTab === 'trial_balance' && (
        <div className="bg-[#1c1917]/40 border border-white/10 rounded-[2.5rem] p-6 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-xl font-black text-white italic uppercase tracking-tight flex items-center gap-2">
              <Award className="text-emerald-400" size={20} />
              Trial Balance (Verification of Debits = Credits)
            </h3>
            <span className="px-3 py-1 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 text-xs font-bold flex items-center gap-1">
              <CheckCircle2 size={12} /> Double-Entry Balanced
            </span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs font-mono">
              <thead>
                <tr className="border-b border-white/10 text-white/40 uppercase text-[10px] font-black">
                  <th className="py-3 px-4">Code</th>
                  <th className="py-3 px-4">Account Title</th>
                  <th className="py-3 px-4 text-right">Debit (ZAR)</th>
                  <th className="py-3 px-4 text-right">Credit (ZAR)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5">
                <tr className="hover:bg-white/[0.02]">
                  <td className="py-3 px-4 text-emerald-400">1000</td>
                  <td className="py-3 px-4 text-white">Bank Account</td>
                  <td className="py-3 px-4 text-right font-bold text-emerald-400">{formatCurrency(accountingSummary.bankBalance)}</td>
                  <td className="py-3 px-4 text-right text-white/20">-</td>
                </tr>
                <tr className="hover:bg-white/[0.02]">
                  <td className="py-3 px-4 text-emerald-400">1100</td>
                  <td className="py-3 px-4 text-white">Accounts Receivable (Paystack)</td>
                  <td className="py-3 px-4 text-right font-bold text-emerald-400">{formatCurrency(accountingSummary.accountsReceivable)}</td>
                  <td className="py-3 px-4 text-right text-white/20">-</td>
                </tr>
                <tr className="hover:bg-white/[0.02]">
                  <td className="py-3 px-4 text-amber-400">2010</td>
                  <td className="py-3 px-4 text-white">Driver &amp; Fleet Payables (SARS 3616)</td>
                  <td className="py-3 px-4 text-right text-white/20">-</td>
                  <td className="py-3 px-4 text-right font-bold text-amber-400">{formatCurrency(accountingSummary.accruedDriverPayouts)}</td>
                </tr>
                <tr className="hover:bg-white/[0.02]">
                  <td className="py-3 px-4 text-amber-400">2100</td>
                  <td className="py-3 px-4 text-white">SARS PAYE Tax Liability (Salaried Staff)</td>
                  <td className="py-3 px-4 text-right text-white/20">-</td>
                  <td className="py-3 px-4 text-right font-bold text-amber-400">{formatCurrency(accountingSummary.payeTaxWithheld)}</td>
                </tr>
                <tr className="hover:bg-white/[0.02]">
                  <td className="py-3 px-4 text-amber-400">2200</td>
                  <td className="py-3 px-4 text-white">SARS VAT Net Liability (Platform Fees)</td>
                  <td className="py-3 px-4 text-right text-white/20">-</td>
                  <td className="py-3 px-4 text-right font-bold text-amber-400">{formatCurrency(accountingSummary.vatNetPayable)}</td>
                </tr>
                <tr className="hover:bg-white/[0.02]">
                  <td className="py-3 px-4 text-blue-400">4000</td>
                  <td className="py-3 px-4 text-white">Platform Earned Fees &amp; Commissions</td>
                  <td className="py-3 px-4 text-right text-white/20">-</td>
                  <td className="py-3 px-4 text-right font-bold text-blue-400">{formatCurrency(accountingSummary.totalRevenue)}</td>
                </tr>
                <tr className="hover:bg-white/[0.02]">
                  <td className="py-3 px-4 text-purple-400">5000</td>
                  <td className="py-3 px-4 text-white">Operating Expenses Total</td>
                  <td className="py-3 px-4 text-right font-bold text-purple-400">{formatCurrency(accountingSummary.totalExpenses)}</td>
                  <td className="py-3 px-4 text-right text-white/20">-</td>
                </tr>
              </tbody>
              <tfoot>
                <tr className="border-t-2 border-emerald-500/50 font-black text-sm text-emerald-400 bg-emerald-500/10">
                  <td colSpan={2} className="py-4 px-4 uppercase italic">TOTAL TRIAL BALANCE</td>
                  <td className="py-4 px-4 text-right">{formatCurrency(accountingSummary.bankBalance + accountingSummary.accountsReceivable + accountingSummary.totalExpenses)}</td>
                  <td className="py-4 px-4 text-right">{formatCurrency(accountingSummary.accruedDriverPayouts + accountingSummary.payeTaxWithheld + accountingSummary.vatNetPayable + accountingSummary.totalRevenue)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>
      )}

      {/* TAB 6: INCOME STATEMENT (P&L) */}
      {activeBookTab === 'pnl' && (
        <div className="bg-[#1c1917]/40 border border-white/10 rounded-[2.5rem] p-6 space-y-6">
          <h3 className="text-xl font-black text-white italic uppercase tracking-tight flex items-center gap-2">
            <Percent className="text-emerald-400" size={20} />
            Income Statement / Profit & Loss (P&L)
          </h3>

          <div className="bg-[#0d0a09] border border-stone-800 rounded-2xl p-6 font-mono text-xs space-y-4 max-w-3xl">
            <div className="border-b border-white/10 pb-2 flex justify-between font-bold text-emerald-400">
              <span>PLATFORM EARNED REVENUE (TAXABLE TURNOVER)</span>
              <span>AMOUNT (ZAR)</span>
            </div>
            <div className="flex justify-between text-white/80">
              <span>Platform Service Fees (R2.70 &lt;R50 / R3.00 R50+)</span>
              <span>{formatCurrency(accountingSummary.platformServiceFees)}</span>
            </div>
            <div className="flex justify-between text-white/80">
              <span>Platform 5% Delivery Fee Share (Online, COD &amp; In-House &gt;R10)</span>
              <span>{formatCurrency(accountingSummary.deliveryFeesRevenue)}</span>
            </div>
            <div className="flex justify-between text-white/80">
              <span>Merchant Commission Revenue (7%–9% / 5%–6.9% + 10% Extras)</span>
              <span>{formatCurrency(accountingSummary.merchantCommissions)}</span>
            </div>
            <div className="flex justify-between text-white/80">
              <span>Platform Tip Fees Revenue (15%)</span>
              <span>{formatCurrency(accountingSummary.platformTipFees)}</span>
            </div>
            <div className="flex justify-between font-black text-white pt-2 border-t border-white/10">
              <span>TOTAL PLATFORM EARNED REVENUE</span>
              <span className="text-emerald-400">{formatCurrency(accountingSummary.totalRevenue)}</span>
            </div>

            <div className="pt-4 border-b border-white/10 pb-2 flex justify-between font-bold text-amber-400">
              <span>LESS: PLATFORM SUBSIDIES &amp; DIRECT COSTS</span>
              <span></span>
            </div>
            <div className="flex justify-between text-white/80">
              <span>Delivery Promo Subsidies &amp; Direct Fleet Costs</span>
              <span>-{formatCurrency(accountingSummary.courierPayoutsExpense)}</span>
            </div>
            <div className="flex justify-between font-black text-white pt-2 border-t border-white/10">
              <span>GROSS PLATFORM MARGIN</span>
              <span className="text-amber-400">{formatCurrency(accountingSummary.grossProfit)}</span>
            </div>

            <div className="pt-4 border-b border-white/10 pb-2 flex justify-between font-bold text-blue-400">
              <span>LESS: OPERATING EXPENSES</span>
              <span></span>
            </div>
            <div className="flex justify-between text-white/80">
              <span>Google Cloud Run Infrastructure &amp; Hosting</span>
              <span>-{formatCurrency(accountingSummary.cloudRunHostingExpense)}</span>
            </div>
            <div className="flex justify-between text-white/80">
              <span>Marketing &amp; Brand Advertising</span>
              <span>-{formatCurrency(accountingSummary.marketingExpense)}</span>
            </div>
            <div className="flex justify-between text-white/80">
              <span>Salaried Staff Wages &amp; Allowances (#2020 EMP201)</span>
              <span>-{formatCurrency(accountingSummary.salariesAndWages)}</span>
            </div>
            <div className="flex justify-between text-white/80">
              <span>Paystack Processing Fees (Platform Net Cost)</span>
              <span>-{formatCurrency(accountingSummary.paystackProcessingFees)}</span>
            </div>

            <div className="flex justify-between font-black text-white pt-2 border-t border-white/10">
              <span>NET OPERATING PROFIT BEFORE TAX</span>
              <span className="text-blue-400">{formatCurrency(accountingSummary.netOperatingProfitBeforeTax)}</span>
            </div>
            <div className="flex justify-between text-amber-300/80">
              <span>Estimated SARS Corporate Income Tax (27%)</span>
              <span>-{formatCurrency(accountingSummary.estimatedCorporateTax27Percent)}</span>
            </div>

            <div className="flex justify-between font-black text-base text-emerald-400 pt-3 border-t-2 border-emerald-500/50 bg-emerald-500/10 p-3 rounded-xl">
              <span>NET PROFIT AFTER TAX</span>
              <span>{formatCurrency(accountingSummary.netProfitAfterTax)}</span>
            </div>

            <div className="mt-4 p-3 rounded-xl bg-stone-900/90 border border-white/10 space-y-1.5 text-[11px] text-white/60">
              <div className="font-bold text-amber-300 uppercase tracking-wider text-[10px]">
                Non-Taxable Agency Pass-Through Memo (Excluded from P&amp;L &amp; SARS Turnover)
              </div>
              <div className="flex justify-between">
                <span>Restaurant Paystack Subaccount Splits (Settled Direct to Merchants):</span>
                <span className="text-white/90 font-bold">{formatCurrency(accountingSummary.restaurantSubaccountPassThrough)}</span>
              </div>
              <div className="flex justify-between">
                <span>Independent Contractor Drivers #2010 SARS 3616 (95% Del + 85% Tip - 5% COD):</span>
                <span className="text-white/90 font-bold">{formatCurrency(accountingSummary.driverAgencyPassThrough)}</span>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 7: BALANCE SHEET */}
      {activeBookTab === 'balance_sheet' && (
        <div className="bg-[#1c1917]/40 border border-white/10 rounded-[2.5rem] p-6 space-y-6">
          <h3 className="text-xl font-black text-white italic uppercase tracking-tight flex items-center gap-2">
            <Building className="text-emerald-400" size={20} />
            Statement of Financial Position (Balance Sheet)
          </h3>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6 max-w-4xl">
            {/* Assets */}
            <div className="bg-[#0d0a09] border border-stone-800 rounded-2xl p-5 font-mono text-xs space-y-3">
              <h4 className="font-bold text-emerald-400 text-sm border-b border-white/10 pb-2">ASSETS</h4>
              <div className="flex justify-between text-white/80">
                <span>#1010 Capitec Settled Bank Account</span>
                <span>{formatCurrency(accountingSummary.bankBalance)}</span>
              </div>
              <div className="flex justify-between text-white/80">
                <span>#1020 Paystack Undeposited Clearing Account</span>
                <span>{formatCurrency(accountingSummary.accountsReceivable)}</span>
              </div>
              <div className="flex justify-between font-black text-emerald-400 pt-2 border-t border-white/10 text-sm">
                <span>TOTAL ASSETS</span>
                <span>{formatCurrency(accountingSummary.bankBalance + accountingSummary.accountsReceivable)}</span>
              </div>
            </div>

            {/* Liabilities & Equity */}
            <div className="bg-[#0d0a09] border border-stone-800 rounded-2xl p-5 font-mono text-xs space-y-3">
              <h4 className="font-bold text-amber-400 text-sm border-b border-white/10 pb-2">LIABILITIES & EQUITY</h4>
              <div className="flex justify-between text-white/80">
                <span>#2010 Driver & Fleet Payables (SARS 3616)</span>
                <span>{formatCurrency(accountingSummary.accruedDriverPayouts)}</span>
              </div>
              <div className="flex justify-between text-white/80">
                <span>#2020 Salaried Staff Payroll (SARS EMP201)</span>
                <span>{formatCurrency(accountingSummary.salariedStaffPayrollLiability)}</span>
              </div>
              <div className="flex justify-between text-white/80">
                <span>#2100 SARS PAYE Tax Payable</span>
                <span>{formatCurrency(accountingSummary.payeTaxWithheld)}</span>
              </div>
              <div className="flex justify-between text-white/80">
                <span>#2200 SARS VAT Net Payable</span>
                <span>{formatCurrency(accountingSummary.vatNetPayable)}</span>
              </div>
              <div className="flex justify-between text-white/80">
                <span>#3000 Retained Earnings (Equity)</span>
                <span>{formatCurrency(accountingSummary.retainedEarnings)}</span>
              </div>
              <div className="flex justify-between font-black text-amber-400 pt-2 border-t border-white/10 text-sm">
                <span>TOTAL LIABILITIES & EQUITY</span>
                <span>{formatCurrency(accountingSummary.accruedDriverPayouts + accountingSummary.salariedStaffPayrollLiability + accountingSummary.payeTaxWithheld + accountingSummary.vatNetPayable + accountingSummary.retainedEarnings)}</span>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 8: SARS TAX RETURNS */}
      {activeBookTab === 'sars_tax' && (
        <div className="space-y-6">
          <SarsTaxCompliancePanel 
            orders={scopedSettlementAndCodOrders} 
            expenses={accountingSummary.expenseRecords} 
            payrollRecords={accountingSummary.payrollRecords}
            bankTxs={accountingSummary.bankRecords}
            deliveryPricing={deliveryPricing}
          />

          <div className="bg-[#1c1917]/40 border border-white/10 rounded-[2.5rem] p-6 space-y-6">
            <div className="flex items-center justify-between">
              <h3 className="text-xl font-black text-white italic uppercase tracking-tight flex items-center gap-2">
                <ShieldCheck className="text-emerald-400" size={20} />
                SARS eFiling Tax Returns Breakdown
              </h3>
            <span className="px-3 py-1 rounded-full bg-emerald-500/20 text-emerald-300 text-xs font-bold border border-emerald-500/30">
              Format Compatible with SARS eFiling
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6 max-w-4xl font-mono text-xs">
            {/* EMP201 Return */}
            <div className="bg-[#0d0a09] border border-stone-800 rounded-2xl p-5 space-y-3">
              <h4 className="font-bold text-emerald-400 text-sm border-b border-white/10 pb-2">
                SARS EMP201 RETURN (PAYROLL TAXES)
              </h4>
              <div className="flex justify-between text-white/80">
                <span>4018 - PAYE (Employees Income Tax)</span>
                <span className="font-bold text-white">{formatCurrency(accountingSummary.payeTaxWithheld)}</span>
              </div>
              <div className="flex justify-between text-white/80">
                <span>4141 - UIF Employee Contribution (1%)</span>
                <span>{formatCurrency(accountingSummary.uifTotalDeductions / 2)}</span>
              </div>
              <div className="flex justify-between text-white/80">
                <span>4142 - UIF Employer Contribution (1%)</span>
                <span>{formatCurrency(accountingSummary.uifTotalDeductions / 2)}</span>
              </div>
              <div className="flex justify-between text-white/80">
                <span>4120 - Skills Development Levy (SDL 1%)</span>
                <span>{formatCurrency(accountingSummary.sdlTaxLiability)}</span>
              </div>
              <div className="flex justify-between font-black text-emerald-400 pt-2 border-t border-white/10 text-sm">
                <span>TOTAL EMP201 DUE TO SARS</span>
                <span>{formatCurrency(accountingSummary.payeTaxWithheld + accountingSummary.uifTotalDeductions + accountingSummary.sdlTaxLiability)}</span>
              </div>
            </div>

            {/* VAT201 Return */}
            <div className="bg-[#0d0a09] border border-stone-800 rounded-2xl p-5 space-y-3">
              <h4 className="font-bold text-amber-400 text-sm border-b border-white/10 pb-2">
                SARS VAT201 RETURN (VALUE ADDED TAX @ 15%)
              </h4>
              <div className="flex justify-between text-white/80">
                <span>Standard Output VAT (15% on Revenue)</span>
                <span className="font-bold text-white">{formatCurrency(accountingSummary.vatOutput15Percent)}</span>
              </div>
              <div className="flex justify-between text-white/80">
                <span>Less: Input VAT (15% on Expenses)</span>
                <span className="text-amber-400">-{formatCurrency(accountingSummary.vatInput15Percent)}</span>
              </div>
              <div className="flex justify-between font-black text-amber-400 pt-2 border-t border-white/10 text-sm">
                <span>NET VAT PAYABLE TO SARS</span>
                <span>{formatCurrency(accountingSummary.vatNetPayable)}</span>
              </div>
            </div>
          </div>
        </div>
      </div>
      )}

      {/* OWNER PORTAL: EXPENSE LOGGER */}
      {activeBookTab === 'owner_logger' && (
        <div className="bg-[#1c1917]/60 border border-amber-500/30 rounded-[2.5rem] p-6 md:p-8 space-y-6">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div>
              <div className="flex items-center gap-2 mb-1">
                <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-widest bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
                  H2H SFTP Automated Mode Active
                </span>
                <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-widest bg-amber-500/10 text-amber-300 border border-amber-500/20">
                  Physical Cash Handled Receipts Logger
                </span>
              </div>
              <h3 className="text-2xl font-black text-white italic uppercase tracking-tight flex items-center gap-2">
                <Plus className="text-amber-400" size={24} />
                Owner Portal: Physical Cash Receipts & Expense Logger
              </h3>
              <p className="text-xs text-white/60 mt-1">
                With H2H bank feeds active, electronic bank transactions auto-sync. Use this logger <strong className="text-white">only for physical cash receipts</strong> (COD cash, physical vendor payouts, petty cash).
              </p>
            </div>

            <div className="px-3 py-1.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-400 text-xs font-bold flex items-center gap-1.5">
              <ShieldCheck size={16} />
              <span>Anti-Duplication Active</span>
            </div>
          </div>

          <form onSubmit={handleAddExpense} className="grid grid-cols-1 md:grid-cols-2 gap-6 bg-[#0d0a09] p-6 rounded-2xl border border-stone-800">
            <div className="space-y-2">
              <label className="text-[11px] font-bold uppercase text-white/70 block">Transaction Type</label>
              <select
                value={expenseForm.paymentMethod}
                onChange={(e) => setExpenseForm({ ...expenseForm, paymentMethod: e.target.value })}
                className="w-full bg-stone-900 border border-stone-800 rounded-xl px-4 py-2.5 text-xs text-white focus:outline-none focus:border-amber-500 font-bold"
              >
                <option value="Physical Cash Handled Receipt">Physical Cash Handled Receipt (Manual Upload Required)</option>
                <option value="Cash-on-Delivery (COD) Handover">Cash-on-Delivery (COD) Handover</option>
                <option value="Petty Cash Voucher">Petty Cash Voucher</option>
                <option value="Electronic Bank Payment (Auto-Ingested via H2H SFTP)">Electronic Bank Payment (Auto-Ingested via H2H SFTP)</option>
              </select>
            </div>

            <div className="space-y-2">
              <label className="text-[11px] font-bold uppercase text-white/70 block">Category</label>
              <select
                value={expenseForm.category}
                onChange={(e) => setExpenseForm({ ...expenseForm, category: e.target.value })}
                className="w-full bg-stone-900 border border-stone-800 rounded-xl px-4 py-2.5 text-xs text-white focus:outline-none focus:border-amber-500"
              >
                <option value="office">Office & Administration Cash</option>
                <option value="marketing">Marketing & Cash Promotion</option>
                <option value="cloud_run">Google Cloud Run / Infrastructure</option>
                <option value="software">Software Subscriptions</option>
                <option value="utilities">Utilities & Fuel Cash</option>
                <option value="other">Other Cash Expenditure</option>
              </select>
            </div>

            <div className="space-y-2">
              <label className="text-[11px] font-bold uppercase text-white/70 block">Vendor / Supplier Name</label>
              <input
                type="text"
                placeholder="Local Supplier / Courier Cash Payout / Vendor"
                value={expenseForm.vendor}
                onChange={(e) => setExpenseForm({ ...expenseForm, vendor: e.target.value })}
                className="w-full bg-stone-900 border border-stone-800 rounded-xl px-4 py-2.5 text-xs text-white focus:outline-none focus:border-amber-500"
                required
              />
            </div>

            <div className="space-y-2">
              <label className="text-[11px] font-bold uppercase text-white/70 block">Reference / Receipt #</label>
              <input
                type="text"
                placeholder="CSH-REC-100293"
                value={expenseForm.referenceDoc}
                onChange={(e) => setExpenseForm({ ...expenseForm, referenceDoc: e.target.value })}
                className="w-full bg-stone-900 border border-stone-800 rounded-xl px-4 py-2.5 text-xs text-white font-mono focus:outline-none focus:border-amber-500"
                required
              />
            </div>

            <div className="space-y-2 md:col-span-2">
              <label className="text-[11px] font-bold uppercase text-white/70 block">Expense Description</label>
              <input
                type="text"
                placeholder="Physical cash receipt for office supplies, petrol, or courier petty cash"
                value={expenseForm.description}
                onChange={(e) => setExpenseForm({ ...expenseForm, description: e.target.value })}
                className="w-full bg-stone-900 border border-stone-800 rounded-xl px-4 py-2.5 text-xs text-white focus:outline-none focus:border-amber-500"
                required
              />
            </div>

            <div className="space-y-2">
              <label className="text-[11px] font-bold uppercase text-white/70 block">Total Amount (ZAR)</label>
              <input
                type="number"
                step="0.01"
                placeholder="250.00"
                value={expenseForm.amount}
                onChange={(e) => setExpenseForm({ ...expenseForm, amount: e.target.value })}
                className="w-full bg-stone-900 border border-stone-800 rounded-xl px-4 py-2.5 text-xs text-white font-mono font-bold focus:outline-none focus:border-amber-500"
                required
              />
            </div>

            <div className="space-y-2">
              <label className="text-[11px] font-bold uppercase text-white/70 block">Cash Receipt Screenshot / Photo</label>
              <div className="flex items-center gap-3">
                <input
                  type="file"
                  accept="image/*"
                  onChange={handleImageUpload}
                  className="hidden"
                  id="receipt-upload"
                />
                <label
                  htmlFor="receipt-upload"
                  className="px-4 py-2.5 rounded-xl bg-white/10 hover:bg-white/20 text-white text-xs font-bold cursor-pointer transition-all flex items-center gap-2 border border-white/10"
                >
                  <Upload size={14} /> Upload Cash Receipt
                </label>
                {receiptImage && (
                  <span className="text-xs text-emerald-400 font-bold flex items-center gap-1">
                    <CheckCircle2 size={12} /> Image Ready
                  </span>
                )}
              </div>
            </div>

            {/* Real-time Deduplication Banner */}
            {duplicateWarning ? (
              <div className="md:col-span-2 p-3.5 rounded-xl bg-amber-500/15 border border-amber-500/40 text-amber-300 text-xs font-semibold flex items-center gap-2">
                <AlertTriangle size={16} className="shrink-0 text-amber-400" />
                <span>{duplicateWarning}</span>
              </div>
            ) : expenseForm.amount ? (
              <div className="md:col-span-2 p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-400 text-xs font-semibold flex items-center gap-2">
                <ShieldCheck size={16} className="shrink-0 text-emerald-400" />
                <span>Deduplication Check Passed: No matching transaction found in ledger or H2H feed. Unique cash receipt.</span>
              </div>
            ) : null}

            <div className="md:col-span-2">
              <button
                type="submit"
                disabled={isSubmittingExpense}
                className="w-full py-3 rounded-xl bg-amber-500 hover:bg-amber-400 text-stone-950 font-black text-xs uppercase tracking-wider transition-all flex items-center justify-center gap-2 shadow-lg shadow-amber-500/20 disabled:opacity-50"
              >
                {isSubmittingExpense ? <RefreshCw className="animate-spin" size={14} /> : <Plus size={16} />}
                Record Physical Cash Expense in Journal
              </button>
            </div>
          </form>
        </div>
      )}

      {/* OWNER PORTAL: CAPITEC BANK STATEMENT RECONCILIATION & SHA-256 IDEMPOTENCY ENGINE */}
      {activeBookTab === 'bank_scanner' && (
        <div className="bg-[#1c1917]/60 border border-emerald-500/30 rounded-[2.5rem] p-6 md:p-8 space-y-6">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div>
              <div className="flex flex-wrap items-center gap-2 mb-1">
                <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-widest bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
                  Capitec Business (Branch 470010)
                </span>
                <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-widest bg-amber-500/10 text-amber-300 border border-amber-500/20">
                  Zero-Duplicate SHA-256 Idempotency
                </span>
                <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-widest bg-blue-500/10 text-blue-300 border border-blue-500/20">
                  0.00 ZAR Variance Threshold
                </span>
              </div>
              <h3 className="text-2xl font-black text-white italic uppercase tracking-tight flex items-center gap-2">
                <Landmark className="text-emerald-400" size={24} />
                Capitec Bank Statement Reconciliation Engine
              </h3>
              <p className="text-xs text-white/60 mt-1 max-w-3xl">
                Operates under strict Capitec SME tier constraints: manual PDF/CSV statement ingestion or bidirectional ERP payload sync. Deterministic SHA-256 idempotency prevents duplicate ledger postings, and closing balances are verified against the 0.00 ZAR discrepancy threshold.
              </p>
            </div>

            <div className="px-3.5 py-2 rounded-xl bg-[#0d0a09] border border-stone-800 text-xs text-emerald-400 font-mono flex items-center gap-2">
              <ShieldCheck size={14} />
              <span>Idempotency Engine: Active</span>
            </div>
          </div>

          {/* Operational Protocol Directive Cards */}
          <div className="grid grid-cols-1 md:grid-cols-4 gap-4 text-xs">
            <div className="bg-stone-900/80 p-4 rounded-2xl border border-stone-800 space-y-1.5">
              <span className="text-[10px] font-black uppercase text-emerald-400 tracking-wider flex items-center gap-1.5">
                <Landmark size={12} /> SME Account Constraints
              </span>
              <p className="text-white/70 text-[11px] leading-relaxed">
                Primary Operating Account: <strong className="text-white">Capitec Business (Branch 470010)</strong>. Direct H2H / Open Banking API is not supported on this SME tier. Ingested via PDF/CSV imports or ERP sync payloads.
              </p>
            </div>

            <div className="bg-stone-900/80 p-4 rounded-2xl border border-stone-800 space-y-1.5">
              <span className="text-[10px] font-black uppercase text-amber-400 tracking-wider flex items-center gap-1.5">
                <Clock size={12} /> Cutoff & Payout Cadence
              </span>
              <p className="text-white/70 text-[11px] leading-relaxed">
                Driver weekly invoice cutoff: <strong className="text-white">Thursday at 23:59 CAT</strong>. Payout executed Friday morning via Capitec CSV Bulk EFT. Paystack gateway settles via T+1 SARB business day schedule.
              </p>
            </div>

            <div className="bg-stone-900/80 p-4 rounded-2xl border border-stone-800 space-y-1.5">
              <span className="text-[10px] font-black uppercase text-blue-400 tracking-wider flex items-center gap-1.5">
                <ShieldCheck size={12} /> SHA-256 Idempotency
              </span>
              <p className="text-white/70 text-[11px] leading-relaxed">
                Deterministic fingerprint: <code className="text-emerald-300 text-[10px]">SHA256(Date_Desc_Ref_Amt_Bal)</code>. Matches are tagged as <span className="text-emerald-400 font-bold">VERIFIED_MATCH</span> with 0 duplicate ledger creation.
              </p>
            </div>

            <div className="bg-stone-900/80 p-4 rounded-2xl border border-stone-800 space-y-1.5">
              <span className="text-[10px] font-black uppercase text-purple-400 tracking-wider flex items-center gap-1.5">
                <Award size={12} /> 0.00 ZAR Discrepancy Rule
              </span>
              <p className="text-white/70 text-[11px] leading-relaxed">
                Verified Closing Balance MUST equal: <code className="text-[10px] text-purple-200">(Starting Cash + Paystack - Fleet EFT - Payroll - Fees)</code>. Discrepancy threshold: <strong>0.00 ZAR</strong>.
              </p>
            </div>
          </div>

          {/* Strict Bank Balance Equation Verification Audit Card */}
          <div className="bg-[#0d0a09] border border-stone-800 p-6 rounded-2xl space-y-5">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-stone-800 pb-4">
              <div>
                <h4 className="text-sm font-black text-white uppercase italic tracking-wide flex items-center gap-2">
                  <CheckCircle2 className="text-emerald-400" size={16} />
                  Bank Balance Equation Verification Audit
                </h4>
                <p className="text-[11px] text-white/50">
                  Equation: Verified Closing Balance = Starting Cash + Settled Paystack Batches - Fleet EFT Outflows - Staff Payroll - Bank Fees
                </p>
              </div>

              <div className="flex items-center gap-3 flex-wrap">
                <div className="flex items-center gap-2">
                  <span className="text-[10px] text-white/60 uppercase font-bold">Starting Cash:</span>
                  <input
                    type="number"
                    step="0.01"
                    value={startingCashInput}
                    onChange={(e) => setStartingCashInput(e.target.value)}
                    className="w-24 bg-stone-900 border border-stone-700 rounded-lg px-2.5 py-1 text-xs text-white font-mono focus:border-[#f58220] outline-none"
                    placeholder="0.00"
                  />
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-[10px] text-white/60 uppercase font-bold">Actual Statement Closing Bal:</span>
                  <input
                    type="number"
                    step="0.01"
                    value={actualClosingBalanceInput}
                    onChange={(e) => setActualClosingBalanceInput(e.target.value)}
                    className="w-28 bg-stone-900 border border-stone-700 rounded-lg px-2.5 py-1 text-xs text-white font-mono focus:border-[#f58220] outline-none"
                    placeholder="Auto or ZAR"
                  />
                </div>
                <button
                  type="button"
                  onClick={handleReconcileAuditSubmit}
                  disabled={isSavingAudit}
                  className="px-4 py-1.5 bg-[#f58220] hover:bg-amber-600 text-stone-950 font-black text-xs uppercase tracking-wider rounded-lg shadow-md transition-all flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  {isSavingAudit ? <Loader2 size={14} className="animate-spin" /> : <CheckCircle2 size={14} />}
                  <span>Submit & Reconcile Audit</span>
                </button>
              </div>
            </div>

            {auditSaveNotice && (
              <div className="p-3 rounded-xl bg-emerald-500/20 border border-emerald-500/40 text-emerald-300 text-xs font-bold flex items-center gap-2 animate-in fade-in duration-200">
                <CheckCircle2 size={16} className="text-emerald-400 shrink-0" />
                <span>{auditSaveNotice}</span>
              </div>
            )}

            {/* Equation Breakdown Grid */}
            {(() => {
              const capitalInflows = allTimeAccountingSummary.reconciliationAudit.ownerCapitalDeposits || 0;
              const parsedStarting = parseFloat(startingCashInput) || 0;
              const expectedBal = parsedStarting + capitalInflows + allTimeAccountingSummary.reconciliationAudit.settledPaystackBatches - allTimeAccountingSummary.reconciliationAudit.fleetSubcontractorEFTOutflows - allTimeAccountingSummary.reconciliationAudit.staffPayrollOutflows - allTimeAccountingSummary.reconciliationAudit.bankAndSpeedpointFees;
              const actualBal = actualClosingBalanceInput !== '' ? (parseFloat(actualClosingBalanceInput) || 0) : allTimeAccountingSummary.reconciliationAudit.actualStatementClosingBalance;
              const variance = Number((actualBal - expectedBal).toFixed(2));
              const isBalanced = Math.abs(variance) <= 0.01;
              const minReserveHold = 150.00;
              const spendableAvailable = Math.max(0, Number((actualBal - minReserveHold).toFixed(2)));

              return (
                <div className="space-y-4">
                  <div className="grid grid-cols-2 md:grid-cols-7 gap-3 font-mono text-xs">
                    <div className="bg-stone-900/60 p-3 rounded-xl border border-stone-800/80 space-y-1">
                      <span className="text-[9px] uppercase font-bold text-white/50 block">Starting Cash</span>
                      <span className="text-sm font-bold text-white">{formatCurrency(parsedStarting)}</span>
                    </div>
                    {capitalInflows > 0 && (
                      <div className="bg-stone-900/60 p-3 rounded-xl border border-stone-800/80 space-y-1">
                        <span className="text-[9px] uppercase font-bold text-teal-400 block">(+) Capital / Loans (#3000)</span>
                        <span className="text-sm font-bold text-teal-300">+{formatCurrency(capitalInflows)}</span>
                      </div>
                    )}
                    <div className="bg-stone-900/60 p-3 rounded-xl border border-stone-800/80 space-y-1">
                      <span className="text-[9px] uppercase font-bold text-emerald-400 block">(+) Paystack Batches (#1020)</span>
                      <span className="text-sm font-bold text-emerald-400">+{formatCurrency(allTimeAccountingSummary.reconciliationAudit.settledPaystackBatches)}</span>
                    </div>
                    <div className="bg-stone-900/60 p-3 rounded-xl border border-stone-800/80 space-y-1">
                      <span className="text-[9px] uppercase font-bold text-amber-400 block">(-) Fleet Subcontractors (#2010)</span>
                      <span className="text-sm font-bold text-amber-400">-{formatCurrency(allTimeAccountingSummary.reconciliationAudit.fleetSubcontractorEFTOutflows)}</span>
                    </div>
                    <div className="bg-stone-900/60 p-3 rounded-xl border border-stone-800/80 space-y-1">
                      <span className="text-[9px] uppercase font-bold text-blue-400 block">(-) Staff Payroll (#2020)</span>
                      <span className="text-sm font-bold text-blue-400">-{formatCurrency(allTimeAccountingSummary.reconciliationAudit.staffPayrollOutflows)}</span>
                    </div>
                    <div className="bg-stone-900/60 p-3 rounded-xl border border-stone-800/80 space-y-1">
                      <span className="text-[9px] uppercase font-bold text-purple-400 block">(-) Bank Fees (#6010)</span>
                      <span className="text-sm font-bold text-purple-400">-{formatCurrency(allTimeAccountingSummary.reconciliationAudit.bankAndSpeedpointFees)}</span>
                    </div>
                    <div className="bg-emerald-950/40 p-3 rounded-xl border border-emerald-500/30 space-y-1 col-span-2 md:col-span-1">
                      <span className="text-[9px] uppercase font-black text-emerald-300 block">(=) Expected Closing Bal</span>
                      <span className="text-sm font-black text-emerald-400">
                        {formatCurrency(expectedBal)}
                      </span>
                    </div>
                  </div>

                  {isBalanced ? (
                    <div className="space-y-3">
                      <div className="p-4 rounded-xl bg-emerald-500/10 border border-emerald-500/40 text-emerald-300 flex flex-col md:flex-row md:items-center justify-between gap-3 text-xs">
                        <div className="flex items-center gap-2.5">
                          <CheckCircle2 size={20} className="shrink-0 text-emerald-400" />
                          <div>
                            <strong className="text-white text-sm">RECONCILIATION VERIFIED: DEPARTMENT LEDGER FULLY BALANCED (0.00 ZAR VARIANCE)</strong>
                            <p className="text-[11px] text-emerald-300/80 mt-0.5 leading-relaxed">
                              Verified Bank Statement Opening ({formatCurrency(parsedStarting)}) {capitalInflows > 0 ? `+ Founder Capital (${formatCurrency(capitalInflows)}) ` : ''}+ Paystack Inflows ({formatCurrency(allTimeAccountingSummary.reconciliationAudit.settledPaystackBatches)}) - Outflows ({formatCurrency(allTimeAccountingSummary.reconciliationAudit.fleetSubcontractorEFTOutflows + allTimeAccountingSummary.reconciliationAudit.staffPayrollOutflows + allTimeAccountingSummary.reconciliationAudit.bankAndSpeedpointFees)}) = Closing Balance ({formatCurrency(actualBal)}) with 0.00 ZAR variance.
                            </p>
                          </div>
                        </div>
                        <div className="px-3 py-1 rounded-lg bg-emerald-500/20 text-emerald-300 font-mono font-bold shrink-0 text-center">
                          Variance: R 0.00
                        </div>
                      </div>

                      {/* Spendable Available Balance vs Bank Reserve Hold Explanation */}
                      <div className="grid grid-cols-1 md:grid-cols-3 gap-3 font-mono text-xs">
                        <div className="bg-stone-900/80 p-3 rounded-xl border border-stone-800 flex items-center justify-between">
                          <div>
                            <span className="text-[9px] uppercase font-bold text-white/50 block">Statement Closing Balance</span>
                            <span className="text-sm font-bold text-white">{formatCurrency(actualBal)}</span>
                          </div>
                          <Landmark size={18} className="text-white/40" />
                        </div>

                        <div className="bg-stone-900/80 p-3 rounded-xl border border-amber-500/30 flex items-center justify-between">
                          <div>
                            <span className="text-[9px] uppercase font-bold text-amber-400 block">Bank Minimum Reserve Hold</span>
                            <span className="text-sm font-bold text-amber-300">{formatCurrency(minReserveHold)}</span>
                            <span className="text-[9px] text-amber-400/80 block mt-0.5">Account retention hold — NOT an expense</span>
                          </div>
                          <ShieldCheck size={18} className="text-amber-400/60" />
                        </div>

                        <div className="bg-emerald-950/40 p-3 rounded-xl border border-emerald-500/40 flex items-center justify-between">
                          <div>
                            <span className="text-[9px] uppercase font-black text-emerald-400 block">Spendable Available Balance</span>
                            <span className="text-sm font-black text-emerald-300">{formatCurrency(spendableAvailable)}</span>
                            <span className="text-[9px] text-emerald-400/80 block mt-0.5">Funds available for business ops &amp; fees</span>
                          </div>
                          <CheckCircle2 size={18} className="text-emerald-400" />
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="p-4 rounded-xl bg-red-500/15 border border-red-500/40 text-red-300 flex flex-col md:flex-row md:items-center justify-between gap-3 text-xs">
                      <div className="flex items-center gap-2.5">
                        <AlertTriangle size={20} className="shrink-0 text-red-400" />
                        <div>
                          <strong className="text-white text-sm">VARIANCE ALERT: DISCREPANCY DETECTED</strong>
                          <p className="text-[11px] text-red-300/80 mt-0.5">
                            Discrepancy of {formatCurrency(Math.abs(variance))} detected between Actual Bank Statement ({formatCurrency(actualBal)}) and Expected Books ({formatCurrency(expectedBal)}). Threshold of 0.00 ZAR breached.
                          </p>
                        </div>
                      </div>
                      <div className="px-3 py-1 rounded-lg bg-red-500/20 text-red-300 font-mono font-bold shrink-0 text-center">
                        Discrepancy: {formatCurrency(variance)}
                      </div>
                    </div>
                  )}
                </div>
              );
            })()}
          </div>

          {/* Statement File Upload (PDF, CSV, TXT) Dropzone & File Picker */}
          <div className="space-y-3">
            <div className="flex items-center justify-between flex-wrap gap-2">
              <label className="text-xs font-bold uppercase tracking-wider text-white/70 block flex items-center gap-1.5">
                <Upload size={14} className="text-emerald-400" />
                Upload Official Bank Statement Document (PDF or CSV):
              </label>
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={handleResetBankLedger}
                  className="px-3 py-1 bg-red-500/20 hover:bg-red-500/30 text-red-300 border border-red-500/30 rounded-lg text-[10px] font-bold uppercase tracking-wider flex items-center gap-1 transition-all cursor-pointer"
                  title="Clear all recorded statement transactions from past days for a clean slate"
                >
                  <Trash2 size={12} />
                  <span>Clear Past 5 Days & Accounting Ledger</span>
                </button>
                <span className="text-[11px] text-white/40">
                  Supports Capitec, FNB, Standard Bank, Absa, Nedbank
                </span>
              </div>
            </div>

            <div className="p-3.5 bg-stone-900/90 border border-emerald-500/30 rounded-xl text-xs text-white/80 flex items-start gap-2.5 shadow-sm">
              <ShieldCheck size={18} className="text-emerald-400 shrink-0 mt-0.5" />
              <div className="leading-relaxed text-[11px]">
                <strong className="text-emerald-300">Zero-Duplicate Multi-Statement Idempotency:</strong> You can upload overlapping statement files without worry (such as Statement #1 from 09/08 to 09/09, and Statement #2 from 07/09 to 07/10). The engine cross-references entries using cryptographic SHA-256 fingerprints and exact signatures. Any previously recorded transaction (such as the R200.00 PayShap transfer) is safely merged and skipped, guaranteeing zero duplicated ledger records.
              </div>
            </div>

            <div
              onDragOver={(e) => {
                e.preventDefault();
                setIsDraggingStatementFile(true);
              }}
              onDragLeave={(e) => {
                e.preventDefault();
                setIsDraggingStatementFile(false);
              }}
              onDrop={(e) => {
                e.preventDefault();
                setIsDraggingStatementFile(false);
                const file = e.dataTransfer.files?.[0];
                if (file) handleBankStatementFileUpload(file);
              }}
              className={cn(
                "border-2 border-dashed rounded-2xl p-6 text-center transition-all cursor-pointer relative",
                isDraggingStatementFile 
                  ? "border-emerald-400 bg-emerald-500/10" 
                  : "border-stone-700 hover:border-emerald-500/50 bg-[#0d0a09]/80"
              )}
              onClick={() => {
                const input = document.getElementById('bank-statement-file-input') as HTMLInputElement;
                if (input) input.click();
              }}
            >
              <input
                id="bank-statement-file-input"
                type="file"
                accept=".pdf,.csv,.txt,application/pdf,text/csv,text/plain"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) handleBankStatementFileUpload(file);
                }}
              />

              <div className="flex flex-col items-center justify-center gap-2">
                <div className="w-12 h-12 rounded-full bg-emerald-500/10 border border-emerald-500/30 flex items-center justify-center text-emerald-400 mb-1">
                  {isProcessingStatementFile ? (
                    <RefreshCw className="animate-spin" size={22} />
                  ) : (
                    <Upload size={22} />
                  )}
                </div>

                {isProcessingStatementFile ? (
                  <div className="space-y-1">
                    <p className="text-sm font-bold text-white">Analyzing Bank Statement...</p>
                    <p className="text-xs text-emerald-400 font-mono">Parsing PDF tables, amounts, and dates</p>
                  </div>
                ) : (
                  <div className="space-y-1">
                    <p className="text-sm font-bold text-white">
                      Drag & Drop your <span className="text-emerald-400">Bank Statement PDF or CSV</span> here
                    </p>
                    <p className="text-xs text-white/50">
                      or click to browse your computer files
                    </p>
                  </div>
                )}

                {statementFileName && (
                  <div className="mt-2 inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-white/10 text-xs font-mono text-emerald-300 border border-white/10">
                    <FileText size={12} />
                    <span>Selected: {statementFileName}</span>
                  </div>
                )}
              </div>
            </div>

            {/* Upload Feedback Banner */}
            {statementUploadMessage && (
              <div
                className={cn(
                  "p-3 rounded-xl text-xs flex items-center gap-2 font-mono",
                  statementUploadMessage.type === 'success' && "bg-emerald-500/15 border border-emerald-500/40 text-emerald-300",
                  statementUploadMessage.type === 'error' && "bg-red-500/15 border border-red-500/40 text-red-300",
                  statementUploadMessage.type === 'info' && "bg-blue-500/15 border border-blue-500/40 text-blue-300"
                )}
              >
                {statementUploadMessage.type === 'success' && <CheckCircle2 size={15} className="shrink-0" />}
                {statementUploadMessage.type === 'error' && <AlertCircle size={15} className="shrink-0" />}
                {statementUploadMessage.type === 'info' && <RefreshCw size={15} className="animate-spin shrink-0" />}
                <span>{statementUploadMessage.text}</span>
              </div>
            )}
          </div>

          {/* Statement Textarea & Ingestion Control */}
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <label className="text-xs font-bold uppercase tracking-wider text-white/70 block">
                Or Paste Statement CSV / Raw Text Directly:
              </label>
              <button
                onClick={() => {
                  const today = new Date().toISOString().split('T')[0];
                  setRawBankStatementText(
`# Date, Normalized Description, Reference, Amount (ZAR), Running Balance (ZAR)
${today}, CAPITEC EFT PAYSTACK SETTLEMENT, PS-98231, 14250.00, 35400.00
${today}, CAPITEC EFT FLEET SUBCONTRACTOR PAYOUT, EFT-FLT-004, -4850.00, 30550.00
${today}, SALARY PAYROLL EMP201 PAYMENT, ERP-SAL-01, -12500.00, 18050.00
${today}, CAPITEC SPEEDPOINT MONTHLY SERVICE FEE, FEE-8821, -150.00, 17900.00`
                  );
                }}
                className="text-[11px] text-amber-400 hover:text-amber-300 font-mono underline"
              >
                Insert Sample Capitec Statement
              </button>
            </div>

            <textarea
              rows={6}
              placeholder={`Paste Capitec Bank Statement transactions here (CSV or space-delimited), e.g.:
2026-08-25, CAPITEC EFT PAYSTACK SETTLEMENT, PS-98231, 14250.00, 35400.00
2026-08-26, CAPITEC EFT FLEET SUBCONTRACTOR PAYOUT, EFT-FLT-004, -4850.00, 30550.00
2026-08-27, SALARY PAYROLL EMP201 PAYMENT, ERP-SAL-01, -12500.00, 18050.00
2026-08-28, CAPITEC SPEEDPOINT MONTHLY SERVICE FEE, FEE-8821, -150.00, 17900.00`}
              value={rawBankStatementText}
              onChange={(e) => setRawBankStatementText(e.target.value)}
              className="w-full bg-[#0d0a09] border border-stone-800 rounded-2xl p-4 text-xs font-mono text-white focus:outline-none focus:border-emerald-500"
            />

            <div className="flex gap-3">
              <button
                onClick={handleParseBankStatement}
                className="px-6 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-stone-950 font-black text-xs uppercase tracking-wider transition-all flex items-center gap-2"
              >
                <ShieldCheck size={14} /> Scan Statement & Compute SHA-256 Fingerprints
              </button>
            </div>

            {/* Extracted Transactions with SHA-256 Fingerprint Preview & Status */}
            {parsedBankTxs.length > 0 && (
              <div className="space-y-4 bg-[#0d0a09] p-5 rounded-2xl border border-stone-800">
                <div className="p-3.5 bg-amber-500/10 border border-amber-500/30 rounded-xl flex items-center justify-between text-xs text-amber-300">
                  <div className="flex items-center gap-2 font-bold">
                    <AlertCircle size={16} className="shrink-0 text-amber-400 animate-pulse" />
                    <span>Transactions are staged in preview. Click below to commit them to the General Ledger and Cash Journals.</span>
                  </div>
                  <span className="text-[10px] font-mono bg-amber-500/20 px-2 py-0.5 rounded text-amber-200 uppercase font-black">
                    Action Required to Update Books
                  </span>
                </div>

                {/* Clarification Alert Banner if Ambiguous Transactions Detected */}
                {parsedBankTxs.some(t => t.needsClarification && !t.userClarified) && (
                  <div className="p-4 bg-amber-500/15 border border-amber-500/40 rounded-2xl flex flex-col md:flex-row md:items-center justify-between gap-4">
                    <div className="flex items-start gap-3">
                      <div className="w-9 h-9 rounded-xl bg-amber-500/20 border border-amber-500/30 flex items-center justify-center text-amber-400 shrink-0">
                        <HelpCircle size={18} />
                      </div>
                      <div>
                        <h5 className="font-bold text-white text-xs uppercase flex items-center gap-2">
                          <span>Clarification Needed: {parsedBankTxs.filter(t => t.needsClarification && !t.userClarified).length} Transaction(s) Not Recognized</span>
                        </h5>
                        <p className="text-[11px] text-white/70">
                          The app could not determine what these amounts were for. Please provide the official reference or business purpose before posting to the books.
                        </p>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => {
                        const unclarified = parsedBankTxs.filter(t => t.needsClarification && !t.userClarified) as BankTransactionRecord[];
                        setClarifyList(unclarified);
                        setClarifyInitialIndex(0);
                        setClarificationModalOpen(true);
                      }}
                      className="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-stone-950 font-black text-xs uppercase tracking-wider flex items-center gap-1.5 shadow-lg shadow-amber-500/20 shrink-0 transition-all"
                    >
                      <HelpCircle size={14} />
                      <span>Clarify References & Reasons ({parsedBankTxs.filter(t => t.needsClarification && !t.userClarified).length})</span>
                    </button>
                  </div>
                )}

                <div className="flex items-center justify-between">
                  <h4 className="font-bold text-white text-xs uppercase flex items-center gap-2">
                    <Table size={14} className="text-emerald-400" />
                    Extracted Transactions ({parsedBankTxs.length}) & Deterministic Idempotency Keys
                  </h4>
                  <span className="text-[10px] text-white/50 font-mono">
                    {parsedBankTxs.filter(t => t.status === 'VERIFIED_MATCH').length} Verified Matches • {parsedBankTxs.filter(t => t.status !== 'VERIFIED_MATCH').length} New Ledger Entries
                  </span>
                </div>

                <div className="overflow-x-auto max-h-72">
                  <table className="w-full text-left text-xs font-mono">
                    <thead>
                      <tr className="border-b border-stone-800 text-white/50 text-[10px] uppercase font-black">
                        <th className="py-2 px-3">Date</th>
                        <th className="py-2 px-3">Description</th>
                        <th className="py-2 px-3">Reference</th>
                        <th className="py-2 px-3">Account Code</th>
                        <th className="py-2 px-3 text-right">Amount (ZAR)</th>
                        <th className="py-2 px-3 text-right">Running Bal</th>
                        <th className="py-2 px-3">Clarification / Purpose</th>
                        <th className="py-2 px-3">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-stone-800/60 text-[11px]">
                      {parsedBankTxs.map((tx, idx) => (
                        <tr key={idx} className="hover:bg-white/[0.02]">
                          <td className="py-2 px-3 text-white/60">{tx.date}</td>
                          <td className="py-2 px-3 text-white font-medium">
                            <div>{tx.description}</div>
                            {tx.clarificationReason && (
                              <div className="text-[10px] text-amber-300 italic font-sans font-medium">
                                Purpose: {tx.clarificationReason}
                              </div>
                            )}
                          </td>
                          <td className="py-2 px-3 text-white/60 font-bold">{tx.reference}</td>
                          <td className="py-2 px-3 text-amber-300 font-bold">{tx.accountCode || '#1010'}</td>
                          <td className={cn("py-2 px-3 text-right font-bold", tx.amount! >= 0 ? "text-emerald-400" : "text-amber-400")}>
                            {formatCurrency(tx.amount || 0)}
                          </td>
                          <td className="py-2 px-3 text-right text-white/60 font-mono">
                            {formatCurrency(tx.runningBalance || 0)}
                          </td>
                          <td className="py-2 px-3">
                            {tx.userClarified ? (
                              <div className="flex items-center gap-1.5">
                                <span className="px-2 py-0.5 rounded text-[9px] font-black uppercase bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 flex items-center gap-1">
                                  <Check size={10} /> Clarified
                                </span>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setClarifyList([tx as BankTransactionRecord]);
                                    setClarifyInitialIndex(0);
                                    setClarificationModalOpen(true);
                                  }}
                                  className="text-[10px] text-white/40 hover:text-white underline font-mono"
                                >
                                  Edit
                                </button>
                              </div>
                            ) : tx.needsClarification ? (
                              <button
                                type="button"
                                onClick={() => {
                                  setClarifyList([tx as BankTransactionRecord]);
                                  setClarifyInitialIndex(0);
                                  setClarificationModalOpen(true);
                                }}
                                className="px-2.5 py-1 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 text-amber-300 border border-amber-500/40 text-[10px] font-bold flex items-center gap-1 transition-all"
                              >
                                <HelpCircle size={11} />
                                <span>Clarify Reason</span>
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => {
                                  setClarifyList([tx as BankTransactionRecord]);
                                  setClarifyInitialIndex(0);
                                  setClarificationModalOpen(true);
                                }}
                                className="text-[10px] text-white/40 hover:text-white underline font-mono"
                              >
                                Add Note
                              </button>
                            )}
                          </td>
                          <td className="py-2 px-3">
                            {tx.status === 'VERIFIED_MATCH' ? (
                              <span className="px-2.5 py-1 rounded-full text-[9px] font-black uppercase bg-blue-500/20 text-blue-300 border border-blue-500/40 inline-flex items-center gap-1 shadow-sm">
                                <ShieldCheck size={11} className="text-blue-400 shrink-0" />
                                <span>Already Recorded in Books (0 Duplicate Risk)</span>
                              </span>
                            ) : (
                              <span className="px-2.5 py-1 rounded-full text-[9px] font-black uppercase bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 inline-flex items-center gap-1 shadow-sm">
                                <Sparkles size={11} className="text-emerald-400 shrink-0" />
                                <span>New Transaction Ready to Ingest</span>
                              </span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <button
                  onClick={handleSaveScannedBankTxs}
                  disabled={isSavingBankScan}
                  className="w-full py-3 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-stone-950 font-black text-xs uppercase tracking-wider transition-all flex items-center justify-center gap-2 shadow-lg shadow-emerald-500/20 disabled:opacity-50"
                >
                  {isSavingBankScan ? <RefreshCw className="animate-spin" size={14} /> : <CheckCircle2 size={16} />}
                  Ingest Statement & Enforce 0.00 ZAR Reconciliation Audit
                </button>
              </div>
            )}

            {/* Committed Bank Statement Transactions in Books */}
            {bankTxs.length > 0 && (
              <div className="p-5 bg-[#0d0a09] border border-emerald-500/30 rounded-2xl flex flex-col md:flex-row md:items-center justify-between gap-4">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-xl bg-emerald-500/20 border border-emerald-500/30 flex items-center justify-center text-emerald-400 shrink-0">
                    <CheckCircle2 size={20} />
                  </div>
                  <div>
                    <h5 className="font-bold text-white text-xs uppercase">
                      {bankTxs.length} Statement Transactions Committed to Books
                    </h5>
                    <p className="text-[11px] text-white/50">
                      All records posted to <strong className="text-emerald-300">#1010 Capitec Operating Account</strong> and synced with General Ledger.
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    onClick={() => setActiveBookTab('cash_journals')}
                    className="px-3.5 py-2 rounded-xl bg-white/5 hover:bg-white/10 text-white font-bold border border-white/10 text-xs transition-all flex items-center gap-1.5"
                  >
                    <DollarSign size={13} className="text-emerald-400" />
                    Cash Journals (CRJ/CPJ)
                  </button>
                  <button
                    onClick={() => setActiveBookTab('journal')}
                    className="px-3.5 py-2 rounded-xl bg-white/5 hover:bg-white/10 text-white font-bold border border-white/10 text-xs transition-all flex items-center gap-1.5"
                  >
                    <Table size={13} className="text-blue-400" />
                    General Journal
                  </button>
                  <button
                    onClick={() => setActiveBookTab('ledger')}
                    className="px-3.5 py-2 rounded-xl bg-white/5 hover:bg-white/10 text-white font-bold border border-white/10 text-xs transition-all flex items-center gap-1.5"
                  >
                    <Layers size={13} className="text-amber-400" />
                    General Ledger
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB: MONTH-END BANK STATEMENT REMINDER ALARM */}
      {activeBookTab === 'month_end_reminder' && (
        <div className="bg-[#1c1917]/60 border border-amber-500/30 rounded-[2.5rem] p-6 md:p-8 space-y-8">
          <div>
            <div className="flex items-center gap-2 mb-1">
              <span className="px-3 py-1 rounded-full text-[10px] font-black uppercase tracking-widest bg-amber-500 text-stone-950 flex items-center gap-1.5 shadow-md">
                <Bell size={12} /> Automated Reconciliation Alarm
              </span>
              <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
                Capitec & FNB Statement Cross-Check
              </span>
            </div>
            <h3 className="text-2xl font-black text-white italic uppercase tracking-tight flex items-center gap-2.5">
              <Bell className="text-amber-400 shrink-0" size={28} />
              Month-End Bank Statement Upload Email & Sound Reminder
            </h3>
            <p className="text-xs text-white/70 mt-1 leading-relaxed max-w-3xl">
              To ensure bank balances match accounting books before month-end ERP staff payroll payouts, this engine automatically notifies you <strong>2 days before the month ends</strong> via email (to <code className="text-amber-300">236lack@gmail.com</code>) and triggers an audio chime alarm inside the dashboard.
            </p>
          </div>

          {/* Metric Status Cards */}
          <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
            <div className="bg-[#0d0a09] p-5 rounded-2xl border border-stone-800 space-y-1">
              <span className="text-[10px] font-extrabold text-stone-400 uppercase tracking-wider block">Billing Period</span>
              <div className="text-xl font-black text-white font-mono">
                {monthEndStatus?.calc?.monthName || 'July'} {monthEndStatus?.calc?.year || '2026'}
              </div>
              <span className="text-[10px] text-stone-500">Month-End: {monthEndStatus?.calc?.monthEndDate || '2026-07-31'}</span>
            </div>

            <div className="bg-[#0d0a09] p-5 rounded-2xl border border-amber-500/30 space-y-1">
              <span className="text-[10px] font-extrabold text-amber-400 uppercase tracking-wider block">Countdown</span>
              <div className="text-xl font-black text-amber-400 font-mono flex items-center gap-2">
                <Clock size={18} />
                {monthEndStatus?.calc?.daysLeft ?? 2} Day(s) Remaining
              </div>
              <span className="text-[10px] text-stone-400">
                {monthEndStatus?.calc?.isDue ? "🚨 Reminder is DUE NOW!" : "Schedule active for 2 days prior"}
              </span>
            </div>

            <div className="bg-[#0d0a09] p-5 rounded-2xl border border-stone-800 space-y-1">
              <span className="text-[10px] font-extrabold text-stone-400 uppercase tracking-wider block">Target Email</span>
              <div className="text-sm font-bold text-white font-mono truncate">
                {reminderSettings.recipientEmail || '236lack@gmail.com'}
              </div>
              <span className="text-[10px] text-emerald-400 font-bold flex items-center gap-1">
                <Mail size={10} /> Recipient Verified
              </span>
            </div>

            <div className="bg-[#0d0a09] p-5 rounded-2xl border border-stone-800 space-y-1">
              <span className="text-[10px] font-extrabold text-stone-400 uppercase tracking-wider block">Audio Chime Alarm</span>
              <div className="text-sm font-bold text-emerald-300 flex items-center gap-2">
                {reminderSettings.soundAlertEnabled ? <Volume2 size={16} className="text-emerald-400" /> : <VolumeX size={16} className="text-stone-500" />}
                {reminderSettings.soundAlertEnabled ? 'Enabled (Web Audio API)' : 'Disabled'}
              </div>
              <span className="text-[10px] text-stone-500">Rings when reminder triggers</span>
            </div>
          </div>

          {/* Alarm Control & Testing Block */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Left: Configuration Form */}
            <div className="bg-[#0d0a09] p-6 rounded-2xl border border-stone-800 space-y-5">
              <h4 className="font-extrabold text-white text-sm uppercase tracking-wider flex items-center gap-2">
                <Mail className="text-amber-400" size={16} />
                Reminder Configuration & Schedule
              </h4>

              <div className="space-y-4">
                <div>
                  <label className="text-[11px] font-bold uppercase text-stone-400 block mb-1">
                    Notification Email Address
                  </label>
                  <input
                    type="email"
                    value={reminderSettings.recipientEmail}
                    onChange={(e) => setReminderSettings({ ...reminderSettings, recipientEmail: e.target.value })}
                    placeholder="236lack@gmail.com"
                    className="w-full bg-stone-900 border border-stone-800 rounded-xl px-4 py-2.5 text-xs text-white font-mono focus:outline-none focus:border-amber-500"
                  />
                  <p className="text-[10px] text-stone-500 mt-1">
                    Automated emails will be dispatched to this email address 2 days before the month ends.
                  </p>
                </div>

                <div>
                  <label className="text-[11px] font-bold uppercase text-stone-400 block mb-1">
                    Days Before Month-End to Ring Alarm
                  </label>
                  <input
                    type="number"
                    min="1"
                    max="10"
                    value={reminderSettings.reminderDaysBeforeMonthEnd}
                    onChange={(e) => setReminderSettings({ ...reminderSettings, reminderDaysBeforeMonthEnd: Number(e.target.value) })}
                    className="w-full bg-stone-900 border border-stone-800 rounded-xl px-4 py-2.5 text-xs text-white font-mono focus:outline-none focus:border-amber-500"
                  />
                </div>

                <div className="flex flex-col gap-3 pt-2">
                  <label className="flex items-center gap-3 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={reminderSettings.enabled}
                      onChange={(e) => setReminderSettings({ ...reminderSettings, enabled: e.target.checked })}
                      className="w-4 h-4 rounded bg-stone-900 border-stone-700 text-amber-500 focus:ring-amber-500"
                    />
                    <span className="text-xs font-bold text-white">Enable Automatic Month-End Email Notifications</span>
                  </label>

                  <label className="flex items-center gap-3 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={reminderSettings.soundAlertEnabled}
                      onChange={(e) => setReminderSettings({ ...reminderSettings, soundAlertEnabled: e.target.checked })}
                      className="w-4 h-4 rounded bg-stone-900 border-stone-700 text-amber-500 focus:ring-amber-500"
                    />
                    <span className="text-xs font-bold text-white">Enable Audio Chime Alarm in Dashboard</span>
                  </label>
                </div>

                <button
                  onClick={handleSaveReminderSettings}
                  disabled={isSavingReminderSettings}
                  className="w-full py-3 rounded-xl bg-amber-500 hover:bg-amber-400 text-stone-950 font-black text-xs uppercase tracking-wider transition-all flex items-center justify-center gap-2 shadow-lg shadow-amber-500/20"
                >
                  {isSavingReminderSettings ? <RefreshCw className="animate-spin" size={14} /> : <CheckCircle2 size={16} />}
                  Save Reminder Preferences
                </button>
              </div>
            </div>

            {/* Right: Manual Test & Quick Upload Action */}
            <div className="bg-[#0d0a09] p-6 rounded-2xl border border-stone-800 space-y-6 flex flex-col justify-between">
              <div className="space-y-4">
                <h4 className="font-extrabold text-white text-sm uppercase tracking-wider flex items-center gap-2">
                  <Bell className="text-emerald-400" size={16} />
                  Test Email Dispatch & Audio Chime
                </h4>
                <p className="text-xs text-stone-400 leading-relaxed">
                  Click below to test sending an instant month-end statement upload reminder email to <strong className="text-white">{reminderSettings.recipientEmail || '236lack@gmail.com'}</strong> and ring the browser audio chime alarm.
                </p>

                <button
                  onClick={handleTriggerReminderEmail}
                  disabled={isTriggeringReminder}
                  className="w-full py-3.5 rounded-xl bg-gradient-to-r from-amber-500 to-emerald-500 hover:from-amber-400 hover:to-emerald-400 text-stone-950 font-black text-xs uppercase tracking-wider transition-all flex items-center justify-center gap-2 shadow-xl shadow-amber-500/20 shrink-0"
                >
                  {isTriggeringReminder ? <RefreshCw className="animate-spin" size={16} /> : <Bell className="animate-bounce" size={16} />}
                  Send Test Email & Play Sound Alarm Now
                </button>
              </div>

              {/* Action Banner */}
              <div className="p-5 rounded-xl bg-gradient-to-br from-emerald-950/60 to-stone-900 border border-emerald-500/30 space-y-3">
                <div className="flex items-center gap-2 font-black text-xs uppercase text-emerald-300">
                  <Upload size={16} /> Ready to Upload Latest Bank Statement?
                </div>
                <p className="text-xs text-stone-300 leading-relaxed">
                  Upload or paste your Capitec/FNB PDF/CSV bank statement text into the scanner to auto-import missing cash transactions and verify ending bank balances.
                </p>
                <button
                  onClick={() => setActiveBookTab('bank_scanner')}
                  className="w-full py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-stone-950 font-black text-xs uppercase tracking-wider transition-all flex items-center justify-center gap-2"
                >
                  Open Bank Statement Scanner & Reconciliation <ArrowRight size={14} />
                </button>
              </div>
            </div>
          </div>

          {/* Email Dispatch History Log */}
          <div className="bg-[#0d0a09] p-6 rounded-2xl border border-stone-800 space-y-4">
            <h4 className="font-extrabold text-white text-sm uppercase tracking-wider flex items-center gap-2">
              <Mail className="text-blue-400" size={16} />
              Recent Reminder Dispatch Log History
            </h4>

            {reminderLogs.length === 0 ? (
              <p className="text-xs text-stone-500 italic p-4 text-center bg-white/5 rounded-xl">
                No statement reminder emails dispatched yet. Click "Send Test Email" above to trigger a test reminder.
              </p>
            ) : (
              <div className="max-h-60 overflow-y-auto space-y-2 font-mono text-xs">
                {reminderLogs.map((log, idx) => (
                  <div key={idx} className="p-3.5 rounded-xl bg-white/5 border border-white/5 flex flex-col md:flex-row md:items-center justify-between gap-2">
                    <div className="space-y-0.5">
                      <div className="flex items-center gap-2">
                        <span className="font-bold text-emerald-400 flex items-center gap-1">
                          <CheckCircle2 size={12} /> {log.status}
                        </span>
                        <span className="text-stone-400">• Period: {log.period}</span>
                        {log.isManualTest && (
                          <span className="px-2 py-0.5 rounded text-[9px] font-bold bg-purple-500/20 text-purple-300 border border-purple-500/30">
                            MANUAL TEST
                          </span>
                        )}
                      </div>
                      <p className="text-stone-300 font-sans font-medium text-xs">{log.subject}</p>
                    </div>

                    <div className="text-right shrink-0">
                      <span className="text-[11px] text-stone-400 block">{log.recipientEmail}</span>
                      <span className="text-[10px] text-stone-500">{new Date(log.sentAt).toLocaleString()}</span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ERP PAYROLL & TELEMETRY PROMPT & TEST EVENTS */}
      {activeBookTab === 'erp_prompt' && (
        <div className="space-y-8">

          <div className="bg-[#1c1917]/60 border border-purple-500/30 rounded-[2.5rem] p-6 md:p-8 space-y-8">
            <div>
              <h3 className="text-2xl font-black text-white italic uppercase tracking-tight flex items-center gap-2">
                <Sparkles className="text-purple-400" size={24} />
                ERP Integration Prompt & Automated Telemetry Bridge
              </h3>
            <p className="text-xs text-white/60 mt-1">
              Copy this exact system prompt to configure the ERP side (in Google AI Studio) so it knows what data to transmit to "The Crave" Bookkeeping Engine, when, and in what format.
            </p>
          </div>

          {/* Copyable Prompt Box */}
          <div className="relative bg-[#0d0a09] p-5 rounded-2xl border border-stone-800 font-mono text-xs text-purple-300">
            <button
              onClick={() => {
                navigator.clipboard.writeText(erpPromptText);
                setCopiedErpPrompt(true);
                setTimeout(() => setCopiedErpPrompt(false), 2000);
              }}
              className="absolute top-3 right-3 px-3 py-1.5 rounded-lg bg-purple-500/20 hover:bg-purple-500/30 text-purple-300 font-bold text-[11px] transition-all flex items-center gap-1.5 border border-purple-500/30"
            >
              {copiedErpPrompt ? <Check size={12} /> : <Copy size={12} />}
              {copiedErpPrompt ? 'Copied System Prompt' : 'Copy System Prompt for AI Studio'}
            </button>
            <pre className="whitespace-pre-wrap leading-relaxed">{erpPromptText}</pre>
          </div>

          {/* Action 1: Transmit Monthly Financial Summary */}
          <div className="bg-[#0d0a09] p-6 rounded-2xl border border-stone-800 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h4 className="font-black text-emerald-400 text-sm uppercase flex items-center gap-2">
                  <Send size={16} />
                  1. Transmit Monthly Financial Summary Payload
                </h4>
                <p className="text-xs text-stone-400 mt-0.5">
                  Pre-fills ERP Dividend Distribution Engine & 27% SA Corporate Income Tax calculator via <code className="text-emerald-300">POST /api/erp/financial-summary</code>.
                </p>
              </div>
              <button
                onClick={handleSendFinancialSummary}
                disabled={isSendingFinancialSummary}
                className="px-5 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-stone-950 font-black text-xs uppercase tracking-wider transition-all flex items-center gap-2 shrink-0"
              >
                {isSendingFinancialSummary ? <RefreshCw className="animate-spin" size={14} /> : <Send size={14} />}
                Transmit Summary to ERP Engine
              </button>
            </div>

            {financialSummaryRes && (
              <div className="p-4 rounded-xl bg-emerald-950/40 border border-emerald-500/30 font-mono text-xs text-emerald-200">
                <div className="flex items-center gap-2 font-bold mb-1">
                  <CheckCircle2 size={14} className="text-emerald-400" />
                  Response Received from /api/erp/financial-summary:
                </div>
                <pre className="text-[11px] text-emerald-300/80 overflow-x-auto">
                  {JSON.stringify(financialSummaryRes, null, 2)}
                </pre>
              </div>
            )}
          </div>

          {/* Action 2: Transmit Driver Commission & Delivery Settlement Logs */}
          <div className="bg-[#0d0a09] p-6 rounded-2xl border border-stone-800 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h4 className="font-black text-amber-400 text-sm uppercase flex items-center gap-2">
                  <Send size={16} />
                  2. Transmit Driver Settlement Webhook Payload
                </h4>
                <p className="text-xs text-stone-400 mt-0.5">
                  Auto-populates driver delivery payouts & Capitec H2H Automated EFT eligibility via <code className="text-amber-300">POST /api/erp/crave-webhook</code>.
                </p>
              </div>
              <button
                onClick={handleSendDriverWebhook}
                disabled={isSendingDriverWebhook}
                className="px-5 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-stone-950 font-black text-xs uppercase tracking-wider transition-all flex items-center gap-2 shrink-0"
              >
                {isSendingDriverWebhook ? <RefreshCw className="animate-spin" size={14} /> : <Send size={14} />}
                Transmit Webhook to ERP Engine
              </button>
            </div>

            {driverWebhookRes && (
              <div className="p-4 rounded-xl bg-amber-950/40 border border-amber-500/30 font-mono text-xs text-amber-200">
                <div className="flex items-center gap-2 font-bold mb-1">
                  <CheckCircle2 size={14} className="text-amber-400" />
                  Response Received from /api/erp/crave-webhook:
                </div>
                <pre className="text-[11px] text-amber-300/80 overflow-x-auto">
                  {JSON.stringify(driverWebhookRes, null, 2)}
                </pre>
              </div>
            )}
          </div>

          {/* Action 3: Interactive ERP Test Payroll Event Form */}
          <div className="bg-[#0d0a09] p-6 rounded-2xl border border-stone-800 space-y-4">
            <h4 className="font-black text-purple-400 text-sm uppercase flex items-center gap-2">
              <Send size={16} />
              3. Test Incoming ERP Payroll Payment Event
            </h4>
            <p className="text-xs text-stone-400">
              Simulates incoming staff/driver salary payments from ERP to <code className="text-purple-300">POST /api/erp/payroll</code>.
            </p>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <input
                type="text"
                placeholder="Employee Name"
                value={erpTestForm.employeeName}
                onChange={(e) => setErpTestForm({ ...erpTestForm, employeeName: e.target.value })}
                className="bg-stone-900 border border-stone-800 rounded-xl px-4 py-2 text-xs text-white"
              />
              <input
                type="text"
                placeholder="Job Position"
                value={erpTestForm.jobPosition}
                onChange={(e) => setErpTestForm({ ...erpTestForm, jobPosition: e.target.value })}
                className="bg-stone-900 border border-stone-800 rounded-xl px-4 py-2 text-xs text-white"
              />
              <input
                type="number"
                placeholder="Gross Salary (ZAR)"
                value={erpTestForm.grossSalary}
                onChange={(e) => setErpTestForm({ ...erpTestForm, grossSalary: e.target.value })}
                className="bg-stone-900 border border-stone-800 rounded-xl px-4 py-2 text-xs text-white font-mono"
              />
            </div>

            <button
              onClick={handleSendErpTest}
              disabled={isSendingErpTest}
              className="px-6 py-2.5 rounded-xl bg-purple-500 hover:bg-purple-400 text-stone-950 font-black text-xs uppercase tracking-wider transition-all flex items-center gap-2"
            >
              {isSendingErpTest ? <RefreshCw className="animate-spin" size={14} /> : <Send size={14} />}
              Send Test ERP Payroll Payment Event
            </button>
          </div>
        </div>
      </div>
      )}

      {/* Transaction Clarification Assistant Modal */}
      <TransactionClarificationModal
        isOpen={clarificationModalOpen}
        onClose={() => setClarificationModalOpen(false)}
        transactions={clarifyList}
        initialIndex={clarifyInitialIndex}
        onSaveClarification={handleSaveClarification}
        onFinishedAll={() => {
          fetchRecords();
        }}
      />

      {/* Reset Drive Export Status Confirmation Modal */}
      {isResetConfirmOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4">
          <div className="w-full max-w-md rounded-3xl bg-[#161311] border border-red-500/40 p-6 space-y-4 shadow-2xl">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-2xl bg-red-500/15 border border-red-500/30 text-red-400 flex items-center justify-center shrink-0">
                <Trash2 size={18} />
              </div>
              <div className="space-y-1">
                <h4 className="text-base font-black text-white uppercase tracking-tight">
                  Reset Drive Export Statuses?
                </h4>
                <p className="text-xs text-white/70 leading-relaxed">
                  This resets every month&apos;s export status back to <strong className="text-white">Pending</strong> in the dashboard so you can delete your old Google Sheets and re-export every month cleanly from scratch. Your orders, bank statements, expenses, and payroll records will NOT be affected.
                </p>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setIsResetConfirmOpen(false)}
                disabled={isResettingExports}
                className="px-4 py-2 rounded-xl bg-white/5 hover:bg-white/10 text-white/80 text-xs font-bold border border-white/10 cursor-pointer disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmResetDriveExports}
                disabled={isResettingExports}
                className="px-4 py-2 rounded-xl bg-red-500 hover:bg-red-400 text-stone-950 text-xs font-black uppercase tracking-wider flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                {isResettingExports ? <RefreshCw size={13} className="animate-spin" /> : <Trash2 size={13} />}
                <span>{isResettingExports ? 'Resetting...' : 'Yes, Reset Statuses'}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
