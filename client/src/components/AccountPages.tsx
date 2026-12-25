import React from 'react';
import { ArrowLeft, Database, Loader2, Settings, Shield, User } from 'lucide-react';
import { AccountSection, useAccount } from '../contexts/AccountContext.js';
import { MyProfileSection } from './account/MyProfileSection.js';
import { SettingsSection } from './account/SettingsSection.js';
import { SecuritySection } from './account/SecuritySection.js';
import { DataPrivacySection } from './account/DataPrivacySection.js';

interface AccountPagesProps {
  section: AccountSection;
  onSelectSection: (section: AccountSection) => void;
  onBack: () => void;
}

const SECTION_META: Array<{
  id: AccountSection;
  label: string;
  title: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'profile', label: 'My Profile', title: 'My Profile', icon: User },
  { id: 'settings', label: 'Settings', title: 'Account Settings', icon: Settings },
  { id: 'security', label: 'Security', title: 'Security & Sessions', icon: Shield },
  { id: 'privacy', label: 'Data & Privacy', title: 'Data & Privacy', icon: Database },
];

export const AccountPages: React.FC<AccountPagesProps> = ({
  section,
  onSelectSection,
  onBack,
}) => {
  const { loadingAccount, accountError } = useAccount();
  const activeMeta = SECTION_META.find((s) => s.id === section) || SECTION_META[0];

  return (
    <div className="max-w-4xl mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" aria-hidden="true" />
          Back to BankIQ
        </button>

        <nav aria-label="Account sections" className="flex flex-wrap gap-1 rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-1">
          {SECTION_META.map((item) => {
            const Icon = item.icon;
            const active = item.id === section;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectSection(item.id)}
                aria-current={active ? 'page' : undefined}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                  active
                    ? 'bg-sky-600 text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <Icon className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>
      </div>

      <header className="flex items-center justify-between gap-3">
        <h1 className="text-2xl font-bold text-slate-900 dark:text-white">{activeMeta.title}</h1>
        {loadingAccount && (
          <span className="inline-flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
            <Loader2 className="w-3.5 h-3.5 animate-spin text-sky-500" />
            <span>Syncing...</span>
          </span>
        )}
      </header>

      {accountError && (
        <div
          role="alert"
          className="p-3.5 rounded-2xl bg-rose-500/10 border border-rose-500/20 text-rose-600 dark:text-rose-400 text-xs"
        >
          {accountError}
        </div>
      )}

      {section === 'profile' && <MyProfileSection />}
      {section === 'settings' && <SettingsSection />}
      {section === 'security' && <SecuritySection />}
      {section === 'privacy' && <DataPrivacySection />}
    </div>
  );
};
