import React, { useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  LogOut,
  MailCheck,
  Shield,
  ShieldAlert,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext.js';
import { useAccount } from '../../contexts/AccountContext.js';

function formatDateTime(iso?: string | null): string {
  if (!iso) return 'Not available';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'Not available';
  return d.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export const SecuritySection: React.FC = () => {
  const { user, resendVerification } = useAuth();
  const { authMeta, changePassword, signOutAllSessions } = useAccount();

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPasswords, setShowPasswords] = useState(false);
  const [savingPw, setSavingPw] = useState(false);
  const [pwFeedback, setPwFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const [resending, setResending] = useState(false);
  const [verifyFeedback, setVerifyFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const [confirmGlobalSignOut, setConfirmGlobalSignOut] = useState(false);
  const [signingOutAll, setSigningOutAll] = useState(false);

  const email = authMeta?.email || user?.email || '';
  const emailVerified = Boolean(authMeta?.emailVerified || user?.email_confirmed_at);
  const hasPasswordIdentity = Boolean(authMeta?.hasPasswordIdentity);
  const providers = authMeta?.providers || [];

  const handlePasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setPwFeedback(null);

    if (hasPasswordIdentity && !currentPassword) {
      setPwFeedback({ type: 'error', text: 'Please enter your current password.' });
      return;
    }
    if (
      newPassword.length < 8 ||
      newPassword.length > 128 ||
      !/[A-Za-z]/.test(newPassword) ||
      !/\d/.test(newPassword)
    ) {
      setPwFeedback({
        type: 'error',
        text: 'New password must be 8–128 characters and include at least one letter and one number.',
      });
      return;
    }
    if (newPassword !== confirmPassword) {
      setPwFeedback({ type: 'error', text: 'New passwords do not match.' });
      return;
    }

    setSavingPw(true);
    try {
      await changePassword(newPassword, { currentPassword });
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setPwFeedback({ type: 'success', text: 'Password updated securely via Supabase Auth.' });
    } catch (err: any) {
      setPwFeedback({ type: 'error', text: err?.message || 'Failed to update password.' });
    } finally {
      setSavingPw(false);
    }
  };

  const handleResendVerification = async () => {
    if (!email) return;
    setVerifyFeedback(null);
    setResending(true);
    try {
      await resendVerification(email);
      setVerifyFeedback({ type: 'success', text: `Verification email sent to ${email}.` });
    } catch (err: any) {
      setVerifyFeedback({ type: 'error', text: err?.message || 'Failed to resend verification email.' });
    } finally {
      setResending(false);
    }
  };

  const handleSignOutAll = async () => {
    setSigningOutAll(true);
    try {
      await signOutAllSessions();
    } finally {
      setSigningOutAll(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Email Verification Status & Account Security Info */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-4 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Shield className="w-5 h-5 text-sky-600 dark:text-sky-400" aria-hidden="true" />
            <div>
              <h2 className="text-base font-bold text-slate-900 dark:text-white">Account Security Overview</h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Authentication identity and verification status managed by Supabase Auth.
              </p>
            </div>
          </div>

          <span
            className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold border ${
              emailVerified
                ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/25'
                : 'bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/25'
            }`}
          >
            {emailVerified ? (
              <>
                <MailCheck className="w-3.5 h-3.5" />
                <span>Email Verified</span>
              </>
            ) : (
              <>
                <ShieldAlert className="w-3.5 h-3.5" />
                <span>Email Unverified</span>
              </>
            )}
          </span>
        </div>

        {!emailVerified && email && (
          <div className="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 flex flex-wrap items-center justify-between gap-3 text-xs">
            <span className="text-amber-900 dark:text-amber-200">
              Your registered email (<strong>{email}</strong>) is unverified. Verify it to protect account recovery.
            </span>
            <button
              type="button"
              disabled={resending}
              onClick={handleResendVerification}
              className="px-3.5 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-500 text-white font-semibold cursor-pointer disabled:opacity-60"
            >
              {resending ? 'Sending...' : 'Resend Verification'}
            </button>
          </div>
        )}

        {verifyFeedback && (
          <div
            role={verifyFeedback.type === 'error' ? 'alert' : 'status'}
            className={`p-3 rounded-xl text-xs flex items-center gap-2 border ${
              verifyFeedback.type === 'error'
                ? 'bg-rose-500/10 border-rose-500/20 text-rose-600 dark:text-rose-400'
                : 'bg-emerald-500/10 border-emerald-500/20 text-emerald-700 dark:text-emerald-300'
            }`}
          >
            {verifyFeedback.type === 'error' ? <AlertCircle className="w-4 h-4" /> : <CheckCircle2 className="w-4 h-4" />}
            <span>{verifyFeedback.text}</span>
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
          <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
            <span className="text-slate-500 dark:text-slate-400 block mb-0.5">Authentication Providers</span>
            <span className="font-semibold text-slate-800 dark:text-slate-200 capitalize">
              {providers.length > 0 ? providers.join(', ') : 'Email'}
            </span>
          </div>

          <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
            <span className="text-slate-500 dark:text-slate-400 block mb-0.5">Verification Timestamp</span>
            <span className="font-semibold text-slate-800 dark:text-slate-200">
              {emailVerified ? formatDateTime(authMeta?.emailVerifiedAt || user?.email_confirmed_at) : 'Unverified'}
            </span>
          </div>

          <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
            <span className="text-slate-500 dark:text-slate-400 block mb-0.5">Last Sign-In</span>
            <span className="font-semibold text-slate-800 dark:text-slate-200">
              {formatDateTime(authMeta?.lastSignInAt || user?.last_sign_in_at)}
            </span>
          </div>

          <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
            <span className="text-slate-500 dark:text-slate-400 block mb-0.5">Account Created</span>
            <span className="font-semibold text-slate-800 dark:text-slate-200">
              {formatDateTime(authMeta?.createdAt || user?.created_at)}
            </span>
          </div>
        </div>
      </section>

      {/* Password Change */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-4 shadow-sm">
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-start gap-2.5">
            <KeyRound className="w-5 h-5 text-sky-600 dark:text-sky-400 mt-0.5" aria-hidden="true" />
            <div>
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                {hasPasswordIdentity ? 'Change Password' : 'Set Account Password'}
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {hasPasswordIdentity
                  ? 'Verify your current password before setting a new password. Credentials are stored only by Supabase Auth.'
                  : 'You currently sign in with OAuth. Optionally add a password for email/password login.'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setShowPasswords((v) => !v)}
            className="inline-flex items-center gap-1 text-xs text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 cursor-pointer"
          >
            {showPasswords ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
            <span>{showPasswords ? 'Hide' : 'Show'}</span>
          </button>
        </div>

        <form onSubmit={handlePasswordSubmit} className="space-y-4">
          {hasPasswordIdentity && (
            <div>
              <label htmlFor="sec-current-password" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Current Password
              </label>
              <input
                id="sec-current-password"
                type={showPasswords ? 'text' : 'password'}
                autoComplete="current-password"
                required
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                placeholder="Enter current password"
                className="w-full px-3.5 py-2.5 text-sm rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white focus:border-sky-500"
              />
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="sec-new-password" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                New Password
              </label>
              <input
                id="sec-new-password"
                type={showPasswords ? 'text' : 'password'}
                autoComplete="new-password"
                required
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="8+ chars (letter + number)"
                className="w-full px-3.5 py-2.5 text-sm rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white focus:border-sky-500"
              />
            </div>

            <div>
              <label htmlFor="sec-confirm-password" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Confirm New Password
              </label>
              <input
                id="sec-confirm-password"
                type={showPasswords ? 'text' : 'password'}
                autoComplete="new-password"
                required
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Re-enter new password"
                className="w-full px-3.5 py-2.5 text-sm rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white focus:border-sky-500"
              />
            </div>
          </div>

          {pwFeedback && (
            <div
              role={pwFeedback.type === 'error' ? 'alert' : 'status'}
              className={`p-3 rounded-xl text-xs flex items-center gap-2 border ${
                pwFeedback.type === 'error'
                  ? 'bg-rose-500/10 border-rose-500/20 text-rose-600 dark:text-rose-400'
                  : 'bg-emerald-500/10 border-emerald-500/20 text-emerald-700 dark:text-emerald-300'
              }`}
            >
              {pwFeedback.type === 'error' ? <AlertCircle className="w-4 h-4" /> : <CheckCircle2 className="w-4 h-4" />}
              <span>{pwFeedback.text}</span>
            </div>
          )}

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={savingPw}
              className="inline-flex items-center gap-2 px-5 py-2 rounded-xl bg-sky-600 hover:bg-sky-500 disabled:opacity-60 text-white text-xs font-semibold cursor-pointer"
            >
              {savingPw && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              <span>{savingPw ? 'Updating...' : 'Update Password'}</span>
            </button>
          </div>
        </form>
      </section>

      {/* Sign Out From All Sessions */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-3 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h3 className="text-base font-bold text-slate-900 dark:text-white">Active Sessions</h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Revoke refresh tokens across all browsers and devices signed into your BankIQ account. Your saved chat history stays intact.
            </p>
          </div>

          {!confirmGlobalSignOut ? (
            <button
              type="button"
              onClick={() => setConfirmGlobalSignOut(true)}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl border border-rose-200 dark:border-rose-500/30 bg-rose-50/70 dark:bg-rose-500/10 hover:bg-rose-100 dark:hover:bg-rose-500/20 text-xs font-semibold text-rose-600 dark:text-rose-400 cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Sign Out From All Sessions</span>
            </button>
          ) : (
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={signingOutAll}
                onClick={handleSignOutAll}
                className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
              >
                {signingOutAll ? 'Signing out...' : 'Confirm Global Sign Out'}
              </button>
              <button
                type="button"
                disabled={signingOutAll}
                onClick={() => setConfirmGlobalSignOut(false)}
                className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300 cursor-pointer"
              >
                Cancel
              </button>
            </div>
          )}
        </div>
      </section>
    </div>
  );
};
