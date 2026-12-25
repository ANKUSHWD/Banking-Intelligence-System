import React, { useState } from 'react';
import { ArrowLeft, Cookie, Database, FileText, Loader2, ShieldCheck, Trash2, AlertTriangle, CheckCircle2 } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext.js';
import { clearAllAuthStorage } from '../lib/supabase.js';
import { formatApiError, isNetworkError, safeReadJson } from '../lib/http.js';

export type LegalSection = 'privacy' | 'terms';

interface LegalPageProps {
  section: LegalSection;
  onSelectSection: (section: LegalSection) => void;
  onBack: () => void;
}

export const PrivacyPolicyContent: React.FC = () => (
  <article className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 sm:p-8 space-y-6 shadow-sm">
    <header className="space-y-2 border-b border-slate-200 dark:border-slate-800 pb-4">
      <div className="inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-sky-600 dark:text-sky-400">
        <ShieldCheck className="w-4 h-4" aria-hidden="true" />
        Privacy
      </div>
      <h2 className="text-xl sm:text-2xl font-bold text-slate-900 dark:text-white">
        Privacy Policy &amp; Cookie Disclosure
      </h2>
      <p className="text-xs text-slate-500 dark:text-slate-400">
        Effective Date: December 25, 2026 · Applies to BankIQ Indian Banking Intelligence Platform
      </p>
    </header>

    <section className="space-y-2 text-sm text-slate-700 dark:text-slate-300 leading-relaxed">
      <h3 className="text-base font-bold text-slate-900 dark:text-white">1. Data Fiduciary, Scope &amp; Consent</h3>
      <p>
        BankIQ acts as the Data Fiduciary for personal data processed through this platform in accordance with applicable Indian law, including the Digital Personal Data Protection Act, 2023 (DPDP Act). By registering or signing in, you provide explicit, informed consent for processing your authentication identifier, email address, display name (if supplied), optional phone number, profile picture, preferences, and saved banking conversations solely to provide your requested Q&amp;A and account features. You may withdraw consent at any time using the Data &amp; Privacy deletion controls.
      </p>
      <p className="text-xs text-slate-600 dark:text-slate-400">
        <strong>Data Minimization Notice:</strong> Do not enter sensitive financial credentials or regulated identifiers—such as full payment card numbers, CVV, PINs, OTPs, netbanking passwords, or Aadhaar/PAN numbers—into chat prompts or uploaded documents.
      </p>
    </section>

    <section className="space-y-2 text-sm text-slate-700 dark:text-slate-300 leading-relaxed">
      <h3 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
        <Cookie className="w-4 h-4 text-sky-600 dark:text-sky-400" aria-hidden="true" />
        2. Cookie &amp; Browser Storage Disclosure
      </h3>
      <p>
        BankIQ does <strong>not</strong> set advertising, behavioral analytics, or third-party cross-site tracking cookies. Authentication uses Bearer JWT tokens stored exclusively in your browser (<code className="text-xs px-1 py-0.5 rounded bg-slate-100 dark:bg-slate-800">localStorage</code> when &ldquo;Remember session&rdquo; is selected, or <code className="text-xs px-1 py-0.5 rounded bg-slate-100 dark:bg-slate-800">sessionStorage</code> otherwise), alongside a single <code className="text-xs px-1 py-0.5 rounded bg-slate-100 dark:bg-slate-800">bankiq-theme</code> UI preference key.
      </p>
    </section>

    <section className="space-y-2 text-sm text-slate-700 dark:text-slate-300 leading-relaxed">
      <h3 className="text-base font-bold text-slate-900 dark:text-white">3. Processors, Retention &amp; Grievance Redressal</h3>
      <p>
        Account authentication, profile details, avatar images, and row-level isolated conversation records are hosted on Supabase PostgreSQL and Supabase Storage with TLS encryption. Prompt classification and RAG synthesis use the Google Gemini API; edge delivery and rate-limit/cache protection run on Cloudflare Workers and Upstash Redis (fixed-window rate-limit keys auto-expire in 60 seconds). BankIQ does not sell or rent personal data.
      </p>
      <p className="text-xs text-slate-600 dark:text-slate-400">
        <strong>Data Retention &amp; Contact:</strong> Saved conversations remain only until you delete individual chats or erase your account. For data access, correction, or DPDP grievance inquiries, contact the platform operator / Grievance Officer at <code className="text-xs px-1 py-0.5 rounded bg-slate-100 dark:bg-slate-800">privacy@bankiq.in</code> (target acknowledgment within 7 business days).
      </p>
    </section>
  </article>
);

export const TermsDisclaimersContent: React.FC = () => (
  <article className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 sm:p-8 space-y-6 shadow-sm">
    <header className="space-y-2 border-b border-slate-200 dark:border-slate-800 pb-4">
      <div className="inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-sky-600 dark:text-sky-400">
        <FileText className="w-4 h-4" aria-hidden="true" />
        Terms &amp; Disclaimers
      </div>
      <h2 className="text-xl sm:text-2xl font-bold text-slate-900 dark:text-white">
        Terms of Service &amp; Financial Information Disclaimer
      </h2>
      <p className="text-xs text-slate-500 dark:text-slate-400">
        Effective Date: December 25, 2026 · BankIQ Indian Banking Intelligence Platform
      </p>
    </header>

    <section className="space-y-2 text-sm text-slate-700 dark:text-slate-300 leading-relaxed">
      <h3 className="text-base font-bold text-slate-900 dark:text-white">1. Informational Financial &amp; Regulatory Disclaimer</h3>
      <div className="p-4 rounded-xl bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 text-amber-900 dark:text-amber-200 text-xs sm:text-sm space-y-1.5">
        <p className="font-semibold">
          BankIQ is an informational research platform. It is not a bank, NBFC, Payment Aggregator, credit bureau, or SEBI-registered investment adviser, and does not provide licensed financial, tax, credit, or legal advice.
        </p>
        <p>
          Card features, fees, reward point valuations, loan EMI schedules, and AI explanations are synthesized from publicly available banking documents and Reserve Bank of India (RBI) circulars, which issuing banks may revise at any time. Always confirm binding terms against the issuing bank&apos;s official Most Important Terms &amp; Conditions (MITC) and Schedule of Charges before making financial commitments.
        </p>
      </div>
    </section>

    <section className="space-y-2 text-sm text-slate-700 dark:text-slate-300 leading-relaxed">
      <h3 className="text-base font-bold text-slate-900 dark:text-white">2. Acceptable Use &amp; Account Security</h3>
      <p>
        You agree not to submit sensitive credentials (card numbers, CVV, PINs, OTPs, netbanking passwords, or Aadhaar/PAN), attempt prompt extraction, bypass rate limits, scrape the platform, or upload unlawful or malicious content. You are responsible for maintaining the confidentiality of your account credentials and for activity performed under your session.
      </p>
    </section>

    <section className="space-y-2 text-sm text-slate-700 dark:text-slate-300 leading-relaxed">
      <h3 className="text-base font-bold text-slate-900 dark:text-white">3. No Warranty, Limitation of Liability &amp; Governing Law</h3>
      <p>
        The platform is provided &ldquo;as is&rdquo; and &ldquo;as available&rdquo; without warranties of merchantability, accuracy, completeness, or uninterrupted availability. To the maximum extent permitted by law, BankIQ and its operators shall not be liable for any direct, indirect, incidental, or consequential financial loss arising from reliance on AI summaries or calculator estimates. Bank trademarks and source circulars remain the property of their respective issuers and the RBI. These Terms are governed by the laws of India, with exclusive jurisdiction in competent courts in India.
      </p>
    </section>
  </article>
);

export const LegalPage: React.FC<LegalPageProps> = ({ section, onSelectSection, onBack }) => {
  const { user, getAccessToken, signOut } = useAuth();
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
      setDeleteError('Type DELETE in all caps to confirm permanent account and data deletion.');
      return;
    }
    if (!reauthInput.trim()) {
      setDeleteError(
        hasPasswordIdentity
          ? 'Enter your current password to verify your identity.'
          : 'Enter your registered email address to verify your identity.'
      );
      return;
    }

    setDeleting(true);
    try {
      const token = await getAccessToken();
      if (!token) {
        throw new Error('Please sign in first to delete your account.');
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
        throw new Error(formatApiError(res, data, 'Failed to delete account data.'));
      }

      clearAllAuthStorage();
      setDeleteSuccess(
        data?.message || 'Your account and all conversation records have been permanently deleted.'
      );
      setConfirmText('');
      setReauthInput('');
      await signOut({ localOnly: true }).catch(() => {});
    } catch (err: any) {
      setDeleteError(
        isNetworkError(err)
          ? 'You appear to be offline. Reconnect to complete account deletion.'
          : err?.message || 'Could not process account deletion.'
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
          Back to BankIQ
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
            Privacy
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
            Terms &amp; Disclaimers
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
                  Data &amp; Account Deletion Request
                </h2>
                <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                  You may permanently delete your account, authentication record, profile images, and all saved chats and messages at any time. This action is immediate and irreversible.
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
                  Signed in as <strong>{user.email}</strong>. Enter your {hasPasswordIdentity ? 'current password' : 'registered email'} and type <strong>DELETE</strong> to confirm:
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <input
                    type={hasPasswordIdentity ? 'password' : 'email'}
                    value={reauthInput}
                    onChange={(e) => setReauthInput(e.target.value)}
                    placeholder={hasPasswordIdentity ? 'Current password' : 'Registered email address'}
                    autoComplete="off"
                    className="bg-white dark:bg-slate-950 border border-rose-300 dark:border-rose-500/40 rounded-xl px-3.5 py-2 text-xs text-slate-900 dark:text-white focus:border-rose-500"
                  />
                  <input
                    id="account-delete-confirm"
                    type="text"
                    value={confirmText}
                    onChange={(e) => setConfirmText(e.target.value)}
                    placeholder="Type DELETE to confirm"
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
                  <span>{deleting ? 'Deleting...' : 'Delete My Account & Data'}</span>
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
                Sign in to your account and open <strong>Data &amp; Privacy</strong> from your profile menu to execute instant self-service deletion, or clear your browser storage at any time if browsing unauthenticated.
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
