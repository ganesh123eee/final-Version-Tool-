import React, { useState, useEffect } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { ShieldCheck, Mail, Lock, LogIn, Eye, EyeOff } from 'lucide-react';
import { toast } from 'sonner';
import { BrandLogo } from './BrandLogo';
import { environmentService } from '../services/environmentService';
import { collection, getDocs, query, limit, setDoc, doc } from 'firebase/firestore';
import { db } from '../firebase';

export const Login: React.FC = () => {
  const { loginWithEmail, branding } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [isBootstrapping, setIsBootstrapping] = useState(false);
  const [canBootstrap, setCanBootstrap] = useState(false);

  useEffect(() => {
    const checkUsersExist = async () => {
      try {
        const usersCol = environmentService.getScopedCollectionName('users');
        const snap = await getDocs(query(collection(db, usersCol), limit(1)));
        setCanBootstrap(snap.empty);
      } catch {
        setCanBootstrap(false);
      }
    };
    checkUsersExist();
  }, []);

  const handleEmailLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email || !password) return;
    
    setIsSubmitting(true);
    try {
      await loginWithEmail(email, password);
      toast.success('Logged in successfully');
    } catch (error: any) {
      console.error('Login error:', error);
      toast.error(error.message || 'Failed to sign in. Please check your credentials.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const bootstrapAdmin = async () => {
    setIsBootstrapping(true);
    try {
      const usersCol = environmentService.getScopedCollectionName('users');
      const existingSnap = await getDocs(query(collection(db, usersCol), limit(1)));
      if (!existingSnap.empty) {
        toast.info('System accounts already initialized. Contact an administrator for access.');
        setCanBootstrap(false);
        return;
      }

      const adminEmail = 'ganesh@symetricsystems.com';
      const adminRef = doc(db, usersCol, adminEmail);

      await setDoc(adminRef, {
        uid: adminEmail,
        email: adminEmail,
        displayName: 'Super Admin',
        role: 'super_admin',
        roles: ['super_admin'],
        status: 'active',
        password: 'admin', // Default password
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      });

      toast.success('Admin account initialized! Please change the default password after signing in.');
      setEmail(adminEmail);
      setCanBootstrap(false);
    } catch (error: any) {
      console.error('Bootstrap error:', error);
      toast.error('Failed to initialize admin: ' + error.message);
    } finally {
      setIsBootstrapping(false);
    }
  };

  return (
    <div className="flex flex-col items-center justify-center min-h-dvh pt-safe pb-safe bg-slate-50 bg-[radial-gradient(#e2e8f0_1px,transparent_1px)] [background-size:20px_20px] p-4 sm:p-6">
      <div className="w-full max-w-[420px] bg-card rounded-xl shadow-sm border border-slate-200 overflow-hidden">
        <div className="px-5 py-6 sm:px-8 sm:py-7 text-center bg-slate-50/70 border-b border-slate-200/80 flex flex-col items-center">
          <BrandLogo area="login" size="xl" className="mb-4 justify-center" />
          <h1 className="text-xl font-semibold tracking-tight text-slate-900">
            {branding.appName} Portal
          </h1>
          <p className="text-slate-500 mt-1 text-sm">
            Enterprise Assessment &amp; Performance Management
          </p>
        </div>

        <div className="p-5 sm:p-8">
          <form onSubmit={handleEmailLogin} className="space-y-4">
            <div className="space-y-1.5">
              <label
                htmlFor="login-email"
                className="text-sm font-medium text-slate-700 flex items-center gap-2"
              >
                <Mail className="w-4 h-4 text-slate-400" />
                <span>Email Address</span>
              </label>
              <input
                id="login-email"
                type="email"
                inputMode="email"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                required
                autoComplete="email"
                className="w-full h-11 px-3.5 bg-white border border-slate-300 rounded-lg text-base lg:text-sm text-slate-900 placeholder:text-slate-400 outline-none transition-colors focus:border-primary focus:ring-2 focus:ring-primary/20"
                placeholder="name@company.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="login-password"
                className="text-sm font-medium text-slate-700 flex items-center gap-2"
              >
                <Lock className="w-4 h-4 text-slate-400" />
                <span>Password</span>
              </label>
              <div className="relative">
                <input
                  id="login-password"
                  type={showPassword ? 'text' : 'password'}
                  required
                  autoComplete="current-password"
                  className="w-full h-11 pl-3.5 pr-12 bg-white border border-slate-300 rounded-lg text-base lg:text-sm text-slate-900 placeholder:text-slate-400 outline-none transition-colors focus:border-primary focus:ring-2 focus:ring-primary/20"
                  placeholder="••••••••"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  className="absolute right-0.5 top-1/2 -translate-y-1/2 min-w-[44px] min-h-[44px] flex items-center justify-center text-slate-400 hover:text-slate-700 rounded-lg transition-colors"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={isSubmitting}
              className="w-full min-h-[44px] h-11 mt-2 bg-primary text-primary-foreground rounded-lg text-sm font-semibold hover:bg-primary/90 transition-colors flex items-center justify-center gap-2 disabled:opacity-50 shadow-xs"
            >
              {isSubmitting ? (
                <div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
              ) : (
                <>
                  <LogIn className="w-4 h-4" />
                  <span>Sign In</span>
                </>
              )}
            </button>

            <p className="text-xs text-center text-slate-500 pt-1">
              Sign in with your organization credentials to continue.
            </p>
          </form>

          {canBootstrap && (
            <div className="mt-6 pt-5 border-t border-slate-200/80">
              <button
                type="button"
                onClick={bootstrapAdmin}
                disabled={isBootstrapping}
                className="w-full h-9 bg-slate-100 text-slate-700 border border-slate-200 rounded-lg text-xs font-medium hover:bg-slate-200/70 transition-colors flex items-center justify-center gap-2 disabled:opacity-50"
              >
                {isBootstrapping ? (
                  <div className="w-3.5 h-3.5 border-2 border-slate-300 border-t-slate-600 rounded-full animate-spin" />
                ) : (
                  <>
                    <ShieldCheck className="w-3.5 h-3.5 text-primary" />
                    <span>Initialize Super Admin</span>
                  </>
                )}
              </button>
              <p className="text-[11px] text-center text-slate-500 mt-2">
                Initial setup only: creates the primary administrator account for this environment.
              </p>
            </div>
          )}
        </div>
      </div>

      <div className="mt-6 text-center text-xs text-slate-500 space-y-1">
        <p>© 2026 {branding.companyName || 'SyMetric Systems'}. All rights reserved.</p>
        <p>Access restricted to authorized personnel only.</p>
      </div>
    </div>
  );
};
