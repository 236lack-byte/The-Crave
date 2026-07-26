import { useAuth } from '../firebase';
import { useNavigate } from 'react-router-dom';
import { useEffect } from 'react';
import { motion } from 'motion/react';
import { LogIn, Loader2 } from 'lucide-react';

export default function Login() {
  const { user, signInWithGoogle, signInWithApple, loading } = useAuth();
  const navigate = useNavigate();

  useEffect(() => {
    if (user) {
      navigate('/', { replace: true });
    }
  }, [user, navigate]);

  if (user) {
    return null;
  }

  return (
    <div className="min-h-screen flex items-center justify-center p-6 bg-bg-light">
      <motion.div 
        initial={{ opacity: 0, scale: 0.95 }}
        animate={{ opacity: 1, scale: 1 }}
        className="max-w-md w-full card p-10 text-center"
      >
        <div className="w-20 h-20 bg-primary/10 text-primary rounded-3xl flex items-center justify-center mx-auto mb-8">
          <LogIn size={40} />
        </div>
        
        <h1 className="text-3xl font-black text-text-main mb-3 tracking-tight">Welcome Back</h1>
        <p className="text-text-dim mb-10 leading-relaxed">
          Sign in to access your dashboard, track deliveries, and order your favorite meals.
        </p>

        <div className="space-y-4">
          <button
            onClick={signInWithGoogle}
            disabled={loading}
            className="w-full flex items-center justify-center gap-3 px-6 py-4 bg-white border-2 border-stone-100 rounded-2xl font-bold text-text-main hover:bg-stone-50 transition-all shadow-sm disabled:opacity-50"
          >
            {loading ? (
              <Loader2 className="animate-spin" size={20} />
            ) : (
              <img src="https://www.gstatic.com/firebasejs/ui/2.0.0/images/auth/google.svg" className="w-5 h-5" referrerPolicy="no-referrer" />
            )}
            Sign in with Google
          </button>

          <button
            onClick={signInWithApple}
            disabled={loading}
            className="w-full flex items-center justify-center gap-3 px-6 py-4 bg-stone-900 text-white rounded-2xl font-bold hover:opacity-90 transition-all shadow-lg disabled:opacity-50"
          >
            {loading ? (
              <Loader2 className="animate-spin" size={20} />
            ) : (
              <div className="w-5 h-5 flex items-center justify-center">🍎</div>
            )}
            Sign in with Apple
          </button>
        </div>

        <p className="mt-10 text-[10px] text-text-dim font-bold uppercase tracking-widest leading-relaxed">
          By signing in, you agree to our <br />
          <span className="text-primary cursor-pointer">Terms of Service</span> and <span className="text-primary cursor-pointer">Privacy Policy</span>
        </p>
      </motion.div>
    </div>
  );
}
