import React, { useState } from 'react';
import { ArrowLeft, Cookie, Database, FileText, Loader2, ShieldCheck, Trash2, AlertTriangle, CheckCircle2 } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext.js';
import { clearAllAuthStorage } from '../lib/supabase.js';
import { formatApiError, isNetworkError, safeReadJson } from '../lib/http.js';
import { useTranslation } from '../lib/i18n.js';

export type LegalSection = 'privacy' | 'terms';

interface LegalPageProps {
  section: LegalSection;
  onSelectSection: (section: LegalSection) => void;
  onBack: () => void;
}

export const PrivacyPolicyContent: React.FC = () => {
  const { t } = useTranslation();
  return (
    <article className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 sm:p-8 space-y-6 shadow-sm">
      <header className="space-y-2 border-b border-slate-200 dark:border-slate-800 pb-4">
        <div className="inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-sky-600 dark:text-sky-400">
          <ShieldCheck className="w-4 h-4" aria-hidden="true" />
          {t.legal.privacyBadge}
        </div>
        <h2 className="text-xl sm:text-2xl font-bold text-slate-900 dark:text-white">
          {t.legal.privacyTitle}
        </h2>
        <p className="text-xs text-slate-500 dark:text-slate-400">
          {t.legal.privacyEffective}
        </p>
      </header>

      <section className="space-y-2 text-sm text-slate-700 dark:text-slate-300 leading-relaxed">
        <h3 className="text-base font-bold text-slate-900 dark:text-white">{t.legal.privacyS1Title}</h3>
        <p>{t.legal.privacyS1P1}</p>
        <p className="text-xs text-slate-600 dark:text-slate-400">
          <strong>{t.legal.privacyS1Label}</strong> {t.legal.privacyS1Note}
        </p>
      </section>

      <section className="space-y-2 text-sm text-slate-700 dark:text-slate-300 leading-relaxed">
        <h3 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
          <Cookie className="w-4 h-4 text-sky-600 dark:text-sky-400" aria-hidden="true" />
          {t.legal.privacyS2Title}
        </h3>
        <p>{t.legal.privacyS2Body}</p>
      </section>

      <section className="space-y-2 text-sm text-slate-700 dark:text-slate-300 leading-relaxed">
        <h3 className="text-base font-bold text-slate-900 dark:text-white">{t.legal.privacyS3Title}</h3>
        <p>{t.legal.privacyS3P1}</p>
        <p className="text-xs text-slate-600 dark:text-slate-400">
          <strong>{t.legal.privacyS3Label}</strong> {t.legal.privacyS3Contact}
        </p>
      </section>
    </article>
  );
};

export const TermsDisclaimersContent: React.FC = () => {
  const { t } = useTranslation();
  return (
    <article className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 sm:p-8 space-y-6 shadow-sm">
      <header className="space-y-2 border-b border-slate-200 dark:border-slate-800 pb-4">
        <div className="inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-sky-600 dark:text-sky-400">
          <FileText className="w-4 h-4" aria-hidden="true" />
          {t.legal.termsBadge}
        </div>
        <h2 className="text-xl sm:text-2xl font-bold text-slate-900 dark:text-white">
          {t.legal.termsTitle}
        </h2>
        <p className="text-xs text-slate-500 dark:text-slate-400">
          {t.legal.termsEffective}
        </p>
      </header>

      <section className="space-y-2 text-sm text-slate-700 dark:text-slate-300 leading-relaxed">
        <h3 className="text-base font-bold text-slate-900 dark:text-white">{t.legal.termsS1Title}</h3>
        <div className="p-4 rounded-xl bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 text-amber-900 dark:text-amber-200 text-xs sm:text-sm space-y-1.5">
          <p className="font-semibold">{t.legal.termsS1Lead}</p>
          <p>{t.legal.termsS1Body}</p>
        </div>
      </section>

      <section className="space-y-2 text-sm text-slate-700 dark:text-slate-300 leading-relaxed">
        <h3 className="text-base font-bold text-slate-900 dark:text-white">{t.legal.termsS2Title}</h3>
        <p>{t.legal.termsS2Body}</p>
      </section>

      <section className="space-y-2 text-sm text-slate-700 dark:text-slate-300 leading-relaxed">
        <h3 className="text-base font-bold text-slate-900 dark:text-white">{t.legal.termsS3Title}</h3>
        <p>{t.legal.termsS3Body}</p>
      </section>
    </article>
  );
};

export const LegalPage: React.FC<LegalPageProps> = ({ section, onSelectSection, onBack }) => {
  const { user, getAccessToken, signOut } = useAuth();
  const { t } = useTranslation();
  const [confirmText, setConfirmText] = useState('');
  const [reauthInput, setReauthInput] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [deleteSuccess, setDeleteSuccess] = useState<string | null>(null);

  const hasPasswordIdentity = Boolean(
    user?.app_metadata?.providers?.includes?.('email') ||
      user?.identities?.some?.((i) => i.provider === 'email')
  );

  const handleDeleteAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    setDeleteError(null);
    setDeleteSuccess(null);

    if (confirmText.trim() !== 'DELETE') {
      setDeleteError(t.legal.deleteTypeKeywordError);
      return;
    }
    if (!reauthInput.trim()) {
      setDeleteError(
        hasPasswordIdentity
          ? t.legal.verifyPasswordPrompt
          : t.legal.verifyEmailPrompt
      );
      return;
    }

    setDeleting(true);
    try {
      const token = await getAccessToken();
      if (!token) {
        throw new Error(t.legal.signInFirstError);
      }

      const res = await fetch('/api/account', {
        method: 'DELETE',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          confirmation: 'DELETE',
          ...(hasPasswordIdentity
            ? { currentPassword: reauthInput }
            : { confirmationEmail: reauthInput.trim() }),
        }),
      });

      const data = await safeReadJson(res);
      if (!res.ok) {
        throw new Error(formatApiError(res, data, t.legal.deleteFailedFallback));
      }

      clearAllAuthStorage();
      setDeleteSuccess(
        data?.message || t.legal.deleteSuccessFallback
      );
      setConfirmText('');
      setReauthInput('');
      await signOut({ localOnly: true }).catch(() => {});
    } catch (err: any) {
      setDeleteError(
        isNetworkError(err)
          ? t.legal.offlineError
          : err?.message || t.legal.deleteGenericError
      );
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="max-w-4xl mx-auto px-4 sm:px-6 py-8 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" aria-hidden="true" />
          {t.common.backToBankIQ}
        </button>

        <div className="inline-flex rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-1 text-xs font-semibold">
          <button
            type="button"
            onClick={() => onSelectSection('privacy')}
            aria-current={section === 'privacy' ? 'page' : undefined}
            className={`px-3.5 py-1.5 rounded-lg transition-colors cursor-pointer ${
              section === 'privacy'
                ? 'bg-sky-600 text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            {t.common.privacy}
          </button>
          <button
            type="button"
            onClick={() => onSelectSection('terms')}
            aria-current={section === 'terms' ? 'page' : undefined}
            className={`px-3.5 py-1.5 rounded-lg transition-colors cursor-pointer ${
              section === 'terms'
                ? 'bg-sky-600 text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            {t.common.termsAndDisclaimers}
          </button>
        </div>
      </div>

      {section === 'privacy' ? (
        <div className="space-y-6">
          <PrivacyPolicyContent />
          <section
            id="data-deletion"
            className="border border-rose-200 dark:border-rose-500/30 bg-rose-50/60 dark:bg-rose-500/5 rounded-2xl p-5 space-y-4"
          >
            <div className="flex items-start gap-3">
              <Database className="w-5 h-5 text-rose-600 dark:text-rose-400 flex-shrink-0 mt-0.5" aria-hidden="true" />
              <div className="space-y-1">
                <h2 className="text-base font-bold text-slate-900 dark:text-white">
                  {t.legal.deletionHeading}
                </h2>
                <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                  {t.legal.deletionSub}
                </p>
              </div>
            </div>

            {deleteSuccess ? (
              <div
                role="status"
                aria-live="polite"
                className="p-3.5 rounded-xl bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/30 text-emerald-700 dark:text-emerald-300 text-xs flex items-center gap-2"
              >
                <CheckCircle2 className="w-4 h-4 flex-shrink-0" aria-hidden="true" />
                <span>{deleteSuccess}</span>
              </div>
            ) : user ? (
              <form onSubmit={handleDeleteAccount} className="space-y-3 text-xs">
                <p className="text-slate-700 dark:text-slate-300">
                  {t.legal.signedInAsPrefix} <strong>{user.email}</strong>. {t.legal.signedInAsMiddle}{' '}
                  {hasPasswordIdentity ? t.legal.authMethodPassword : t.legal.authMethodEmail}{' '}
                  {t.legal.signedInAsSuffix}
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <input
                    type={hasPasswordIdentity ? 'password' : 'email'}
                    value={reauthInput}
                    onChange={(e) => setReauthInput(e.target.value)}
                    placeholder={hasPasswordIdentity ? t.legal.currentPasswordPlaceholder : t.legal.registeredEmailPlaceholder}
                    autoComplete="off"
                    className="bg-white dark:bg-slate-950 border border-rose-300 dark:border-rose-500/40 rounded-xl px-3.5 py-2 text-xs text-slate-900 dark:text-white focus:border-rose-500"
                  />
                  <input
                    id="account-delete-confirm"
                    type="text"
                    value={confirmText}
                    onChange={(e) => setConfirmText(e.target.value)}
                    placeholder={t.legal.typeDeletePlaceholder}
                    autoComplete="off"
                    className="bg-white dark:bg-slate-950 border border-rose-300 dark:border-rose-500/40 rounded-xl px-3.5 py-2 text-xs text-slate-900 dark:text-white focus:border-rose-500"
                  />
                </div>
                <button
                  type="submit"
                  disabled={deleting}
                  className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-white font-semibold cursor-pointer"
                >
                  {deleting ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                  )}
                  <span>{deleting ? t.legal.deletingBtn : t.legal.deleteMyAccountBtn}</span>
                </button>
                {deleteError && (
                  <div
                    role="alert"
                    className="p-2.5 rounded-xl bg-red-50 dark:bg-red-500/15 border border-red-200 dark:border-red-500/30 text-red-700 dark:text-red-300 flex items-center gap-2"
                  >
                    <AlertTriangle className="w-4 h-4 flex-shrink-0" aria-hidden="true" />
                    <span>{deleteError}</span>
                  </div>
                )}
              </form>
            ) : (
              <p className="text-xs text-slate-600 dark:text-slate-300">
                {t.legal.signedOutPromptBefore} <strong>{t.legal.signedOutPromptHighlight}</strong>{' '}
                {t.legal.signedOutPromptAfter}
              </p>
            )}
          </section>
        </div>
      ) : (
        <TermsDisclaimersContent />
      )}
    </div>
  );
};
