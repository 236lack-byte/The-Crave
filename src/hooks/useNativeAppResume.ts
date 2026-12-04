import { useEffect } from 'react';

/**
 * Custom hook to handle foreground resume events sent by Expo React Native WebView wrapper.
 * When app transitions from background -> foreground, Expo executes:
 * window.dispatchEvent(new CustomEvent('nativeAppResume')) and window.onNativeAppResume()
 */
export function useNativeAppResume(onResumeCallback?: () => void) {
  useEffect(() => {
    const handleResume = () => {
      console.log('⚡ Native Expo App resumed from background');
      if (onResumeCallback) {
        onResumeCallback();
      }
    };

    // 1. Assign to window.onNativeAppResume function
    (window as any).onNativeAppResume = handleResume;

    // 2. Listen to custom event 'nativeAppResume'
    window.addEventListener('nativeAppResume', handleResume);

    return () => {
      window.removeEventListener('nativeAppResume', handleResume);
      delete (window as any).onNativeAppResume;
    };
  }, [onResumeCallback]);
}
