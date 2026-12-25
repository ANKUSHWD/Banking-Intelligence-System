import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Database,
  Download,
  FileText,
  Loader2,
  MessageSquare,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext.js';
import { useAccount } from '../../contexts/AccountContext.js';
import { formatApiError, safeReadJson } from '../../lib/http.js';
import { PrivacyPolicyContent, TermsDisclaimersContent } from '../LegalPage.js';

interface SavedChatSummary {
  id: string;
  title: string;
  created_at: string;
  updated_at: string;
}

export const DataPrivacySection: React.FC = () => {
  const { user, getAccessToken } = useAuth();
  const {
    profile,
    settings,
    authMeta,
    exportData,
    deleteChatById,
    deleteAllChats,
    deleteAccount,
    chatRefreshNonce,
  } = useAccount();

  const [chats, setChats] = useState<SavedChatSummary[]>([]);
  const [loadingChats, setLoadingChats] = useState(true);
  const [deletingChatId, setDeletingChatId] = useState<string | null>(null);
  const [confirmDeleteAll, setConfirmDeleteAll] = useState(false);
  const [deletingAll, setDeletingAll] = useState(false);
  const [exportingScope, setExportingScope] = useState<'account' | 'chats' | null>(null);
  const [actionFeedback, setActionFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const [legalTab, setLegalTab] = useState<'privacy' | 'terms'>('privacy');

  const [confirmEmail, setConfirmEmail] = useState('');
  const [reauthPassword, setReauthPassword] = useState('');
  const [deletingAccount, setDeletingAccount] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const hasPasswordIdentity = Boolean(authMeta?.hasPasswordIdentity);
  const currentEmail = authMeta?.email || user?.email || '';

  const loadChats = useCallback(async () => {
    setLoadingChats(true);
    try {
      const token = await getAccessToken();
      if (!token) return;
      const res = await fetch('/api/chats', {
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await safeReadJson<{ chats?: SavedChatSummary[] }>(res);
      if (!res.ok) {
        formatApiError(res, data, 'Failed to load conversations.');
        return;
      }
      setChats(Array.isArray(data?.chats) ? data!.chats : []);
    } finally {
      setLoadingChats(false);
    }
  }, [getAccessToken]);

  useEffect(() => {
    void loadChats();
  }, [loadChats, chatRefreshNonce]);

  const handleExport = async (scope: 'account' | 'chats') => {
    setActionFeedback(null);
    setExportingScope(scope);
    try {
      await exportData(scope);
      setActionFeedback({
        type: 'success',
        text: scope === 'account' ? 'Account information exported.' : 'Chat history exported.',
      });
    } catch (err: any) {
      setActionFeedback({ type: 'error', text: err?.message || 'Export failed.' });
    } finally {
      setExportingScope(null);
    }
  };

  const handleDeleteOneChat = async (chatId: string) => {
    setActionFeedback(null);
    setDeletingChatId(chatId);
    try {
      await deleteChatById(chatId);
      setChats((prev) => prev.filter((c) => c.id !== chatId));
      setActionFeedback({ type: 'success', text: 'Conversation deleted.' });
    } catch (err: any) {
      setActionFeedback({ type: 'error', text: err?.message || 'Failed to delete conversation.' });
    } finally {
      setDeletingChatId(null);
    }
  };

  const handleDeleteAllChats = async () => {
    setActionFeedback(null);
    setDeletingAll(true);
    try {
      const count = await deleteAllChats();
      setChats([]);
      setConfirmDeleteAll(false);
      setActionFeedback({
        type: 'success',
        text: count > 0 ? `Deleted ${count} conversation${count === 1 ? '' : 's'}.` : 'All conversations cleared.',
      });
    } catch (err: any) {
      setActionFeedback({ type: 'error', text: err?.message || 'Failed to delete all conversations.' });
    } finally {
      setDeletingAll(false);
    }
  };

  const handleDeleteAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    setDeleteError(null);
    const enteredEmail = confirmEmail.trim();
    if (!enteredEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(enteredEmail)) {
      setDeleteError('Please enter a valid registered email ID.');
      return;
    }
    if (!currentEmail || enteredEmail.toLowerCase() !== currentEmail.toLowerCase()) {
      setDeleteError('Unregistered email ID. Please enter the email address registered to this account.');
      return;
    }
    if (hasPasswordIdentity && !reauthPassword.trim()) {
      setDeleteError('Enter your current password to confirm account deletion.');
      return;
    }

    setDeletingAccount(true);
    try {
      await deleteAccount({
        confirmation: 'DELETE',
        confirmationEmail: enteredEmail,
        ...(hasPasswordIdentity ? { currentPassword: reauthPassword } : {}),
      });
    } catch (err: any) {
      setDeleteError(err?.message || 'Failed to delete account.');
      setDeletingAccount(false);
    }
  };

  return (
    <div className="space-y-6">
      {actionFeedback && (
        <div
          role={actionFeedback.type === 'error' ? 'alert' : 'status'}
          className={`p-3.5 rounded-2xl text-xs flex items-center gap-2 border ${
            actionFeedback.type === 'error'
              ? 'bg-rose-500/10 border-rose-500/20 text-rose-600 dark:text-rose-400'
              : 'bg-emerald-500/10 border-emerald-500/20 text-emerald-700 dark:text-emerald-300'
          }`}
        >
          {actionFeedback.type === 'error' ? (
            <AlertTriangle className="w-4 h-4 flex-shrink-0" />
          ) : (
            <CheckCircle2 className="w-4 h-4 flex-shrink-0" />
          )}
          <span>{actionFeedback.text}</span>
        </div>
      )}

      {/* View Personal Data & Exports */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-5 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Database className="w-5 h-5 text-sky-600 dark:text-sky-400" aria-hidden="true" />
            <h2 className="text-base font-bold text-slate-900 dark:text-white">Personal Data</h2>
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={exportingScope !== null}
              onClick={() => void handleExport('account')}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold text-slate-800 dark:text-slate-200 cursor-pointer disabled:opacity-60"
            >
              {exportingScope === 'account' ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Download className="w-3.5 h-3.5 text-sky-500" />
              )}
              <span>Export Account Info</span>
            </button>

            <button
              type="button"
              disabled={exportingScope !== null}
              onClick={() => void handleExport('chats')}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold text-slate-800 dark:text-slate-200 cursor-pointer disabled:opacity-60"
            >
              {exportingScope === 'chats' ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Download className="w-3.5 h-3.5 text-sky-500" />
              )}
              <span>Export Chat History</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
          <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
            <span className="text-slate-500 dark:text-slate-400 block">Full Name</span>
            <span className="font-semibold text-slate-900 dark:text-white">
              {profile?.full_name || 'Not set'}
            </span>
          </div>
          <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
            <span className="text-slate-500 dark:text-slate-400 block">Registered Email</span>
            <span className="font-semibold text-slate-900 dark:text-white truncate block">{currentEmail}</span>
          </div>
          <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
            <span className="text-slate-500 dark:text-slate-400 block">Phone Number</span>
            <span className="font-semibold text-slate-900 dark:text-white">
              {profile?.phone_number || 'Not provided'}
            </span>
          </div>
          <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
            <span className="text-slate-500 dark:text-slate-400 block">Default Response Language</span>
            <span className="font-semibold text-slate-900 dark:text-white">
              {settings.default_response_language}
            </span>
          </div>
          <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
            <span className="text-slate-500 dark:text-slate-400 block">Saved Conversations</span>
            <span className="font-semibold text-slate-900 dark:text-white">
              {loadingChats ? 'Loading...' : `${chats.length} conversation${chats.length === 1 ? '' : 's'}`}
            </span>
          </div>
        </div>
      </section>

      {/* Delete Individual or All Conversations */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-4 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-bold text-slate-900 dark:text-white">Saved Conversations</h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Delete individual conversations or remove all saved chats without closing your account.
            </p>
          </div>

          {chats.length > 0 && (
            !confirmDeleteAll ? (
              <button
                type="button"
                onClick={() => setConfirmDeleteAll(true)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-rose-200 dark:border-rose-500/30 bg-rose-50/70 dark:bg-rose-500/10 hover:bg-rose-100 dark:hover:bg-rose-500/20 text-xs font-semibold text-rose-600 dark:text-rose-400 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Delete All Conversations</span>
              </button>
            ) : (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={deletingAll}
                  onClick={handleDeleteAllChats}
                  className="px-3.5 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
                >
                  {deletingAll ? 'Deleting...' : 'Confirm Delete All'}
                </button>
                <button
                  type="button"
                  disabled={deletingAll}
                  onClick={() => setConfirmDeleteAll(false)}
                  className="px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300 cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            )
          )}
        </div>

        {loadingChats ? (
          <div className="py-6 flex items-center justify-center gap-2 text-xs text-slate-500 dark:text-slate-400">
            <Loader2 className="w-4 h-4 animate-spin text-sky-500" />
            <span>Loading conversations...</span>
          </div>
        ) : chats.length === 0 ? (
          <p className="text-xs text-slate-500 dark:text-slate-400 py-3">
            No saved conversations in your account.
          </p>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-72 overflow-y-auto border border-slate-200 dark:border-slate-800 rounded-xl">
            {chats.map((c) => (
              <div key={c.id} className="px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs">
                <div className="flex items-center gap-2.5 min-w-0">
                  <MessageSquare className="w-3.5 h-3.5 text-slate-400 flex-shrink-0" />
                  <div className="min-w-0">
                    <p className="font-medium text-slate-800 dark:text-slate-200 truncate">{c.title}</p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      Updated {new Date(c.updated_at).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={deletingChatId === c.id}
                  onClick={() => void handleDeleteOneChat(c.id)}
                  aria-label={`Delete conversation ${c.title}`}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-500/10 cursor-pointer disabled:opacity-50 flex-shrink-0"
                >
                  {deletingChatId === c.id ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Trash2 className="w-3.5 h-3.5" />
                  )}
                  <span>Delete</span>
                </button>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Privacy & Terms & Disclaimers (shifted here from standalone footer links) */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-base font-bold text-slate-900 dark:text-white">Legal &amp; Policies</h3>
          <div className="inline-flex rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-1 text-xs font-semibold">
            <button
              type="button"
              onClick={() => setLegalTab('privacy')}
              className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg transition-colors cursor-pointer ${
                legalTab === 'privacy'
                  ? 'bg-sky-600 text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>Privacy</span>
            </button>
            <button
              type="button"
              onClick={() => setLegalTab('terms')}
              className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg transition-colors cursor-pointer ${
                legalTab === 'terms'
                  ? 'bg-sky-600 text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <FileText className="w-3.5 h-3.5" />
              <span>Terms &amp; Disclaimers</span>
            </button>
          </div>
        </div>

        {legalTab === 'privacy' ? <PrivacyPolicyContent /> : <TermsDisclaimersContent />}
      </section>

      {/* Permanent Account Deletion */}
      <section className="border border-rose-200 dark:border-rose-500/30 bg-rose-50/60 dark:bg-rose-500/5 rounded-2xl p-6 space-y-4">
        <div className="flex items-start gap-3">
          <AlertTriangle className="w-5 h-5 text-rose-600 dark:text-rose-400 flex-shrink-0 mt-0.5" aria-hidden="true" />
          <div className="space-y-1">
            <h3 className="text-base font-bold text-slate-900 dark:text-white">Permanent Account Deletion</h3>
            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
              Permanently deletes your authentication identity, profile details, user preferences, and all saved chats and messages. This action is immediate and irreversible.
            </p>
          </div>
        </div>

        <form onSubmit={handleDeleteAccount} className="space-y-3 text-xs">
          <div className={`grid grid-cols-1 ${hasPasswordIdentity ? 'sm:grid-cols-2' : ''} gap-3`}>
            <div>
              <label htmlFor="dp-delete-confirm-email" className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                Confirm Registered Email
              </label>
              <input
                id="dp-delete-confirm-email"
                type="email"
                required
                value={confirmEmail}
                onChange={(e) => setConfirmEmail(e.target.value)}
                placeholder="Enter your registered email"
                autoComplete="off"
                className="w-full bg-white dark:bg-slate-950 border border-rose-300 dark:border-rose-500/40 rounded-xl px-3.5 py-2 text-xs text-slate-900 dark:text-white focus:border-rose-500"
              />
            </div>

            {hasPasswordIdentity && (
              <div>
                <label htmlFor="dp-delete-reauth" className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Current Password (Reauthentication)
                </label>
                <input
                  id="dp-delete-reauth"
                  type="password"
                  required
                  value={reauthPassword}
                  onChange={(e) => setReauthPassword(e.target.value)}
                  placeholder="Enter current password"
                  autoComplete="off"
                  className="w-full bg-white dark:bg-slate-950 border border-rose-300 dark:border-rose-500/40 rounded-xl px-3.5 py-2 text-xs text-slate-900 dark:text-white focus:border-rose-500"
                />
              </div>
            )}
          </div>

          {deleteError && (
            <div
              role="alert"
              className="p-2.5 rounded-xl bg-red-50 dark:bg-red-500/15 border border-red-200 dark:border-red-500/30 text-red-700 dark:text-red-300 flex items-center gap-2"
            >
              <AlertTriangle className="w-4 h-4 flex-shrink-0" aria-hidden="true" />
              <span>{deleteError}</span>
            </div>
          )}

          <button
            type="submit"
            disabled={deletingAccount}
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-white font-semibold cursor-pointer"
          >
            {deletingAccount ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
            )}
            <span>{deletingAccount ? 'Deleting Account...' : 'Delete Account Permanently'}</span>
          </button>
        </form>
      </section>
    </div>
  );
};
