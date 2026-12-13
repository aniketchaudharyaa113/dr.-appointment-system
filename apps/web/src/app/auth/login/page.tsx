'use client';

import React, { useState, useEffect, Suspense } from 'react';
import dynamic from 'next/dynamic';
import { useRouter, useSearchParams } from 'next/navigation';
import { useAuth, type AuthUser } from '@/lib/auth-context';
import { useI18n } from '@/lib/i18n';
import { fetchApi } from '@/lib/api';
import { sanitizeRedirect } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Activity, Lock, AlertCircle, CheckCircle2, Mail } from 'lucide-react';

const DemoLoginPanel =
  process.env.NEXT_PUBLIC_SHOW_DEMO_LOGINS === 'true'
    ? dynamic(() => import('./demo-panel'), { ssr: false })
    : null;

function LoginContent() {
  const { t } = useI18n();
  const router = useRouter();
  const searchParams = useSearchParams();
  const redirectParam = searchParams.get('redirect');
  const queryVerifyToken = searchParams.get('verifyToken');
  const queryResetToken = searchParams.get('resetToken');
  const { login, register } = useAuth();

  const [mode, setMode] = useState<'login' | 'register' | 'verify' | 'forgot' | 'reset'>(
    queryResetToken ? 'reset' : queryVerifyToken ? 'verify' : 'login',
  );
  const [registerRole, setRegisterRole] = useState<'PATIENT' | 'DOCTOR'>('PATIENT');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [verifyTokenInput, setVerifyTokenInput] = useState(queryVerifyToken || '');
  const [resetTokenInput, setResetTokenInput] = useState(queryResetToken || '');
  const [newPasswordInput, setNewPasswordInput] = useState('');
  const [specialty, setSpecialty] = useState('General Medicine');
  const [licenseNumber, setLicenseNumber] = useState('');
  const [experienceYears, setExperienceYears] = useState(5);
  const [consultationFee, setConsultationFee] = useState(500);
  const [loading, setLoading] = useState(false);
  const [resending, setResending] = useState(false);
  const [needsVerifyEmail, setNeedsVerifyEmail] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!queryVerifyToken) return;
    let active = true;
    setLoading(true);
    setErrorMsg(null);
    fetchApi<{ success: boolean }>('/auth/verify-email', {
      method: 'POST',
      body: JSON.stringify({ token: queryVerifyToken }),
    })
      .then(() => {
        if (!active) return;
        setInfoMsg(t.auth.verifySuccess);
        setNeedsVerifyEmail(null);
        setMode('login');
      })
      .catch((err: any) => {
        if (!active) return;
        setErrorMsg(err?.message || 'Verification failed');
        setMode('verify');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [queryVerifyToken, t.auth.verifySuccess]);

  useEffect(() => {
    if (queryResetToken) {
      setResetTokenInput(queryResetToken);
      setMode('reset');
    }
  }, [queryResetToken]);

  const roleLandingMap: Record<AuthUser['role'], string> = {
    DOCTOR: '/doctor/dashboard',
    ADMIN: '/admin',
    DRIVER: '/driver',
    PATIENT: '/doctors',
  };

  const performLogin = async (loginEmail: string, loginPassword: string, fallbackUrl?: string) => {
    setLoading(true);
    setErrorMsg(null);
    setInfoMsg(null);
    setNeedsVerifyEmail(null);
    try {
      const loggedIn = await login(loginEmail, loginPassword);
      const target = fallbackUrl || roleLandingMap[loggedIn.role] || '/doctors';
      router.push(sanitizeRedirect(redirectParam, target));
    } catch (err: any) {
      const msg = err?.message || 'Authentication failed';
      setErrorMsg(msg);
      if (msg.toLowerCase().includes('verify your email')) {
        setNeedsVerifyEmail(loginEmail);
      }
    } finally {
      setLoading(false);
    }
  };

  const handleResendVerification = async (targetEmail: string) => {
    if (!targetEmail) return;
    setResending(true);
    setErrorMsg(null);
    try {
      await fetchApi('/auth/resend-verification', {
        method: 'POST',
        body: JSON.stringify({ email: targetEmail.trim() }),
      });
      setInfoMsg(t.auth.resendSent);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Unable to resend verification email');
    } finally {
      setResending(false);
    }
  };

  const handleVerifyTokenSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setErrorMsg(null);
    setInfoMsg(null);
    try {
      await fetchApi('/auth/verify-email', {
        method: 'POST',
        body: JSON.stringify({ token: verifyTokenInput.trim() }),
      });
      setInfoMsg(t.auth.verifySuccess);
      setNeedsVerifyEmail(null);
      setMode('login');
    } catch (err: any) {
      setErrorMsg(err?.message || 'Verification failed');
    } finally {
      setLoading(false);
    }
  };

  const handleForgotSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setErrorMsg(null);
    setInfoMsg(null);
    try {
      await fetchApi('/auth/forgot-password', {
        method: 'POST',
        body: JSON.stringify({ email: email.trim() }),
      });
      setInfoMsg(t.auth.resetRequestSent);
      setMode('reset');
    } catch (err: any) {
      setErrorMsg(err?.message || 'Password reset request failed');
    } finally {
      setLoading(false);
    }
  };

  const handleResetSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setErrorMsg(null);
    setInfoMsg(null);
    try {
      await fetchApi('/auth/reset-password', {
        method: 'POST',
        body: JSON.stringify({
          token: resetTokenInput.trim(),
          newPassword: newPasswordInput,
        }),
      });
      setInfoMsg(t.auth.resetSuccess);
      setMode('login');
      setPassword('');
    } catch (err: any) {
      setErrorMsg(err?.message || 'Password reset failed');
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (mode === 'login') {
      await performLogin(email.trim(), password);
      return;
    }

    const trimmedName = name.trim();
    const trimmedEmail = email.trim();
    if (trimmedName.length < 2) {
      setErrorMsg('Full name must be at least 2 characters long.');
      return;
    }
    if (
      password.length < 8 ||
      !/[A-Za-z]/.test(password) ||
      !/[0-9]/.test(password)
    ) {
      setErrorMsg(
        'Password must be at least 8 characters long and contain at least one letter and one number.',
      );
      return;
    }

    setLoading(true);
    setErrorMsg(null);
    setInfoMsg(null);
    try {
      const payload: any = {
        name: trimmedName,
        email: trimmedEmail,
        password,
        role: registerRole,
      };

      if (registerRole === 'DOCTOR') {
        payload.specialty = specialty;
        payload.licenseNumber = (licenseNumber || '').trim() || 'WBMC/' + Math.floor(10000 + Math.random() * 90000);
        payload.experienceYears = Number(experienceYears);
        payload.consultationFeePaise = Math.round(Number(consultationFee) * 100);
      }

      const regResult = await register(payload);
      if (regResult.pendingVerification || !regResult.user?.token) {
        setNeedsVerifyEmail(trimmedEmail);
        setInfoMsg(regResult.message || t.auth.verifyPendingNote);
        setMode('verify');
        return;
      }

      const fallback = regResult.user.role === 'DOCTOR' ? '/doctor/dashboard' : '/doctors';
      router.push(sanitizeRedirect(redirectParam, fallback));
    } catch (err: any) {
      setErrorMsg(err.message || 'Registration failed');
    } finally {
      setLoading(false);
    }
  };

  const headingTitle =
    mode === 'verify'
      ? t.auth.verifyTitle
      : mode === 'forgot'
        ? t.auth.forgotTitle
        : mode === 'reset'
          ? t.auth.resetTitle
          : mode === 'login'
            ? t.auth.loginTitle
            : registerRole === 'DOCTOR'
              ? t.auth.registerDoctorTitle
              : t.auth.registerPatientTitle;

  return (
    <div className="min-h-[82vh] bg-clinical-grid py-14 px-4">
      <div className="max-w-md mx-auto space-y-6">
        <div className="text-center space-y-2.5">
          <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-emerald-500 to-emerald-700 text-white flex items-center justify-center mx-auto shadow-md">
            <Activity className="w-6 h-6" aria-hidden="true" />
          </div>
          <h1 className="font-display text-2xl sm:text-3xl font-extrabold text-[#132238] dark:text-white">
            {headingTitle}
          </h1>
          <p className="text-sm text-[#52637A] dark:text-slate-400">
            CuraBridge Clinical Workspace • Encrypted Access
          </p>
        </div>

        {/* 1-Click Demo Accounts (stripped from production builds when NEXT_PUBLIC_SHOW_DEMO_LOGINS !== 'true') */}
        {DemoLoginPanel && <DemoLoginPanel loading={loading} onSelectDemo={performLogin} />}

        {infoMsg && (
          <div
            role="status"
            className="p-3.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-900 text-emerald-800 dark:text-emerald-200 text-xs sm:text-sm font-medium flex items-center gap-2"
          >
            <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>{infoMsg}</span>
          </div>
        )}

        {errorMsg && (
          <div
            id="auth-form-error"
            role="alert"
            className="p-3.5 rounded-xl bg-rose-50 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-900 text-rose-700 dark:text-rose-300 text-xs sm:text-sm font-medium space-y-2"
          >
            <div className="flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>{errorMsg}</span>
            </div>
            {needsVerifyEmail && mode === 'login' && (
              <button
                type="button"
                disabled={resending}
                onClick={() => handleResendVerification(needsVerifyEmail)}
                className="inline-flex items-center gap-1.5 text-xs font-bold underline text-[#14533C] dark:text-emerald-300"
              >
                <Mail className="w-3.5 h-3.5" aria-hidden="true" />
                {resending ? 'Sending...' : t.auth.resendVerification}
              </button>
            )}
          </div>
        )}

        {mode === 'verify' ? (
          <form
            onSubmit={handleVerifyTokenSubmit}
            className="p-6 sm:p-7 rounded-3xl bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 shadow-xl space-y-4"
          >
            <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300">
              {t.auth.verifyPendingNote}
            </p>
            <div>
              <label htmlFor="verify-token-input" className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                {t.auth.verifyTokenLabel}
              </label>
              <input
                id="verify-token-input"
                type="text"
                required
                value={verifyTokenInput}
                onChange={(e) => setVerifyTokenInput(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm text-slate-900 dark:text-white"
              />
            </div>
            <button
              type="submit"
              disabled={loading || !verifyTokenInput.trim()}
              className="w-full py-3 px-4 rounded-full bg-[#14533C] hover:bg-[#0F3F2D] disabled:opacity-50 text-white font-bold text-sm"
            >
              {t.auth.verifySubmit}
            </button>
            {(needsVerifyEmail || email) && (
              <button
                type="button"
                disabled={resending}
                onClick={() => handleResendVerification(needsVerifyEmail || email)}
                className="w-full py-2.5 px-4 rounded-full border border-slate-300 dark:border-slate-700 text-xs font-bold text-slate-700 dark:text-slate-200"
              >
                {resending ? 'Sending...' : t.auth.resendVerification}
              </button>
            )}
            <button
              type="button"
              onClick={() => setMode('login')}
              className="w-full text-xs font-semibold text-slate-500 hover:underline"
            >
              {t.auth.backToLogin}
            </button>
          </form>
        ) : mode === 'forgot' ? (
          <form
            onSubmit={handleForgotSubmit}
            className="p-6 sm:p-7 rounded-3xl bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 shadow-xl space-y-4"
          >
            <div>
              <label htmlFor="forgot-email" className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                Email Address
              </label>
              <input
                id="forgot-email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm text-slate-900 dark:text-white"
              />
            </div>
            <button
              type="submit"
              disabled={loading}
              className="w-full py-3 px-4 rounded-full bg-[#14533C] hover:bg-[#0F3F2D] disabled:opacity-50 text-white font-bold text-sm"
            >
              {t.auth.forgotSubmit}
            </button>
            <button
              type="button"
              onClick={() => setMode('login')}
              className="w-full text-xs font-semibold text-slate-500 hover:underline"
            >
              {t.auth.backToLogin}
            </button>
          </form>
        ) : mode === 'reset' ? (
          <form
            onSubmit={handleResetSubmit}
            className="p-6 sm:p-7 rounded-3xl bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 shadow-xl space-y-4"
          >
            <div>
              <label htmlFor="reset-token-input" className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                Reset Token
              </label>
              <input
                id="reset-token-input"
                type="text"
                required
                value={resetTokenInput}
                onChange={(e) => setResetTokenInput(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm text-slate-900 dark:text-white"
              />
            </div>
            <div>
              <label htmlFor="reset-new-pw" className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                {t.auth.newPasswordLabel}
              </label>
              <input
                id="reset-new-pw"
                type="password"
                required
                minLength={8}
                value={newPasswordInput}
                onChange={(e) => setNewPasswordInput(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm text-slate-900 dark:text-white"
              />
            </div>
            <button
              type="submit"
              disabled={loading}
              className="w-full py-3 px-4 rounded-full bg-[#14533C] hover:bg-[#0F3F2D] disabled:opacity-50 text-white font-bold text-sm"
            >
              {t.auth.resetSubmit}
            </button>
            <button
              type="button"
              onClick={() => setMode('login')}
              className="w-full text-xs font-semibold text-slate-500 hover:underline"
            >
              {t.auth.backToLogin}
            </button>
          </form>
        ) : (
        <form
          onSubmit={handleSubmit}
          className="p-6 sm:p-7 rounded-3xl bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 shadow-xl space-y-5"
        >
          <div className="flex gap-1.5 bg-slate-100 dark:bg-slate-800 p-1 rounded-xl text-xs sm:text-sm font-semibold">
            <button
              type="button"
              onClick={() => {
                setMode('login');
                setErrorMsg(null);
              }}
              className={`min-h-[44px] flex-1 py-2 rounded-lg transition-all ${mode === 'login' ? 'bg-white dark:bg-slate-900 text-[#14533C] dark:text-emerald-400 shadow-sm' : 'text-slate-600 dark:text-slate-400'}`}
            >
              Sign In
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('register');
                setErrorMsg(null);
              }}
              className={`min-h-[44px] flex-1 py-2 rounded-lg transition-all ${mode === 'register' ? 'bg-white dark:bg-slate-900 text-[#14533C] dark:text-emerald-400 shadow-sm' : 'text-slate-600 dark:text-slate-400'}`}
            >
              Register
            </button>
          </div>

          {mode === 'register' && (
            <>
              <div>
                <span className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                  Account Type
                </span>
                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => {
                      setRegisterRole('PATIENT');
                      setErrorMsg(null);
                    }}
                    className={`min-h-[44px] py-2.5 rounded-xl text-xs font-bold border transition-colors ${
                      registerRole === 'PATIENT'
                        ? 'border-[#14533C] bg-emerald-50 dark:bg-emerald-950/60 text-[#14533C] dark:text-emerald-300'
                        : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    Patient
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setRegisterRole('DOCTOR');
                      setErrorMsg(null);
                    }}
                    className={`min-h-[44px] py-2.5 rounded-xl text-xs font-bold border transition-colors ${
                      registerRole === 'DOCTOR'
                        ? 'border-[#14533C] bg-emerald-50 dark:bg-emerald-950/60 text-[#14533C] dark:text-emerald-300'
                        : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    Doctor / Physician
                  </button>
                </div>
              </div>

              <div>
                <label htmlFor="auth-name" className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                  Full Name
                </label>
                <input
                  id="auth-name"
                  type="text"
                  required
                  minLength={2}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  aria-describedby={errorMsg ? 'auth-form-error' : undefined}
                  placeholder={registerRole === 'DOCTOR' ? 'e.g. Dr. Sneha Mukherjee' : 'e.g. Aarav Chatterjee'}
                  className="w-full px-3.5 py-2.5 min-h-[44px] rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#198754]"
                />
              </div>

              {registerRole === 'DOCTOR' && (
                <>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label htmlFor="auth-specialty" className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                        Specialty
                      </label>
                      <select
                        id="auth-specialty"
                        value={specialty}
                        onChange={(e) => setSpecialty(e.target.value)}
                        className="w-full px-3 py-2.5 min-h-[44px] rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs sm:text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#198754]"
                      >
                        <option value="General Medicine">General Medicine</option>
                        <option value="Cardiology">Cardiology</option>
                        <option value="Dermatology">Dermatology</option>
                        <option value="Pediatrics">Pediatrics</option>
                        <option value="Neurology">Neurology</option>
                        <option value="Orthopedics">Orthopedics</option>
                        <option value="Psychiatry">Psychiatry</option>
                        <option value="ENT">ENT</option>
                      </select>
                    </div>
                    <div>
                      <label htmlFor="auth-license" className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                        License / Reg No.
                      </label>
                      <input
                        id="auth-license"
                        type="text"
                        required
                        value={licenseNumber}
                        onChange={(e) => setLicenseNumber(e.target.value)}
                        placeholder="e.g. WBMC/58291"
                        className="w-full px-3 py-2.5 min-h-[44px] rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs sm:text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#198754]"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label htmlFor="auth-exp" className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                        Experience (Years)
                      </label>
                      <input
                        id="auth-exp"
                        type="number"
                        min={0}
                        value={experienceYears}
                        onChange={(e) => setExperienceYears(Number(e.target.value))}
                        className="w-full px-3 py-2.5 min-h-[44px] rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#198754]"
                      />
                    </div>
                    <div>
                      <label htmlFor="auth-fee" className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                        Consultation Fee (₹)
                      </label>
                      <input
                        id="auth-fee"
                        type="number"
                        min={100}
                        step={50}
                        value={consultationFee}
                        onChange={(e) => setConsultationFee(Number(e.target.value))}
                        className="w-full px-3 py-2.5 min-h-[44px] rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#198754]"
                      />
                    </div>
                  </div>
                </>
              )}
            </>
          )}

          <div>
            <label htmlFor="auth-email" className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
              Email Address
            </label>
            <input
              id="auth-email"
              type="email"
              required
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              aria-describedby={errorMsg ? 'auth-form-error' : undefined}
              className="w-full px-3.5 py-2.5 min-h-[44px] rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#198754]"
            />
          </div>

          <div>
            <label htmlFor="auth-password" className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
              Password
            </label>
            <input
              id="auth-password"
              type="password"
              required
              minLength={8}
              autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              aria-describedby={errorMsg ? 'auth-form-error' : undefined}
              className="w-full px-3.5 py-2.5 min-h-[44px] rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#198754]"
            />
            {mode === 'register' && (
              <p className="mt-1.5 text-[11px] text-slate-600 dark:text-slate-400">
                At least 8 characters, including 1 letter and 1 number (e.g. ClinicPass1).
              </p>
            )}
            {mode === 'login' && (
              <div className="flex justify-end mt-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setMode('forgot');
                    setErrorMsg(null);
                    setInfoMsg(null);
                  }}
                  className="text-xs font-semibold text-[#14533C] dark:text-emerald-400 hover:underline"
                >
                  {t.auth.forgotPassword}
                </button>
              </div>
            )}
          </div>

          <Button
            type="submit"
            variant="primary"
            size="lg"
            loading={loading}
            className="w-full rounded-full"
          >
            <Lock className="w-4 h-4" aria-hidden="true" />
            <span>{loading ? 'Authenticating...' : mode === 'login' ? 'Sign In' : 'Create Account'}</span>
          </Button>
        </form>
        )}
      </div>
    </div>
  );
}

export default function LoginPage() {
  return (
    <Suspense fallback={<div className="p-12 text-center text-sm text-slate-500">Loading sign in...</div>}>
      <LoginContent />
    </Suspense>
  );
}
