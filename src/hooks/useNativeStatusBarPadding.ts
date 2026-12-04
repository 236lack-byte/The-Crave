import { useState, useEffect } from 'react';

export interface NativeStatusBarConfig {
  isNativeWrapper: boolean;
  isIOS: boolean;
  isAndroid: boolean;
  paddingPx: number;
}

/**
 * Calculates the native status bar top padding for Expo / React Native WebView wrappers.
 * Safely isolated to window.ReactNativeWebView environments only.
 */
export function calculateNativeStatusBarPadding(): NativeStatusBarConfig {
  if (typeof window === 'undefined') {
    return { isNativeWrapper: false, isIOS: false, isAndroid: false, paddingPx: 0 };
  }

  // 1. Safe Interface Isolation: Must be running inside React Native WebView wrapper
  const isNativeWrapper = Boolean(window.ReactNativeWebView);

  if (!isNativeWrapper) {
    // Desktop browsers & standard mobile Safari/Chrome -> ALWAYS 0px padding
    return {
      isNativeWrapper: false,
      isIOS: false,
      isAndroid: false,
      paddingPx: 0,
    };
  }

  const userAgent = navigator.userAgent || '';
  const isIOS =
    /(iPhone|iPod|iPad)/i.test(userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const isAndroid = /Android/i.test(userAgent);

  // Read native injected variable if available
  const rawPadding = window.NATIVE_STATUS_BAR_PADDING;
  let parsedPadding = 0;
  if (typeof rawPadding === 'number' && !isNaN(rawPadding) && rawPadding > 0) {
    parsedPadding = rawPadding;
  } else if (typeof rawPadding === 'string') {
    const val = parseFloat(rawPadding);
    if (!isNaN(val) && val > 0) {
      parsedPadding = val;
    }
  }

  let finalPadding = 0;

  if (isIOS) {
    // 2. Cross-Platform Stability (iOS Guard):
    // Fall back to 44px default if native variable is 0 or slow to inject
    finalPadding = parsedPadding > 0 ? parsedPadding : 44;
  } else if (isAndroid) {
    // 3. Android Dynamic Responsiveness:
    // Read window.NATIVE_STATUS_BAR_PADDING to accommodate punch-hole/notch.
    // If not injected or 0, fall back to standard 24px Android status bar height
    finalPadding = parsedPadding > 0 ? parsedPadding : 24;
  } else {
    // Generic mobile wrapper fallback
    finalPadding = parsedPadding > 0 ? parsedPadding : 44;
  }

  return {
    isNativeWrapper: true,
    isIOS,
    isAndroid,
    paddingPx: Math.round(finalPadding),
  };
}

/**
 * React hook to dynamically manage and apply top padding for Admin Dashboard layout/header
 * when rendered inside React Native WebView wrappers.
 */
export function useNativeStatusBarPadding(): NativeStatusBarConfig {
  const [config, setConfig] = useState<NativeStatusBarConfig>(calculateNativeStatusBarPadding);

  useEffect(() => {
    // 4. Non-Blocking Native Implementation:
    const updatePadding = () => {
      const nextConfig = calculateNativeStatusBarPadding();
      setConfig(nextConfig);

      if (typeof document !== 'undefined') {
        if (nextConfig.isNativeWrapper) {
          document.documentElement.style.setProperty(
            '--admin-top-padding',
            `${nextConfig.paddingPx}px`
          );
          document.documentElement.classList.add('in-react-native-webview');
          document.documentElement.setAttribute('data-webview', 'true');
        } else {
          document.documentElement.style.setProperty('--admin-top-padding', '0px');
          document.documentElement.classList.remove('in-react-native-webview');
          document.documentElement.removeAttribute('data-webview');
        }
      }
    };

    // Run immediately on client mount
    updatePadding();

    // Event listener for postMessages from React Native WebView
    const handleMessage = (event: MessageEvent) => {
      try {
        let data = event.data;
        if (typeof data === 'string' && (data.startsWith('{') || data.startsWith('['))) {
          data = JSON.parse(data);
        }
        if (data && typeof data === 'object') {
          if (
            data.type === 'NATIVE_STATUS_BAR_PADDING' ||
            typeof data.statusBarPadding === 'number' ||
            typeof data.NATIVE_STATUS_BAR_PADDING === 'number'
          ) {
            const newPadding =
              data.statusBarPadding ?? data.NATIVE_STATUS_BAR_PADDING ?? data.padding;
            if (typeof newPadding === 'number' && newPadding >= 0) {
              window.NATIVE_STATUS_BAR_PADDING = newPadding;
              updatePadding();
            }
          }
        }
      } catch {
        // Ignore non-JSON messages
      }
    };

    const handleCustomEvent = (e: Event) => {
      const customEvent = e as CustomEvent;
      if (customEvent.detail && typeof customEvent.detail.padding === 'number') {
        window.NATIVE_STATUS_BAR_PADDING = customEvent.detail.padding;
        updatePadding();
      }
    };

    window.addEventListener('message', handleMessage);
    window.addEventListener('nativeStatusBarPadding', handleCustomEvent);
    window.addEventListener('resize', updatePadding);
    window.addEventListener('orientationchange', updatePadding);

    // Staggered non-blocking checks to catch asynchronous native injection
    const timers = [50, 150, 300, 600, 1200, 2500].map((delay) =>
      setTimeout(updatePadding, delay)
    );

    return () => {
      window.removeEventListener('message', handleMessage);
      window.removeEventListener('nativeStatusBarPadding', handleCustomEvent);
      window.removeEventListener('resize', updatePadding);
      window.removeEventListener('orientationchange', updatePadding);
      timers.forEach(clearTimeout);
    };
  }, []);

  return config;
}
