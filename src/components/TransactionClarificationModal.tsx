import React, { useState, useEffect } from 'react';
import { 
  HelpCircle, AlertCircle, CheckCircle2, Sparkles, ArrowRight, ArrowLeft, 
  X, Tag, FileText, DollarSign, Layers, RefreshCw, Check, Receipt, Building
} from 'lucide-react';
import { 
  BankTransactionRecord, 
  CLARIFICATION_REASON_PRESETS, 
  ClarificationReasonPreset 
} from '../utils/accountingEngine';
import { authFetch } from '../utils/apiClient';

interface TransactionClarificationModalProps {
  isOpen: boolean;
  onClose: () => void;
  transactions: BankTransactionRecord[];
  initialIndex?: number;
  onSaveClarification: (updatedTx: BankTransactionRecord) => Promise<void> | void;
  onFinishedAll?: () => void;
}

export default function TransactionClarificationModal({
  isOpen,
  onClose,
  transactions,
  initialIndex = 0,
  onSaveClarification,
  onFinishedAll
}: TransactionClarificationModalProps) {
  const [currentIndex, setCurrentIndex] = useState<number>(initialIndex);
  const [reason, setReason] = useState<string>('');
  const [reference, setReference] = useState<string>('');
  const [accountCode, setAccountCode] = useState<string>('#5010');
  const [category, setCategory] = useState<string>('Operating Expense');
  const [selectedPresetId, setSelectedPresetId] = useState<string | null>(null);

  const [isAiLoading, setIsAiLoading] = useState<boolean>(false);
  const [isSaving, setIsSaving] = useState<boolean>(false);
  const [statusMessage, setStatusMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Sync state when current transaction changes
  useEffect(() => {
    if (initialIndex !== undefined && initialIndex >= 0 && initialIndex < transactions.length) {
      setCurrentIndex(initialIndex);
    }
  }, [initialIndex, isOpen]);

  const currentTx = transactions[currentIndex] || null;

  useEffect(() => {
    if (currentTx) {
      setReason(currentTx.clarificationReason || currentTx.description || '');
      setReference(
        currentTx.reference && !currentTx.reference.startsWith('REF-CAP-') && currentTx.reference !== 'REF' 
          ? currentTx.reference 
          : ''
      );
      
      const isCredit = currentTx.type === 'INFLOW' || currentTx.amount > 0;
      setAccountCode(currentTx.accountCode || (isCredit ? '#4000' : '#5010'));
      setCategory(currentTx.category || (isCredit ? 'Sales Revenue' : 'Operating Expense'));
      setSelectedPresetId(null);
      setStatusMessage(null);
    }
  }, [currentIndex, currentTx]);

  if (!isOpen || !currentTx) return null;

  const isDeposit = currentTx.type === 'INFLOW' || currentTx.amount > 0;
  const absAmount = Math.abs(currentTx.amount || 0);
  const relevantPresets = CLARIFICATION_REASON_PRESETS.filter(
    p => p.type === 'BOTH' || (isDeposit ? p.type === 'INFLOW' : p.type === 'OUTFLOW')
  );

  const handleSelectPreset = (preset: ClarificationReasonPreset) => {
    setSelectedPresetId(preset.id);
    setReason(preset.defaultReason);
    setAccountCode(preset.accountCode);
    setCategory(preset.accountName);

    // Auto-suggest reference prefix if current is empty
    if (!reference) {
      if (preset.id === 'driver_payout') setReference(`EFT-FLT-${currentTx.date.replace(/-/g, '')}`);
      else if (preset.id === 'staff_payroll') setReference(`SAL-EMP-${currentTx.date.substring(0, 7)}`);
      else if (preset.id === 'food_inventory' || preset.id === 'packaging') setReference(`INV-SUPPLIER-${currentTx.date.slice(-5).replace(/-/g, '')}`);
      else if (preset.id === 'catering_order') setReference(`INV-CAT-${currentTx.date.replace(/-/g, '')}`);
    }
  };

  const handleAiSuggest = async () => {
    setIsAiLoading(true);
    setStatusMessage(null);
    try {
      const res = await authFetch('/api/accounting/bank-statements/suggest-reason', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          description: currentTx.description,
          reference: currentTx.reference,
          amount: currentTx.amount,
          date: currentTx.date,
          type: currentTx.type
        })
      });
      const data = await res.json();
      if (data.success) {
        if (data.suggestedReason) setReason(data.suggestedReason);
        if (data.suggestedReference) setReference(data.suggestedReference);
        if (data.suggestedAccountCode) setAccountCode(data.suggestedAccountCode);
        if (data.category) setCategory(data.category);
        setStatusMessage({ type: 'success', text: 'AI analyzed transaction and proposed matching details!' });
      }
    } catch (err: any) {
      setStatusMessage({ type: 'error', text: 'Could not connect to AI suggestion service.' });
    } finally {
      setIsAiLoading(false);
    }
  };

  const handleSave = async (andAdvance: boolean = true) => {
    if (!reason.trim()) {
      setStatusMessage({ type: 'error', text: 'Please provide a business reason or select a preset.' });
      return;
    }

    setIsSaving(true);
    try {
      const updatedTx: BankTransactionRecord = {
        ...currentTx,
        clarificationReason: reason.trim(),
        description: `${currentTx.description.replace(/\s*\([^)]*\)$/, '')} (${reason.trim()})`,
        reference: (reference.trim() || currentTx.reference || `REF-${currentTx.date}`).toUpperCase(),
        accountCode,
        category,
        userClarified: true,
        needsClarification: false,
        clarifiedAt: new Date().toISOString()
      };

      // Call parent handler
      await onSaveClarification(updatedTx);

      // Also persist to server if ID exists
      if (currentTx.id) {
        try {
          await authFetch(`/api/accounting/bank-statements/${currentTx.id}/clarify`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              reason: updatedTx.clarificationReason,
              reference: updatedTx.reference,
              accountCode: updatedTx.accountCode,
              category: updatedTx.category,
              description: updatedTx.description
            })
          });
        } catch (e) {
          console.warn('Server clarify update error:', e);
        }
      }

      setIsSaving(false);

      if (andAdvance) {
        if (currentIndex < transactions.length - 1) {
          setCurrentIndex(prev => prev + 1);
        } else {
          // Finished all
          if (onFinishedAll) onFinishedAll();
          onClose();
        }
      } else {
        onClose();
      }
    } catch (err: any) {
      setIsSaving(false);
      setStatusMessage({ type: 'error', text: err.message || 'Failed to save clarification.' });
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-md overflow-y-auto animate-fadeIn">
      <div className="bg-[#14100e] border border-amber-500/30 rounded-3xl max-w-2xl w-full p-6 md:p-8 space-y-6 shadow-2xl relative">
        {/* Close Button */}
        <button
          onClick={onClose}
          className="absolute top-5 right-5 p-2 rounded-full bg-white/5 hover:bg-white/10 text-white/60 hover:text-white transition-all"
        >
          <X size={18} />
        </button>

        {/* Modal Header */}
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <span className="px-3 py-1 rounded-full text-[10px] font-black uppercase tracking-widest bg-amber-500 text-stone-950 flex items-center gap-1.5 shadow-md">
              <HelpCircle size={12} /> Transaction Clarification Required
            </span>
            <span className="text-xs font-mono font-bold text-white/50">
              Item {currentIndex + 1} of {transactions.length}
            </span>
          </div>

          <h3 className="text-xl md:text-2xl font-black text-white italic uppercase tracking-tight">
            What was this transaction for?
          </h3>
          <p className="text-xs text-white/60">
            The Crave accounting engine cannot automatically classify this amount. Please provide the official reference or business purpose to post to the General Ledger with 0.00 ZAR audit compliance.
          </p>
        </div>

        {/* Progress Bar (if multiple) */}
        {transactions.length > 1 && (
          <div className="w-full bg-stone-800 rounded-full h-1.5 overflow-hidden">
            <div 
              className="bg-amber-400 h-full transition-all duration-300 rounded-full"
              style={{ width: `${((currentIndex + 1) / transactions.length) * 100}%` }}
            />
          </div>
        )}

        {/* Transaction Summary Card */}
        <div className="p-4 bg-[#0d0a09] border border-stone-800 rounded-2xl space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-mono text-white/50">{currentTx.date}</span>
            <span className={`px-2.5 py-0.5 rounded text-[10px] font-black uppercase font-mono border ${
              isDeposit 
                ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/30' 
                : 'bg-amber-500/20 text-amber-300 border-amber-500/30'
            }`}>
              {isDeposit ? 'Bank Statement Inflow (Credit)' : 'Bank Statement Outflow (Debit)'}
            </span>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-baseline justify-between gap-2 border-b border-stone-800/80 pb-3">
            <div>
              <div className="text-[10px] text-white/40 uppercase font-black tracking-wider">Raw Bank Statement Entry</div>
              <div className="text-sm font-bold text-white font-mono">{currentTx.description}</div>
              <div className="text-xs text-white/50 font-mono">Current Reference: {currentTx.reference || 'None / Placeholder'}</div>
            </div>

            <div className="text-right">
              <div className="text-[10px] text-white/40 uppercase font-black tracking-wider">Amount</div>
              <div className={`text-2xl font-black font-mono ${isDeposit ? 'text-emerald-400' : 'text-amber-400'}`}>
                {isDeposit ? `+R ${absAmount.toFixed(2)}` : `-R ${absAmount.toFixed(2)}`}
              </div>
            </div>
          </div>

          {currentTx.runningBalance !== undefined && currentTx.runningBalance > 0 && (
            <div className="text-[11px] text-white/40 font-mono flex items-center justify-between">
              <span>Statement Running Balance: R {currentTx.runningBalance.toFixed(2)}</span>
              <span className="text-[9px] text-white/30 truncate max-w-xs">SHA256: {currentTx.fingerprint?.substring(0, 16)}...</span>
            </div>
          )}
        </div>

        {/* Quick-Pick Presets */}
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-wider text-white/70 flex items-center gap-1.5">
              <Tag size={13} className="text-amber-400" />
              Quick-Select Common {isDeposit ? 'Receipt Reasons' : 'Expense / Payment Types'}:
            </span>
            
            <button
              type="button"
              onClick={handleAiSuggest}
              disabled={isAiLoading}
              className="text-[11px] font-bold text-amber-400 hover:text-amber-300 flex items-center gap-1 transition-all disabled:opacity-50"
            >
              <Sparkles size={12} className={isAiLoading ? 'animate-spin' : ''} />
              <span>{isAiLoading ? 'Deducing with AI...' : 'Ask AI to Suggest'}</span>
            </button>
          </div>

          <div className="flex flex-wrap gap-2">
            {relevantPresets.map((preset) => (
              <button
                key={preset.id}
                type="button"
                onClick={() => handleSelectPreset(preset)}
                className={`px-3 py-1.5 rounded-xl text-xs font-semibold border transition-all text-left flex items-center gap-1.5 ${
                  selectedPresetId === preset.id
                    ? 'bg-amber-500 text-stone-950 border-amber-400 font-bold shadow-md'
                    : 'bg-white/5 hover:bg-white/10 text-white/80 border-stone-800'
                }`}
              >
                <span>{preset.label}</span>
                <span className={`text-[9px] px-1.5 py-0.2 rounded font-mono ${
                  selectedPresetId === preset.id ? 'bg-stone-900/40 text-stone-900' : 'text-white/40'
                }`}>
                  {preset.accountCode}
                </span>
              </button>
            ))}
          </div>
        </div>

        {/* Inputs: Reason & Reference */}
        <div className="space-y-4 pt-1">
          {/* Reason / Explanation */}
          <div className="space-y-1.5">
            <label className="text-xs font-bold text-white uppercase tracking-wider flex items-center justify-between">
              <span className="flex items-center gap-1.5">
                <FileText size={13} className="text-amber-400" />
                Reason / What was this amount for? <span className="text-amber-400">*</span>
              </span>
              <span className="text-[10px] text-white/40 font-normal">Posted to General Ledger</span>
            </label>
            <input
              type="text"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder={isDeposit ? "e.g. Direct customer catering payment for private wedding" : "e.g. Total commercial gas refill for kitchen stoves"}
              className="w-full bg-[#0d0a09] border border-stone-700 focus:border-amber-500 rounded-xl px-4 py-2.5 text-xs text-white font-medium focus:outline-none transition-all"
            />
          </div>

          {/* Reference & Account Code Grid */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {/* Reference */}
            <div className="space-y-1.5">
              <label className="text-xs font-bold text-white uppercase tracking-wider flex items-center gap-1.5">
                <Receipt size={13} className="text-blue-400" />
                Official Reference / Invoice # <span className="text-amber-400">*</span>
              </label>
              <input
                type="text"
                value={reference}
                onChange={(e) => setReference(e.target.value)}
                placeholder="e.g. INV-9812 or EFT-FLT-04"
                className="w-full bg-[#0d0a09] border border-stone-700 focus:border-blue-500 rounded-xl px-4 py-2.5 text-xs text-white font-mono uppercase focus:outline-none transition-all"
              />
            </div>

            {/* Account Code */}
            <div className="space-y-1.5">
              <label className="text-xs font-bold text-white uppercase tracking-wider flex items-center gap-1.5">
                <Layers size={13} className="text-emerald-400" />
                Chart of Accounts Ledger Code
              </label>
              <select
                value={accountCode}
                onChange={(e) => {
                  const code = e.target.value;
                  setAccountCode(code);
                  if (code === '#5000') setCategory('Cost of Sales (Food & Packaging)');
                  else if (code === '#5010') setCategory('Operating Expenses (Repairs, Utilities, Ads)');
                  else if (code === '#2010') setCategory('Driver & Fleet Payables (SARS 3616)');
                  else if (code === '#2020') setCategory('Salaried Staff Payroll Liability (SARS EMP201)');
                  else if (code === '#6010') setCategory('Bank & Speedpoint Processing Fees');
                  else if (code === '#4000') setCategory('Sales Revenue (Direct / Catering)');
                  else if (code === '#4010') setCategory('Sales Returns & Customer Refunds');
                  else if (code === '#3000') setCategory('Shareholders Capital / Equity');
                  else if (code === '#3010') setCategory('Shareholder Drawings / Dividends');
                  else if (code === '#1020') setCategory('Paystack Undeposited Clearing Account');
                  else setCategory('Capitec Operating Account');
                }}
                className="w-full bg-[#0d0a09] border border-stone-700 focus:border-emerald-500 rounded-xl px-3 py-2.5 text-xs text-white font-mono focus:outline-none transition-all"
              >
                <option value="#5000">#5000 - Cost of Sales (Food & Packaging)</option>
                <option value="#5010">#5010 - Operating Expenses (Repairs, Utilities, Ads)</option>
                <option value="#2010">#2010 - Driver & Fleet Payables (SARS 3616)</option>
                <option value="#2020">#2020 - Staff Payroll Liability (SARS EMP201)</option>
                <option value="#6010">#6010 - Bank & Speedpoint Processing Fees</option>
                <option value="#4000">#4000 - Sales Revenue (Direct / Catering)</option>
                <option value="#4010">#4010 - Sales Returns & Customer Refunds</option>
                <option value="#3000">#3000 - Shareholders Capital / Equity</option>
                <option value="#3010">#3010 - Shareholder Drawings / Dividends</option>
                <option value="#1020">#1020 - Paystack Undeposited Clearing Account</option>
                <option value="#1010">#1010 - Capitec Operating Bank Account</option>
              </select>
            </div>
          </div>
        </div>

        {/* Status Message */}
        {statusMessage && (
          <div className={`p-3 rounded-xl text-xs flex items-center gap-2 font-mono ${
            statusMessage.type === 'success' 
              ? 'bg-emerald-500/15 border border-emerald-500/40 text-emerald-300' 
              : 'bg-red-500/15 border border-red-500/40 text-red-300'
          }`}>
            {statusMessage.type === 'success' ? <CheckCircle2 size={15} /> : <AlertCircle size={15} />}
            <span>{statusMessage.text}</span>
          </div>
        )}

        {/* Action Controls */}
        <div className="flex flex-col sm:flex-row items-center justify-between gap-3 pt-3 border-t border-stone-800">
          <div className="flex items-center gap-2 w-full sm:w-auto">
            {currentIndex > 0 && (
              <button
                type="button"
                onClick={() => setCurrentIndex(prev => prev - 1)}
                className="px-4 py-2.5 rounded-xl bg-white/5 hover:bg-white/10 text-white font-bold text-xs flex items-center gap-1.5 transition-all"
              >
                <ArrowLeft size={14} />
                <span>Previous</span>
              </button>
            )}

            {transactions.length > 1 && currentIndex < transactions.length - 1 && (
              <button
                type="button"
                onClick={() => setCurrentIndex(prev => prev + 1)}
                className="px-4 py-2.5 rounded-xl bg-white/5 hover:bg-white/10 text-white/60 hover:text-white font-medium text-xs transition-all"
              >
                Skip for now
              </button>
            )}
          </div>

          <div className="flex items-center gap-2 w-full sm:w-auto justify-end">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2.5 rounded-xl bg-white/5 hover:bg-white/10 text-white/70 font-medium text-xs transition-all"
            >
              Cancel
            </button>

            <button
              type="button"
              onClick={() => handleSave(true)}
              disabled={isSaving}
              className="px-6 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-stone-950 font-black text-xs uppercase tracking-wider flex items-center gap-2 shadow-lg shadow-amber-500/20 transition-all disabled:opacity-50"
            >
              {isSaving ? <RefreshCw className="animate-spin" size={14} /> : <Check size={14} />}
              <span>
                {currentIndex < transactions.length - 1 
                  ? `Save & Next (${transactions.length - currentIndex - 1} left)` 
                  : 'Save Clarification & Complete'}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
