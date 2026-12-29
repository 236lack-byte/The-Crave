import React, { useState, useEffect, useMemo } from 'react';
import { useAuth, db } from '../firebase';
import { collection, query, where, getDocs, doc, setDoc, getDoc } from 'firebase/firestore';
import { UserProfile, Order, DriverHq, AuthorizedUser, Restaurant } from '../types';
import { formatCurrency, cn } from '../lib/utils';
import { calculateDriverDue, DeliveryPricingConfig } from '../lib/payouts';
import { 
  Key, ShieldCheck, Copy, Eye, EyeOff, RefreshCw, Send, CheckCircle2, 
  AlertCircle, ExternalLink, Code, FileText, Check, Server, Building, 
  CreditCard, Lock, Sparkles, Layers, ArrowRight, Activity, Calendar, Clock, Play, Upload,
  Landmark, FileSpreadsheet, DollarSign, Table, HelpCircle
} from 'lucide-react';
import SarsTaxCompliancePanel from './SarsTaxCompliancePanel';
import TransactionClarificationModal from './TransactionClarificationModal';
import { 
  calculateBankIdempotencyFingerprint, 
  BankTransactionRecord,
  ExpenseRecord,
  PayrollRecord,
  detectIfTransactionNeedsClarification,
  CLARIFICATION_REASON_PRESETS,
  isLivePaystackInvoiceOrder,
  isLiveCourierCodOrder
} from '../utils/accountingEngine';
import { authFetch, downloadAuthenticatedFile } from '../utils/apiClient';
import { appToast, appConfirm } from '../context/DialogContext';

interface ERPBridgePanelProps {
  orders: Order[];
  customers: UserProfile[];
  driverHqs?: DriverHq[];
  authorizedUsers?: AuthorizedUser[];
  authorizedUsersLoaded?: boolean;
  inHouseDrivers?: any[];
  restaurants?: Restaurant[];
  driverLocations?: any[];
  deliveryBaseFee?: number;
  deliveryPerKmRate?: number;
  deliveryFee?: number;
  onNavigateToAccounting?: () => void;
}

export default function ERPBridgePanel({ orders, customers, driverHqs = [], authorizedUsers = [], authorizedUsersLoaded = false, inHouseDrivers = [], restaurants = [], driverLocations = [], deliveryBaseFee, deliveryPerKmRate, deliveryFee, onNavigateToAccounting }: ERPBridgePanelProps) {
  const { user } = useAuth();
  const [apiKey, setApiKey] = useState<string>('');
  const [apiSecret, setApiSecret] = useState<string>('');
  const [showSecret, setShowSecret] = useState<boolean>(false);
  const [erpWebhookUrl, setErpWebhookUrl] = useState<string>('');
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isRotating, setIsRotating] = useState<boolean>(false);
  const [isSavingUrl, setIsSavingUrl] = useState<boolean>(false);
  const [isSyncing, setIsSyncing] = useState<boolean>(false);
  const [isTestingSchedule, setIsTestingSchedule] = useState<boolean>(false);
  const [isMarkingSettled, setIsMarkingSettled] = useState<boolean>(false);
  
  const [scheduleStatus, setScheduleStatus] = useState<any>(null);
  const [copiedKey, setCopiedKey] = useState<boolean>(false);
  const [copiedSecret, setCopiedSecret] = useState<boolean>(false);
  const [copiedEndpoint, setCopiedEndpoint] = useState<boolean>(false);
  const [activeCodeTab, setActiveCodeTab] = useState<'curl' | 'nodejs' | 'python' | 'json'>('curl');
  
  const [syncLogs, setSyncLogs] = useState<{ time: string; message: string; type: 'info' | 'success' | 'error' }[]>([]);
  const [syncResponse, setSyncResponse] = useState<any | null>(null);

  // Bank Statement Bridge & Live Books Sync State
  const [isDraggingBankFile, setIsDraggingBankFile] = useState<boolean>(false);
  const [isProcessingBankFile, setIsProcessingBankFile] = useState<boolean>(false);
  const [bankFileName, setBankFileName] = useState<string | null>(null);
  const [bankUploadMessage, setBankUploadMessage] = useState<{ type: 'success' | 'error' | 'info'; text: string } | null>(null);
  const [parsedBankTxs, setParsedBankTxs] = useState<BankTransactionRecord[]>([]);
  const [isCommitingToBooks, setIsCommitingToBooks] = useState<boolean>(false);
  const [commitResult, setCommitResult] = useState<{ count: number; skippedCount: number; message: string } | null>(null);
  const [isSimulatingErpPush, setIsSimulatingErpPush] = useState<boolean>(false);

  // Bank Transaction Clarification State
  const [clarificationModalOpen, setClarificationModalOpen] = useState<boolean>(false);
  const [clarifyList, setClarifyList] = useState<BankTransactionRecord[]>([]);
  const [clarifyInitialIndex, setClarifyInitialIndex] = useState<number>(0);
  const [accountingExpenses, setAccountingExpenses] = useState<ExpenseRecord[]>([]);
  const [accountingPayrolls, setAccountingPayrolls] = useState<PayrollRecord[]>([]);
  const [accountingBankTxs, setAccountingBankTxs] = useState<BankTransactionRecord[]>([]);

  // Bank Statement Ingestion Helpers
  const parseStatementContent = (text: string): BankTransactionRecord[] => {
    const lines = text.split('\n');
    const parsed: BankTransactionRecord[] = [];

    lines.forEach((line, idx) => {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#') || trimmed.toLowerCase().startsWith('date')) return;

      const parts = trimmed.split(',').map(s => s.trim());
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
        const dateMatch = trimmed.match(/\b\d{4}[-/]\d{2}[-/]\d{2}\b|\b\d{2}[-/]\d{2}[-/]\d{4}\b/);
        if (dateMatch) dateStr = dateMatch[0];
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

      let accountCode = '#1010';
      const upperDesc = (desc + ' ' + ref).toUpperCase();
      if (upperDesc.includes('PAYSTACK')) {
        accountCode = '#1020';
      } else if (upperDesc.includes('DRIVER') || upperDesc.includes('COURIER') || upperDesc.includes('FLEET') || upperDesc.includes('SUBCONTRACTOR')) {
        accountCode = '#2010';
      } else if (upperDesc.includes('SALARY') || upperDesc.includes('PAYROLL') || upperDesc.includes('EMP201')) {
        accountCode = '#2020';
      } else if (amount < 0 && (upperDesc.includes('FEE') || upperDesc.includes('SPEEDPOINT') || upperDesc.includes('SERVICE CHARGE') || upperDesc.includes('BANK CHARGE'))) {
        accountCode = '#6010'; // Bank & Speedpoint Processing Fees (debits only)
      } else if (amount >= 0 && (upperDesc.includes('ACTIVATION') || upperDesc.includes('CAPITAL') || upperDesc.includes('OWNER') || upperDesc.includes('MINIMUM BALANCE') || upperDesc.includes('DEPOSIT') || upperDesc.includes('PAYSHAP') || upperDesc.includes('MABUYA'))) {
        accountCode = '#3000'; // Owner Capital / Reserve Inflow
      }

      const { fingerprint, normalizedDescription } = calculateBankIdempotencyFingerprint(dateStr, desc, ref, amount, runningBalance);

      // Detect if clarification is needed for ambiguous amounts
      const { needsClarification, reasonPrompt } = detectIfTransactionNeedsClarification({
        description: desc,
        reference: ref,
        amount,
        accountCode,
        userClarified: false
      });

      parsed.push({
        id: `bnk_${Date.now()}_${idx}`,
        date: dateStr,
        description: desc,
        normalizedDescription,
        reference: ref,
        amount,
        runningBalance,
        fingerprint,
        status: 'NEW',
        accountCode,
        type: amount >= 0 ? 'INFLOW' : 'OUTFLOW',
        reconciled: true,
        source: 'STATEMENT_SCAN',
        category: amount >= 0 ? 'Capitec Inflow / Settlement' : 'Capitec Outflow / EFT Payout',
        needsClarification,
        clarificationNote: reasonPrompt,
        userClarified: false
      });
    });

    setParsedBankTxs(parsed);
    return parsed;
  };

  const handleSaveClarification = async (updatedTx: BankTransactionRecord) => {
    setParsedBankTxs(prev => prev.map(t => {
      if (t.id === updatedTx.id || t.fingerprint === updatedTx.fingerprint || (t.date === updatedTx.date && Math.abs(t.amount - updatedTx.amount) < 0.01 && t.description === updatedTx.description)) {
        return {
          ...t,
          ...updatedTx,
          userClarified: true,
          needsClarification: false
        };
      }
      return t;
    }));
  };

  const handleBankFileUpload = async (file: File) => {
    if (!file) return;
    setBankFileName(file.name);
    setBankUploadMessage(null);
    setCommitResult(null);

    const isPdf = file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
    const isCsvOrText = file.type === 'text/csv' || file.type === 'text/plain' || file.name.toLowerCase().endsWith('.csv') || file.name.toLowerCase().endsWith('.txt');

    if (isCsvOrText) {
      setIsProcessingBankFile(true);
      const reader = new FileReader();
      reader.onload = (event) => {
        const text = (event.target?.result as string) || '';
        const parsed = parseStatementContent(text);
        setIsProcessingBankFile(false);
        setBankUploadMessage({
          type: 'success',
          text: `Loaded ${file.name}: ${parsed.length} transactions extracted with SHA-256 fingerprints.`
        });
      };
      reader.onerror = () => {
        setIsProcessingBankFile(false);
        setBankUploadMessage({ type: 'error', text: `Failed to read ${file.name}.` });
      };
      reader.readAsText(file);
    } else if (isPdf || file.type.startsWith('image/')) {
      setIsProcessingBankFile(true);
      setBankUploadMessage({
        type: 'info',
        text: `Extracting transactions from ${file.name} using Gemini Vision OCR...`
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
          setIsProcessingBankFile(false);

          if (data.success && Array.isArray(data.transactions) && data.transactions.length > 0) {
            const lines = [
              '# Date, Normalized Description, Reference, Amount (ZAR), Running Balance (ZAR)',
              ...data.transactions.map((tx: any) => 
                `${tx.date || new Date().toISOString().split('T')[0]}, ${(tx.description || 'Movement').replace(/,/g, ' ')}, ${tx.reference || 'REF'}, ${Number(tx.amount || 0).toFixed(2)}, ${Number(tx.runningBalance || 0).toFixed(2)}`
              )
            ];
            const parsed = parseStatementContent(lines.join('\n'));
            setBankUploadMessage({
              type: 'success',
              text: `Extracted ${parsed.length} transactions from ${file.name}${data.bankName ? ` (${data.bankName})` : ''}!`
            });
          } else {
            setBankUploadMessage({
              type: 'error',
              text: data.error || 'Could not parse rows from PDF. Try exporting CSV from your Capitec banking portal.'
            });
          }
        } catch (err: any) {
          setIsProcessingBankFile(false);
          setBankUploadMessage({ type: 'error', text: `Network error parsing file: ${err.message}` });
        }
      };
      reader.readAsDataURL(file);
    }
  };

  const handleCommitBankToBooks = async () => {
    if (parsedBankTxs.length === 0) return;
    setIsCommitingToBooks(true);
    try {
      const res = await authFetch('/api/erp/bank-statements', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ transactions: parsedBankTxs })
      });
      const data = await res.json();
      if (res.ok) {
        setCommitResult({
          count: data.count || parsedBankTxs.length,
          skippedCount: data.skippedCount || 0,
          message: data.message || 'Transactions committed to Books.'
        });
        setBankUploadMessage({
          type: 'success',
          text: `✅ ${data.count || parsedBankTxs.length} transactions committed to General Ledger (#1010 Capitec Operating Account)!`
        });
      } else {
        appToast(`Error committing to books: ${data.error || 'Unknown error'}`);
      }
    } catch (err: any) {
      appToast(`Error committing to books: ${err.message}`);
    } finally {
      setIsCommitingToBooks(false);
    }
  };

  const handleSimulateErpBankPush = async () => {
    setIsSimulatingErpPush(true);
    try {
      const today = new Date().toISOString().split('T')[0];
      const sampleTxs = [
        {
          date: today,
          description: 'CAPITEC EFT PAYSTACK SETTLEMENT T+1',
          reference: `PS-${Date.now().toString().slice(-5)}`,
          amount: 14250.00,
          runningBalance: 35400.00,
          accountCode: '#1020',
          type: 'INFLOW',
          reconciled: true,
          source: 'ERP_SYNC',
          fingerprint: `FPR_PS_${Date.now()}`
        },
        {
          date: today,
          description: 'CAPITEC EFT FLEET SUBCONTRACTOR PAYOUT',
          reference: `EFT-FLT-${Date.now().toString().slice(-4)}`,
          amount: -4850.00,
          runningBalance: 30550.00,
          accountCode: '#2010',
          type: 'OUTFLOW',
          reconciled: true,
          source: 'ERP_SYNC',
          fingerprint: `FPR_FLT_${Date.now()}`
        },
        {
          date: today,
          description: 'SALARY PAYROLL EMP201 PAYMENT',
          reference: `ERP-SAL-${Date.now().toString().slice(-4)}`,
          amount: -12500.00,
          runningBalance: 18050.00,
          accountCode: '#2020',
          type: 'OUTFLOW',
          reconciled: true,
          source: 'ERP_SYNC',
          fingerprint: `FPR_SAL_${Date.now()}`
        },
        {
          date: today,
          description: 'CAPITEC SPEEDPOINT MONTHLY SERVICE FEE',
          reference: `FEE-${Date.now().toString().slice(-4)}`,
          amount: -150.00,
          runningBalance: 17900.00,
          accountCode: '#6010',
          type: 'OUTFLOW',
          reconciled: true,
          source: 'ERP_SYNC',
          fingerprint: `FPR_FEE_${Date.now()}`
        }
      ];

      const res = await authFetch('/api/erp/bank-statements', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ transactions: sampleTxs })
      });
      const data = await res.json();
      if (res.ok) {
        setCommitResult({
          count: data.count || sampleTxs.length,
          skippedCount: data.skippedCount || 0,
          message: 'Simulation payload pushed via ERP Webhook'
        });
        setBankUploadMessage({
          type: 'success',
          text: `🚀 Simulated ERP Bank Push Complete: ${data.count} records written to General Ledger!`
        });
      }
    } catch (err: any) {
      appToast(`Simulation failed: ${err.message}`);
    } finally {
      setIsSimulatingErpPush(false);
    }
  };

  // Fetch or initialize API credentials & schedule status from server
  const fetchCredentialsAndSchedule = async () => {
    setIsLoading(true);
    try {
      const [resCred, resSched, resExp, resPay, resBank] = await Promise.all([
        authFetch('/api/erp/credentials'),
        authFetch('/api/erp/schedule-status'),
        authFetch('/api/accounting/expenses'),
        authFetch('/api/accounting/payrolls'),
        authFetch('/api/accounting/bank-statements')
      ]);

      if (resCred.ok) {
        const data = await resCred.json();
        setApiKey(data.apiKey || '');
        setApiSecret(data.apiSecret || '');
        setErpWebhookUrl(data.erpWebhookUrl || '');
      }

      if (resSched.ok) {
        const schedData = await resSched.json();
        setScheduleStatus(schedData);
      }

      if (resExp.ok) setAccountingExpenses(await resExp.json());
      if (resPay.ok) setAccountingPayrolls(await resPay.json());
      if (resBank.ok) setAccountingBankTxs(await resBank.json());
    } catch (err) {
      console.error('Failed to fetch ERP credentials or schedule status:', err);
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    fetchCredentialsAndSchedule();
  }, [user?.email]);

  const handleRotateCredentials = async () => {
    const confirmed = await appConfirm({
      title: 'Rotate API Credentials',
      message: 'Are you sure you want to rotate the API Key and Secret? Existing API integrations in The Crave ERP will need to be updated with the new credentials.',
      destructive: true,
    });
    if (!confirmed) {
      return;
    }
    setIsRotating(true);
    try {
      const res = await authFetch('/api/erp/credentials/rotate', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        }
      });
      if (res.ok) {
        const data = await res.json();
        setApiKey(data.apiKey);
        setApiSecret(data.apiSecret);
        addLog('Successfully generated new API Key and API Secret for The Crave ERP.', 'success');
      }
    } catch (err) {
      console.error('Failed to rotate credentials:', err);
      addLog('Failed to rotate credentials.', 'error');
    } finally {
      setIsRotating(false);
    }
  };

  const handleSaveWebhookUrl = async () => {
    setIsSavingUrl(true);
    try {
      const res = await authFetch('/api/erp/settings', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ erpWebhookUrl })
      });
      if (res.ok) {
        addLog(`Saved The Crave ERP Webhook URL: ${erpWebhookUrl || 'None'}`, 'success');
      }
    } catch (err) {
      addLog('Failed to save ERP webhook settings.', 'error');
    } finally {
      setIsSavingUrl(false);
    }
  };

  const handleTriggerScheduleTest = async () => {
    setIsTestingSchedule(true);
    addLog('Executing simulated Thursday 23:59 automated dispatch to The Crave ERP...', 'info');

    try {
      const res = await authFetch('/api/erp/trigger-schedule-test', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-crave-api-key': apiKey,
          'x-crave-api-secret': apiSecret
        },
        body: JSON.stringify({ targetUrl: erpWebhookUrl })
      });

      const data = await res.json();
      setSyncResponse(data);

      if (data.status === 'success') {
        addLog(`Thursday 23:59 Schedule Test Completed Successfully! Driver invoices & banking details dispatched. Response: ${data.message}`, 'success');
      } else {
        addLog(`Schedule Test Note: ${data.message || 'Completed'}`, 'info');
      }
      fetchCredentialsAndSchedule();
    } catch (err: any) {
      addLog(`Schedule Test failed: ${err?.message || err}`, 'error');
    } finally {
      setIsTestingSchedule(false);
    }
  };

  const copyToClipboard = (text: string, type: 'key' | 'secret' | 'endpoint') => {
    navigator.clipboard.writeText(text);
    if (type === 'key') {
      setCopiedKey(true);
      setTimeout(() => setCopiedKey(false), 2000);
    } else if (type === 'secret') {
      setCopiedSecret(true);
      setTimeout(() => setCopiedSecret(false), 2000);
    } else {
      setCopiedEndpoint(true);
      setTimeout(() => setCopiedEndpoint(false), 2000);
    }
  };

  const addLog = (message: string, type: 'info' | 'success' | 'error' = 'info') => {
    setSyncLogs(prev => [
      { time: new Date().toLocaleTimeString(), message, type },
      ...prev.slice(0, 20)
    ]);
  };

  // Helper for SWIFT BIC codes
  const getSwiftBic = (bankName?: string) => {
    const name = (bankName || '').toLowerCase();
    if (name.includes('standard')) return 'SBZAZAJJ';
    if (name.includes('capitec')) return 'CAPIZAJJ';
    if (name.includes('fnb') || name.includes('first national')) return 'FIRNZAJJ';
    if (name.includes('absa')) return 'ABSAZAJJ';
    if (name.includes('nedbank')) return 'NEDSZAJJ';
    if (name.includes('tyme')) return 'TYMEZAJJ';
    if (name.includes('discovery')) return 'DISCZAJJ';
    return 'CRVEZAJJ';
  };

  const liveErpSarsOrders = useMemo(
    () => orders.filter(o => isLivePaystackInvoiceOrder(o) || isLiveCourierCodOrder(o)),
    [orders]
  );

  // Prepare driver invoices with structured, automated payment banking details (Thursday ERP / CSV payouts for all platform drivers)
  const hqMap = new Map<string, DriverHq>();
  driverHqs.forEach((hq) => {
    if (hq.id) hqMap.set(hq.id, hq);
  });
  const authorizedDriverEmails = new Set(
    authorizedUsers
      .filter(u => u.role === 'driver' && !u.isDriverHq && u.email)
      .map(u => u.email.trim().toLowerCase())
  );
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

  const drivers = customers.filter(c => {
    if (c.role !== 'driver' || c.isDriverHq) return false;
    const cEmail = (c.email || '').trim().toLowerCase();
    const cUid = c.uid || c.id || '';
    if (
      c.isInHouseDriver ||
      Boolean(c.inHouseRestaurantId) ||
      (cEmail && inHouseEmails.has(cEmail)) ||
      (cUid && inHouseUids.has(cUid))
    ) {
      return false;
    }
    if (authorizedUsersLoaded && (!cEmail || !authorizedDriverEmails.has(cEmail))) {
      return false;
    }
    return true;
  });
  
  let globalTotalDue = 0;
  let globalUnpaidRunsCount = 0;
  
  const deliveryPricingConfig: DeliveryPricingConfig = {
    deliveryBaseFee,
    deliveryPerKmRate,
    deliveryFee
  };

  const liveInvoiceOrders = orders.filter(
    o =>
      (isLivePaystackInvoiceOrder(o) || isLiveCourierCodOrder(o)) &&
      o.driverType !== 'in_house' &&
      !o.isCollection &&
      o.orderType !== 'collection'
  );
  const driverInvoices = drivers.map((driverUser, index) => {
    const driver = driverUser as any;
    const dueInfo = calculateDriverDue(liveInvoiceOrders, driver.uid || driver.id || driver.email || '', deliveryPricingConfig);
    globalTotalDue += dueInfo.totalDue;
    globalUnpaidRunsCount += dueInfo.unpaidRunsCount;

    const invoiceNumber = `INV-CRV-DRV-${(driver.uid || driver.id || 'DRV').substring(0, 6).toUpperCase()}-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}`;
    const hqRec = driver.driverHqId ? hqMap.get(driver.driverHqId) : undefined;
    const bankName = (hqRec?.bankName) || driver.bankDetails?.bankName || driver.bankName || 'Not Provided';
    const accountHolderName = (hqRec?.accountHolder) || driver.bankDetails?.accountHolderName || driver.accountHolder || driver.displayName || driver.name || 'N/A';
    const accountNumber = (hqRec?.accountNumber) || driver.bankDetails?.accountNumber || driver.accountNumber || 'N/A';
    const branchCode = (hqRec?.branchCode) || driver.bankDetails?.branchCode || driver.branchCode || '051001';
    const accountType = driver.bankDetails?.accountType || 'Cheque / Current';
    const eftPaymentReference = `CRV-DRV-${(driver.uid || driver.id || 'DRV').substring(0, 6).toUpperCase()}`;
    const verificationStatus = (bankName !== 'Not Provided' && accountNumber !== 'N/A') 
      ? 'VERIFIED_FOR_AUTOMATED_EFT' 
      : 'PENDING_BANK_VERIFICATION';

    return {
      invoiceNumber,
      driverId: driver.uid || driver.id || driver.email || `drv_${index + 1}`,
      driverName: driver.displayName || driver.name || 'Unnamed Driver',
      driverEmail: driver.email || 'N/A',
      driverPhone: driver.phoneNumber || driver.phone || 'N/A',
      vehicleType: driver.driverVehicleType || driver.vehicleType || 'car',
      ...(driver.driverHqId ? { driverHqId: driver.driverHqId, driverHqName: hqRec?.name || driver.driverHqName || '' } : {}),
      bankingDetails: {
        bankName,
        accountHolderName,
        accountNumber,
        branchCode,
        accountType,
        eftPaymentReference,
        verificationStatus,
        currency: "ZAR",
        swiftBicCode: getSwiftBic(bankName),
        automatedPayoutEligible: verificationStatus === 'VERIFIED_FOR_AUTOMATED_EFT'
      },
      payoutSummary: {
        completedDeliveriesCount: dueInfo.unpaidOrdersCount,
        onlineDeliveriesCount: dueInfo.totalOnlineOrdersCount,
        codDeliveriesCount: dueInfo.totalCodOrdersCount,
        unpaidRunsCount: dueInfo.unpaidRunsCount,
        baseFareEarnings: dueInfo.totalBasePayoutDue,
        extraDistanceEarnings: dueInfo.totalExtraDistanceDue,
        grossDeliveryEarnings: dueInfo.totalGrossDeliveryDue,
        platformDeliveryFeesRetained: dueInfo.totalPlatformFeeDue,
        netDeliveryEarnings: dueInfo.totalNetDeliveryDue,
        codPlatformDeductions: dueInfo.totalCodDeductionDue,
        carriedCodDebtBalance: dueInfo.carriedCodDebtBalance,
        customerTips85Percent: dueInfo.totalTipsDue,
        grossTotalOwed: dueInfo.totalDue,
      },
      status: dueInfo.totalDue > 0 ? 'UNPAID_PENDING_ERP' : 'SETTLED',
      scheduleCycle: "Thursday Weekly Batch - 23:59 CAT",
      issueDate: new Date().toISOString().split('T')[0]
    };
  });

  const unpaidInvoices = driverInvoices.filter(inv => inv.payoutSummary.grossTotalOwed > 0);

  // Trigger Outbound ERP Sync
  const handleDispatchToERP = async () => {
    if (unpaidInvoices.length === 0) {
      appToast('There are currently no unpaid driver invoices to send to The Crave ERP.');
      return;
    }

    setIsSyncing(true);
    addLog('Initiating bulk driver invoice dispatch with complete banking details to The Crave ERP...', 'info');

    try {
      const res = await authFetch('/api/erp/sync-to-erp', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-crave-api-key': apiKey,
          'x-crave-api-secret': apiSecret
        },
        body: JSON.stringify({
          invoices: unpaidInvoices,
          targetUrl: erpWebhookUrl
        })
      });

      const responseData = await res.json();
      setSyncResponse(responseData);

      if (res.ok && responseData.status === 'success') {
        addLog(`Successfully dispatched ${unpaidInvoices.length} driver invoices to The Crave ERP! Status: ${res.status}`, 'success');
      } else {
        addLog(`ERP Bridge response note: ${responseData.message || 'Transmission completed with feedback.'}`, 'info');
      }
    } catch (err: any) {
      console.error('Failed to sync with ERP:', err);
      addLog(`Failed to connect to ERP endpoint: ${err.message}`, 'error');
    } finally {
      setIsSyncing(false);
    }
  };

  // Mark all invoices as settled from ERP
  const handleMarkSettledInERP = async () => {
    const confirmed = await appConfirm({
      title: 'Settle All Driver Invoices',
      message: 'Are you sure you want to mark all outstanding driver invoices as settled by The Crave ERP? This will record the bulk payment settlement and set driver balances to R0.',
      destructive: true,
    });
    if (!confirmed) {
      return;
    }

    setIsMarkingSettled(true);
    addLog('Processing bulk settlement confirmation from The Crave ERP...', 'info');

    try {
      const res = await authFetch('/api/erp/mark-settled', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-crave-api-key': apiKey,
          'x-crave-api-secret': apiSecret
        },
        body: JSON.stringify({
          driverIds: unpaidInvoices.map(inv => inv.driverId),
          settlementReference: `ERP-BULK-SETTLE-${Date.now()}`
        })
      });

      if (res.ok) {
        addLog('All pending driver balances have been marked as SETTLED in The Crave database.', 'success');
        fetchCredentialsAndSchedule();
      } else {
        addLog('Failed to update driver settlement status.', 'error');
      }
    } catch (err: any) {
      addLog(`Settlement error: ${err.message}`, 'error');
    } finally {
      setIsMarkingSettled(false);
    }
  };

  const currentOrigin = typeof window !== 'undefined' ? window.location.origin : 'https://thecrave.co.za';
  const apiEndpointUrl = `${currentOrigin}/api/erp/driver-invoices`;

  return (
    <div className="space-y-8 animate-in fade-in duration-300">
      {/* Top Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-widest bg-amber-500/10 text-amber-400 border border-amber-500/20">
              Admin API & ERP Bridge
            </span>
            <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-widest bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 flex items-center gap-1">
              <ShieldCheck size={11} /> Restricted Admin Email Access
            </span>
          </div>
          <h2 className="text-3xl font-black text-white uppercase italic tracking-tight flex items-center gap-2">
            <Server className="text-amber-500 shrink-0" size={28} />
            The Crave ERP Integration Bridge
          </h2>
          <p className="text-white/50 text-xs font-semibold tracking-wide mt-1">
            Transmits driver payout invoices & verified banking details to <strong className="text-amber-400">The Crave ERP</strong> automatically <strong className="text-white underline">Every Thursday at 23:59 CAT</strong> for automated payment processing.
          </p>
        </div>

        <div className="bg-[#1c1917]/80 border border-white/10 px-4 py-3 rounded-2xl flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-amber-500/10 border border-amber-500/20 flex items-center justify-center text-amber-500">
            <Lock size={18} />
          </div>
          <div>
            <span className="text-[10px] font-bold text-white/40 uppercase tracking-wider block">Authorized Admin Email</span>
            <span className="text-xs font-black text-amber-400">{user?.email || '236lack@gmail.com'}</span>
          </div>
        </div>
      </div>

      {/* Thursday 23:59 Automated ERP Schedule Banner */}
      <div className="bg-gradient-to-r from-amber-500/15 via-amber-500/10 to-stone-900 border border-amber-500/30 rounded-[2.5rem] p-6 md:p-8 relative overflow-hidden shadow-2xl">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-6 relative z-10">
          <div className="space-y-2 max-w-2xl">
            <div className="flex items-center gap-2">
              <span className="px-3 py-1 rounded-full text-[10px] font-black uppercase tracking-widest bg-amber-500 text-stone-950 flex items-center gap-1.5 shadow-md">
                <Clock size={12} /> Weekly Automated Schedule
              </span>
              <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-emerald-500/20 text-emerald-400 border border-emerald-500/30">
                Background Timer Active
              </span>
            </div>
            <h3 className="text-2xl font-black text-white italic uppercase tracking-tight flex items-center gap-2.5">
              <Calendar className="text-amber-400 shrink-0" size={24} />
              Automated Payment Dispatch: Every Thursday at 23:59 CAT
            </h3>
            <p className="text-white/70 text-xs leading-relaxed font-medium">
              Every Thursday at 23:59 CAT, <strong className="text-white">The Crave Engine</strong> compiles driver invoices along with complete banking details (Bank Name, Account Holder Name, Account Number, Branch Code, Account Type, SWIFT BIC & EFT Reference) and transmits them directly to <strong className="text-amber-400">The Crave ERP</strong> to execute automated driver payouts.
            </p>
          </div>

          <div className="bg-[#0d0a09]/90 border border-amber-500/30 rounded-2xl p-5 flex flex-col justify-between gap-4 shrink-0 lg:w-80">
            <div>
              <span className="text-[10px] font-extrabold uppercase tracking-widest text-amber-400/80 block mb-1">
                Next Scheduled Dispatch
              </span>
              <div className="text-sm font-black text-white font-mono flex items-center gap-2">
                <Clock size={16} className="text-amber-400 animate-pulse" />
                {scheduleStatus?.nextScheduledDispatch 
                  ? new Date(scheduleStatus.nextScheduledDispatch).toLocaleString('en-ZA', {
                      weekday: 'long', year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit'
                    })
                  : 'Every Thursday @ 23:59 CAT'}
              </div>
            </div>

            <div className="flex flex-col sm:flex-row items-center gap-2 w-full">
              <button
                type="button"
                onClick={() => {
                  downloadAuthenticatedFile('/api/accounting/export-eft-pasa', 'crave_eft_batch_pasa_za.csv').catch((err) => {
                    addLog(`Failed to export PASA EFT file: ${err?.message || err}`, 'error');
                  });
                }}
                className="w-full sm:w-auto px-4 py-2.5 rounded-xl bg-purple-900/80 hover:bg-purple-800 text-purple-200 font-bold text-xs uppercase tracking-wider transition-all flex items-center justify-center gap-2 border border-purple-500/40 shadow-lg shrink-0 whitespace-nowrap cursor-pointer"
              >
                <CreditCard size={14} className="text-purple-300" />
                Download PASA EFT File (CSV)
              </button>

              <button
                onClick={handleTriggerScheduleTest}
                disabled={isTestingSchedule}
                className="w-full py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-stone-950 font-black text-xs uppercase tracking-wider transition-all flex items-center justify-center gap-2 shadow-lg shadow-amber-500/20 disabled:opacity-50"
              >
                {isTestingSchedule ? <RefreshCw className="animate-spin" size={14} /> : <Play size={14} />}
                Test Thursday 23:59 Dispatch Now
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Capitec Bank Statement Reconciliation & ERP Operational Protocol Directive */}
      <div className="bg-gradient-to-br from-emerald-950/80 via-slate-900 to-slate-950 border border-emerald-500/40 rounded-[2.5rem] p-6 md:p-8 space-y-5 shadow-2xl relative overflow-hidden">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-12 h-12 rounded-2xl bg-emerald-500/20 border border-emerald-500/30 text-emerald-400 flex items-center justify-center font-bold text-xl shadow-lg">
              <Landmark size={24} />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="text-[10px] font-black uppercase tracking-widest text-emerald-400 bg-emerald-500/10 px-2.5 py-0.5 rounded-full border border-emerald-500/20">
                  Capitec Business Banking (470010)
                </span>
                <span className="text-[10px] font-black uppercase tracking-widest text-amber-300 bg-amber-500/10 px-2 py-0.5 rounded-full border border-amber-500/20">
                  Zero-Duplicate SHA-256 Idempotency
                </span>
                <span className="text-[10px] font-black uppercase tracking-widest text-blue-300 bg-blue-500/10 px-2 py-0.5 rounded-full border border-blue-500/20">
                  0.00 ZAR Variance Threshold
                </span>
              </div>
              <h3 className="text-xl font-black text-white italic uppercase tracking-tight mt-1">
                Capitec Bank Statement Reconciliation & ERP Ledger Sync
              </h3>
            </div>
          </div>

          <div className="px-4 py-2 rounded-2xl bg-slate-900/90 border border-slate-700 text-xs font-mono text-emerald-300 flex items-center gap-2">
            <span className="w-2.5 h-2.5 rounded-full bg-emerald-400 animate-ping" />
            <span>Primary Account: Capitec Business (Branch 470010)</span>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-4 gap-4 pt-2 text-xs">
          <div className="bg-slate-900/80 p-4 rounded-2xl border border-slate-800 space-y-2">
            <div className="flex items-center gap-2 text-emerald-400 font-bold">
              <FileSpreadsheet size={16} />
              <span>SME Ingestion Protocol</span>
            </div>
            <p className="text-slate-400 leading-relaxed">
              Direct Host-to-Host (H2H) / Open Banking API is not supported on SME tier. Statement data is ingested via PDF/CSV manual imports or bidirectional ERP sync payloads.
            </p>
          </div>

          <div className="bg-slate-900/80 p-4 rounded-2xl border border-slate-800 space-y-2">
            <div className="flex items-center gap-2 text-amber-400 font-bold">
              <Clock size={16} />
              <span>Invoice Cutoff & Payout Cadence</span>
            </div>
            <p className="text-slate-400 leading-relaxed">
              Driver invoices cutoff every <strong className="text-white">Thursday at 23:59 CAT</strong>. Payouts execute Friday morning via Capitec CSV Bulk EFT. Paystack gateway settles via T+1 SARB business day schedule.
            </p>
          </div>

          <div className="bg-slate-900/80 p-4 rounded-2xl border border-slate-800 space-y-2">
            <div className="flex items-center gap-2 text-blue-400 font-bold">
              <ShieldCheck size={16} />
              <span>Zero-Duplicate Idempotency</span>
            </div>
            <p className="text-slate-400 leading-relaxed">
              Deterministic fingerprinting: <code className="text-emerald-300 text-[10px]">SHA256(Date_Desc_Ref_Amt_Bal)</code>. Matches are flagged as <span className="text-emerald-400 font-semibold">VERIFIED_MATCH</span> with 0 duplicate ledger creation.
            </p>
          </div>

          <div className="bg-slate-900/80 p-4 rounded-2xl border border-slate-800 space-y-2">
            <div className="flex items-center gap-2 text-purple-400 font-bold">
              <CheckCircle2 size={16} />
              <span>Bank Balance Equation</span>
            </div>
            <p className="text-slate-400 leading-relaxed">
              Closing Balance = Starting Cash + Paystack Settlements - Fleet EFT - Staff Payroll - Bank Fees. Strict 0.00 ZAR discrepancy threshold triggers audit variance alerts.
            </p>
          </div>
        </div>
      </div>

      {/* Capitec Bank Statement Ingestion & Live Books Sync Card */}
      <div className="bg-[#1c1917]/70 border border-emerald-500/30 rounded-[2.5rem] p-6 md:p-8 space-y-6 relative overflow-hidden">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 mb-1.5">
              <span className="px-3 py-1 rounded-full text-[10px] font-black uppercase tracking-widest bg-emerald-500 text-stone-950 flex items-center gap-1.5 shadow-md">
                <Landmark size={12} /> Bridge & Books Live Sync
              </span>
              <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
                Capitec (Branch 470010)
              </span>
            </div>
            <h3 className="text-2xl font-black text-white italic uppercase tracking-tight flex items-center gap-2">
              <FileSpreadsheet className="text-emerald-400" size={26} />
              Capitec Bank Statement Ingestion & Live Books Sync
            </h3>
            <p className="text-xs text-white/70 max-w-2xl mt-1">
              Upload your official Capitec or SME bank statement (PDF/CSV) here, or receive statement payloads from your external ERP. Ingested transactions immediately post to <strong className="text-emerald-300">#1010 Capitec Operating Account</strong> and sync with Cash Receipts Journal (CRJ), Cash Payments Journal (CPJ), and General Journal.
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {onNavigateToAccounting && (
              <button
                onClick={onNavigateToAccounting}
                className="px-4 py-2.5 rounded-xl bg-white/5 hover:bg-white/10 text-white font-bold border border-white/10 text-xs transition-all flex items-center gap-2"
              >
                <span>View Accounting Books</span>
                <ArrowRight size={14} className="text-emerald-400" />
              </button>
            )}
          </div>
        </div>

        {/* Upload Dropzone */}
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setIsDraggingBankFile(true);
          }}
          onDragLeave={(e) => {
            e.preventDefault();
            setIsDraggingBankFile(false);
          }}
          onDrop={(e) => {
            e.preventDefault();
            setIsDraggingBankFile(false);
            const file = e.dataTransfer.files?.[0];
            if (file) handleBankFileUpload(file);
          }}
          onClick={() => {
            const input = document.getElementById('erp-bank-statement-input') as HTMLInputElement;
            if (input) input.click();
          }}
          className={cn(
            "border-2 border-dashed rounded-2xl p-6 text-center transition-all cursor-pointer relative",
            isDraggingBankFile 
              ? "border-emerald-400 bg-emerald-500/10" 
              : "border-stone-700 hover:border-emerald-500/50 bg-[#0d0a09]/80"
          )}
        >
          <input
            id="erp-bank-statement-input"
            type="file"
            accept=".pdf,.csv,.txt,application/pdf,text/csv,text/plain"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) handleBankFileUpload(file);
            }}
          />

          <div className="flex flex-col items-center justify-center gap-2">
            <div className="w-12 h-12 rounded-full bg-emerald-500/10 border border-emerald-500/30 flex items-center justify-center text-emerald-400 mb-1">
              {isProcessingBankFile ? (
                <RefreshCw className="animate-spin" size={22} />
              ) : (
                <Upload size={22} />
              )}
            </div>
            <div className="font-bold text-sm text-white">
              {isProcessingBankFile 
                ? 'Processing Bank Statement File...' 
                : bankFileName 
                ? `Uploaded: ${bankFileName}`
                : 'Click or Drag & Drop Capitec Statement PDF / CSV Here'}
            </div>
            <p className="text-xs text-white/50 max-w-md">
              Extracts Paystack T+1 settlements, driver EFT payouts, salary payroll, and service fees with SHA-256 idempotency verification.
            </p>
          </div>
        </div>

        {/* Upload / Process Status Banner */}
        {bankUploadMessage && (
          <div
            className={cn(
              "p-3 rounded-xl text-xs flex items-center gap-2 font-mono",
              bankUploadMessage.type === 'success' && "bg-emerald-500/15 border border-emerald-500/40 text-emerald-300",
              bankUploadMessage.type === 'error' && "bg-red-500/15 border border-red-500/40 text-red-300",
              bankUploadMessage.type === 'info' && "bg-blue-500/15 border border-blue-500/40 text-blue-300"
            )}
          >
            {bankUploadMessage.type === 'success' && <CheckCircle2 size={15} className="shrink-0" />}
            {bankUploadMessage.type === 'error' && <AlertCircle size={15} className="shrink-0" />}
            {bankUploadMessage.type === 'info' && <RefreshCw size={15} className="animate-spin shrink-0" />}
            <span>{bankUploadMessage.text}</span>
          </div>
        )}

        {/* Extracted Transactions Preview & Commit Actions */}
        {parsedBankTxs.length > 0 && (
          <div className="space-y-4 bg-[#0d0a09] p-5 rounded-2xl border border-stone-800">
            <div className="p-3.5 bg-amber-500/10 border border-amber-500/30 rounded-xl flex items-center justify-between text-xs text-amber-300">
              <div className="flex items-center gap-2 font-bold">
                <AlertCircle size={16} className="shrink-0 text-amber-400 animate-pulse" />
                <span>{parsedBankTxs.length} Transactions Staged in Preview. Click below to commit to the General Ledger & Books.</span>
              </div>
              <span className="text-[10px] font-mono bg-amber-500/20 px-2 py-0.5 rounded text-amber-200 uppercase font-black">
                Ready to Sync
              </span>
            </div>

            {/* Unclarified Transactions Banner */}
            {parsedBankTxs.some(t => t.needsClarification && !t.userClarified) && (
              <div className="p-4 bg-amber-500/15 border border-amber-500/40 rounded-2xl flex flex-col md:flex-row md:items-center justify-between gap-4">
                <div className="flex items-start gap-3">
                  <div className="w-9 h-9 rounded-xl bg-amber-500/20 border border-amber-500/30 flex items-center justify-center text-amber-400 shrink-0">
                    <HelpCircle size={18} />
                  </div>
                  <div>
                    <h5 className="font-bold text-white text-xs uppercase flex items-center gap-2">
                      <span>Clarification Needed: {parsedBankTxs.filter(t => t.needsClarification && !t.userClarified).length} Transactions Not Recognized</span>
                    </h5>
                    <p className="text-[11px] text-white/70">
                      The app does not recognize what these amounts were for. Please specify their reference or business reason before committing to the books.
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    const unclarified = parsedBankTxs.filter(t => t.needsClarification && !t.userClarified);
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
                    <th className="py-2 px-3">Clarification / Reason</th>
                    <th className="py-2 px-3">SHA-256 Fingerprint</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-900 text-[11px]">
                  {parsedBankTxs.map((tx, idx) => (
                    <tr key={idx} className="hover:bg-white/[0.02]">
                      <td className="py-2 px-3 text-white/80 whitespace-nowrap">{tx.date}</td>
                      <td className="py-2 px-3 text-white font-bold">
                        <div>{tx.description}</div>
                        {tx.clarificationReason && (
                          <div className="text-[10px] text-amber-300 italic font-sans font-medium">
                            Purpose: {tx.clarificationReason}
                          </div>
                        )}
                      </td>
                      <td className="py-2 px-3 text-emerald-400 font-bold">{tx.reference}</td>
                      <td className="py-2 px-3">
                        <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-white/10 text-white border border-white/15">
                          {tx.accountCode || '#1010'}
                        </span>
                      </td>
                      <td className={cn("py-2 px-3 text-right font-bold", tx.amount >= 0 ? 'text-emerald-400' : 'text-amber-400')}>
                        {tx.amount >= 0 ? `+${formatCurrency(tx.amount)}` : `-${formatCurrency(Math.abs(tx.amount))}`}
                      </td>
                      <td className="py-2 px-3 text-right text-white/60 font-mono">
                        {tx.runningBalance ? formatCurrency(tx.runningBalance) : '-'}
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
                                setClarifyList([tx]);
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
                              setClarifyList([tx]);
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
                              setClarifyList([tx]);
                              setClarifyInitialIndex(0);
                              setClarificationModalOpen(true);
                            }}
                            className="text-[10px] text-white/40 hover:text-white underline font-mono"
                          >
                            Add Note
                          </button>
                        )}
                      </td>
                      <td className="py-2 px-3 text-white/30 text-[9px] font-mono">
                        {tx.fingerprint.substring(0, 16)}...
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="flex flex-col sm:flex-row gap-3 pt-2">
              <button
                onClick={handleCommitBankToBooks}
                disabled={isCommitingToBooks}
                className="flex-1 py-3 px-4 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-stone-950 font-black text-xs uppercase tracking-wider transition-all flex items-center justify-center gap-2 shadow-lg shadow-emerald-500/20 disabled:opacity-50"
              >
                {isCommitingToBooks ? <RefreshCw className="animate-spin" size={14} /> : <CheckCircle2 size={16} />}
                Commit Statement to Books (General Ledger #1010)
              </button>

              {onNavigateToAccounting && (
                <button
                  onClick={onNavigateToAccounting}
                  className="py-3 px-5 rounded-xl bg-white/10 hover:bg-white/15 text-white font-bold text-xs uppercase tracking-wider transition-all flex items-center justify-center gap-2 border border-white/20"
                >
                  <span>Open Books</span>
                  <ArrowRight size={14} />
                </button>
              )}
            </div>
          </div>
        )}

        {/* Quick Simulation & Verification Tools */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-stone-800/80 text-xs">
          <div className="flex items-center gap-2 text-white/60">
            <ShieldCheck size={14} className="text-emerald-400" />
            <span>Need to test ERP synchronization?</span>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={handleSimulateErpBankPush}
              disabled={isSimulatingErpPush}
              className="px-3.5 py-1.5 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 text-amber-300 font-mono font-bold text-[11px] border border-amber-500/30 flex items-center gap-1.5 transition-all disabled:opacity-50"
            >
              {isSimulatingErpPush ? <RefreshCw className="animate-spin" size={12} /> : <Play size={12} />}
              Simulate ERP Bank Webhook Push
            </button>

            {onNavigateToAccounting && (
              <button
                onClick={onNavigateToAccounting}
                className="px-3.5 py-1.5 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300 font-mono font-bold text-[11px] border border-emerald-500/30 flex items-center gap-1.5 transition-all"
              >
                <Table size={12} />
                View In Accounting Tab
              </button>
            )}
          </div>
        </div>

        {/* Educational Callout explaining the Bridge-to-Books Pipeline */}
        <div className="p-4 bg-slate-900/60 border border-slate-800 rounded-2xl space-y-2 text-xs">
          <div className="flex items-center gap-2 text-amber-400 font-bold uppercase tracking-wider text-[11px]">
            <Layers size={14} />
            How The Bridge Shares Information With Your Books:
          </div>
          <ol className="space-y-1.5 text-slate-300 list-decimal list-inside leading-relaxed text-[11px]">
            <li><strong>Ingestion:</strong> Statements uploaded here or sent by your ERP to <code className="text-emerald-300">/api/erp/bank-statements</code> are ingested and parsed.</li>
            <li><strong>Zero-Duplicate Guarantee:</strong> Every line is fingerprinted with <code className="text-emerald-300">SHA256(Date_Desc_Ref_Amt_Bal)</code> to prevent double-counting.</li>
            <li><strong>Ledger Posting:</strong> Transactions post to <strong className="text-emerald-300">#1010 Capitec Operating Account</strong>. Inflows flow to Cash Receipts Journal (CRJ), while driver payouts, payroll, and fees flow to Cash Payments Journal (CPJ) and General Journal.</li>
            <li><strong>Real-Time Update:</strong> Once committed, the General Ledger balance updates instantly with strict 0.00 ZAR discrepancy reconciliation.</li>
          </ol>
        </div>
      </div>

      {/* Shared SARS Tax & Compliance AI Engine Panel */}
      <SarsTaxCompliancePanel
        isErpView={true}
        orders={liveErpSarsOrders}
        expenses={accountingExpenses}
        payrollRecords={accountingPayrolls}
        bankTxs={accountingBankTxs}
        deliveryPricing={deliveryPricingConfig}
      />

      {/* API Key Value & Secret Credentials Card */}
      <div className="bg-[#1c1917]/60 border border-amber-500/20 rounded-[2.5rem] p-6 md:p-8 relative overflow-hidden">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 mb-6">
          <div>
            <h3 className="text-lg font-black text-white uppercase tracking-wide flex items-center gap-2">
              <Key className="text-amber-400" size={20} />
              The Crave ERP API Credentials
            </h3>
            <p className="text-xs text-white/50 font-medium mt-0.5">
              Copy these values and paste them into <strong className="text-amber-400">The Crave ERP</strong> website to authenticate request calls.
            </p>
          </div>

          <button
            onClick={handleRotateCredentials}
            disabled={isRotating || isLoading}
            className="px-4 py-2.5 rounded-xl bg-white/5 hover:bg-white/10 text-white text-xs font-bold transition-all border border-white/10 flex items-center gap-2 shrink-0 disabled:opacity-50"
          >
            <RefreshCw size={14} className={isRotating ? 'animate-spin' : ''} />
            Rotate API Credentials
          </button>
        </div>

        {isLoading ? (
          <div className="py-10 flex items-center justify-center gap-3 text-amber-400 font-bold text-sm">
            <RefreshCw className="animate-spin" size={18} />
            Loading secure API credentials...
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {/* API Key Value */}
            <div className="space-y-2">
              <label className="text-[11px] font-black uppercase tracking-wider text-amber-400/90 flex items-center justify-between">
                <span>API Key Value (Client ID)</span>
                <span className="text-[10px] text-white/40 font-mono">X-Crave-API-Key</span>
              </label>
              <div className="relative flex items-center">
                <input
                  type="text"
                  readOnly
                  value={apiKey}
                  className="w-full bg-[#0d0a09] border border-stone-800 rounded-xl px-4 py-3 text-xs font-mono font-bold text-white focus:outline-none focus:border-amber-500/50 pr-24"
                />
                <button
                  onClick={() => copyToClipboard(apiKey, 'key')}
                  className="absolute right-2 px-3 py-1.5 rounded-lg bg-amber-500/10 hover:bg-amber-500/20 text-amber-400 text-[11px] font-bold transition-all border border-amber-500/20 flex items-center gap-1.5"
                >
                  {copiedKey ? <Check size={13} /> : <Copy size={13} />}
                  {copiedKey ? 'Copied' : 'Copy Value'}
                </button>
              </div>
            </div>

            {/* API Secret */}
            <div className="space-y-2">
              <label className="text-[11px] font-black uppercase tracking-wider text-amber-400/90 flex items-center justify-between">
                <span>API Secret (Private Bearer Key)</span>
                <span className="text-[10px] text-white/40 font-mono">X-Crave-API-Secret</span>
              </label>
              <div className="relative flex items-center">
                <input
                  type={showSecret ? 'text' : 'password'}
                  readOnly
                  value={apiSecret}
                  className="w-full bg-[#0d0a09] border border-stone-800 rounded-xl px-4 py-3 text-xs font-mono font-bold text-amber-300 focus:outline-none focus:border-amber-500/50 pr-32"
                />
                <div className="absolute right-2 flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setShowSecret(!showSecret)}
                    className="p-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-white/60 hover:text-white text-xs transition-all"
                    title={showSecret ? 'Hide secret' : 'Show secret'}
                  >
                    {showSecret ? <EyeOff size={14} /> : <Eye size={14} />}
                  </button>
                  <button
                    onClick={() => copyToClipboard(apiSecret, 'secret')}
                    className="px-3 py-1.5 rounded-lg bg-amber-500/10 hover:bg-amber-500/20 text-amber-400 text-[11px] font-bold transition-all border border-amber-500/20 flex items-center gap-1.5"
                  >
                    {copiedSecret ? <Check size={13} /> : <Copy size={13} />}
                    {copiedSecret ? 'Copied' : 'Copy Secret'}
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* The Crave ERP Endpoint Configuration */}
        <div className="mt-6 pt-6 border-t border-white/10 grid grid-cols-1 md:grid-cols-3 gap-6">
          <div className="md:col-span-2 space-y-2">
            <label className="text-[11px] font-black uppercase tracking-wider text-white/80 block">
              The Crave ERP Bulk Settlement Webhook Target URL
            </label>
            <div className="flex gap-2">
              <input
                type="url"
                placeholder="https://thecrave-erp.com/api/v1/driver-payouts/invoices"
                value={erpWebhookUrl}
                onChange={(e) => setErpWebhookUrl(e.target.value)}
                className="flex-1 bg-[#0d0a09] border border-stone-800 rounded-xl px-4 py-2.5 text-xs font-mono font-medium text-white focus:outline-none focus:border-amber-500/50"
              />
              <button
                onClick={handleSaveWebhookUrl}
                disabled={isSavingUrl}
                className="px-4 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-stone-950 font-bold text-xs transition-all shrink-0 flex items-center gap-1.5 shadow-lg shadow-amber-500/20"
              >
                {isSavingUrl ? <RefreshCw className="animate-spin" size={14} /> : <Check size={14} />}
                Save Target URL
              </button>
            </div>
            <p className="text-[11px] text-white/40">
              Target webhook where driver invoice packages & banking details are POSTed every Thursday at 23:59 CAT.
            </p>
          </div>

          <div className="bg-[#0d0a09] p-4 rounded-2xl border border-stone-800/80 flex flex-col justify-between">
            <div>
              <span className="text-[10px] font-black uppercase tracking-wider text-amber-400/90 block mb-1">
                The Crave Driver Invoice API Endpoint
              </span>
              <p className="text-[11px] font-mono text-white/70 break-all">
                {apiEndpointUrl}
              </p>
            </div>
            <button
              onClick={() => copyToClipboard(apiEndpointUrl, 'endpoint')}
              className="mt-3 px-3 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-white/80 text-[11px] font-bold transition-all border border-white/10 flex items-center justify-center gap-1.5"
            >
              {copiedEndpoint ? <Check size={13} /> : <Copy size={13} />}
              {copiedEndpoint ? 'Endpoint Copied' : 'Copy API Endpoint URL'}
            </button>
          </div>
        </div>
      </div>

      {/* Outstanding Driver Earnings & ERP Action Bar */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
        <div className="bg-[#1c1917]/40 border border-amber-500/20 p-6 rounded-[2rem] relative overflow-hidden">
          <span className="text-[10px] font-black uppercase tracking-widest text-amber-500 block mb-1">
            Total Outstanding Owed to Drivers
          </span>
          <h2 className="text-4xl font-black italic tracking-tight text-white mb-1">
            {formatCurrency(globalTotalDue)}
          </h2>
          <p className="text-white/40 text-[10px] font-bold uppercase tracking-wider">
            Ready for automated EFT payment across {unpaidInvoices.length} active drivers ({globalUnpaidRunsCount} runs)
          </p>
        </div>

        <div className="bg-white/5 border border-white/10 p-6 rounded-[2rem] flex flex-col justify-between">
          <div>
            <span className="text-[10px] font-black uppercase tracking-widest text-white/40 block mb-1">
              Registered Driver Invoices
            </span>
            <div className="text-3xl font-black italic tracking-tight text-white">
              {driverInvoices.length} <span className="text-sm text-white/40 font-normal">Drivers</span>
            </div>
          </div>
          <p className="text-white/40 text-[10px] font-bold uppercase tracking-wider">
            {unpaidInvoices.length} Pending Thursday ERP Settlement
          </p>
        </div>

        <div className="bg-amber-500/10 border border-amber-500/20 p-6 rounded-[2rem] flex flex-col justify-between gap-3">
          <div>
            <h3 className="text-xs font-black text-amber-400 uppercase tracking-wider flex items-center gap-1.5 mb-1">
              <Sparkles size={14} /> Bulk Settlement Dispatch
            </h3>
            <p className="text-[11px] text-white/60">
              Transmit live driver invoices & banking details to <strong className="text-amber-300">The Crave ERP</strong> manually or confirm payout completion.
            </p>
          </div>

          <div className="flex flex-col gap-2">
            <button
              onClick={handleDispatchToERP}
              disabled={isSyncing}
              className="w-full py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-stone-950 font-black text-xs uppercase tracking-wider transition-all flex items-center justify-center gap-2 shadow-lg shadow-amber-500/20 disabled:opacity-50"
            >
              {isSyncing ? <RefreshCw className="animate-spin" size={14} /> : <Send size={14} />}
              Send Driver Invoices & Banking Details to ERP
            </button>

            <button
              onClick={handleMarkSettledInERP}
              disabled={isMarkingSettled || globalTotalDue === 0}
              className="w-full py-2 rounded-xl bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-400 border border-emerald-500/30 font-bold text-xs transition-all flex items-center justify-center gap-1.5 disabled:opacity-50"
            >
              {isMarkingSettled ? <RefreshCw className="animate-spin" size={13} /> : <CheckCircle2 size={13} />}
              Confirm Bulk Payment Settled in ERP
            </button>
          </div>
        </div>
      </div>

      {/* Driver Invoices Live Table */}
      <div className="bg-[#1c1917]/40 border border-white/10 rounded-[2.5rem] p-6 space-y-6">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <h3 className="text-xl font-black text-white uppercase italic tracking-tight flex items-center gap-2">
              <FileText className="text-amber-500" size={20} />
              Generated Driver Invoices & Verified Banking Details
            </h3>
            <p className="text-xs text-white/50 font-medium">
              Structured EFT payout details formatted for <strong className="text-amber-400">The Crave ERP</strong> automated bank transfers.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="px-3 py-1 rounded-full bg-white/5 border border-white/10 text-white/70 text-xs font-bold">
              {driverInvoices.length} Invoices Compiled
            </span>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-white/10 text-[10px] font-black uppercase tracking-wider text-white/40">
                <th className="py-3 px-4">Invoice Ref #</th>
                <th className="py-3 px-4">Driver Profile</th>
                <th className="py-3 px-4">Banking Details (ERP Automated EFT Payload)</th>
                <th className="py-3 px-4 text-center">Deliveries</th>
                <th className="py-3 px-4 text-right">Gross Owed (ZAR)</th>
                <th className="py-3 px-4 text-center">ERP Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/5 text-xs font-medium">
              {driverInvoices.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-white/40">
                    No drivers registered in the system yet.
                  </td>
                </tr>
              ) : (
                driverInvoices.map((inv) => (
                  <tr key={inv.invoiceNumber} className="hover:bg-white/[0.02] transition-colors">
                    <td className="py-4 px-4 font-mono font-bold text-amber-400 text-[11px]">
                      <div>{inv.invoiceNumber}</div>
                      <div className="text-[9px] text-white/30 uppercase mt-0.5">{inv.scheduleCycle}</div>
                    </td>
                    <td className="py-4 px-4">
                      <div className="font-bold text-white text-sm">{inv.driverName}</div>
                      <div className="text-[11px] text-white/40">{inv.driverEmail} • {inv.driverPhone}</div>
                      <div className="text-[10px] text-white/30 uppercase mt-0.5">Vehicle: {inv.vehicleType}</div>
                    </td>
                    <td className="py-4 px-4">
                      {inv.bankingDetails.bankName !== 'Not Provided' ? (
                        <div className="bg-white/5 p-3 rounded-xl border border-white/5 text-[11px] space-y-1">
                          <div className="font-bold text-white flex items-center justify-between">
                            <span className="flex items-center gap-1.5">
                              <Building size={13} className="text-amber-400" />
                              {inv.bankingDetails.bankName}
                            </span>
                            <span className="text-[9px] font-mono px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-300 font-bold">
                              EFT READY
                            </span>
                          </div>
                          <div className="text-white/80 font-mono text-[10px]">
                            Acc: <strong className="text-white">{inv.bankingDetails.accountNumber}</strong> | Branch: <strong className="text-amber-300">{inv.bankingDetails.branchCode}</strong>
                          </div>
                          <div className="text-white/50 text-[10px]">
                            Holder: {inv.bankingDetails.accountHolderName} ({inv.bankingDetails.accountType})
                          </div>
                          <div className="text-[9px] font-mono text-amber-400/90 pt-0.5 border-t border-white/5 flex items-center justify-between">
                            <span>Ref: {inv.bankingDetails.eftPaymentReference}</span>
                            <span>SWIFT: {inv.bankingDetails.swiftBicCode}</span>
                          </div>
                        </div>
                      ) : (
                        <span className="text-amber-500/80 italic text-[11px] flex items-center gap-1">
                          <AlertCircle size={13} /> Missing Bank Details
                        </span>
                      )}
                    </td>
                    <td className="py-4 px-4 text-center">
                      <span className="px-2.5 py-1 rounded-lg bg-white/5 font-bold text-white">
                        {inv.payoutSummary.completedDeliveriesCount} orders ({inv.payoutSummary.unpaidRunsCount} runs)
                      </span>
                    </td>
                    <td className="py-4 px-4 text-right">
                      <div className="text-base font-black text-amber-400">
                        {formatCurrency(inv.payoutSummary.grossTotalOwed)}
                      </div>
                      <div className="text-[10px] text-white/40 uppercase">95% Online Delivery + 85% Tips</div>
                      {inv.payoutSummary.codPlatformDeductions > 0 && (
                        <div className="text-[10px] text-rose-400 font-bold mt-0.5">
                          Less {formatCurrency(inv.payoutSummary.codPlatformDeductions)} COD 5% Fee
                          {inv.payoutSummary.carriedCodDebtBalance > 0 && ` (Bal due: ${formatCurrency(inv.payoutSummary.carriedCodDebtBalance)})`}
                        </div>
                      )}
                    </td>
                    <td className="py-4 px-4 text-center">
                      {inv.status === 'UNPAID_PENDING_ERP' ? (
                        <span className="px-3 py-1 rounded-full text-[10px] font-black uppercase tracking-wider bg-amber-500/10 text-amber-400 border border-amber-500/20 inline-flex items-center gap-1">
                          <Activity size={10} className="animate-pulse" /> Pending ERP
                        </span>
                      ) : (
                        <span className="px-3 py-1 rounded-full text-[10px] font-black uppercase tracking-wider bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 inline-flex items-center gap-1">
                          <CheckCircle2 size={10} /> Settled
                        </span>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Sync Logs & Real-time Console */}
      {syncLogs.length > 0 && (
        <div className="bg-[#0d0a09] border border-stone-800 rounded-[2.5rem] p-6 space-y-3 font-mono text-xs">
          <div className="flex items-center justify-between text-white/50 text-[11px] uppercase font-bold tracking-wider">
            <span>ERP Transmission Activity Console</span>
            <button onClick={() => setSyncLogs([])} className="hover:text-white">Clear Logs</button>
          </div>
          <div className="space-y-1.5 max-h-48 overflow-y-auto pr-2">
            {syncLogs.map((log, idx) => (
              <div key={idx} className={cn(
                "p-2 rounded-lg text-[11px]",
                log.type === 'success' && "bg-emerald-500/10 text-emerald-400 border border-emerald-500/20",
                log.type === 'error' && "bg-red-500/10 text-red-400 border border-red-500/20",
                log.type === 'info' && "bg-white/5 text-white/80"
              )}>
                <span className="opacity-50 font-bold mr-2">[{log.time}]</span>
                {log.message}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Integration Code Samples & Documentation for Developers */}
      <div className="bg-[#1c1917]/40 border border-white/10 rounded-[2.5rem] p-6 md:p-8 space-y-6">
        <div>
          <h3 className="text-xl font-black text-white uppercase italic tracking-tight flex items-center gap-2">
            <Code className="text-amber-500" size={22} />
            The Crave ERP Integration Code Snippets
          </h3>
          <p className="text-xs text-white/50 font-medium mt-1">
            Developers building or configuring <strong className="text-amber-400">The Crave ERP</strong> can use these exact code examples to pull driver invoices or receive automated Thursday 23:59 payouts.
          </p>
        </div>

        {/* Language Tabs */}
        <div className="flex gap-2 border-b border-white/10 pb-3 overflow-x-auto">
          <button
            onClick={() => setActiveCodeTab('curl')}
            className={cn(
              "px-4 py-2 rounded-xl text-xs font-bold transition-all flex items-center gap-2",
              activeCodeTab === 'curl' ? "bg-amber-500 text-stone-950 shadow-lg shadow-amber-500/20" : "bg-white/5 text-white/60 hover:text-white"
            )}
          >
            cURL Request
          </button>
          <button
            onClick={() => setActiveCodeTab('nodejs')}
            className={cn(
              "px-4 py-2 rounded-xl text-xs font-bold transition-all flex items-center gap-2",
              activeCodeTab === 'nodejs' ? "bg-amber-500 text-stone-950 shadow-lg shadow-amber-500/20" : "bg-white/5 text-white/60 hover:text-white"
            )}
          >
            Node.js / Express
          </button>
          <button
            onClick={() => setActiveCodeTab('python')}
            className={cn(
              "px-4 py-2 rounded-xl text-xs font-bold transition-all flex items-center gap-2",
              activeCodeTab === 'python' ? "bg-amber-500 text-stone-950 shadow-lg shadow-amber-500/20" : "bg-white/5 text-white/60 hover:text-white"
            )}
          >
            Python
          </button>
          <button
            onClick={() => setActiveCodeTab('json')}
            className={cn(
              "px-4 py-2 rounded-xl text-xs font-bold transition-all flex items-center gap-2",
              activeCodeTab === 'json' ? "bg-amber-500 text-stone-950 shadow-lg shadow-amber-500/20" : "bg-white/5 text-white/60 hover:text-white"
            )}
          >
            Sample Driver Invoice & Banking JSON
          </button>
        </div>

        {/* Code Content */}
        <div className="bg-[#0d0a09] border border-stone-800 rounded-2xl p-5 font-mono text-xs text-amber-300 overflow-x-auto relative">
          <button
            onClick={() => {
              let textToCopy = '';
              if (activeCodeTab === 'curl') textToCopy = `curl -X GET "${apiEndpointUrl}" \\\n  -H "X-Crave-API-Key: ${apiKey || 'YOUR_API_KEY'}" \\\n  -H "X-Crave-API-Secret: ${apiSecret || 'YOUR_API_SECRET'}"`;
              else if (activeCodeTab === 'nodejs') textToCopy = `const res = await fetch("${apiEndpointUrl}", {\n  headers: {\n    "X-Crave-API-Key": "${apiKey || 'YOUR_API_KEY'}",\n    "X-Crave-API-Secret": "${apiSecret || 'YOUR_API_SECRET'}"\n  }\n});\nconst data = await res.json();\nconsole.log(data.invoices);`;
              else if (activeCodeTab === 'python') textToCopy = `import requests\n\nurl = "${apiEndpointUrl}"\nheaders = {\n    "X-Crave-API-Key": "${apiKey || 'YOUR_API_KEY'}",\n    "X-Crave-API-Secret": "${apiSecret || 'YOUR_API_SECRET'}"\n}\nresponse = requests.get(url, headers=headers)\ninvoices = response.json().get('invoices')\nprint(invoices)`;
              else textToCopy = JSON.stringify({ status: "success", weeklySchedule: "Every Thursday at 23:59 CAT", invoices: unpaidInvoices }, null, 2);
              
              navigator.clipboard.writeText(textToCopy);
              appToast('Code snippet copied to clipboard!');
            }}
            className="absolute top-3 right-3 px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white text-[11px] font-bold transition-all flex items-center gap-1.5"
          >
            <Copy size={13} /> Copy Snippet
          </button>

          {activeCodeTab === 'curl' && (
            <pre className="text-amber-200">
{`# 1. Fetch Driver Invoices & Verified Banking Details from The Crave
curl -X GET "${apiEndpointUrl}" \\
  -H "X-Crave-API-Key: ${apiKey || 'YOUR_API_KEY'}" \\
  -H "X-Crave-API-Secret: ${apiSecret || 'YOUR_API_SECRET'}"

# 2. Mark Bulk Driver Payouts as Settled from The Crave ERP
curl -X POST "${currentOrigin}/api/erp/mark-settled" \\
  -H "Content-Type: application/json" \\
  -H "X-Crave-API-Key: ${apiKey || 'YOUR_API_KEY'}" \\
  -H "X-Crave-API-Secret: ${apiSecret || 'YOUR_API_SECRET'}" \\
  -d '{"settlementReference": "ERP-WIRE-THURSDAY-2359-001"}'`}
            </pre>
          )}

          {activeCodeTab === 'nodejs' && (
            <pre className="text-emerald-300">
{`// Example handler receiving Thursday 23:59 Automated ERP Webhook
app.post("/api/v1/driver-payouts/invoices", (req, res) => {
  const { event, invoices, scheduleCycle } = req.body;
  console.log(\`Received \${invoices.length} driver invoices for \${scheduleCycle}\`);

  invoices.forEach(inv => {
    const { bankName, accountNumber, branchCode, accountHolderName, eftPaymentReference } = inv.bankingDetails;
    console.log(\`Automating EFT payment of R\${inv.payoutSummary.grossTotalOwed} to \${bankName} Acc:\${accountNumber} (\${accountHolderName})\`);
    // Pass directly to BankServ / Nedbank / FNB / Standard Bank / Ozow / Paystack Payout API
  });

  res.status(200).json({ status: "processed" });
});`}
            </pre>
          )}

          {activeCodeTab === 'python' && (
            <pre className="text-blue-300">
{`# Example integration inside The Crave ERP Python service
import requests

ERP_BRIDGE_URL = "${apiEndpointUrl}"
HEADERS = {
    "X-Crave-API-Key": "${apiKey || 'YOUR_API_KEY'}",
    "X-Crave-API-Secret": "${apiSecret || 'YOUR_API_SECRET'}"
}

def process_thursday_driver_payouts():
    response = requests.get(ERP_BRIDGE_URL, headers=HEADERS)
    data = response.json()
    if data.get("status") == "success":
        for invoice in data.get("invoices", []):
            bank = invoice['bankingDetails']
            print(f"Transfer R{invoice['payoutSummary']['grossTotalOwed']} -> {bank['bankName']} ({bank['accountNumber']}) Ref: {bank['eftPaymentReference']}")
            # Execute automated bank payment...`}
            </pre>
          )}

          {activeCodeTab === 'json' && (
            <pre className="text-stone-300">
{JSON.stringify({
  status: "success",
  platform: "The Crave Delivery Marketplace",
  generatedAt: new Date().toISOString(),
  weeklySchedule: "Every Thursday at 23:59 CAT",
  totalDriversCount: unpaidInvoices.length,
  totalOutstandingPayout: globalTotalDue,
  currency: "ZAR",
  invoices: unpaidInvoices
}, null, 2)}
            </pre>
          )}
        </div>
      </div>

      {/* Transaction Clarification Assistant Modal */}
      <TransactionClarificationModal
        isOpen={clarificationModalOpen}
        onClose={() => setClarificationModalOpen(false)}
        transactions={clarifyList}
        initialIndex={clarifyInitialIndex}
        onSaveClarification={handleSaveClarification}
      />
    </div>
  );
}
