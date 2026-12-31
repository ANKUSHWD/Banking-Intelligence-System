import React, { useEffect, useState } from 'react';
import {
  Landmark,
  Mail,
  Lock,
  User,
  Eye,
  EyeOff,
  Loader2,
  AlertCircle,
  CheckCircle2,
  ArrowLeft,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext.js';
import { safeHttpUrl } from '../lib/url.js';
import { useTranslation } from '../lib/i18n.js';

export type AuthViewMode = 'login' | 'signup' | 'forgot_password' | 'update_password';

interface AuthPagesProps {
  initialMode?: AuthViewMode;
  redirectTo?: string;
  onBackToHome?: () => void;
  onOpenLegal?: (section: 'privacy' | 'terms') => void;
}

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const MAX_LOGIN_FAILURES = 5;
const LOGIN_LOCKOUT_MS = 30_000;
const RESEND_COOLDOWN_MS = 30_000;

function isValidEmail(value: string): boolean {
  const trimmed = value.trim();
  return trimmed.length > 0 && trimmed.length <= 254 && EMAIL_REGEX.test(trimmed);
}

export const AuthPages: React.FC<AuthPagesProps> = ({
  initialMode = 'login',
  redirectTo,
  onBackToHome,
  onOpenLegal,
}) => {
  const { t } = useTranslation();
  const {
    signIn,
    signUp,
    signInWithGoogle,
    signInWithGithub,
    sendPasswordReset,
    updatePassword,
    resendVerification,
    googleOAuthEnabled,
    githubOAuthEnabled,
    authConfigError,
    clearPasswordRecoveryMode,
  } = useAuth();

  const [mode, setMode] = useState<AuthViewMode>(initialMode);

  useEffect(() => {
    setMode(initialMode);
    setErrorMsg(null);
    setInfoMsg(null);
  }, [initialMode]);
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [rememberSession, setRememberSession] = useState(false);
  const [showPassword, setShowPassword] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [googleSubmitting, setGoogleSubmitting] = useState(false);
  const [githubSubmitting, setGithubSubmitting] = useState(false);
  const [googleOAuthUrl, setGoogleOAuthUrl] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(authConfigError);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);
  const [pendingVerificationEmail, setPendingVerificationEmail] = useState<string | null>(null);
  const [failedLoginCount, setFailedLoginCount] = useState(0);
  const [loginLockedUntil, setLoginLockedUntil] = useState(0);
  const [resendCooldownUntil, setResendCooldownUntil] = useState(0);

  const switchMode = (next: AuthViewMode) => {
    setMode(next);
    setErrorMsg(null);
    setInfoMsg(null);
    setGoogleOAuthUrl(null);
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setInfoMsg(null);

    const now = Date.now();
    if (now < loginLockedUntil) {
      const waitSec = Math.ceil((loginLockedUntil - now) / 1000);
      setErrorMsg(`${t.auth.tooManyAttemptsWaitPrefix} ${waitSec}${t.auth.tooManyAttemptsWaitSuffix}`);
      return;
    }

    if (!isValidEmail(email) || !password || password.length > 128) {
      setErrorMsg(t.auth.invalidCredentialsInput);
      return;
    }

    setSubmitting(true);
    try {
      await signIn(email, password, rememberSession);
      setFailedLoginCount(0);
      setLoginLockedUntil(0);
    } catch (err: any) {
      const msg = String(err?.message || t.auth.signInFailedFallback);
      if (/email not confirmed/i.test(msg)) {
        setPendingVerificationEmail(email.trim());
        setInfoMsg(t.auth.unverifiedEmailInfo);
      } else if (/rate limit|too many requests|429/i.test(msg)) {
        setLoginLockedUntil(Date.now() + LOGIN_LOCKOUT_MS);
        setErrorMsg(t.auth.rateLimitError);
      } else {
        const nextCount = failedLoginCount + 1;
        setFailedLoginCount(nextCount);
        if (nextCount >= MAX_LOGIN_FAILURES) {
          setLoginLockedUntil(Date.now() + LOGIN_LOCKOUT_MS);
          setFailedLoginCount(0);
          setErrorMsg(t.auth.lockoutError);
        } else {
          setErrorMsg(msg);
        }
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleSignup = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setInfoMsg(null);

    const cleanName = fullName.trim();
    if (cleanName.length < 2 || cleanName.length > 100) {
      setErrorMsg(t.auth.invalidFullName);
      return;
    }
    if (!isValidEmail(email)) {
      setErrorMsg(t.auth.invalidEmail);
      return;
    }
    if (password.length < 8 || password.length > 128 || !/[A-Za-z]/.test(password) || !/\d/.test(password)) {
      setErrorMsg(t.auth.passwordRuleError);
      return;
    }
    if (password !== confirmPassword) {
      setErrorMsg(t.auth.passwordsMismatch);
      return;
    }

    setSubmitting(true);
    try {
      const { needsEmailVerification } = await signUp(fullName, email, password, redirectTo);
      if (needsEmailVerification) {
        setPendingVerificationEmail(email.trim());
        setInfoMsg(
          `${t.auth.verificationSentPrefix} ${email.trim()}${t.auth.verificationSentSuffix}`
        );
      }
    } catch (err: any) {
      setErrorMsg(err.message || t.auth.registrationFailed);
    } finally {
      setSubmitting(false);
    }
  };

  const handleForgotPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setInfoMsg(null);
    if (!isValidEmail(email)) {
      setErrorMsg(t.auth.invalidAccountEmail);
      return;
    }

    setSubmitting(true);
    try {
      await sendPasswordReset(email);
      setInfoMsg(`${t.auth.resetSentPrefix} ${email.trim()}${t.auth.resetSentSuffix}`);
    } catch (err: any) {
      setErrorMsg(err.message || t.auth.resetFailed);
    } finally {
      setSubmitting(false);
    }
  };

  const handleUpdatePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setInfoMsg(null);
    if (password.length < 8 || password.length > 128 || !/[A-Za-z]/.test(password) || !/\d/.test(password)) {
      setErrorMsg(t.auth.newPasswordRuleError);
      return;
    }
    if (password !== confirmPassword) {
      setErrorMsg(t.auth.passwordsMismatch);
      return;
    }

    setSubmitting(true);
    try {
      await updatePassword(password);
      setInfoMsg(t.auth.passwordUpdatedMsg);
      setPassword('');
      setConfirmPassword('');
      switchMode('login');
    } catch (err: any) {
      setErrorMsg(err.message || t.auth.passwordUpdateFailed);
    } finally {
      setSubmitting(false);
    }
  };

  const handleGoogleLogin = async () => {
    setErrorMsg(null);
    setInfoMsg(null);
    setGoogleOAuthUrl(null);
    setGoogleSubmitting(true);

    // Prevent endless frozen spinner if an embedded pane delays or blocks cross-origin OAuth redirect
    const stallTimer = window.setTimeout(() => {
      setGoogleSubmitting(false);
      setInfoMsg(t.auth.googleStallMsg);
    }, 3500);

    try {
      const url = await signInWithGoogle(email.trim() || undefined, redirectTo);
      if (url) setGoogleOAuthUrl(url);
    } catch (err: any) {
      window.clearTimeout(stallTimer);
      setErrorMsg(err.message || t.auth.googleFailed);
      setGoogleSubmitting(false);
    }
  };

  const handleGithubLogin = async () => {
    setErrorMsg(null);
    setInfoMsg(null);
    setGithubSubmitting(true);
    try {
      await signInWithGithub(redirectTo);
    } catch (err: any) {
      setErrorMsg(err.message || t.auth.githubFailed);
      setGithubSubmitting(false);
    }
  };

  const handleResendVerification = async () => {
    if (!pendingVerificationEmail) return;
    const now = Date.now();
    if (now < resendCooldownUntil) {
      const waitSec = Math.ceil((resendCooldownUntil - now) / 1000);
      setErrorMsg(`${t.auth.resendWaitPrefix} ${waitSec}${t.auth.resendWaitSuffix}`);
      return;
    }
    setErrorMsg(null);
    setSubmitting(true);
    try {
      await resendVerification(pendingVerificationEmail, redirectTo);
      setResendCooldownUntil(Date.now() + RESEND_COOLDOWN_MS);
      setInfoMsg(`${t.auth.resendSuccessPrefix} ${pendingVerificationEmail}.`);
    } catch (err: any) {
      setErrorMsg(err.message || t.auth.resendFailed);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex flex-col items-center justify-center p-4">
      <div className="w-full max-w-md bg-white dark:bg-slate-900/90 border border-slate-200 dark:border-slate-800 rounded-3xl shadow-xl p-6 sm:p-8">
        {onBackToHome && mode !== 'update_password' && (
          <div className="mb-3">
            <button
              type="button"
              onClick={onBackToHome}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white transition-colors cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Back to Home
            </button>
          </div>
        )}
        {/* Brand Header */}
        <div className="flex flex-col items-center text-center mb-6">
          <div className="w-12 h-12 rounded-2xl bg-black border border-neutral-800 flex items-center justify-center shadow-lg shadow-black/25 mb-3">
            <Landmark className="w-6 h-6 text-white" />
          </div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            Bank<span className="text-sky-500 dark:text-sky-400">IQ</span>
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            {mode === 'login' && t.auth.subtitleLogin}
            {mode === 'signup' && t.auth.subtitleSignup}
            {mode === 'forgot_password' && t.auth.subtitleForgot}
            {mode === 'update_password' && t.auth.subtitleUpdate}
          </p>
        </div>

        {errorMsg && (
          <div className="mb-4 flex items-start space-x-2 text-xs text-red-600 dark:text-red-400 bg-red-500/10 border border-red-500/20 rounded-xl p-3">
            <AlertCircle className="w-4 h-4 flex-shrink-0 mt-0.5" />
            <span>{errorMsg}</span>
          </div>
        )}

        {infoMsg && (
          <div className="mb-4 flex flex-col space-y-2 text-xs text-emerald-700 dark:text-emerald-300 bg-emerald-500/10 border border-emerald-500/20 rounded-xl p-3">
            <div className="flex items-start space-x-2">
              <CheckCircle2 className="w-4 h-4 flex-shrink-0 mt-0.5" />
              <span>{infoMsg}</span>
            </div>
            {pendingVerificationEmail && (
              <button
                type="button"
                onClick={handleResendVerification}
                disabled={submitting}
                className="self-start text-sky-600 dark:text-sky-400 font-medium hover:underline cursor-pointer"
              >
                {t.auth.resendVerificationBtn}
              </button>
            )}
          </div>
        )}

        {mode === 'login' && (
          <form onSubmit={handleLogin} className="space-y-4">
            <div>
              <label htmlFor="auth-login-email" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                {t.auth.emailLabel}
              </label>
              <div className="relative">
                <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 top-3" aria-hidden="true" />
                <input
                  id="auth-login-email"
                  type="email"
                  autoComplete="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder={t.auth.emailPlaceholder}
                  className="w-full pl-10 pr-3.5 py-2.5 text-sm rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white focus:border-sky-500"
                />
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label htmlFor="auth-login-password" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  {t.auth.passwordLabel}
                </label>
                <button
                  type="button"
                  onClick={() => switchMode('forgot_password')}
                  className="text-xs text-sky-600 dark:text-sky-400 hover:underline cursor-pointer"
                >
                  {t.auth.forgotPasswordLink}
                </button>
              </div>
              <div className="relative">
                <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-3" aria-hidden="true" />
                <input
                  id="auth-login-password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="current-password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={t.auth.enterPasswordPlaceholder}
                  className="w-full pl-10 pr-10 py-2.5 text-sm rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white focus:border-sky-500"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-label={showPassword ? t.auth.hidePasswordAria : t.auth.showPasswordAria}
                  className="absolute right-3 top-2.5 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <label className="flex items-center space-x-2 text-xs text-slate-600 dark:text-slate-400 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={rememberSession}
                onChange={(e) => setRememberSession(e.target.checked)}
                className="rounded border-slate-300 dark:border-slate-700 text-sky-500 focus:ring-sky-500"
              />
              <span>{t.auth.rememberSession}</span>
            </label>

            <button
              type="submit"
              disabled={submitting}
              className="w-full py-2.5 rounded-xl bg-sky-500 hover:bg-sky-400 disabled:opacity-60 text-white text-sm font-semibold shadow-md shadow-sky-500/20 transition-colors flex items-center justify-center space-x-2 cursor-pointer"
            >
              {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>{t.auth.signInBtn}</span>
            </button>

            {(googleOAuthEnabled || githubOAuthEnabled) && (
              <>
                <div className="relative my-3 flex items-center justify-center">
                  <div className="border-t border-slate-200 dark:border-slate-800 w-full" />
                  <span className="bg-white dark:bg-slate-900 px-2.5 text-[11px] text-slate-400 uppercase">
                    {t.auth.orDivider}
                  </span>
                  <div className="border-t border-slate-200 dark:border-slate-800 w-full" />
                </div>

                {googleOAuthEnabled && (
                  <button
                    type="button"
                    onClick={handleGoogleLogin}
                    disabled={submitting || googleSubmitting || githubSubmitting}
                    className="w-full py-2.5 rounded-xl bg-white dark:bg-slate-950 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-60 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-sm font-medium transition-colors flex items-center justify-center space-x-2 cursor-pointer"
                  >
                    {googleSubmitting ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin text-sky-500" />
                        <span>{t.auth.connectingGoogle}</span>
                      </>
                    ) : (
                      <>
                        <svg className="w-4 h-4" viewBox="0 0 24 24" aria-hidden="true">
                          <path
                            fill="#4285F4"
                            d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
                          />
                          <path
                            fill="#34A853"
                            d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
                          />
                          <path
                            fill="#FBBC05"
                            d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
                          />
                          <path
                            fill="#EA4335"
                            d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
                          />
                        </svg>
                        <span>{t.auth.continueGoogle}</span>
                      </>
                    )}
                  </button>
                )}

                {githubOAuthEnabled && (
                  <button
                    type="button"
                    onClick={handleGithubLogin}
                    disabled={submitting || googleSubmitting || githubSubmitting}
                    className="w-full py-2.5 rounded-xl bg-white dark:bg-slate-950 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-60 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-sm font-medium transition-colors flex items-center justify-center space-x-2 cursor-pointer"
                  >
                    {githubSubmitting ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin text-sky-500" />
                        <span>{t.auth.connectingGithub}</span>
                      </>
                    ) : (
                      <span>{t.auth.continueGithub}</span>
                    )}
                  </button>
                )}

                {safeHttpUrl(googleOAuthUrl) && !googleSubmitting && (
                  <a
                    href={safeHttpUrl(googleOAuthUrl)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="w-full py-2 rounded-xl bg-sky-500/10 hover:bg-sky-500/20 border border-sky-500/30 text-sky-600 dark:text-sky-400 text-xs font-semibold transition-colors flex items-center justify-center"
                  >
                    {t.auth.openGoogleNewWindow}
                  </a>
                )}
              </>
            )}

            <p className="text-center text-xs text-slate-500 dark:text-slate-400 pt-2">
              {t.auth.noAccountPrompt}{' '}
              <button
                type="button"
                onClick={() => switchMode('signup')}
                className="text-sky-600 dark:text-sky-400 font-semibold hover:underline cursor-pointer"
              >
                {t.auth.createAccountLink}
              </button>
            </p>
          </form>
        )}

        {mode === 'signup' && (
          <form onSubmit={handleSignup} className="space-y-4">
            <div>
              <label htmlFor="auth-signup-name" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                {t.auth.fullNameLabel}
              </label>
              <div className="relative">
                <User className="w-4 h-4 text-slate-400 absolute left-3.5 top-3" aria-hidden="true" />
                <input
                  id="auth-signup-name"
                  type="text"
                  autoComplete="name"
                  required
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder={t.auth.fullNamePlaceholder}
                  className="w-full pl-10 pr-3.5 py-2.5 text-sm rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white focus:border-sky-500"
                />
              </div>
            </div>

            <div>
              <label htmlFor="auth-signup-email" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                {t.auth.emailLabel}
              </label>
              <div className="relative">
                <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 top-3" aria-hidden="true" />
                <input
                  id="auth-signup-email"
                  type="email"
                  autoComplete="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder={t.auth.emailPlaceholder}
                  className="w-full pl-10 pr-3.5 py-2.5 text-sm rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white focus:border-sky-500"
                />
              </div>
            </div>

            <div>
              <label htmlFor="auth-signup-password" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                {t.auth.passwordLabel}
              </label>
              <div className="relative">
                <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-3" aria-hidden="true" />
                <input
                  id="auth-signup-password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="new-password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={t.auth.passwordInputHint}
                  className="w-full pl-10 pr-10 py-2.5 text-sm rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white focus:border-sky-500"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-label={showPassword ? t.auth.hidePasswordAria : t.auth.showPasswordAria}
                  className="absolute right-3 top-2.5 text-slate-500 hover:text-slate-700 dark:text-slate-400 dark:hover:text-slate-200 cursor-pointer"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <div>
              <label htmlFor="auth-signup-confirm" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                {t.auth.confirmPasswordLabel}
              </label>
              <div className="relative">
                <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-3" aria-hidden="true" />
                <input
                  id="auth-signup-confirm"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="new-password"
                  required
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder={t.auth.confirmPasswordPlaceholder}
                  className="w-full pl-10 pr-3.5 py-2.5 text-sm rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white focus:border-sky-500"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="w-full py-2.5 rounded-xl bg-sky-500 hover:bg-sky-400 disabled:opacity-60 text-white text-sm font-semibold shadow-md shadow-sky-500/20 transition-colors flex items-center justify-center space-x-2 cursor-pointer"
            >
              {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>{t.auth.createAccountBtn}</span>
            </button>

            <p className="text-center text-xs text-slate-500 dark:text-slate-400 pt-2">
              {t.auth.alreadyHaveAccountPrompt}{' '}
              <button
                type="button"
                onClick={() => switchMode('login')}
                className="text-sky-600 dark:text-sky-400 font-semibold hover:underline cursor-pointer"
              >
                {t.auth.signInLink}
              </button>
            </p>
          </form>
        )}

        {mode === 'forgot_password' && (
          <form onSubmit={handleForgotPassword} className="space-y-4">
            <div>
              <label htmlFor="auth-forgot-email" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                {t.auth.accountEmailLabel}
              </label>
              <div className="relative">
                <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 top-3" aria-hidden="true" />
                <input
                  id="auth-forgot-email"
                  type="email"
                  autoComplete="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder={t.auth.emailPlaceholder}
                  className="w-full pl-10 pr-3.5 py-2.5 text-sm rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white focus:border-sky-500"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="w-full py-2.5 rounded-xl bg-sky-500 hover:bg-sky-400 disabled:opacity-60 text-white text-sm font-semibold shadow-md shadow-sky-500/20 transition-colors flex items-center justify-center space-x-2 cursor-pointer"
            >
              {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>{t.auth.sendResetLinkBtn}</span>
            </button>

            <button
              type="button"
              onClick={() => switchMode('login')}
              className="w-full flex items-center justify-center space-x-1.5 text-xs text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-white pt-1 cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>{t.auth.backToSignIn}</span>
            </button>
          </form>
        )}

        {mode === 'update_password' && (
          <form onSubmit={handleUpdatePassword} className="space-y-4">
            <div>
              <label htmlFor="auth-new-password" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                {t.auth.newPasswordLabel}
              </label>
              <div className="relative">
                <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-3" aria-hidden="true" />
                <input
                  id="auth-new-password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="new-password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={t.auth.passwordInputHint}
                  className="w-full pl-10 pr-10 py-2.5 text-sm rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white focus:border-sky-500"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-label={showPassword ? t.auth.hidePasswordAria : t.auth.showPasswordAria}
                  className="absolute right-3 top-2.5 text-slate-500 hover:text-slate-700 dark:text-slate-400 dark:hover:text-slate-200 cursor-pointer"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <div>
              <label htmlFor="auth-new-confirm" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                {t.auth.confirmNewPasswordLabel}
              </label>
              <div className="relative">
                <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-3" aria-hidden="true" />
                <input
                  id="auth-new-confirm"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="new-password"
                  required
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder={t.auth.confirmNewPasswordPlaceholder}
                  className="w-full pl-10 pr-3.5 py-2.5 text-sm rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white focus:border-sky-500"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="w-full py-2.5 rounded-xl bg-sky-500 hover:bg-sky-400 disabled:opacity-60 text-white text-sm font-semibold shadow-md shadow-sky-500/20 transition-colors flex items-center justify-center space-x-2 cursor-pointer"
            >
              {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>{t.auth.updatePasswordBtn}</span>
            </button>

            <button
              type="button"
              onClick={() => {
                clearPasswordRecoveryMode();
                switchMode('login');
              }}
              className="w-full flex items-center justify-center space-x-1.5 text-xs text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-white pt-1 cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>{t.common.cancel}</span>
            </button>
          </form>
        )}
      </div>

      <footer className="mt-4 max-w-md w-full text-center text-[11px] text-slate-600 dark:text-slate-400 space-y-1.5">
        <div className="flex flex-wrap items-center justify-center gap-3 font-medium">
          <button
            type="button"
            onClick={() => onOpenLegal?.('privacy')}
            className="hover:text-sky-600 dark:hover:text-sky-400 underline underline-offset-2 cursor-pointer"
          >
            {t.auth.privacyCookieLink}
          </button>
          <span aria-hidden="true">·</span>
          <button
            type="button"
            onClick={() => onOpenLegal?.('terms')}
            className="hover:text-sky-600 dark:hover:text-sky-400 underline underline-offset-2 cursor-pointer"
          >
            {t.auth.termsLink}
          </button>
        </div>
        <p className="text-[10px] leading-relaxed">
          {t.auth.footerNote}
        </p>
      </footer>
    </div>
  );
};
