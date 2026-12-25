import React, { useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  Globe,
  History,
  Loader2,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { ResponseLanguagePreference, useAccount } from '../../contexts/AccountContext.js';

const LANGUAGE_OPTIONS: Array<{ value: ResponseLanguagePreference; label: string; hint: string }> = [
  { value: 'auto', label: 'Auto-detect (Recommended)', hint: 'Matches the language of each question automatically.' },
  { value: 'English', label: 'English', hint: 'Always respond in clear Indian financial English.' },
  { value: 'Hindi', label: 'Hindi (हिन्दी)', hint: 'Respond in Hindi unless you explicitly ask for another language.' },
  { value: 'Hinglish', label: 'Hinglish', hint: 'Natural conversational Hindi + English mix.' },
];

export const SettingsSection: React.FC = () => {
  const { settings, updateSettings, exportData, deleteAllChats } = useAccount();

  const [savingKey, setSavingKey] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [exporting, setExporting] = useState(false);
  const [confirmDeleteAll, setConfirmDeleteAll] = useState(false);
  const [deletingAll, setDeletingAll] = useState(false);

  const applySetting = async (
    key: string,
    patch: Parameters<typeof updateSettings>[0],
    successMessage: string
  ) => {
    setFeedback(null);
    setSavingKey(key);
    try {
      await updateSettings(patch);
      setFeedback({ type: 'success', text: successMessage });
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Failed to save setting.' });
    } finally {
      setSavingKey(null);
    }
  };

  const handleExportChats = async () => {
    setFeedback(null);
    setExporting(true);
    try {
      await exportData('chats');
      setFeedback({ type: 'success', text: 'Conversations exported as JSON.' });
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Failed to export conversations.' });
    } finally {
      setExporting(false);
    }
  };

  const handleDeleteAllChats = async () => {
    setFeedback(null);
    setDeletingAll(true);
    try {
      const count = await deleteAllChats();
      setConfirmDeleteAll(false);
      setFeedback({
        type: 'success',
        text: count > 0 ? `Deleted ${count} saved conversation${count === 1 ? '' : 's'}.` : 'No saved conversations to delete.',
      });
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Could not delete conversations.' });
    } finally {
      setDeletingAll(false);
    }
  };

  return (
    <div className="space-y-6">
      {feedback && (
        <div
          role={feedback.type === 'error' ? 'alert' : 'status'}
          className={`p-3.5 rounded-2xl text-xs flex items-center gap-2 border ${
            feedback.type === 'error'
              ? 'bg-rose-500/10 border-rose-500/20 text-rose-600 dark:text-rose-400'
              : 'bg-emerald-500/10 border-emerald-500/20 text-emerald-700 dark:text-emerald-300'
          }`}
        >
          {feedback.type === 'error' ? (
            <AlertCircle className="w-4 h-4 flex-shrink-0" />
          ) : (
            <CheckCircle2 className="w-4 h-4 flex-shrink-0" />
          )}
          <span>{feedback.text}</span>
        </div>
      )}

      {/* Default Response Language */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-4 shadow-sm">
        <div className="flex items-start gap-3">
          <Globe className="w-5 h-5 text-sky-600 dark:text-sky-400 flex-shrink-0 mt-0.5" aria-hidden="true" />
          <div>
            <h2 className="text-base font-bold text-slate-900 dark:text-white">Default Response Language</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Persisted to your account so every new sign-in uses your preferred language.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {LANGUAGE_OPTIONS.map((opt) => {
            const active = settings.default_response_language === opt.value;
            return (
              <button
                key={opt.value}
                type="button"
                disabled={savingKey === 'lang'}
                onClick={() =>
                  void applySetting(
                    'lang',
                    { default_response_language: opt.value },
                    `Default response language set to ${opt.label}.`
                  )
                }
                className={`p-3.5 rounded-xl border text-left transition-all cursor-pointer ${
                  active
                    ? 'border-sky-500 bg-sky-500/10 ring-1 ring-sky-500/30'
                    : 'border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 hover:border-slate-300 dark:hover:border-slate-700'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-slate-900 dark:text-white">{opt.label}</span>
                  {savingKey === 'lang' && active && <Loader2 className="w-3.5 h-3.5 animate-spin text-sky-500" />}
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">{opt.hint}</p>
              </button>
            );
          })}
        </div>
      </section>

      {/* Chat History & Automatic Title Preferences */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-5 shadow-sm">
        <h2 className="text-base font-bold text-slate-900 dark:text-white">Chat Behavior Preferences</h2>

        <div className="flex items-center justify-between gap-4 py-2 border-b border-slate-100 dark:border-slate-800">
          <div className="flex items-start gap-3">
            <History className="w-5 h-5 text-sky-600 dark:text-sky-400 flex-shrink-0 mt-0.5" aria-hidden="true" />
            <div>
              <p className="text-sm font-semibold text-slate-900 dark:text-white">Save Chat History</p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Persist new conversations to your account so they restore across logins. Turning this off pauses saving new chats without deleting existing history.
              </p>
            </div>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={settings.save_chat_history}
            aria-label="Toggle save chat history"
            disabled={savingKey === 'history'}
            onClick={() =>
              void applySetting(
                'history',
                { save_chat_history: !settings.save_chat_history },
                !settings.save_chat_history
                  ? 'Chat history saving enabled.'
                  : 'Chat history saving paused for new conversations.'
              )
            }
            className={`relative inline-flex h-6 w-11 flex-shrink-0 rounded-full border-2 border-transparent transition-colors cursor-pointer ${
              settings.save_chat_history ? 'bg-sky-600' : 'bg-slate-300 dark:bg-slate-700'
            }`}
          >
            <span
              className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform ${
                settings.save_chat_history ? 'translate-x-5' : 'translate-x-0'
              }`}
            />
          </button>
        </div>

        <div className="flex items-center justify-between gap-4 py-2">
          <div className="flex items-start gap-3">
            <Sparkles className="w-5 h-5 text-sky-600 dark:text-sky-400 flex-shrink-0 mt-0.5" aria-hidden="true" />
            <div>
              <p className="text-sm font-semibold text-slate-900 dark:text-white">Automatic Chat Title Generation</p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Automatically summarize your first message into a conversation title instead of keeping &ldquo;New Chat&rdquo;.
              </p>
            </div>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={settings.auto_generate_titles}
            aria-label="Toggle automatic chat title generation"
            disabled={savingKey === 'titles'}
            onClick={() =>
              void applySetting(
                'titles',
                { auto_generate_titles: !settings.auto_generate_titles },
                !settings.auto_generate_titles
                  ? 'Automatic chat title generation enabled.'
                  : 'Automatic chat title generation disabled.'
              )
            }
            className={`relative inline-flex h-6 w-11 flex-shrink-0 rounded-full border-2 border-transparent transition-colors cursor-pointer ${
              settings.auto_generate_titles ? 'bg-sky-600' : 'bg-slate-300 dark:bg-slate-700'
            }`}
          >
            <span
              className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform ${
                settings.auto_generate_titles ? 'translate-x-5' : 'translate-x-0'
              }`}
            />
          </button>
        </div>
      </section>

      {/* Conversation Export & Deletion */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-4 shadow-sm">
        <div>
          <h2 className="text-base font-bold text-slate-900 dark:text-white">Conversation Export &amp; Cleanup</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Download a copy of your conversations or clear all saved threads from your account.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            disabled={exporting}
            onClick={handleExportChats}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold text-slate-800 dark:text-slate-200 cursor-pointer disabled:opacity-60"
          >
            {exporting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5 text-sky-500" />}
            <span>{exporting ? 'Exporting...' : 'Export All Conversations (JSON)'}</span>
          </button>

          {!confirmDeleteAll ? (
            <button
              type="button"
              onClick={() => setConfirmDeleteAll(true)}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl border border-rose-200 dark:border-rose-500/30 bg-rose-50/70 dark:bg-rose-500/10 hover:bg-rose-100 dark:hover:bg-rose-500/20 text-xs font-semibold text-rose-600 dark:text-rose-400 cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Delete All Conversations</span>
            </button>
          ) : (
            <div className="flex flex-wrap items-center gap-2 p-2.5 rounded-xl bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/30">
              <span className="text-xs font-medium text-rose-700 dark:text-rose-300">
                Delete all saved conversations permanently?
              </span>
              <button
                type="button"
                disabled={deletingAll}
                onClick={handleDeleteAllChats}
                className="px-3 py-1 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
              >
                {deletingAll ? 'Deleting...' : 'Confirm Delete'}
              </button>
              <button
                type="button"
                disabled={deletingAll}
                onClick={() => setConfirmDeleteAll(false)}
                className="px-3 py-1 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-300 cursor-pointer"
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
