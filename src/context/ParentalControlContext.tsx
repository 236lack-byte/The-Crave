import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import { FoodProduct } from '../types';
import { useAuth, db } from '../firebase';
import { doc, updateDoc } from 'firebase/firestore';

const STORAGE_LOCK_KEY = 'crave_adult_products_locked';
const STORAGE_PIN_KEY = 'crave_parental_control_pin';
const STORAGE_LOCK_SOURCE_KEY = 'crave_adult_lock_source';

export function isProductAdultOnly(product?: FoodProduct | null): boolean {
  if (!product) return false;
  return Boolean(
    product.isAdultOnly ||
    (product as any).is18Plus ||
    (product as any).adultOnly
  );
}

export function isExtraItemAdultOnly(
  extra?: { isAdultOnly?: boolean; name?: string } | null,
  group?: { isAdultOnly?: boolean; title?: string } | null
): boolean {
  if (group && (group.isAdultOnly || (group as any).is18Plus)) return true;
  if (!extra) return false;
  return Boolean(
    extra.isAdultOnly ||
    (extra as any).is18Plus ||
    (extra as any).adultOnly
  );
}

interface ParentalControlContextType {
  isAdultLocked: boolean;
  hasPin: boolean;
  lockSource: 'pin' | 'native_age_api' | null;
  isPortalOpen: boolean;
  setIsPortalOpen: (open: boolean) => void;
  hideAdultProducts: (source?: 'pin' | 'native_age_api') => void;
  showAdultProducts: (source?: 'pin' | 'native_age_api') => void;
  lockWithPin: (pin: string) => { success: boolean; error?: string };
  unlockWithPin: (enteredPin: string) => { success: boolean; error?: string };
  lockWithExistingPin: () => { success: boolean; error?: string };
  clearPinWithVerification: (enteredPin: string) => { success: boolean; error?: string };
}

const ParentalControlContext = createContext<ParentalControlContextType | undefined>(undefined);

export const ParentalControlProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user, profile } = useAuth();

  const [isAdultLocked, setIsAdultLocked] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return localStorage.getItem(STORAGE_LOCK_KEY) === 'true';
  });

  const [savedPin, setSavedPin] = useState<string>(() => {
    if (typeof window === 'undefined') return '';
    return localStorage.getItem(STORAGE_PIN_KEY) || '';
  });

  const [lockSource, setLockSource] = useState<'pin' | 'native_age_api' | null>(() => {
    if (typeof window === 'undefined') return null;
    const saved = localStorage.getItem(STORAGE_LOCK_SOURCE_KEY);
    if (saved === 'pin' || saved === 'native_age_api') return saved;
    return localStorage.getItem(STORAGE_LOCK_KEY) === 'true' ? 'pin' : null;
  });

  const [isPortalOpen, setIsPortalOpen] = useState(false);

  // Sync from user profile if available in Firestore
  useEffect(() => {
    if (!profile) return;
    const profilePin = (profile as any).parentalControlPin;
    const profileLocked = (profile as any).isAdultProductsLocked;

    if (typeof profilePin === 'string' && /^\d{4}$/.test(profilePin) && !savedPin) {
      setSavedPin(profilePin);
      localStorage.setItem(STORAGE_PIN_KEY, profilePin);
    }
    if (typeof profileLocked === 'boolean' && localStorage.getItem(STORAGE_LOCK_KEY) === null) {
      setIsAdultLocked(profileLocked);
      localStorage.setItem(STORAGE_LOCK_KEY, String(profileLocked));
    }
  }, [profile, savedPin]);

  const syncToFirestore = useCallback(async (locked: boolean, pinToSave?: string) => {
    if (!user?.uid) return;
    try {
      const payload: Record<string, any> = {
        isAdultProductsLocked: locked,
      };
      if (pinToSave !== undefined) {
        payload.parentalControlPin = pinToSave;
      }
      await updateDoc(doc(db, 'users', user.uid), payload);
    } catch {
      // Non-blocking sync to user profile
    }
  }, [user?.uid]);

  const hideAdultProducts = useCallback((source: 'pin' | 'native_age_api' = 'native_age_api') => {
    setIsAdultLocked(true);
    setLockSource(source);
    if (typeof window !== 'undefined') {
      localStorage.setItem(STORAGE_LOCK_KEY, 'true');
      localStorage.setItem(STORAGE_LOCK_SOURCE_KEY, source);
    }
    syncToFirestore(true);
  }, [syncToFirestore]);

  const showAdultProducts = useCallback((source: 'pin' | 'native_age_api' = 'native_age_api') => {
    // If locked by a parent's 4-digit PIN and an automatic native signal tries to unlock,
    // keep the PIN lock unless unlocked via PIN or explicit global unlock call.
    setIsAdultLocked(false);
    setLockSource(null);
    if (typeof window !== 'undefined') {
      localStorage.setItem(STORAGE_LOCK_KEY, 'false');
      localStorage.removeItem(STORAGE_LOCK_SOURCE_KEY);
    }
    syncToFirestore(false);
  }, [syncToFirestore]);

  const lockWithPin = useCallback((pin: string): { success: boolean; error?: string } => {
    const cleanPin = pin.trim();
    if (!/^\d{4}$/.test(cleanPin)) {
      return { success: false, error: 'Please enter a valid 4-digit numeric PIN (0-9).' };
    }
    setSavedPin(cleanPin);
    setIsAdultLocked(true);
    setLockSource('pin');
    if (typeof window !== 'undefined') {
      localStorage.setItem(STORAGE_PIN_KEY, cleanPin);
      localStorage.setItem(STORAGE_LOCK_KEY, 'true');
      localStorage.setItem(STORAGE_LOCK_SOURCE_KEY, 'pin');
    }
    syncToFirestore(true, cleanPin);
    return { success: true };
  }, [syncToFirestore]);

  const lockWithExistingPin = useCallback((): { success: boolean; error?: string } => {
    if (!/^\d{4}$/.test(savedPin)) {
      return { success: false, error: 'Please set a 4-digit PIN first.' };
    }
    setIsAdultLocked(true);
    setLockSource('pin');
    if (typeof window !== 'undefined') {
      localStorage.setItem(STORAGE_LOCK_KEY, 'true');
      localStorage.setItem(STORAGE_LOCK_SOURCE_KEY, 'pin');
    }
    syncToFirestore(true);
    return { success: true };
  }, [savedPin, syncToFirestore]);

  const unlockWithPin = useCallback((enteredPin: string): { success: boolean; error?: string } => {
    const cleanPin = enteredPin.trim();
    if (!/^\d{4}$/.test(cleanPin)) {
      return { success: false, error: 'Please enter your 4-digit PIN.' };
    }
    if (savedPin && cleanPin !== savedPin) {
      return { success: false, error: 'Incorrect 4-digit PIN. Please try again.' };
    }
    setIsAdultLocked(false);
    setLockSource(null);
    if (typeof window !== 'undefined') {
      localStorage.setItem(STORAGE_LOCK_KEY, 'false');
      localStorage.removeItem(STORAGE_LOCK_SOURCE_KEY);
    }
    syncToFirestore(false);
    return { success: true };
  }, [savedPin, syncToFirestore]);

  const clearPinWithVerification = useCallback((enteredPin: string): { success: boolean; error?: string } => {
    const cleanPin = enteredPin.trim();
    if (savedPin && cleanPin !== savedPin) {
      return { success: false, error: 'Incorrect 4-digit PIN. Cannot remove PIN.' };
    }
    setSavedPin('');
    setIsAdultLocked(false);
    setLockSource(null);
    if (typeof window !== 'undefined') {
      localStorage.removeItem(STORAGE_PIN_KEY);
      localStorage.setItem(STORAGE_LOCK_KEY, 'false');
      localStorage.removeItem(STORAGE_LOCK_SOURCE_KEY);
    }
    syncToFirestore(false, '');
    return { success: true };
  }, [savedPin, syncToFirestore]);

  // Register iOS Age Range API / Native WebView listeners & global window functions
  useEffect(() => {
    if (typeof window === 'undefined') return;

    const handleMessageEvent = (event: any) => {
      try {
        const raw = event?.data;
        if (!raw) return;
        const data = typeof raw === 'string' ? JSON.parse(raw) : raw;
        if (data && data.type === 'ADULT_PRODUCT_LOCK') {
          if (data.locked) {
            hideAdultProducts('native_age_api');
          } else {
            // Only auto-unlock from native age range API if not manually locked with a parent's 4-digit PIN
            const currentSource = localStorage.getItem(STORAGE_LOCK_SOURCE_KEY);
            const hasActivePin = Boolean(localStorage.getItem(STORAGE_PIN_KEY));
            if (currentSource !== 'pin' || !hasActivePin) {
              showAdultProducts('native_age_api');
            }
          }
        }
      } catch {
        // Ignore non-JSON messages from other scripts
      }
    };

    const handleNativeAdultLock = (e: any) => {
      if (e?.detail?.locked) {
        hideAdultProducts('native_age_api');
      } else {
        const currentSource = localStorage.getItem(STORAGE_LOCK_SOURCE_KEY);
        const hasActivePin = Boolean(localStorage.getItem(STORAGE_PIN_KEY));
        if (currentSource !== 'pin' || !hasActivePin) {
          showAdultProducts('native_age_api');
        }
      }
    };

    document.addEventListener('message', handleMessageEvent as any);
    window.addEventListener('message', handleMessageEvent);
    window.addEventListener('nativeAdultLock', handleNativeAdultLock as EventListener);

    (window as any).lockAdultProducts = () => {
      hideAdultProducts('native_age_api');
    };
    (window as any).unlockAdultProducts = () => {
      showAdultProducts('native_age_api');
    };
    (window as any).hideAdultProducts = () => {
      hideAdultProducts('native_age_api');
    };
    (window as any).showAdultProducts = () => {
      showAdultProducts('native_age_api');
    };

    return () => {
      document.removeEventListener('message', handleMessageEvent as any);
      window.removeEventListener('message', handleMessageEvent);
      window.removeEventListener('nativeAdultLock', handleNativeAdultLock as EventListener);
    };
  }, [hideAdultProducts, showAdultProducts]);

  return (
    <ParentalControlContext.Provider
      value={{
        isAdultLocked,
        hasPin: /^\d{4}$/.test(savedPin),
        lockSource,
        isPortalOpen,
        setIsPortalOpen,
        hideAdultProducts,
        showAdultProducts,
        lockWithPin,
        unlockWithPin,
        lockWithExistingPin,
        clearPinWithVerification,
      }}
    >
      {children}
    </ParentalControlContext.Provider>
  );
};

export const useParentalControl = () => {
  const context = useContext(ParentalControlContext);
  if (!context) {
    throw new Error('useParentalControl must be used within a ParentalControlProvider');
  }
  return context;
};
