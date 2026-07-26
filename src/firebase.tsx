import { createContext, useContext, useEffect, useState, ReactNode } from 'react';
import { 
  getAuth, 
  onAuthStateChanged, 
  signInWithPopup, 
  GoogleAuthProvider, 
  signOut, 
  User,
  OAuthProvider
} from 'firebase/auth';
import { 
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  doc, 
  getDoc, 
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
import { UserProfile, UserRole, AuthorizedUser } from './types';

import firebaseConfig from '../firebase-applet-config.json';

const app = initializeApp(firebaseConfig);

// Initialize Firestore with robust local caching so the app can operate in offline mode
export const db = (firebaseConfig as any).firestoreDatabaseId
  ? initializeFirestore(app, {
      localCache: persistentLocalCache({
        tabManager: persistentMultipleTabManager()
      })
    }, (firebaseConfig as any).firestoreDatabaseId)
  : initializeFirestore(app, {
      localCache: persistentLocalCache({
        tabManager: persistentMultipleTabManager()
      })
    });

export const auth = getAuth(app);

const googleProvider = new GoogleAuthProvider();
const appleProvider = new OAuthProvider('apple.com');

interface AuthContextType {
  user: User | null;
  profile: UserProfile | null;
  loading: boolean;
  signInWithGoogle: () => Promise<void>;
  signInWithApple: () => Promise<void>;
  logout: () => Promise<void>;
  verifyAccessCode: (code: string) => Promise<boolean>;
  isAdmin: boolean;
  isAdminJunior: boolean;
  isAdminSenior: boolean;
  isDriver: boolean;
  isRestaurant: boolean;
  isFranchise: boolean;
  isOwner: boolean;
  needsVerification: boolean;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [profileLoading, setProfileLoading] = useState(false);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (firebaseUser) => {
      setUser(firebaseUser);
      if (!firebaseUser) {
        setProfile(null);
        setProfileLoading(false);
        setLoading(false);
      }
    });
    return () => unsubscribe();
  }, []);

  useEffect(() => {
    let unsubProfile: (() => void) | undefined;

    async function fetchProfile() {
      if (!user) {
        setProfileLoading(false);
        setLoading(false);
        return;
      }
      
      setProfileLoading(true);
      const docRef = doc(db, 'users', user.uid);
      
      // Use local variable to avoid stale closures in snapshot if needed
      let isFirstFetch = true;

      unsubProfile = onSnapshot(docRef, async (docSnap) => {
        try {
          if (docSnap.exists()) {
            const profileData = docSnap.data() as UserProfile;
            
            // Background role & restaurantId sync - try to avoid blocking initial load if possible
            if (user.email && isFirstFetch) {
              const authRef = doc(db, 'authorized_users', user.email);
              try {
                const authSnap = await getDoc(authRef);
                if (authSnap.exists()) {
                  const authData = authSnap.data() as AuthorizedUser;
                  const matchesRole = profileData.role === authData.role;
                  const matchesRest = profileData.restaurantId === authData.restaurantId;
                  
                  if (!matchesRole || !matchesRest) {
                    const updates: any = {};
                    if (!matchesRole) {
                      updates.role = authData.role;
                      updates.accessCodeVerified = false; // Reset on role change
                    }
                    if (!matchesRest) {
                      updates.restaurantId = authData.restaurantId || null;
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
                    
                    // Let the next snapshot handle the updated data
                    isFirstFetch = false;
                    return;
                  }
                }
              } catch (authErr) {
                console.warn('AuthProvider profile sync background fetch auth user failed (offline/network?):', authErr);
              }
            }

            setProfile(profileData);
            setProfileLoading(false);
            setLoading(false);
            isFirstFetch = false;
          } else {
            // Profile doesn't exist yet
            if (isFirstFetch && user.email) {
              isFirstFetch = false;
              // Check for migration or create new
              let existingData: UserProfile | null = null;
              try {
                const q = query(collection(db, 'users'), where('email', '==', user.email));
                const querySnap = await getDocs(q);
                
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
              
              if (!existingData) {
                // Create new
                let role = 'customer';
                let restaurantId: string | null = null;
                try {
                  const authRef = doc(db, 'authorized_users', user.email);
                  const authSnap = await getDoc(authRef);
                  if (authSnap.exists()) {
                    const authData = authSnap.data() as AuthorizedUser;
                    role = authData.role;
                    restaurantId = authData.restaurantId || null;
                  }
                } catch (authErr) {
                  console.warn('AuthProvider profile new creation auth fetch failed (offline/network?):', authErr);
                }
                
                try {
                  await setDoc(docRef, {
                    uid: user.uid,
                    email: user.email,
                    firstName: user.displayName?.split(' ')[0] || '',
                    lastName: user.displayName?.split(' ').slice(1).join(' ') || '',
                    phone: '',
                    location: { lat: 0, lng: 0, address: '', postalCode: '' },
                    role: role as UserRole,
                    restaurantId,
                    accessCodeVerified: false,
                    craveCredits: 5,
                    createdAt: new Date().toISOString()
                  });
                } catch (createErr) {
                  console.error('AuthProvider failed to create new user profile:', createErr);
                }
              }
              // Snapshot will trigger again
            } else if (!user.email) {
              // Should not happen with Google, but guard
              setProfileLoading(false);
              setLoading(false);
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
        }
      }, (error: any) => {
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
      });
    }

    if (user) {
      fetchProfile();
    }
    
    return () => {
      if (unsubProfile) unsubProfile();
    };
  }, [user]);

  const signInWithGoogle = async () => {
    setLoading(true);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (error) {
      console.error('Google Sign-in Error:', error);
      setLoading(false);
    }
  };

  const signInWithApple = async () => {
    setLoading(true);
    try {
      await signInWithPopup(auth, appleProvider);
    } catch (error) {
      console.error('Apple Sign-in Error:', error);
      setLoading(false);
    }
  };

  const logout = async () => {
    await signOut(auth);
  };

  const verifyAccessCode = async (code: string) => {
    if (!user || !user.email) return false;
    
    try {
      const authRef = doc(db, 'authorized_users', user.email);
      const authSnap = await getDoc(authRef);
      
      if (authSnap.exists()) {
        const authData = authSnap.data() as AuthorizedUser;
        if (authData.accessCode === code) {
          const profileRef = doc(db, 'users', user.uid);
          await updateDoc(profileRef, {
            role: authData.role,
            restaurantId: authData.restaurantId || null,
            accessCodeVerified: true
          });
          return true;
        }
      }
      return false;
    } catch (error) {
      console.error('Error verifying access code:', error);
      return false;
    }
  };

  const isOwner = user?.email === '236lack@gmail.com';
  const role = profile?.role;
  const isAdminSenior = role === 'admin_senior' || role === 'admin' || isOwner;
  const isAdminJunior = role === 'admin_junior' || isAdminSenior;
  const isAdmin = isAdminJunior;
  const isDriver = role === 'driver' || isAdmin;
  const isRestaurant = role === 'restaurant' || isAdmin;
  const isFranchise = role === 'franchise' || isAdmin;
  const needsVerification = !!(role && (role === 'admin_junior' || role === 'admin_senior' || role === 'driver' || role === 'admin' || role === 'restaurant' || role === 'franchise') && !profile?.accessCodeVerified && !isOwner);

  const contextLoading = loading || profileLoading;

  return (
    <AuthContext.Provider value={{ 
      user, 
      profile, 
      loading: contextLoading, 
      signInWithGoogle, 
      signInWithApple, 
      logout, 
      verifyAccessCode, 
      isAdmin, 
      isAdminJunior,
      isAdminSenior,
      isDriver, 
      isRestaurant,
      isFranchise,
      isOwner,
      needsVerification 
    }}>
      {children}
    </AuthContext.Provider>
  );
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
  }
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  if (errInfo.error.includes('permission') || errInfo.error.includes('Missing or insufficient permissions')) {
    throw new Error(JSON.stringify(errInfo));
  }
}
