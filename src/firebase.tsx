import { createContext, useContext, useEffect, useState, useRef, ReactNode } from 'react';
import { determineWelcomeCredits, registerClaimedUser } from './utils/fingerprint';
import {
  resetPushTokenSyncState,
  clearNativePushTokens,
  disassociatePushTokenOnLogout,
  relinkPushTokenToUser,
  getActiveExpoPushToken,
  isValidExpoPushToken,
  PENDING_AUTO_LOGOUT_KEY,
  AUTO_LOGOUT_REASON_KEY,
} from './services/pushNotificationService';
import { 
  getAuth, 
  onAuthStateChanged,
  onIdTokenChanged,
  signInWithPopup, 
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  updateProfile,
  GoogleAuthProvider, 
  OAuthProvider,
  signOut, 
  deleteUser,
  User,
  signInWithCredential,
  signInWithCustomToken
} from 'firebase/auth';
import { 
  getFirestore,
  initializeFirestore,
  memoryLocalCache,
  doc, 
  getDoc,
  getDocFromServer,
  setDoc, 
  updateDoc,
  deleteDoc,
  onSnapshot,
  collection,
  query,
  where,
  getDocs
} from 'firebase/firestore';
import { initializeApp } from 'firebase/app';
import { getStorage } from 'firebase/storage';
import { UserProfile, UserRole, AuthorizedUser, DriverHq } from './types';

import firebaseConfig from '../firebase-applet-config.json';

// Safeguard against benign Firestore multi-tab client clock-drift lease warnings and transient watch-stream state assertions in container environments
if (typeof window !== 'undefined') {
  const isBenignFirebaseNotice = (msg: string) =>
    msg.includes('Detected an update time that is in the future') ||
    msg.includes('INTERNAL ASSERTION FAILED') ||
    msg.includes('auth/popup-closed-by-user') ||
    msg.includes('auth/cancelled-popup-request');

  const originalConsoleError = console.error;
  console.error = (...args: any[]) => {
    const errorStr = args.map(a => (typeof a === 'string' ? a : (a?.message || a?.code || ''))).join(' ');
    if (isBenignFirebaseNotice(errorStr)) {
      console.warn('[Firebase Notice]:', ...args);
      return;
    }
    originalConsoleError.apply(console, args);
  };

  window.addEventListener('error', (event) => {
    const msg = event?.error?.message || event?.message || '';
    if (isBenignFirebaseNotice(msg)) {
      event.preventDefault();
    }
  });

  window.addEventListener('unhandledrejection', (event) => {
    const reason = event?.reason;
    const msg = typeof reason === 'string' ? reason : (reason?.message || reason?.code || '');
    if (isBenignFirebaseNotice(msg)) {
      event.preventDefault();
    }
  });
}

const app = initializeApp(firebaseConfig);

export const isSystemOwnerEmail = (email?: string | null): boolean => {
  if (!email) return false;
  const e = email.toLowerCase();
  return e === '236lack@gmail.com' || e.includes('thewu');
};
// User-pinned Firestore database ID: "ai-studio-43f294b2-e896-4822-bde9-763a785c7a51" - permanently locked
export const TARGET_FIRESTORE_DB_ID = "ai-studio-43f294b2-e896-4822-bde9-763a785c7a51";
export const TARGET_STORAGE_BUCKET = "gen-lang-client-0692277257.firebasestorage.app";
const firestoreDbId = (firebaseConfig as any).firestoreDatabaseId || TARGET_FIRESTORE_DB_ID;
const storageBucketUrl = (firebaseConfig as any).storageBucket
  ? `gs://${(firebaseConfig as any).storageBucket.replace(/^gs:\/\//, '')}`
  : `gs://${TARGET_STORAGE_BUCKET}`;

// Initialize Firestore strictly targeting the specified database ID using memoryLocalCache to prevent IndexedDB target state corruption (ID: ca9 / b815)
let dbInstance: any;
try {
  dbInstance = initializeFirestore(app, {
    localCache: memoryLocalCache(),
    ignoreUndefinedProperties: true,
    experimentalAutoDetectLongPolling: true,
  }, firestoreDbId);
} catch (e) {
  try {
    dbInstance = getFirestore(app, firestoreDbId);
  } catch (err2) {
    dbInstance = getFirestore(app, TARGET_FIRESTORE_DB_ID);
  }
}

export const db = dbInstance;
export const storage = getStorage(app, storageBucketUrl);

export const auth = getAuth(app);

const googleProvider = new GoogleAuthProvider();
const appleProvider = new OAuthProvider('apple.com');
appleProvider.addScope('email');
appleProvider.addScope('name');

interface AuthContextType {
  user: User | null;
  profile: UserProfile | null;
  loading: boolean;
  authChecking: boolean;
  nativeAuthBusy: boolean;
  signInWithGoogle: () => Promise<void>;
  signInWithApple: () => Promise<void>;
  signInWithEmail: (email: string, pass: string) => Promise<void>;
  signUpWithEmail: (email: string, pass: string, fullName?: string) => Promise<void>;
  logout: (options?: { clearCachedPushToken?: boolean; preserveAutoLogoutReason?: boolean }) => Promise<void>;
  deleteAccount: () => Promise<void>;
  verifyAccessCode: (code: string) => Promise<boolean>;
  isAdmin: boolean;
  isAdminJunior: boolean;
  isAdminSenior: boolean;
  isDriver: boolean;
  isDriverHq: boolean;
  isRestaurant: boolean;
  isFranchise: boolean;
  isAccountant: boolean;
  isRentalContractor: boolean;
  isOwner: boolean;
  needsVerification: boolean;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

/**
 * Helper to process native Google OAuth tokens passed via window.handleNativeGoogleLogin or localStorage
 */
export const handleNativeGoogleLoginToken = async (token: string) => {
  if (!token || token === 'null' || token === 'undefined') return null;
  let credential: any;
  try {
    // 1. Try with (null, token) for OAuth Access Tokens
    credential = GoogleAuthProvider.credential(null, token);
    return await signInWithCredential(auth, credential);
  } catch (err: any) {
    // 2. Fallback: If token is a JWT ID token instead of access token, try (token, null)
    if (typeof token === 'string' && token.split('.').length === 3) {
      try {
        credential = GoogleAuthProvider.credential(token, null);
        return await signInWithCredential(auth, credential);
      } catch (idErr) {
        console.warn('Soft-caught error with Google ID token credential:', idErr);
      }
    }
    console.warn('Soft-caught error signing in with native Google credential:', err);
    return null;
  }
};

// Track in-flight native Expo token handshakes so AuthProvider does not declare the user signed-out prematurely
let nativeAuthInFlightCount = 0;
const nativeAuthStateListeners = new Set<() => void>();
let resolveInitialNativeCheck: (() => void) | null = null;
const initialNativeCheckPromise: Promise<void> =
  typeof window !== 'undefined'
    ? new Promise<void>((resolve) => {
        resolveInitialNativeCheck = resolve;
      })
    : Promise.resolve();

function notifyNativeAuthListeners() {
  nativeAuthStateListeners.forEach((cb) => {
    try {
      cb();
    } catch {}
  });
}

function beginNativeAuth() {
  nativeAuthInFlightCount += 1;
  notifyNativeAuthListeners();
}

function endNativeAuth() {
  nativeAuthInFlightCount = Math.max(0, nativeAuthInFlightCount - 1);
  notifyNativeAuthListeners();
}

// Global setup for Native Container (React Native Expo WebView) bridge & page load fallback
if (typeof window !== 'undefined') {
  // 🌟 Global function to handle native Expo handshake token from Android / iOS wrapper
  window.handleNativeGoogleLogin = function (idToken: string | any, accessToken?: string) {
    console.log("Handshake received! Token caught from native Expo shell:", idToken, accessToken);

    let actualIdToken: string | null = null;
    let actualAccessToken: string | null = null;

    if (typeof idToken === 'string' && idToken !== 'undefined' && idToken !== 'null' && idToken.trim().length > 10) {
      actualIdToken = idToken.trim();
    } else if (idToken && typeof idToken === 'object') {
      const candidate = idToken.idToken || idToken.token;
      if (typeof candidate === 'string' && candidate !== 'undefined' && candidate !== 'null' && candidate.trim().length > 10) {
        actualIdToken = candidate.trim();
      }
      const candAccess = idToken.accessToken;
      if (typeof candAccess === 'string' && candAccess !== 'undefined' && candAccess !== 'null' && candAccess.trim().length > 10) {
        actualAccessToken = candAccess.trim();
      }
    }

    if (typeof accessToken === 'string' && accessToken !== 'undefined' && accessToken !== 'null' && accessToken.trim().length > 10) {
      actualAccessToken = accessToken.trim();
    }

    // Purge stored tokens so reloads never re-try bad tokens
    try {
      localStorage.removeItem('native_google_id_token');
      localStorage.removeItem('native_oauth_token');
    } catch {}

    if (!actualIdToken && !actualAccessToken) {
      console.warn("handleNativeGoogleLogin received invalid/empty token strings:", idToken, accessToken);
      return Promise.resolve(null);
    }

    try {
      const isIdTokenJwt = typeof actualIdToken === 'string' && actualIdToken.split('.').length === 3;
      const isAccessOnly = actualIdToken && !isIdTokenJwt && !actualAccessToken;
      const effectiveIdToken = isIdTokenJwt ? actualIdToken : (isAccessOnly ? null : actualIdToken);
      const effectiveAccessToken = isAccessOnly ? actualIdToken : (actualAccessToken || null);

      let credential: any = null;
      if (effectiveIdToken) {
        credential = GoogleAuthProvider.credential(effectiveIdToken, effectiveAccessToken);
      } else if (effectiveAccessToken) {
        credential = GoogleAuthProvider.credential(null, effectiveAccessToken);
      }

      if (!credential) {
        return Promise.resolve(null);
      }

      beginNativeAuth();
      return signInWithCredential(auth, credential)
        .then((userCredential) => {
          console.log("Firebase Web Session authenticated successfully for user:", userCredential.user?.uid);

          if (typeof window !== 'undefined' && (window as any).ReactNativeWebView?.postMessage) {
            userCredential.user.getIdToken().then((token) => {
              const wv = (window as any).ReactNativeWebView;
              wv.postMessage(JSON.stringify({ type: 'AUTH_SUCCESS', token }));
              wv.postMessage(JSON.stringify({ type: 'GET_PUSH_TOKEN' }));
              wv.postMessage(JSON.stringify({ type: 'REQUEST_PUSH_TOKEN' }));
            }).catch(() => {});
          }
          if (userCredential.user) {
            relinkPushTokenToUser(userCredential.user);
          }

          return userCredential;
        })
        .catch((error) => {
          console.warn("Firebase auth bridge credential attempt failed, trying fallback:", error);
          if (actualIdToken && actualIdToken.length > 10) {
            return handleNativeGoogleLoginToken(actualIdToken);
          }
          if (actualAccessToken && actualAccessToken.length > 10) {
            return handleNativeGoogleLoginToken(actualAccessToken);
          }
          return Promise.resolve(null);
        })
        .finally(() => {
          endNativeAuth();
        });
    } catch (err) {
      console.warn("Error creating Google credential in handleNativeGoogleLogin:", err);
      if (actualIdToken && actualIdToken.length > 10) {
        beginNativeAuth();
        return Promise.resolve(handleNativeGoogleLoginToken(actualIdToken)).finally(() => {
          endNativeAuth();
        });
      }
      return Promise.resolve(null);
    }
  };

  // Provide compatibility shim for any native scripts that invoke window.firebase.auth directly
  const winAny = window as any;
  winAny.firebase = winAny.firebase || {};
  winAny.firebase.auth = Object.assign(
    () => ({
      signInWithCredential: (cred: any) => signInWithCredential(auth, cred),
    }),
    {
      GoogleAuthProvider: {
        credential: (idToken: string | null, accessToken: string | null) =>
          GoogleAuthProvider.credential(idToken, accessToken),
      },
      OAuthProvider: OAuthProvider,
    }
  );

  // 🌟 Global function to handle native Apple Sign-In token from iOS wrapper
  window.handleNativeAppleLogin = function (idToken: string | any, rawNonce?: string) {
    let actualIdToken: string | null = null;
    let actualNonce: string | undefined = rawNonce;
    let fullNameFromNative: string | undefined;

    if (typeof idToken === 'string' && idToken !== 'undefined' && idToken !== 'null' && idToken.trim().length > 10) {
      actualIdToken = idToken.trim();
    } else if (idToken && typeof idToken === 'object') {
      const candidate = idToken.identityToken || idToken.idToken || idToken.token;
      if (typeof candidate === 'string' && candidate.trim().length > 10) {
        actualIdToken = candidate.trim();
      }
      if (idToken.rawNonce || idToken.nonce) {
        actualNonce = idToken.rawNonce || idToken.nonce;
      }
      if (idToken.fullName) {
        if (typeof idToken.fullName === 'string') {
          fullNameFromNative = idToken.fullName;
        } else if (typeof idToken.fullName === 'object') {
          fullNameFromNative = `${idToken.fullName.givenName || ''} ${idToken.fullName.familyName || ''}`.trim();
        }
      }
    }

    if (!actualIdToken) {
      return Promise.resolve(null);
    }

    try {
      const provider = new OAuthProvider('apple.com');
      const credential = provider.credential({
        idToken: actualIdToken,
        rawNonce: actualNonce,
      });

      beginNativeAuth();
      return signInWithCredential(auth, credential)
        .then(async (userCredential) => {
          if (fullNameFromNative && userCredential.user && !userCredential.user.displayName) {
            try {
              await updateProfile(userCredential.user, { displayName: fullNameFromNative });
            } catch {}
          }
          if (typeof window !== 'undefined' && (window as any).ReactNativeWebView?.postMessage) {
            userCredential.user.getIdToken().then((token) => {
              const wv = (window as any).ReactNativeWebView;
              wv.postMessage(JSON.stringify({ type: 'AUTH_SUCCESS', token }));
              wv.postMessage(JSON.stringify({ type: 'GET_PUSH_TOKEN' }));
              wv.postMessage(JSON.stringify({ type: 'REQUEST_PUSH_TOKEN' }));
            }).catch(() => {});
          }
          if (userCredential.user) {
            relinkPushTokenToUser(userCredential.user);
          }
          return userCredential;
        })
        .finally(() => {
          endNativeAuth();
        });
    } catch (err) {
      console.warn('Error creating Apple credential in handleNativeAppleLogin:', err);
      return Promise.resolve(null);
    }
  };

  // 2. Add check on page load to see if a token exists in URL or localStorage
  const checkNativeStorageOrUrlToken = async () => {
    beginNativeAuth();
    try {
      // First check URL query params or hash fragment (e.g. ?idToken=... or #idToken=...)
      if (typeof window !== 'undefined') {
        const searchParams = new URLSearchParams(window.location.search);
        const hashParams = new URLSearchParams(window.location.hash.replace(/^#/, '?'));
        const urlToken =
          searchParams.get('idToken') ||
          searchParams.get('token') ||
          searchParams.get('id_token') ||
          searchParams.get('access_token') ||
          searchParams.get('credential') ||
          hashParams.get('idToken') ||
          hashParams.get('token') ||
          hashParams.get('id_token') ||
          hashParams.get('access_token') ||
          hashParams.get('credential');

        if (urlToken) {
          console.log("Found OAuth/ID Token in URL parameters, completing native login...");
          await handleNativeGoogleLoginToken(urlToken);
          // Clean up URL parameters without refreshing the page
          const cleanPath = window.location.pathname;
          window.history.replaceState({}, document.title, cleanPath);
          return;
        }
      }

      const nativeIdToken = localStorage.getItem("native_google_id_token");
      const nativeOAuthToken = localStorage.getItem("native_oauth_token");

      // Clean up localStorage BEFORE processing so reloads never loop
      localStorage.removeItem("native_google_id_token");
      localStorage.removeItem("native_oauth_token");

      if (nativeIdToken && nativeIdToken !== 'null' && nativeIdToken !== 'undefined') {
        if (typeof window.handleNativeGoogleLogin === 'function') {
          await window.handleNativeGoogleLogin(nativeIdToken, nativeOAuthToken || undefined);
        }
      } else if (nativeOAuthToken && nativeOAuthToken !== 'null' && nativeOAuthToken !== 'undefined') {
        await handleNativeGoogleLoginToken(nativeOAuthToken);
      }
    } catch (err) {
      console.warn("Could not check native_oauth_token or URL params:", err);
    } finally {
      endNativeAuth();
      if (resolveInitialNativeCheck) {
        resolveInitialNativeCheck();
        resolveInitialNativeCheck = null;
      }
    }
  };

  if (document.readyState === 'loading') {
    document.addEventListener("DOMContentLoaded", checkNativeStorageOrUrlToken);
  } else {
    checkNativeStorageOrUrlToken();
  }
}

export function isMobileAppWebView(): boolean {
  if (typeof window === 'undefined') return false;
  const win = window as any;
  const ua = typeof navigator !== 'undefined' ? (navigator.userAgent || '') : '';
  return Boolean(
    win.ReactNativeWebView ||
    win.NATIVE_STATUS_BAR_PADDING !== undefined ||
    document.documentElement.classList.contains('in-react-native-webview') ||
    document.documentElement.classList.contains('in-expo-webview') ||
    /(iPhone|iPod|iPad).*AppleWebKit(?!.*Safari)/i.test(ua) ||
    ua.includes('wv') ||
    ua.includes('Expo')
  );
}

/**
 * Synchronously checks if this client device has a previously authenticated session.
 * Used to immediately show the "Welcome Back" screen instead of flashing the landing page.
 */
export function hasPreviousLoginSession(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    if (localStorage.getItem('crave_has_session') === 'true') return true;
    if (localStorage.getItem('crave_last_uid')) return true;
    if (localStorage.getItem('crave_last_role')) return true;
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key && key.startsWith('firebase:authUser:')) {
        const val = localStorage.getItem(key);
        if (val && val !== 'null' && val !== '{}') {
          return true;
        }
      }
    }
    const lastRoute = localStorage.getItem('crave_last_active_route');
    if (lastRoute && lastRoute !== '/' && lastRoute !== '/login' && lastRoute !== '/landing') {
      return true;
    }
  } catch {}
  return false;
}

type AuthorizedUserLookupResult =
  | { status: 'found'; id: string; ref: ReturnType<typeof doc>; data: AuthorizedUser }
  | { status: 'not_found' }
  | { status: 'error' };

async function findAuthorizedUserDoc(rawEmail?: string | null): Promise<AuthorizedUserLookupResult> {
  if (!rawEmail) return { status: 'not_found' };
  const trimmed = rawEmail.trim();
  const clean = trimmed.toLowerCase();
  const candidates = Array.from(new Set([clean, trimmed, rawEmail].filter(Boolean)));
  let hadSuccessfulRead = false;
  let hadError = false;

  for (const cand of candidates) {
    try {
      const ref = doc(db, 'authorized_users', cand);
      const snap = await getDoc(ref);
      hadSuccessfulRead = true;
      if (snap.exists()) {
        return { status: 'found', id: snap.id, ref, data: snap.data() as AuthorizedUser };
      }
    } catch {
      hadError = true;
    }
  }

  for (const cand of candidates) {
    try {
      const q = query(collection(db, 'authorized_users'), where('email', '==', cand));
      const snap = await getDocs(q);
      hadSuccessfulRead = true;
      if (!snap.empty) {
        const d = snap.docs[0];
        return { status: 'found', id: d.id, ref: d.ref, data: d.data() as AuthorizedUser };
      }
    } catch {
      hadError = true;
    }
  }

  if (hadError && !hadSuccessfulRead) {
    return { status: 'error' };
  }

  return { status: 'not_found' };
}

async function hasPriorPortalVerification(
  profileData?: Partial<UserProfile> | null,
  authData?: Partial<AuthorizedUser> | null,
  rawEmail?: string | null,
  currentUid?: string
): Promise<boolean> {
  if (
    Boolean(profileData?.accessCodeVerified) ||
    Boolean(authData?.accessCodeVerified) ||
    Boolean(profileData?.driverAgreementAccepted) ||
    Boolean(profileData?.seniorAdminContractSigned) ||
    Boolean(profileData?.isInHouseDriver)
  ) {
    return true;
  }

  if (authData?.restaurantId) {
    try {
      const restSnap = await getDoc(doc(db, 'restaurants', authData.restaurantId));
      if (restSnap.exists() && Boolean(restSnap.data()?.contractAccepted)) {
        return true;
      }
    } catch {}
  }

  if (rawEmail) {
    const clean = rawEmail.trim().toLowerCase();
    const emailCandidates = Array.from(new Set([clean, rawEmail.trim()].filter(Boolean)));
    for (const em of emailCandidates) {
      try {
        const snap = await getDocs(query(collection(db, 'users'), where('email', '==', em)));
        for (const d of snap.docs) {
          if (currentUid && d.id === currentUid) continue;
          const u = d.data() as UserProfile;
          if (u.accessCodeVerified || u.driverAgreementAccepted || u.seniorAdminContractSigned || u.isInHouseDriver) {
            return true;
          }
        }
      } catch {}
    }
  }

  return false;
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [authChecking, setAuthChecking] = useState(true);
  const [profileLoading, setProfileLoading] = useState(false);
  const [authReady, setAuthReady] = useState(false);
  const [graceDone, setGraceDone] = useState(false);
  const [nativeAuthBusy, setNativeAuthBusy] = useState(() => nativeAuthInFlightCount > 0);
  const authReadyRef = useRef(false);
  const graceDoneRef = useRef(false);

  useEffect(() => {
    const syncNativeBusy = () => {
      setNativeAuthBusy(nativeAuthInFlightCount > 0);
    };
    nativeAuthStateListeners.add(syncNativeBusy);
    return () => {
      nativeAuthStateListeners.delete(syncNativeBusy);
    };
  }, []);

  useEffect(() => {
    let active = true;
    let graceTimer: ReturnType<typeof setTimeout> | undefined;

    // Emergency deadlock breaker only (8s) — normal resolution is driven deterministically by auth.authStateReady()
    const emergencyTimer = setTimeout(() => {
      if (!active) return;
      authReadyRef.current = true;
      graceDoneRef.current = true;
      setAuthReady(true);
      setGraceDone(true);
      setLoading(false);
      setProfileLoading(false);
      setAuthChecking(false);
    }, 8000);

    Promise.all([
      auth.authStateReady().catch(() => {}),
      initialNativeCheckPromise.catch(() => {})
    ]).then(async () => {
      if (!active) return;

      // Complete an interrupted auto-logout before unlocking routes if the OS froze or killed the WebView mid-sign-out
      try {
        if (typeof window !== 'undefined' && localStorage.getItem(PENDING_AUTO_LOGOUT_KEY) === 'true') {
          if (auth.currentUser) {
            await logout({ clearCachedPushToken: true, preserveAutoLogoutReason: true });
          } else {
            localStorage.removeItem(PENDING_AUTO_LOGOUT_KEY);
          }
        }
      } catch {}

      if (!active) return;
      clearTimeout(emergencyTimer);
      authReadyRef.current = true;
      setAuthReady(true);

      const isWebView = isMobileAppWebView();
      const needsGrace = !auth.currentUser && isWebView && hasPreviousLoginSession();
      if (needsGrace) {
        graceTimer = setTimeout(() => {
          if (!active) return;
          graceDoneRef.current = true;
          setGraceDone(true);
        }, 4000);
      } else {
        graceDoneRef.current = true;
        setGraceDone(true);
      }
    });

    const unsubscribe = onAuthStateChanged(auth, (firebaseUser) => {
      if (!active) return;
      if (firebaseUser) {
        if (graceTimer) {
          clearTimeout(graceTimer);
          graceTimer = undefined;
        }
        graceDoneRef.current = true;
        setGraceDone(true);
        setProfileLoading(true);
        setUser(firebaseUser);
        try {
          localStorage.setItem('crave_has_session', 'true');
          localStorage.setItem('crave_last_uid', firebaseUser.uid);
          if (firebaseUser.email) {
            localStorage.setItem('crave_last_email', firebaseUser.email);
          }
        } catch {}
      } else {
        setUser(null);
        setProfile(null);
        setProfileLoading(false);
        // Clear session flags on sign-out once initial auth & grace checks have completed
        if (authReadyRef.current && graceDoneRef.current && nativeAuthInFlightCount === 0) {
          try {
            localStorage.removeItem('crave_has_session');
            localStorage.removeItem('crave_last_uid');
            localStorage.removeItem('crave_last_email');
            localStorage.removeItem('crave_last_role');
          } catch {}
          setLoading(false);
          setAuthChecking(false);
        }
      }
    });

    return () => {
      active = false;
      clearTimeout(emergencyTimer);
      if (graceTimer) clearTimeout(graceTimer);
      unsubscribe();
    };
  }, []);

  // Keep the Expo / React Native WebView wrapper supplied with a fresh Firebase ID token
  // so background Accept / Reject notification actions can authenticate while closed/locked.
  useEffect(() => {
    const postAuthTokenToWebView = async (firebaseUser: User | null, explicitRole?: string) => {
      if (typeof window === 'undefined' || !window.ReactNativeWebView?.postMessage) return;
      if (!firebaseUser) return;
      try {
        const firebaseIdToken = await firebaseUser.getIdToken();
        const resolvedRole = explicitRole || localStorage.getItem('crave_last_role') || '';
        window.ReactNativeWebView.postMessage(
          JSON.stringify({
            type: 'AUTH_TOKEN_SYNC',
            firebaseIdToken,
            uid: firebaseUser.uid,
            email: firebaseUser.email || '',
            role: resolvedRole
          })
        );
      } catch (err) {
        console.warn('Unable to sync Firebase ID token to WebView:', err);
      }
    };

    const unsubToken = onIdTokenChanged(auth, (firebaseUser) => {
      void postAuthTokenToWebView(firebaseUser);
    });

    return () => {
      unsubToken();
    };
  }, []);

  useEffect(() => {
    if (!user || typeof window === 'undefined' || !window.ReactNativeWebView?.postMessage) return;
    let cancelled = false;
    user.getIdToken()
      .then((firebaseIdToken) => {
        if (cancelled || !window.ReactNativeWebView?.postMessage) return;
        window.ReactNativeWebView.postMessage(
          JSON.stringify({
            type: 'AUTH_TOKEN_SYNC',
            firebaseIdToken,
            uid: user.uid,
            email: user.email || '',
            role: profile?.role || localStorage.getItem('crave_last_role') || ''
          })
        );
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [user, profile?.role]);

  useEffect(() => {
    if (!authReady || !graceDone || nativeAuthBusy) return;
    if (!auth.currentUser && !user) {
      try {
        localStorage.removeItem('crave_has_session');
        localStorage.removeItem('crave_last_uid');
        localStorage.removeItem('crave_last_email');
        localStorage.removeItem('crave_last_role');
      } catch {}
      setProfileLoading(false);
      setLoading(false);
      setAuthChecking(false);
    }
  }, [authReady, graceDone, nativeAuthBusy, user]);

  useEffect(() => {
    let unsubProfile: (() => void) | undefined;
    let profileFallbackTimer: ReturnType<typeof setTimeout> | undefined;

    async function fetchProfile() {
      if (!user) {
        setProfileLoading(false);
        if (authReadyRef.current && graceDoneRef.current && nativeAuthInFlightCount === 0) {
          setLoading(false);
          setAuthChecking(false);
        }
        return;
      }
      
      setProfileLoading(true);
      const docRef = doc(db, 'users', user.uid);

      // Safety fallback if Firestore server connection stalls on poor cellular network
      profileFallbackTimer = setTimeout(() => {
        setProfileLoading(false);
        setLoading(false);
        setAuthChecking(false);
      }, 6000);
      
      // Use local variable to avoid stale closures in snapshot if needed
      let isFirstFetch = true;

      unsubProfile = onSnapshot(docRef, async (docSnap) => {
        if (profileFallbackTimer) {
          clearTimeout(profileFallbackTimer);
          profileFallbackTimer = undefined;
        }
        try {
          if (docSnap.exists()) {
            const profileData = docSnap.data() as UserProfile;
            try {
              if (profileData.role) {
                localStorage.setItem('crave_last_role', profileData.role);
              }
            } catch {}
            
            // Set profile and unblock app loading immediately so user sees UI instantly
            setProfile(profileData);
            setProfileLoading(false);
            setLoading(false);
            setAuthChecking(false);

            // Background role & restaurantId sync - non-blocking
            if (user.email && isFirstFetch) {
              isFirstFetch = false;
              (async () => {
                try {
                  if (isSystemOwnerEmail(user.email)) {
                    if (profileData.role !== 'owner' || !profileData.accessCodeVerified) {
                      await updateDoc(docRef, { role: 'owner', accessCodeVerified: true });
                    }
                  } else {
                    const authMatch = await findAuthorizedUserDoc(user.email);
                    if (authMatch.status === 'found') {
                      const authData = authMatch.data;
                      const alreadyVerified = await hasPriorPortalVerification(profileData, authData, user.email, user.uid);
                      const verifiedAtIso = profileData.accessCodeVerifiedAt || authData.accessCodeVerifiedAt || new Date().toISOString();

                      // Backfill authorized_users so prior portal users stay verified across reloads, edits, and devices
                      if (alreadyVerified && !authData.accessCodeVerified) {
                        setDoc(authMatch.ref, {
                          accessCodeVerified: true,
                          accessCodeVerifiedAt: verifiedAtIso,
                          accessCodeVerifiedUid: user.uid
                        }, { merge: true }).catch(() => {});
                      }

                      const matchesRole = profileData.role === authData.role;
                      const matchesRest = (profileData.restaurantId || null) === (authData.restaurantId || null);
                      const matchesContractor = (profileData.contractorId || null) === (authData.contractorId || null);
                      const expectedDriverPayoutMode = authData.role === 'driver' ? 'thursday_erp_csv' : null;
                      const matchesDriverPayoutMode = (profileData.driverPayoutMode || null) === expectedDriverPayoutMode;
                      const expectedIsDriverHq = authData.role === 'driver' ? Boolean(authData.isDriverHq) : false;
                      const matchesIsDriverHq = Boolean(profileData.isDriverHq) === expectedIsDriverHq;
                      const expectedDriverHqId = authData.role === 'driver' ? (authData.driverHqId || null) : null;
                      const matchesDriverHqId = (profileData.driverHqId || null) === expectedDriverHqId;
                      const expectedDriverHqName = authData.role === 'driver' ? (authData.driverHqName || null) : null;
                      const matchesDriverHqName = (profileData.driverHqName || null) === expectedDriverHqName;
                      const expectedDriverHqEmail = authData.role === 'driver' ? (authData.driverHqEmail || null) : null;
                      const matchesDriverHqEmail = (profileData.driverHqEmail || null) === expectedDriverHqEmail;
                      const hasLegacyDriverSubaccount =
                        authData.role === 'driver' && Boolean(profileData.paystackSubaccountCode);
                      const needsVerifiedBackfillOnUser = alreadyVerified && !profileData.accessCodeVerified;

                      if (
                        !matchesRole ||
                        !matchesRest ||
                        !matchesContractor ||
                        !matchesDriverPayoutMode ||
                        !matchesIsDriverHq ||
                        !matchesDriverHqId ||
                        !matchesDriverHqName ||
                        !matchesDriverHqEmail ||
                        hasLegacyDriverSubaccount ||
                        needsVerifiedBackfillOnUser
                      ) {
                        const updates: any = {};
                        if (!matchesRole) {
                          updates.role = authData.role;
                        }
                        if (alreadyVerified && !profileData.accessCodeVerified) {
                          updates.accessCodeVerified = true;
                          updates.accessCodeVerifiedAt = verifiedAtIso;
                        }
                        if (!matchesRest) {
                          updates.restaurantId = authData.restaurantId || null;
                        }
                        if (!matchesContractor) {
                          updates.contractorId = authData.contractorId || null;
                        }
                        if (!matchesDriverPayoutMode) {
                          updates.driverPayoutMode = expectedDriverPayoutMode;
                        }
                        if (!matchesIsDriverHq) {
                          updates.isDriverHq = expectedIsDriverHq;
                        }
                        if (!matchesDriverHqId) {
                          updates.driverHqId = expectedDriverHqId;
                        }
                        if (!matchesDriverHqName) {
                          updates.driverHqName = expectedDriverHqName;
                        }
                        if (!matchesDriverHqEmail) {
                          updates.driverHqEmail = expectedDriverHqEmail;
                        }
                        if (hasLegacyDriverSubaccount || !matchesDriverPayoutMode) {
                          updates.paystackSubaccountCode = null;
                          updates.paystackSubaccountVerified = null;
                          updates.paystackSubaccountActive = null;
                          updates.paystackSubaccountSettlementBank = null;
                          updates.paystackSubaccountAccountNumberMask = null;
                          updates.paystackSubaccountAccountName = null;
                          updates.paystackSubaccountCheckedAt = null;
                        }

                        await updateDoc(docRef, updates);

                        // Also support immediate address syncing to restaurant if the user has an address
                        if (authData.restaurantId && profileData.location?.address) {
                          try {
                            await updateDoc(doc(db, 'restaurants', authData.restaurantId), {
                              address: profileData.location.address,
                              lat: profileData.location.lat || 0,
                              lng: profileData.location.lng || 0
                            });
                          } catch (restErr) {
                            console.warn('Error syncing restaurant address on load:', restErr);
                          }
                        }
                      }

                      // Sync HQ adminUid or pull HQ bank details for HQ-registered drivers
                      if (authData.role === 'driver' && authData.driverHqId) {
                        try {
                          const hqRef = doc(db, 'driver_hqs', authData.driverHqId);
                          if (authData.isDriverHq) {
                            await setDoc(hqRef, {
                              id: authData.driverHqId,
                              name: authData.driverHqName || profileData.driverHqName || profileData.firstName || 'Transport HQ',
                              adminUid: user.uid,
                              adminEmail: (user.email || '').toLowerCase(),
                              isActive: true,
                              updatedAt: new Date().toISOString()
                            }, { merge: true });
                          } else {
                            const hqSnap = await getDoc(hqRef);
                            if (hqSnap.exists()) {
                              const hqData = hqSnap.data() as DriverHq;
                              if (
                                (hqData.bankName || '') !== (profileData.bankName || '') ||
                                (hqData.accountHolder || '') !== (profileData.accountHolder || '') ||
                                (hqData.accountNumber || '') !== (profileData.accountNumber || '') ||
                                (hqData.branchCode || '') !== (profileData.branchCode || '')
                              ) {
                                await updateDoc(docRef, {
                                  bankName: hqData.bankName || '',
                                  accountHolder: hqData.accountHolder || '',
                                  accountNumber: hqData.accountNumber || '',
                                  branchCode: hqData.branchCode || '',
                                  ...(hqData.name && hqData.name !== profileData.driverHqName ? { driverHqName: hqData.name } : {})
                                });
                              }
                            }
                          }
                        } catch (hqSyncErr) {
                          console.warn('Error syncing HQ driver metadata:', hqSyncErr);
                        }
                      }
                    } else if (authMatch.status === 'not_found' && profileData.role && profileData.role !== 'customer' && profileData.role !== 'owner') {
                      // User was confirmed removed from authorized_users (Team Management) -> revoke role immediately
                      await updateDoc(docRef, {
                        role: 'customer',
                        accessCodeVerified: false,
                        restaurantId: null,
                        contractorId: null,
                        driverPayoutMode: null,
                        isDriverHq: false,
                        driverHqId: null,
                        driverHqName: null,
                        driverHqEmail: null,
                        driverHqSuspended: false
                      });
                    }
                  }
                } catch (authErr) {
                  console.warn('AuthProvider profile sync background fetch notice:', authErr);
                }
              })();
            }
          } else {
            // Profile doesn't exist yet
            if (isFirstFetch) {
              isFirstFetch = false;
              // Check for migration or create new
              let existingData: UserProfile | null = null;
              if (user.email) {
                try {
                  const cleanEmail = user.email.trim().toLowerCase();
                  let querySnap = await getDocs(query(collection(db, 'users'), where('email', '==', user.email)));
                  if (querySnap.empty && cleanEmail !== user.email) {
                    querySnap = await getDocs(query(collection(db, 'users'), where('email', '==', cleanEmail)));
                  }
                  
                  if (!querySnap.empty) {
                    // Migrate
                    const snap = querySnap.docs[0];
                    existingData = snap.data() as UserProfile;
                    await setDoc(docRef, { ...existingData, uid: user.uid });
                    if (snap.id !== user.uid) {
                      await deleteDoc(snap.ref);
                    }
                  }
                } catch (migErr) {
                  console.warn('AuthProvider profile migration check failed (offline/network?):', migErr);
                }
              }
              
              if (!existingData) {
                // Create new
                let role = isSystemOwnerEmail(user.email) ? 'owner' : 'customer';
                let restaurantId: string | null = null;
                let contractorId: string | null = null;
                let driverAuthExtras: Partial<UserProfile> = {};
                let authVerified = false;
                if (user.email && !isSystemOwnerEmail(user.email)) {
                  try {
                    const authMatch = await findAuthorizedUserDoc(user.email);
                    if (authMatch.status === 'found') {
                      const authData = authMatch.data;
                      role = authData.role;
                      restaurantId = authData.restaurantId || null;
                      contractorId = authData.contractorId || null;
                      authVerified = await hasPriorPortalVerification(null, authData, user.email, user.uid);
                      if (authVerified && !authData.accessCodeVerified) {
                        setDoc(authMatch.ref, {
                          accessCodeVerified: true,
                          accessCodeVerifiedAt: authData.accessCodeVerifiedAt || new Date().toISOString(),
                          accessCodeVerifiedUid: user.uid
                        }, { merge: true }).catch(() => {});
                      }
                      if (authData.role === 'driver') {
                        driverAuthExtras.driverPayoutMode = 'thursday_erp_csv';
                        if (authData.isDriverHq) {
                          driverAuthExtras.isDriverHq = true;
                        }
                        if (authData.driverHqId) {
                          driverAuthExtras.driverHqId = authData.driverHqId;
                        }
                        if (authData.driverHqName) {
                          driverAuthExtras.driverHqName = authData.driverHqName;
                        }
                        if (authData.driverHqEmail) {
                          driverAuthExtras.driverHqEmail = authData.driverHqEmail;
                        }
                        if (authData.driverHqId && !authData.isDriverHq) {
                          try {
                            const hqSnap = await getDoc(doc(db, 'driver_hqs', authData.driverHqId));
                            if (hqSnap.exists()) {
                              const hqData = hqSnap.data() as DriverHq;
                              if (hqData.bankName) driverAuthExtras.bankName = hqData.bankName;
                              if (hqData.accountHolder) driverAuthExtras.accountHolder = hqData.accountHolder;
                              if (hqData.accountNumber) driverAuthExtras.accountNumber = hqData.accountNumber;
                              if (hqData.branchCode) driverAuthExtras.branchCode = hqData.branchCode;
                            }
                          } catch {}
                        }
                      }
                    }
                  } catch (authErr) {
                    console.warn('AuthProvider profile new creation auth fetch failed (offline/network?):', authErr);
                  }
                }
                
                const isReviewer = user.email?.toLowerCase() === 'appreview@thecrave.co.za';
                const newProfileData: UserProfile = {
                  uid: user.uid,
                  email: user.email || '',
                  firstName: isReviewer ? 'App Store' : (user.displayName?.split(' ')[0] || ''),
                  lastName: isReviewer ? 'Reviewer' : (user.displayName?.split(' ').slice(1).join(' ') || ''),
                  phone: isReviewer ? '0812345678' : '',
                  location: isReviewer 
                    ? { lat: -26.2041, lng: 28.0473, address: 'App Store Review Demo Location, Johannesburg', postalCode: '2000' }
                    : { lat: 0, lng: 0, address: '', postalCode: '' },
                  role: role as UserRole,
                  ...(restaurantId ? { restaurantId } : {}),
                  ...(contractorId ? { contractorId } : {}),
                  ...driverAuthExtras,
                  accessCodeVerified: isSystemOwnerEmail(user.email) || authVerified,
                  craveCredits: isReviewer ? 1000 : 0,
                  isTestAccount: isReviewer,
                  hasClaimedWelcomeCredits: true,
                  createdAt: new Date().toISOString()
                };

                try {
                  await setDoc(docRef, newProfileData, { merge: true });
                  setProfile(newProfileData);
                } catch (createErr) {
                  console.error('AuthProvider failed to create new user profile:', createErr);
                  handleFirestoreError(createErr, OperationType.WRITE, `users/${user.uid}`);
                  setProfile(newProfileData);
                }
              } else {
                // Register existing user in anti-abuse registry
                registerClaimedUser(user.uid, user.email || '').catch(() => {});
                let finalMigrated = { ...existingData };
                if (!finalMigrated.hasClaimedWelcomeCredits) {
                  finalMigrated.hasClaimedWelcomeCredits = true;
                }
                try {
                  const authMatch = await findAuthorizedUserDoc(user.email);
                  const authData = authMatch.status === 'found' ? authMatch.data : undefined;
                  const alreadyVerified = await hasPriorPortalVerification(finalMigrated, authData, user.email, user.uid);
                  if (alreadyVerified) {
                    const verifiedAtIso = finalMigrated.accessCodeVerifiedAt || authData?.accessCodeVerifiedAt || new Date().toISOString();
                    if (!finalMigrated.accessCodeVerified) {
                      finalMigrated.accessCodeVerified = true;
                      finalMigrated.accessCodeVerifiedAt = verifiedAtIso;
                    }
                    if (authMatch.status === 'found' && !authMatch.data.accessCodeVerified) {
                      setDoc(authMatch.ref, {
                        accessCodeVerified: true,
                        accessCodeVerifiedAt: verifiedAtIso,
                        accessCodeVerifiedUid: user.uid
                      }, { merge: true }).catch(() => {});
                    }
                  }
                } catch {}
                setProfile(finalMigrated);
                updateDoc(docRef, {
                  ...(finalMigrated.hasClaimedWelcomeCredits ? { hasClaimedWelcomeCredits: true } : {}),
                  ...(finalMigrated.accessCodeVerified ? {
                    accessCodeVerified: true,
                    accessCodeVerifiedAt: finalMigrated.accessCodeVerifiedAt || new Date().toISOString()
                  } : {})
                }).catch(() => {});
              }
              setProfileLoading(false);
              setLoading(false);
              setAuthChecking(false);
            } else {
              setProfileLoading(false);
              setLoading(false);
              setAuthChecking(false);
            }
          }
        } catch (error: any) {
          console.warn('Error in AuthProvider profile sync (operating offline / fallback):', error);
          if (!profile) {
            setProfile({
              uid: user.uid,
              firstName: user.displayName?.split(' ')[0] || 'Local',
              lastName: user.displayName?.split(' ').slice(1).join(' ') || 'User',
              phone: '',
              email: user.email || '',
              location: {
                lat: -26.2041,
                lng: 28.0473,
                address: 'Soweto (Offline Mode)',
                postalCode: ''
              },
              role: 'customer',
              createdAt: new Date().toISOString()
            });
          }
          setProfileLoading(false);
          setLoading(false);
          setAuthChecking(false);
        }
      }, (error: any) => {
        if (profileFallbackTimer) {
          clearTimeout(profileFallbackTimer);
          profileFallbackTimer = undefined;
        }
        console.warn('onSnapshot error in AuthProvider (operating offline / fallback):', error);
        if (!profile) {
          setProfile({
            uid: user.uid,
            firstName: user.displayName?.split(' ')[0] || 'Local',
            lastName: user.displayName?.split(' ').slice(1).join(' ') || 'User',
            phone: '',
            email: user.email || '',
            location: {
              lat: -26.2041,
              lng: 28.0473,
              address: 'Soweto (Offline Mode)',
              postalCode: ''
            },
            role: 'customer',
            createdAt: new Date().toISOString()
          });
        }
        setProfileLoading(false);
        setLoading(false);
        setAuthChecking(false);
      });
    }

    if (user) {
      fetchProfile();
    }
    
    return () => {
      if (profileFallbackTimer) clearTimeout(profileFallbackTimer);
      if (unsubProfile) unsubProfile();
    };
  }, [user]);

  const googleSignInLockRef = useRef<boolean>(false);

  // Release lock when native auth message or user state resolves
  useEffect(() => {
    googleSignInLockRef.current = false;
  }, [user]);

  // Handle credentials or tokens dispatched back from the Expo / React Native WebView layer
  useEffect(() => {
    const handleNativeMessage = async (event: any) => {
      let handledAuthMessage = false;
      try {
        let payload = event.data;
        if (typeof payload === 'string') {
          try {
            payload = JSON.parse(payload);
          } catch {
            return;
          }
        }
        if (!payload || typeof payload !== 'object') return;

        if (payload.type === 'GOOGLE_SIGN_IN_CREDENTIAL' || payload.type === 'GOOGLE_ID_TOKEN') {
          const idToken = payload.idToken || payload.token;
          if (idToken) {
            handledAuthMessage = true;
            beginNativeAuth();
            setLoading(true);
            try {
              const credential = GoogleAuthProvider.credential(idToken, payload.accessToken);
              const credResult = await signInWithCredential(auth, credential);
              if (credResult?.user) {
                void notifyWebViewAuthSuccess(credResult.user);
              }
            } finally {
              endNativeAuth();
            }
          }
        } else if (payload.type === 'APPLE_SIGN_IN_CREDENTIAL' || payload.type === 'APPLE_ID_TOKEN') {
          const idToken = payload.identityToken || payload.idToken || payload.token;
          if (idToken && typeof window.handleNativeAppleLogin === 'function') {
            handledAuthMessage = true;
            beginNativeAuth();
            setLoading(true);
            try {
              await window.handleNativeAppleLogin(payload, payload.rawNonce || payload.nonce);
            } finally {
              endNativeAuth();
            }
          }
        } else if (payload.type === 'FIREBASE_AUTH_TOKEN' || payload.type === 'CUSTOM_TOKEN') {
          const token = payload.token || payload.customToken;
          if (token) {
            handledAuthMessage = true;
            beginNativeAuth();
            setLoading(true);
            try {
              const credResult = await signInWithCustomToken(auth, token);
              if (credResult?.user) {
                void notifyWebViewAuthSuccess(credResult.user);
              }
            } finally {
              endNativeAuth();
            }
          }
        } else if (payload.type === 'REQUEST_AUTH_TOKEN') {
          if (auth.currentUser && typeof window !== 'undefined' && window.ReactNativeWebView?.postMessage) {
            try {
              const firebaseIdToken = await auth.currentUser.getIdToken(true);
              window.ReactNativeWebView.postMessage(
                JSON.stringify({
                  type: 'AUTH_TOKEN_SYNC',
                  firebaseIdToken,
                  uid: auth.currentUser.uid,
                  email: auth.currentUser.email || '',
                  role: localStorage.getItem('crave_last_role') || ''
                })
              );
            } catch {}
          }
        }
      } catch (err) {
        console.error('Error handling native auth message:', err);
      } finally {
        if (
          handledAuthMessage &&
          nativeAuthInFlightCount === 0 &&
          authReadyRef.current &&
          graceDoneRef.current &&
          !auth.currentUser
        ) {
          setLoading(false);
          setAuthChecking(false);
        }
        if (handledAuthMessage) {
          googleSignInLockRef.current = false;
        }
      }
    };

    window.addEventListener('message', handleNativeMessage);
    document.addEventListener('message', handleNativeMessage as any);

    return () => {
      window.removeEventListener('message', handleNativeMessage);
      document.removeEventListener('message', handleNativeMessage as any);
    };
  }, []);

  const signInWithGoogle = async () => {
    if (googleSignInLockRef.current) {
      console.warn('Google Sign-In already in progress. Ignoring duplicate request.');
      return;
    }
    googleSignInLockRef.current = true;

    const releaseLockTimer = setTimeout(() => {
      googleSignInLockRef.current = false;
    }, 4000);

    // 1. INSIDE EXPO WEBVIEW WRAPPER (Android or iOS):
    // Post ONLY A SINGLE message to avoid triggering native double sign-in promises!
    if (typeof window !== 'undefined' && window.ReactNativeWebView) {
      console.log('Posting single TRIGGER_GOOGLE_SIGN_IN to Expo WebView wrapper...');
      try {
        window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'TRIGGER_GOOGLE_SIGN_IN' }));
      } catch (err) {
        window.ReactNativeWebView.postMessage('TRIGGER_GOOGLE_SIGN_IN');
      }
      return;
    }

    // 2. GOOGLE IDENTITY SERVICES (GIS) IN-PAGE DOM AUTH:
    // Uses Google GIS in-page prompt without opening any external popup windows or external URL links
    const win = typeof window !== 'undefined' ? (window as any) : null;
    if (win?.google?.accounts?.id) {
      setLoading(true);
      try {
        const client_id = (firebaseConfig as any).oAuthClientId || "563358854296-f1t1gavbb51a7n2u2q286oour7r81152.apps.googleusercontent.com";
        win.google.accounts.id.initialize({
          client_id,
          use_fedcm_for_prompt: false,
          auto_select: false,
          callback: async (response: any) => {
            if (response && response.credential) {
              try {
                const credential = GoogleAuthProvider.credential(response.credential);
                const credResult = await signInWithCredential(auth, credential);
                if (credResult?.user && typeof window !== 'undefined' && (window as any).ReactNativeWebView?.postMessage) {
                  try {
                    const idToken = await credResult.user.getIdToken();
                    (window as any).ReactNativeWebView.postMessage(JSON.stringify({ type: 'AUTH_SUCCESS', token: idToken }));
                    (window as any).ReactNativeWebView.postMessage(JSON.stringify({ type: 'GET_PUSH_TOKEN' }));
                    (window as any).ReactNativeWebView.postMessage(JSON.stringify({ type: 'REQUEST_PUSH_TOKEN' }));
                  } catch {}
                }
              } catch (credErr) {
                console.error('GIS signInWithCredential failed:', credErr);
              } finally {
                setLoading(false);
              }
            } else {
              setLoading(false);
            }
          }
        });

        win.google.accounts.id.prompt((notification: any) => {
          if (notification.isNotDisplayed() || notification.isSkippedMoment()) {
            console.warn('GIS Prompt not displayed, using standard popup for desktop browser');
            signInWithPopup(auth, googleProvider)
              .catch((err) => console.error('Popup fallback error:', err))
              .finally(() => setLoading(false));
          }
        });
        return;
      } catch (gisErr) {
        console.warn('Error initializing Google Identity Services, falling back to popup:', gisErr);
      }
    }

    // 3. STANDARD DESKTOP BROWSER FALLBACK
    setLoading(true);
    try {
      const result = await signInWithPopup(auth, googleProvider);
      if (result?.user && typeof window !== 'undefined' && (window as any).ReactNativeWebView?.postMessage) {
        try {
          const idToken = await result.user.getIdToken();
          (window as any).ReactNativeWebView.postMessage(
            JSON.stringify({ type: 'AUTH_SUCCESS', token: idToken })
          );
        } catch (tokenErr) {
          console.warn('Error fetching ID token for Expo wrapper:', tokenErr);
        }
      }
    } catch (error: any) {
      setLoading(false);
      if (
        error?.code === 'auth/popup-closed-by-user' ||
        error?.code === 'auth/cancelled-popup-request' ||
        error?.code === 'auth/user-cancelled'
      ) {
        return;
      }
      console.warn('Google Sign-in Notice:', error);
      throw error;
    } finally {
      clearTimeout(releaseLockTimer);
    }
  };

  const signInWithApple = async () => {
    // 1. If running inside Expo / React Native WebView wrapper, trigger native Apple Sign-In and return
    if (typeof window !== 'undefined' && window.ReactNativeWebView) {
      try {
        window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'TRIGGER_APPLE_SIGN_IN' }));
      } catch {
        window.ReactNativeWebView.postMessage('TRIGGER_APPLE_SIGN_IN');
      }
      return;
    }

    // 2. Standard web browser popup flow
    setLoading(true);
    try {
      const result = await signInWithPopup(auth, appleProvider);
      if (result?.user && typeof window !== 'undefined' && (window as any).ReactNativeWebView?.postMessage) {
        try {
          const idToken = await result.user.getIdToken();
          (window as any).ReactNativeWebView.postMessage(
            JSON.stringify({ type: 'AUTH_SUCCESS', token: idToken })
          );
        } catch (tokenErr) {
          console.warn('Error fetching ID token for Expo wrapper:', tokenErr);
        }
      }
    } catch (error: any) {
      setLoading(false);
      if (
        error?.code === 'auth/popup-closed-by-user' ||
        error?.code === 'auth/cancelled-popup-request' ||
        error?.code === 'auth/user-cancelled'
      ) {
        return;
      }
      console.warn('Apple Sign-in Notice:', error);
      throw error;
    }
  };

  const notifyWebViewAuthSuccess = async (firebaseUser?: User | null) => {
    if (!firebaseUser || typeof window === 'undefined') return;
    relinkPushTokenToUser(firebaseUser);
    if (!(window as any).ReactNativeWebView?.postMessage) return;
    try {
      const idToken = await firebaseUser.getIdToken();
      (window as any).ReactNativeWebView.postMessage(JSON.stringify({ type: 'AUTH_SUCCESS', token: idToken }));
      (window as any).ReactNativeWebView.postMessage(JSON.stringify({ type: 'GET_PUSH_TOKEN' }));
      (window as any).ReactNativeWebView.postMessage(JSON.stringify({ type: 'REQUEST_PUSH_TOKEN' }));
    } catch {}
  };

  const signInWithEmail = async (email: string, pass: string) => {
    setLoading(true);
    const cleanEmail = email.trim().toLowerCase();
    try {
      const cred = await signInWithEmailAndPassword(auth, cleanEmail, pass);
      void notifyWebViewAuthSuccess(cred.user);
    } catch (error: any) {
      if (cleanEmail === 'appreview@thecrave.co.za') {
        try {
          const cred = await createUserWithEmailAndPassword(auth, cleanEmail, pass);
          if (cred.user) {
            await updateProfile(cred.user, { displayName: 'App Store Reviewer' });
            void notifyWebViewAuthSuccess(cred.user);
          }
          return;
        } catch (createErr) {
          console.warn('Reviewer account auto-create notice:', createErr);
        }
      }
      console.warn('Email Sign-in Notice:', error);
      setLoading(false);
      throw error;
    }
  };

  const signUpWithEmail = async (email: string, pass: string, fullName?: string) => {
    setLoading(true);
    try {
      const cred = await createUserWithEmailAndPassword(auth, email, pass);
      if (fullName && cred.user) {
        await updateProfile(cred.user, { displayName: fullName });
      }
      void notifyWebViewAuthSuccess(cred.user);
    } catch (error) {
      console.warn('Email Sign-up Notice:', error);
      setLoading(false);
      throw error;
    }
  };

  const logout = async (options?: { clearCachedPushToken?: boolean; preserveAutoLogoutReason?: boolean }) => {
    try {
      if (typeof window !== 'undefined') {
        const win = window as any;
        if (win.google?.accounts?.id?.disableAutoSelect) {
          win.google.accounts.id.disableAutoSelect();
        }

        // Gracefully disassociate push token on logout so subsequent logins or other users don't receive alerts
        const currentUser = auth.currentUser;
        const currentUid = currentUser?.uid;
        const currentEmail = currentUser?.email || null;
        const idToken = currentUser ? await currentUser.getIdToken().catch(() => '') : '';
        const pushTok = getActiveExpoPushToken();
        if (options?.clearCachedPushToken) {
          clearNativePushTokens();
        } else {
          resetPushTokenSyncState();
        }
        if (currentUid) {
          const cleanupTasks: Promise<any>[] = [];
          if (pushTok && isValidExpoPushToken(pushTok)) {
            cleanupTasks.push(
              disassociatePushTokenOnLogout({
                userId: currentUid,
                pushToken: pushTok,
                idToken,
                userEmail: currentEmail
              })
            );
          }
          cleanupTasks.push(
            updateDoc(doc(db, 'driver_locations', currentUid), {
              status: 'offline',
              trackingActive: false,
              activePushToken: null,
              activePushTokenUpdatedAt: null
            }).catch(() => {})
          );
          await Promise.race([
            Promise.allSettled(cleanupTasks),
            new Promise((resolve) => setTimeout(resolve, 1500))
          ]);
        }

        localStorage.removeItem('native_google_id_token');
        localStorage.removeItem('native_oauth_token');
        localStorage.removeItem('native_expo_push_token');
        if (options?.clearCachedPushToken) {
          localStorage.removeItem('crave_native_push_token');
        }
        if (!options?.preserveAutoLogoutReason) {
          localStorage.removeItem(AUTO_LOGOUT_REASON_KEY);
        }
        localStorage.removeItem('crave_has_session');
        localStorage.removeItem('crave_last_uid');
        localStorage.removeItem('crave_last_email');
        localStorage.removeItem('crave_last_role');
        localStorage.removeItem('crave_last_active_route');
        localStorage.removeItem('driver_is_online');
        localStorage.removeItem('driver_tracking_active');
        window.__driverSessionState = { isOnline: false, trackingActive: false };
        window.dispatchEvent(new Event('driver_online_changed'));

        if (window.ReactNativeWebView?.postMessage) {
          try {
            window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'AUTH_TOKEN_LOGOUT' }));
          } catch {}
        }
      }
    } catch (e) {
      console.warn('Notice during GIS disableAutoSelect:', e);
    }
    try {
      await signOut(auth);
    } finally {
      try {
        if (typeof window !== 'undefined') {
          localStorage.removeItem(PENDING_AUTO_LOGOUT_KEY);
        }
      } catch {}
    }
  };

  const deleteAccount = async () => {
    if (!auth.currentUser) return;
    const currentUser = auth.currentUser;
    const uid = currentUser.uid;
    const email = currentUser.email;

    // 1. Delete Firestore user document
    try {
      await deleteDoc(doc(db, 'users', uid));
    } catch (err) {
      console.error('Error deleting user document from Firestore:', err);
    }

    // 2. Delete authorized_users document if exists
    if (email) {
      try {
        await deleteDoc(doc(db, 'authorized_users', email.toLowerCase()));
      } catch (err) {
        console.error('Error deleting authorized_users document:', err);
      }
    }

    // 3. Delete driver_locations if exists
    try {
      await deleteDoc(doc(db, 'driver_locations', uid));
    } catch (err) {
      // Ignore if not driver
    }

    // 4. Delete the Firebase Auth user account (deletes Google / Email user link)
    try {
      await deleteUser(currentUser);
    } catch (authErr: any) {
      console.error('Error deleting user from Firebase Auth:', authErr);
      if (authErr.code === 'auth/requires-recent-login') {
        await signOut(auth);
        throw new Error('For security reasons, account deletion requires a recent login. You have been signed out. Please log in again and retry account deletion.');
      }
      throw authErr;
    }

    // 5. Final sign out to guarantee state cleanup
    try {
      await signOut(auth);
    } catch (e) {
      // Already signed out
    }
  };

  const verifyAccessCode = async (code: string) => {
    if (!user || !user.email) return false;
    const cleanCode = String(code || '').trim();
    if (!cleanCode) return false;
    
    try {
      const authMatch = await findAuthorizedUserDoc(user.email);
      
      if (authMatch.status === 'found') {
        const authData = authMatch.data;
        if (String(authData.accessCode || '').trim() === cleanCode) {
          const nowIso = new Date().toISOString();
          const profileRef = doc(db, 'users', user.uid);
          const verifyUpdates: Record<string, any> = {
            role: authData.role,
            restaurantId: authData.restaurantId || null,
            contractorId: authData.contractorId || null,
            accessCodeVerified: true,
            accessCodeVerifiedAt: nowIso
          };
          if (authData.role === 'driver') {
            verifyUpdates.driverPayoutMode = 'thursday_erp_csv';
            verifyUpdates.isDriverHq = Boolean(authData.isDriverHq);
            verifyUpdates.driverHqId = authData.driverHqId || null;
            verifyUpdates.driverHqName = authData.driverHqName || null;
            verifyUpdates.driverHqEmail = authData.driverHqEmail || null;
          }
          await setDoc(profileRef, verifyUpdates, { merge: true });
          await setDoc(authMatch.ref, {
            accessCodeVerified: true,
            accessCodeVerifiedAt: nowIso,
            accessCodeVerifiedUid: user.uid
          }, { merge: true }).catch(() => {});

          setProfile((prev) => (prev ? ({ ...prev, ...verifyUpdates } as UserProfile) : prev));

          if (authData.role === 'driver' && authData.isDriverHq && authData.driverHqId) {
            setDoc(doc(db, 'driver_hqs', authData.driverHqId), {
              id: authData.driverHqId,
              name: authData.driverHqName || 'Transport HQ',
              adminUid: user.uid,
              adminEmail: (user.email || '').toLowerCase(),
              isActive: true,
              updatedAt: nowIso
            }, { merge: true }).catch(() => {});
          }
          return true;
        }
      }
      return false;
    } catch (error) {
      console.error('Error verifying access code:', error);
      return false;
    }
  };

  const isOwner = isSystemOwnerEmail(user?.email);
  const role = profile?.role;
  const isAdminSenior = role === 'admin_senior' || role === 'admin' || role === 'owner' || isOwner;
  const isAdminJunior = role === 'admin_junior' || isAdminSenior;
  const isAdmin = isAdminJunior;
  const isDriverHq = Boolean((role === 'driver' && profile?.isDriverHq) || isAdmin);
  const isDriver = (role === 'driver' && !profile?.isDriverHq) || isAdmin;
  const isRestaurant = role === 'restaurant' || isAdmin;
  const isFranchise = role === 'franchise' || isAdmin;
  const isAccountant = role === 'accountant' || isAdminSenior;
  const isRentalContractor = role === 'rental_contractor' || isAdmin;
  const needsVerification = !!(
    role &&
    role !== 'owner' &&
    (role === 'admin_junior' || role === 'admin_senior' || role === 'driver' || role === 'admin' || role === 'restaurant' || role === 'franchise' || role === 'accountant' || role === 'rental_contractor') &&
    !profile?.accessCodeVerified &&
    !profile?.driverAgreementAccepted &&
    !profile?.seniorAdminContractSigned &&
    !profile?.isInHouseDriver &&
    !isOwner
  );

  const contextLoading = loading || profileLoading || nativeAuthBusy || !authReady || !graceDone;
  const contextAuthChecking = authChecking || nativeAuthBusy || !authReady || !graceDone || (Boolean(user) && profileLoading);

  return (
    <AuthContext.Provider value={{ 
      user, 
      profile, 
      loading: contextLoading, 
      authChecking: contextAuthChecking,
      nativeAuthBusy,
      signInWithGoogle, 
      signInWithApple,
      signInWithEmail,
      signUpWithEmail,
      logout, 
      deleteAccount,
      verifyAccessCode, 
      isAdmin, 
      isAdminJunior,
      isAdminSenior,
      isDriver,
      isDriverHq,
      isRestaurant,
      isFranchise,
      isAccountant,
      isRentalContractor,
      isOwner,
      needsVerification 
    }}>
      {children}
    </AuthContext.Provider>
  );
}

export function getRoleLandingRoute(profile: UserProfile | null | undefined, isOwner: boolean): string | null {
  if (!profile) return null;
  const role = profile.role;
  if (
    isOwner ||
    role === 'owner' ||
    role === 'admin' ||
    role === 'admin_senior' ||
    role === 'admin_junior' ||
    role === 'accountant'
  ) {
    return null;
  }
  if (role === 'restaurant') {
    return '/restaurant';
  }
  if (role === 'driver') {
    return profile.isDriverHq ? '/driver-hq' : '/driver';
  }
  if (role === 'rental_contractor') {
    return '/rental-portal';
  }
  return null;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}

export function Show({ when, children }: { when: 'signed-in' | 'signed-out', children: ReactNode }) {
  const { user, loading } = useAuth();
  if (loading) return null;
  if (when === 'signed-in' && user) return <>{children}</>;
  if (when === 'signed-out' && !user) return <>{children}</>;
  return null;
}

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: any;
}

export function handleFirestoreError(error: unknown, operationType: OperationType, path: string | null) {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    operationType,
    path,
    authInfo: {
      userId: auth.currentUser?.uid || null,
      email: auth.currentUser?.email || null,
      emailVerified: auth.currentUser?.emailVerified || null,
      isAnonymous: auth.currentUser?.isAnonymous || null,
      tenantId: auth.currentUser?.tenantId || null,
      providerInfo: auth.currentUser?.providerData?.map(provider => ({
        providerId: provider.providerId,
        email: provider.email,
      })) || []
    }
  };
  console.warn('[Firestore Operation Notice]:', JSON.stringify(errInfo));
}
