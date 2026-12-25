import React from 'react';
import { Bot, CreditCard, Calculator, FileText, Landmark, Sun, Moon } from 'lucide-react';
import { ProfileDropdown } from './ProfileDropdown.js';
import type { AccountSection } from '../contexts/AccountContext.js';

export type ActiveTab = 'chat' | 'cards' | 'loans' | 'documents';

interface NavbarProps {
  activeTab: ActiveTab;
  onSelectTab: (tab: ActiveTab) => void;
  onOpenAccount?: (section: AccountSection) => void;
  theme?: 'dark' | 'light';
  onToggleTheme?: () => void;
}

export const Navbar: React.FC<NavbarProps> = ({
  activeTab,
  onSelectTab,
  onOpenAccount,
  theme = 'dark',
  onToggleTheme,
}) => {
  return (
    <header className="sticky top-0 z-40 w-full border-b border-slate-200 dark:border-slate-800 bg-white/80 dark:bg-slate-950/80 backdrop-blur-md transition-colors duration-150">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between">
        {/* Brand */}
        <button
          type="button"
          onClick={() => onSelectTab('chat')}
          aria-label="BankIQ home"
          className="flex items-center space-x-3 text-left cursor-pointer rounded-xl p-1 -ml-1"
        >
          <div className="w-10 h-10 rounded-xl bg-gradient-to-tr from-sky-600 to-indigo-600 flex items-center justify-center shadow-lg shadow-sky-500/20">
            <Landmark className="w-5 h-5 text-white" aria-hidden="true" />
          </div>
          <div>
            <div className="flex items-center space-x-2">
              <span className="text-xl font-bold tracking-tight text-slate-900 dark:text-white">Bank<span className="text-sky-500 dark:text-sky-400">IQ</span></span>
            </div>
            <p className="text-[11px] text-slate-600 dark:text-slate-400 font-medium">Indian Banking Intelligence Platform</p>
          </div>
        </button>

        {/* Navigation Tabs */}
        <nav aria-label="Primary navigation" className="hidden lg:flex items-center space-x-1 bg-slate-100 dark:bg-slate-900/90 p-1.5 rounded-xl border border-slate-200 dark:border-slate-800">
          <button
            type="button"
            onClick={() => onSelectTab('chat')}
            aria-current={activeTab === 'chat' ? 'page' : undefined}
            className={`flex items-center space-x-2 px-3.5 py-1.5 rounded-lg text-sm font-medium transition-all cursor-pointer ${
              activeTab === 'chat'
                ? 'bg-sky-600 text-white shadow-md shadow-sky-500/20'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200 hover:bg-slate-200/60 dark:hover:bg-slate-800/60'
            }`}
          >
            <span>Banking Assistant</span>
          </button>

          <button
            type="button"
            onClick={() => onSelectTab('cards')}
            aria-current={activeTab === 'cards' ? 'page' : undefined}
            className={`flex items-center space-x-2 px-3.5 py-1.5 rounded-lg text-sm font-medium transition-all cursor-pointer ${
              activeTab === 'cards'
                ? 'bg-sky-600 text-white shadow-md shadow-sky-500/20'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200 hover:bg-slate-200/60 dark:hover:bg-slate-800/60'
            }`}
          >
            <CreditCard className="w-4 h-4" aria-hidden="true" />
            <span>Card Explorer</span>
          </button>

          <button
            type="button"
            onClick={() => onSelectTab('loans')}
            aria-current={activeTab === 'loans' ? 'page' : undefined}
            className={`flex items-center space-x-2 px-3.5 py-1.5 rounded-lg text-sm font-medium transition-all cursor-pointer ${
              activeTab === 'loans'
                ? 'bg-sky-600 text-white shadow-md shadow-sky-500/20'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200 hover:bg-slate-200/60 dark:hover:bg-slate-800/60'
            }`}
          >
            <Calculator className="w-4 h-4" aria-hidden="true" />
            <span>Loan Intelligence</span>
          </button>

          <button
            type="button"
            onClick={() => onSelectTab('documents')}
            aria-current={activeTab === 'documents' ? 'page' : undefined}
            className={`flex items-center space-x-2 px-3.5 py-1.5 rounded-lg text-sm font-medium transition-all cursor-pointer ${
              activeTab === 'documents'
                ? 'bg-sky-600 text-white shadow-md shadow-sky-500/20'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200 hover:bg-slate-200/60 dark:hover:bg-slate-800/60'
            }`}
          >
            <FileText className="w-4 h-4" aria-hidden="true" />
            <span>Document Analyzer</span>
          </button>
        </nav>

        {/* Theme Toggle & User Profile */}
        <div className="flex items-center space-x-2.5">
          {onToggleTheme && (
            <button
              type="button"
              onClick={onToggleTheme}
              aria-label={theme === 'dark' ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
              aria-pressed={theme === 'dark'}
              title={theme === 'dark' ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
              className="p-1.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-900 text-slate-700 dark:text-amber-400 hover:bg-slate-200 dark:hover:bg-slate-800 transition-all cursor-pointer shadow-sm"
            >
              {theme === 'dark' ? (
                <Sun className="w-4 h-4 text-amber-400" aria-hidden="true" />
              ) : (
                <Moon className="w-4 h-4 text-sky-600" aria-hidden="true" />
              )}
            </button>
          )}
          {onOpenAccount && (
            <ProfileDropdown onSelectAccountSection={onOpenAccount} direction="down" variant="navbar" />
          )}
        </div>
      </div>

      {/* Mobile & Tablet Navigation Sub-bar */}
      <nav aria-label="Mobile navigation" className="lg:hidden border-t border-slate-200 dark:border-slate-800/80 bg-white dark:bg-slate-950 px-2 py-1.5 flex items-center justify-around text-xs transition-colors">
        <button
          type="button"
          onClick={() => onSelectTab('chat')}
          aria-current={activeTab === 'chat' ? 'page' : undefined}
          className={`flex flex-col items-center py-1 px-2 rounded-lg cursor-pointer ${
            activeTab === 'chat' ? 'text-sky-600 dark:text-sky-400 font-bold' : 'text-slate-600 dark:text-slate-400'
          }`}
        >
          <Bot className="w-4 h-4 mb-0.5" aria-hidden="true" />
          <span>Assistant</span>
        </button>

        <button
          type="button"
          onClick={() => onSelectTab('cards')}
          aria-current={activeTab === 'cards' ? 'page' : undefined}
          className={`flex flex-col items-center py-1 px-2 rounded-lg cursor-pointer ${
            activeTab === 'cards' ? 'text-sky-600 dark:text-sky-400 font-bold' : 'text-slate-600 dark:text-slate-400'
          }`}
        >
          <CreditCard className="w-4 h-4 mb-0.5" aria-hidden="true" />
          <span>Cards</span>
        </button>

        <button
          type="button"
          onClick={() => onSelectTab('loans')}
          aria-current={activeTab === 'loans' ? 'page' : undefined}
          className={`flex flex-col items-center py-1 px-2 rounded-lg cursor-pointer ${
            activeTab === 'loans' ? 'text-sky-600 dark:text-sky-400 font-bold' : 'text-slate-600 dark:text-slate-400'
          }`}
        >
          <Calculator className="w-4 h-4 mb-0.5" aria-hidden="true" />
          <span>Loans</span>
        </button>

        <button
          type="button"
          onClick={() => onSelectTab('documents')}
          aria-current={activeTab === 'documents' ? 'page' : undefined}
          className={`flex flex-col items-center py-1 px-2 rounded-lg cursor-pointer ${
            activeTab === 'documents' ? 'text-sky-600 dark:text-sky-400 font-bold' : 'text-slate-600 dark:text-slate-400'
          }`}
        >
          <FileText className="w-4 h-4 mb-0.5" aria-hidden="true" />
          <span>Docs</span>
        </button>
      </nav>
    </header>
  );
};
