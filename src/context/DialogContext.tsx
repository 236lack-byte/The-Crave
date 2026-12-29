import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { AlertCircle, AlertTriangle, CheckCircle2, Info, X } from 'lucide-react';
import { cn } from '../lib/utils';

export type ToastType = 'info' | 'success' | 'error' | 'warning';

export interface ConfirmOptions {
  title?: string;
  message: string;
  confirmText?: string;
  cancelText?: string;
  destructive?: boolean;
}

interface ToastItem {
  id: string;
  message: string;
  type: ToastType;
}

interface PendingConfirm {
  title: string;
  message: string;
  confirmText: string;
  cancelText: string;
  destructive: boolean;
  resolve: (value: boolean) => void;
}

interface DialogContextValue {
  showToast: (message: string, type?: ToastType) => void;
  showConfirm: (options: string | ConfirmOptions) => Promise<boolean>;
}

const DialogContext = createContext<DialogContextValue | undefined>(undefined);

function inferToastType(message: string): ToastType {
  const lower = (message || '').toLowerCase();
  if (
    lower.includes('failed') ||
    lower.includes('error') ||
    lower.includes('invalid') ||
    lower.includes('could not') ||
    lower.includes('cannot ') ||
    lower.includes('missing')
  ) {
    return 'error';
  }
  if (lower.includes('warning') || lower.includes('⚠️') || lower.includes('variance alert')) {
    return 'warning';
  }
  if (
    lower.includes('success') ||
    lower.includes('saved') ||
    lower.includes('copied') ||
    lower.includes('cleared') ||
    lower.includes('approved') ||
    lower.includes('dispatched') ||
    lower.includes('transmitted') ||
    lower.includes('confirmed') ||
    lower.includes('verified') ||
    lower.includes('purged') ||
    lower.includes('optimized') ||
    lower.includes('✅') ||
    lower.includes('🚀')
  ) {
    return 'success';
  }
  return 'info';
}

function normalizeConfirmOptions(options: string | ConfirmOptions): Omit<PendingConfirm, 'resolve'> {
  if (typeof options === 'string') {
    const lower = options.toLowerCase();
    const destructive =
      lower.includes('delete') ||
      lower.includes('purge') ||
      lower.includes('wipe') ||
      lower.includes('clear') ||
      lower.includes('remove') ||
      lower.includes('reset');
    return {
      title: destructive ? 'Please Confirm Action' : 'Confirm Action',
      message: options,
      confirmText: destructive ? 'Confirm' : 'Continue',
      cancelText: 'Cancel',
      destructive,
    };
  }
  return {
    title: options.title || (options.destructive ? 'Please Confirm Action' : 'Confirm Action'),
    message: options.message,
    confirmText: options.confirmText || 'Confirm',
    cancelText: options.cancelText || 'Cancel',
    destructive: Boolean(options.destructive),
  };
}

let globalToastFn: ((message: string, type?: ToastType) => void) | null = null;
let globalConfirmFn: ((options: string | ConfirmOptions) => Promise<boolean>) | null = null;

export function appToast(message: string, type?: ToastType): void {
  if (globalToastFn) {
    globalToastFn(message, type);
  }
}

export function appConfirm(options: string | ConfirmOptions): Promise<boolean> {
  if (globalConfirmFn) {
    return globalConfirmFn(options);
  }
  return Promise.resolve(false);
}

export const DialogProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [pendingConfirm, setPendingConfirm] = useState<PendingConfirm | null>(null);
  const timersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());

  const dismissToast = useCallback((id: string) => {
    const timer = timersRef.current.get(id);
    if (timer) {
      clearTimeout(timer);
      timersRef.current.delete(id);
    }
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const showToast = useCallback(
    (rawMessage: string, explicitType?: ToastType) => {
      const message = String(rawMessage || '').trim();
      if (!message) return;
      const type = explicitType || inferToastType(message);
      const id = `toast_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

      setToasts((prev) => [...prev.slice(-3), { id, message, type }]);

      const durationMs = message.length > 140 ? 7000 : 4500;
      const timer = setTimeout(() => {
        dismissToast(id);
      }, durationMs);
      timersRef.current.set(id, timer);
    },
    [dismissToast]
  );

  const showConfirm = useCallback((options: string | ConfirmOptions): Promise<boolean> => {
    return new Promise<boolean>((resolve) => {
      const normalized = normalizeConfirmOptions(options);
      setPendingConfirm((prev) => {
        if (prev) prev.resolve(false);
        return { ...normalized, resolve };
      });
    });
  }, []);

  useEffect(() => {
    globalToastFn = showToast;
    globalConfirmFn = showConfirm;
    if (typeof window !== 'undefined') {
      (window as any).__craveToast = showToast;
      (window as any).__craveConfirm = showConfirm;
    }
    return () => {
      globalToastFn = null;
      globalConfirmFn = null;
      if (typeof window !== 'undefined') {
        delete (window as any).__craveToast;
        delete (window as any).__craveConfirm;
      }
      timersRef.current.forEach((t) => clearTimeout(t));
      timersRef.current.clear();
    };
  }, [showToast, showConfirm]);

  useEffect(() => {
    if (!pendingConfirm) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        pendingConfirm.resolve(false);
        setPendingConfirm(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [pendingConfirm]);

  const handleResolveConfirm = (accepted: boolean) => {
    if (!pendingConfirm) return;
    const resolver = pendingConfirm.resolve;
    setPendingConfirm(null);
    resolver(accepted);
  };

  return (
    <DialogContext.Provider value={{ showToast, showConfirm }}>
      {children}

      {/* Stacked In-App Toast Notifications */}
      {toasts.length > 0 && (
        <div
          aria-live="polite"
          className="fixed top-4 right-4 z-[99999] flex flex-col gap-2.5 w-[calc(100vw-2rem)] max-w-md pointer-events-none"
        >
          {toasts.map((toast) => (
            <div
              key={toast.id}
              role="status"
              className={cn(
                'pointer-events-auto rounded-2xl border px-4 py-3.5 shadow-2xl backdrop-blur-md flex items-start gap-3 text-xs sm:text-sm font-medium transition-all',
                toast.type === 'success' && 'bg-emerald-950/95 border-emerald-500/40 text-emerald-100',
                toast.type === 'error' && 'bg-red-950/95 border-red-500/40 text-red-100',
                toast.type === 'warning' && 'bg-amber-950/95 border-amber-500/40 text-amber-100',
                toast.type === 'info' && 'bg-stone-900/95 border-white/15 text-stone-100'
              )}
            >
              <div className="shrink-0 mt-0.5">
                {toast.type === 'success' && <CheckCircle2 size={17} className="text-emerald-400" />}
                {toast.type === 'error' && <AlertCircle size={17} className="text-red-400" />}
                {toast.type === 'warning' && <AlertTriangle size={17} className="text-amber-400" />}
                {toast.type === 'info' && <Info size={17} className="text-primary" />}
              </div>
              <div className="flex-1 min-w-0 whitespace-pre-line leading-relaxed break-words">
                {toast.message}
              </div>
              <button
                type="button"
                onClick={() => dismissToast(toast.id)}
                aria-label="Dismiss notification"
                className="shrink-0 p-1 rounded-lg hover:bg-white/10 text-white/60 hover:text-white transition-colors cursor-pointer"
              >
                <X size={15} />
              </button>
            </div>
          ))}
        </div>
      )}

      {/* Accessible In-App Confirmation Modal */}
      {pendingConfirm && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="crave-dialog-title"
          className="fixed inset-0 z-[100000] flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm"
        >
          <div className="w-full max-w-md rounded-3xl bg-[#181615] border border-white/15 p-6 shadow-2xl text-white">
            <div className="flex items-start gap-3 mb-4">
              <div
                className={cn(
                  'w-10 h-10 rounded-2xl flex items-center justify-center shrink-0 border',
                  pendingConfirm.destructive
                    ? 'bg-red-500/15 border-red-500/30 text-red-400'
                    : 'bg-primary/15 border-primary/30 text-primary'
                )}
              >
                {pendingConfirm.destructive ? <AlertTriangle size={20} /> : <Info size={20} />}
              </div>
              <div className="min-w-0 flex-1">
                <h3 id="crave-dialog-title" className="text-base font-extrabold tracking-tight text-white">
                  {pendingConfirm.title}
                </h3>
                <p className="text-xs sm:text-sm text-white/75 mt-1.5 leading-relaxed whitespace-pre-line">
                  {pendingConfirm.message}
                </p>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => handleResolveConfirm(false)}
                className="min-h-[40px] px-4 py-2 rounded-xl bg-white/10 hover:bg-white/15 text-white/85 text-xs font-bold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                {pendingConfirm.cancelText}
              </button>
              <button
                type="button"
                onClick={() => handleResolveConfirm(true)}
                className={cn(
                  'min-h-[40px] px-5 py-2 rounded-xl text-white text-xs font-black transition-colors whitespace-nowrap shrink-0 cursor-pointer shadow-lg',
                  pendingConfirm.destructive
                    ? 'bg-red-600 hover:bg-red-500 shadow-red-600/20'
                    : 'bg-primary hover:opacity-90 shadow-primary/20'
                )}
              >
                {pendingConfirm.confirmText}
              </button>
            </div>
          </div>
        </div>
      )}
    </DialogContext.Provider>
  );
};

export function useDialog(): DialogContextValue {
  const ctx = useContext(DialogContext);
  if (!ctx) {
    throw new Error('useDialog must be used within DialogProvider');
  }
  return ctx;
}
