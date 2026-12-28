import React, { useState, useEffect } from 'react';
import { useAuth, getRoleLandingRoute } from '../firebase';
import { useNavigate, Link, useSearchParams } from 'react-router-dom';
import { motion } from 'motion/react';
import { LogIn, UserPlus, Loader2, Mail, Lock, User, Eye, EyeOff, AlertCircle, BellRing, X } from 'lucide-react';
import {
  AUTO_LOGOUT_REASON_KEY,
  PENDING_AUTO_LOGOUT_KEY,
  AUTO_LOGOUT_REASON_MISSING_PUSH_TOKEN,
} from '../services/pushNotificationService';

import craveLogo from '../assets/images/the_crave_logo_1779111721398.png';

export default function Login() {
  const { user, profile, isOwner, signInWithGoogle, signInWithApple, signInWithEmail, signUpWithEmail, loading, authChecking } = useAuth();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const explicitRedirect = searchParams.get('redirect');
  const savedRoute = typeof window !== 'undefined' ? localStorage.getItem('crave_last_active_route') : null;
  const roleLandingRoute = getRoleLandingRoute(profile, isOwner);
  const redirectUrl = explicitRedirect || roleLandingRoute || (savedRoute && savedRoute !== '/' && savedRoute !== '/login' && savedRoute !== '/landing' ? savedRoute : '/order');

  const [isSignUp, setIsSignUp] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isGoogleSubmitting, setIsGoogleSubmitting] = useState(false);
  const [isAppleSubmitting, setIsAppleSubmitting] = useState(false);
  const [autoLogoutReason, setAutoLogoutReason] = useState<string | null>(() => {
    if (typeof window === 'undefined') return null;
    try {
      return localStorage.getItem(AUTO_LOGOUT_REASON_KEY);
    } catch {
      return null;
    }
  });

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const syncReason = () => {
      try {
        setAutoLogoutReason(localStorage.getItem(AUTO_LOGOUT_REASON_KEY));
      } catch {}
    };
    syncReason();
    window.addEventListener('crave_auto_logout_triggered', syncReason);
    window.addEventListener('storage', syncReason);
    return () => {
      window.removeEventListener('crave_auto_logout_triggered', syncReason);
      window.removeEventListener('storage', syncReason);
    };
  }, []);

  const dismissAutoLogoutNotice = () => {
    setAutoLogoutReason(null);
    try {
      localStorage.removeItem(AUTO_LOGOUT_REASON_KEY);
    } catch {}
  };

  useEffect(() => {
    if (!loading && !authChecking && user) {
      try {
        if (localStorage.getItem(PENDING_AUTO_LOGOUT_KEY) !== 'true') {
          localStorage.removeItem(AUTO_LOGOUT_REASON_KEY);
          setAutoLogoutReason(null);
        }
      } catch {}
      navigate(redirectUrl, { replace: true });
    }
  }, [user, loading, authChecking, navigate, redirectUrl]);

  if (authChecking || user) {
    return (
      <div className="min-h-[75vh] flex flex-col items-center justify-center bg-[#fafaf9] px-6 text-center">
        <img
          src={craveLogo}
          alt="The Crave"
          className="h-[72px] w-[72px] object-contain rounded-[18px] mb-5"
          referrerPolicy="no-referrer"
        />
        <div className="w-8 h-8 border-[3px] border-[#e7e5e4] border-t-[#f58220] rounded-full animate-spin mb-4" />
        <p className="text-sm font-semibold text-stone-600">
          {user ? 'Signing you in...' : 'Checking your session...'}
        </p>
      </div>
    );
  }

  const formatAuthError = (err: any) => {
    const code = err?.code || '';
    switch (code) {
      case 'auth/invalid-credential':
      case 'auth/wrong-password':
      case 'auth/user-not-found':
        return 'Invalid email address or password.';
      case 'auth/email-already-in-use':
        return 'An account with this email address already exists.';
      case 'auth/account-exists-with-different-credential':
        return 'An account already exists with the same email address using a different sign-in method.';
      case 'auth/weak-password':
        return 'Password should be at least 6 characters long.';
      case 'auth/invalid-email':
        return 'Please enter a valid email address.';
      case 'auth/popup-blocked':
        return 'Sign-in popup was blocked by your browser. Please allow popups for this site and try again.';
      case 'auth/operation-not-allowed':
        return 'This sign-in provider is not yet fully configured in Firebase Authentication.';
      case 'auth/unauthorized-domain':
        return 'This domain is not authorized for OAuth operations in Firebase Console.';
      case 'auth/too-many-requests':
        return 'Too many failed login attempts. Please try again later.';
      default:
        return err?.message || 'Authentication failed. Please check your credentials and try again.';
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    if (!email.trim() || !password.trim()) {
      setErrorMsg('Please fill in both email and password.');
      return;
    }

    if (isSignUp && !fullName.trim()) {
      setErrorMsg('Please enter your full name.');
      return;
    }

    setIsSubmitting(true);
    try {
      if (isSignUp) {
        await signUpWithEmail(email.trim(), password, fullName.trim());
      } else {
        await signInWithEmail(email.trim(), password);
      }
    } catch (err: any) {
      setErrorMsg(formatAuthError(err));
    } finally {
      setIsSubmitting(false);
    }
  };

  function onGoogleLoginClick() {
    if (isGoogleSubmitting || isAppleSubmitting || loading) return;
    setIsGoogleSubmitting(true);
    setErrorMsg(null);
    const isNative = typeof window !== 'undefined' && Boolean((window as any).ReactNativeWebView);
    signInWithGoogle()
      .catch((err: any) => {
        if (
          err?.code !== 'auth/popup-closed-by-user' &&
          err?.code !== 'auth/cancelled-popup-request' &&
          err?.code !== 'auth/user-cancelled'
        ) {
          setErrorMsg(formatAuthError(err));
        }
      })
      .finally(() => {
        if (isNative) {
          setTimeout(() => setIsGoogleSubmitting(false), 2500);
        } else {
          setIsGoogleSubmitting(false);
        }
      });
  }

  function onAppleLoginClick() {
    if (isAppleSubmitting || isGoogleSubmitting || loading) return;
    setIsAppleSubmitting(true);
    setErrorMsg(null);
    const isNative = typeof window !== 'undefined' && Boolean((window as any).ReactNativeWebView);
    signInWithApple()
      .catch((err: any) => {
        if (
          err?.code !== 'auth/popup-closed-by-user' &&
          err?.code !== 'auth/cancelled-popup-request' &&
          err?.code !== 'auth/user-cancelled'
        ) {
          setErrorMsg(formatAuthError(err));
        }
      })
      .finally(() => {
        if (isNative) {
          setTimeout(() => setIsAppleSubmitting(false), 2500);
        } else {
          setIsAppleSubmitting(false);
        }
      });
  }

  const handleAutoFillReviewer = () => {
    setIsSignUp(false);
    setEmail('appreview@thecrave.co.za');
    setPassword('AppStoreDemo2026!');
    setErrorMsg(null);
  };

  const isFormLoading = loading || isSubmitting;

  return (
    <div className="min-h-screen flex items-center justify-center p-6 bg-bg-light">
      <motion.div 
        initial={{ opacity: 0, scale: 0.95 }}
        animate={{ opacity: 1, scale: 1 }}
        className="max-w-md w-full card p-8 sm:p-10 text-center shadow-xl"
      >
        <div className="w-16 h-16 bg-primary/10 text-primary rounded-2xl flex items-center justify-center mx-auto mb-6">
          {isSignUp ? <UserPlus size={32} /> : <LogIn size={32} />}
        </div>
        
        <h1 className="text-3xl font-black text-text-main mb-2 tracking-tight">
          {isSignUp ? 'Create Account' : 'Welcome Back'}
        </h1>
        <p className="text-text-dim mb-6 text-sm leading-relaxed">
          {isSignUp 
            ? 'Sign up to place orders, track deliveries, and manage your account.' 
            : 'Sign in to access your dashboard, track deliveries, and order your favorite meals.'}
        </p>

        {/* Auth Mode Switcher */}
        <div className="flex bg-stone-100 p-1 rounded-xl mb-6">
          <button
            type="button"
            onClick={() => { setIsSignUp(false); setErrorMsg(null); }}
            className={`flex-1 py-2 text-xs font-bold rounded-lg transition-all ${
              !isSignUp ? 'bg-white text-text-main shadow-sm' : 'text-stone-500 hover:text-text-main'
            }`}
          >
            Sign In
          </button>
          <button
            type="button"
            onClick={() => { setIsSignUp(true); setErrorMsg(null); }}
            className={`flex-1 py-2 text-xs font-bold rounded-lg transition-all ${
              isSignUp ? 'bg-white text-text-main shadow-sm' : 'text-stone-500 hover:text-text-main'
            }`}
          >
            Create Account
          </button>
        </div>

        {/* Simple Plain-Language Auto-Logout Notice */}
        {autoLogoutReason === AUTO_LOGOUT_REASON_MISSING_PUSH_TOKEN && (
          <motion.div
            initial={{ opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.18 }}
            role="alert"
            className="mb-6 p-4 bg-amber-50 border border-amber-300 rounded-2xl text-left text-stone-900"
          >
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-amber-100 text-amber-800 flex items-center justify-center shrink-0">
                <BellRing size={20} />
              </div>
              <div className="flex-1 min-w-0">
                <p className="text-sm font-extrabold text-stone-900 leading-snug mb-1">
                  Please sign in again
                </p>
                <p className="text-sm text-stone-800 leading-relaxed">
                  We signed you out so you can sign in again. The system could not detect your device, so it could not send you orders or delivery requests when your phone is locked.
                </p>
                <p className="text-xs font-bold text-amber-900 mt-2">
                  Tap Sign In below to reconnect your phone.
                </p>
              </div>
              <button
                type="button"
                onClick={dismissAutoLogoutNotice}
                aria-label="Close message"
                className="min-w-[44px] min-h-[44px] -mr-2 -mt-2 flex items-center justify-center text-stone-500 hover:text-stone-800 rounded-xl transition-colors shrink-0"
              >
                <X size={18} />
              </button>
            </div>
          </motion.div>
        )}

        {/* Error Alert */}
        {errorMsg && (
          <motion.div 
            initial={{ opacity: 0, y: -5 }}
            animate={{ opacity: 1, y: 0 }}
            className="mb-6 p-3 bg-red-50 border border-red-200 rounded-xl text-red-600 text-xs font-medium flex items-center gap-2 text-left"
          >
            <AlertCircle size={16} className="shrink-0 text-red-500" />
            <span>{errorMsg}</span>
          </motion.div>
        )}

        {/* Social Logins At Top */}
        <div className="space-y-3 mb-6">
          <button
            type="button"
            onClick={onGoogleLoginClick}
            disabled={isFormLoading || isGoogleSubmitting || isAppleSubmitting}
            className="w-full flex items-center justify-center gap-3 px-6 py-3 bg-white border border-stone-200 rounded-xl font-bold text-sm text-text-main hover:bg-stone-50 transition-all shadow-sm disabled:opacity-50"
          >
            {isGoogleSubmitting ? (
              <Loader2 className="animate-spin" size={18} />
            ) : (
              <img src="https://www.gstatic.com/firebasejs/ui/2.0.0/images/auth/google.svg" className="w-5 h-5" referrerPolicy="no-referrer" alt="Google" />
            )}
            {isSignUp ? 'Sign up with Google' : 'Sign in with Google'}
          </button>

          <button
            type="button"
            onClick={onAppleLoginClick}
            disabled={isFormLoading || isAppleSubmitting || isGoogleSubmitting}
            className="w-full flex items-center justify-center gap-3 px-6 py-3 bg-black text-white rounded-xl font-bold text-sm hover:bg-stone-900 transition-all shadow-sm disabled:opacity-50"
          >
            {isAppleSubmitting ? (
              <Loader2 className="animate-spin text-white" size={18} />
            ) : (
              <svg className="w-5 h-5 fill-current" viewBox="0 0 24 24" aria-hidden="true">
                <path d="M17.05 20.28c-.98.95-2.05.8-3.08.35-1.09-.46-2.09-.48-3.24 0-1.44.62-2.2.44-3.06-.35C2.79 15.25 3.51 7.59 9.05 7.31c1.35.07 2.29.74 3.08.8 1.18-.24 2.31-.93 3.57-.84 1.51.12 2.65.72 3.4 1.8-3.12 1.87-2.38 5.98.48 7.13-.57 1.5-1.31 2.99-2.54 4.09l.01-.01zM12.03 7.25c-.15-2.23 1.66-4.07 3.74-4.25.29 2.58-2.34 4.5-3.74 4.25z" />
              </svg>
            )}
            {isSignUp ? 'Sign up with Apple' : 'Sign in with Apple'}
          </button>
        </div>

        {/* Divider */}
        <div className="relative mb-6">
          <div className="absolute inset-0 flex items-center">
            <div className="w-full border-t border-stone-200"></div>
          </div>
          <div className="relative flex justify-center text-xs uppercase">
            <span className="bg-white px-3 text-stone-400 font-bold tracking-wider">Or continue with email</span>
          </div>
        </div>

        {/* Email / Password Form */}
        <form onSubmit={handleSubmit} className="space-y-4 text-left">
          {isSignUp && (
            <div>
              <label className="block text-xs font-bold text-stone-600 mb-1">Full Name</label>
              <div className="relative">
                <User size={18} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-stone-400" />
                <input
                  type="text"
                  required={isSignUp}
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="John Doe"
                  className="w-full pl-10 pr-4 py-3 bg-stone-50 border border-stone-200 rounded-xl text-sm font-medium focus:outline-none focus:border-primary transition-all"
                />
              </div>
            </div>
          )}

          <div>
            <label className="block text-xs font-bold text-stone-600 mb-1">Email Address</label>
            <div className="relative">
              <Mail size={18} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-stone-400" />
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="name@example.com"
                className="w-full pl-10 pr-4 py-3 bg-stone-50 border border-stone-200 rounded-xl text-sm font-medium focus:outline-none focus:border-primary transition-all"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-bold text-stone-600 mb-1">Password</label>
            <div className="relative">
              <Lock size={18} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-stone-400" />
              <input
                type={showPassword ? 'text' : 'password'}
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                className="w-full pl-10 pr-10 py-3 bg-stone-50 border border-stone-200 rounded-xl text-sm font-medium focus:outline-none focus:border-primary transition-all"
              />
              <button
                type="button"
                onClick={() => setShowPassword(!showPassword)}
                className="absolute right-3.5 top-1/2 -translate-y-1/2 text-stone-400 hover:text-stone-600 transition-colors"
              >
                {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
              </button>
            </div>
          </div>

          <button
            type="submit"
            disabled={isFormLoading}
            className="w-full py-3.5 bg-primary text-white font-bold text-sm rounded-xl hover:bg-primary/90 transition-all shadow-md flex items-center justify-center gap-2 disabled:opacity-50 mt-2"
          >
            {isFormLoading ? (
              <Loader2 className="animate-spin" size={18} />
            ) : (
              <span>{isSignUp ? 'Create Account' : 'Sign In'}</span>
            )}
          </button>

          <div className="pt-2 text-center">
            <button
              type="button"
              onClick={handleAutoFillReviewer}
              className="text-xs font-bold text-amber-700 hover:text-amber-800 bg-amber-50 hover:bg-amber-100 border border-amber-200/80 px-3 py-1.5 rounded-xl transition-all cursor-pointer shadow-sm"
            >
              🔑 App Store Reviewer Demo Login
            </button>
          </div>
        </form>

        <p className="mt-8 text-[10px] text-text-dim font-bold uppercase tracking-widest leading-relaxed">
          By signing in, you agree to our <br />
          <Link to="/terms" className="text-primary hover:underline cursor-pointer">Terms of Service</Link> and <Link to="/privacy" className="text-primary hover:underline cursor-pointer">Privacy Policy</Link>
        </p>
      </motion.div>
    </div>
  );
}

