import React, { useEffect, useRef, useState } from 'react';
import { ChevronDown, Database, LogOut, Settings, Shield, User } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext.js';
import { AccountSection, useAccount } from '../contexts/AccountContext.js';
import { safeHttpUrl } from '../lib/url.js';
import { useTranslation } from '../lib/i18n.js';

export const UserAvatar: React.FC<{
  avatarUrl?: string | null;
  fullName?: string | null;
  email?: string | null;
  sizeClass?: string;
  textClass?: string;
}> = ({ avatarUrl, fullName, email, sizeClass = 'w-8 h-8', textClass = 'text-xs' }) => {
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
  }, [avatarUrl]);

  const safeSrc = avatarUrl ? safeHttpUrl(avatarUrl) : '';
  const initial = (fullName || email || 'U').trim().slice(0, 1).toUpperCase();

  if (safeSrc && !imgFailed) {
    return (
      <img
        src={safeSrc}
        alt={fullName ? `${fullName} profile picture` : 'User profile picture'}
        loading="lazy"
        decoding="async"
        onError={() => setImgFailed(true)}
        className={`${sizeClass} rounded-full object-cover border border-slate-200 dark:border-slate-700 flex-shrink-0 bg-slate-100 dark:bg-slate-800`}
      />
    );
  }

  return (
    <div
      aria-hidden="true"
      className={`${sizeClass} rounded-full bg-sky-500/15 border border-sky-500/30 text-sky-600 dark:text-sky-400 flex items-center justify-center ${textClass} font-semibold flex-shrink-0`}
    >
      {initial}
    </div>
  );
};

interface ProfileDropdownProps {
  onSelectAccountSection: (section: AccountSection) => void;
  direction?: 'down' | 'up';
  variant?: 'navbar' | 'sidebar';
}

export const ProfileDropdown: React.FC<ProfileDropdownProps> = ({
  onSelectAccountSection,
  direction = 'down',
  variant = 'navbar',
}) => {
  const { user, signOut } = useAuth();
  const { profile, authMeta } = useAccount();
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onMouseDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onMouseDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onMouseDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  if (!user) return null;

  const displayName =
    profile?.full_name?.trim() ||
    (typeof user.user_metadata?.full_name === 'string' ? user.user_metadata.full_name.trim() : '') ||
    (typeof user.user_metadata?.name === 'string' ? user.user_metadata.name.trim() : '') ||
    'BankIQ Member';
  const displayEmail = authMeta?.email || user.email || '';
  const avatarUrl =
    profile?.avatar_url ||
    (typeof user.user_metadata?.avatar_url === 'string' ? user.user_metadata.avatar_url : null);

  const navigate = (section: AccountSection) => {
    setOpen(false);
    onSelectAccountSection(section);
  };

  const handleLogout = async () => {
    setOpen(false);
    await signOut();
  };

  const menuPositionClass =
    direction === 'up'
      ? 'bottom-full left-0 mb-2 w-64 origin-bottom-left'
      : 'top-full right-0 mt-2 w-64 origin-top-right';

  return (
    <div ref={containerRef} className="relative">
      {variant === 'sidebar' ? (
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-haspopup="menu"
          aria-expanded={open}
          aria-label="Open user account menu"
          className="w-full flex items-center justify-between gap-2 p-2 rounded-xl hover:bg-slate-200/70 dark:hover:bg-slate-800/80 transition-colors cursor-pointer text-left"
        >
          <div className="flex items-center space-x-2.5 min-w-0">
            <UserAvatar avatarUrl={avatarUrl} fullName={displayName} email={displayEmail} sizeClass="w-8 h-8" />
            <div className="min-w-0">
              <p className="text-xs font-semibold text-slate-800 dark:text-slate-100 truncate">
                {displayName}
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate" title={displayEmail}>
                {displayEmail}
              </p>
            </div>
          </div>
          <ChevronDown
            className={`w-4 h-4 text-slate-400 flex-shrink-0 transition-transform ${
              open ? 'rotate-180' : ''
            }`}
            aria-hidden="true"
          />
        </button>
      ) : (
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-haspopup="menu"
          aria-expanded={open}
          aria-label="Open user profile menu"
          className="flex items-center gap-2 pl-1.5 pr-2.5 py-1 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-100/90 dark:bg-slate-900 hover:bg-slate-200/80 dark:hover:bg-slate-800 transition-colors cursor-pointer"
        >
          <UserAvatar avatarUrl={avatarUrl} fullName={displayName} email={displayEmail} sizeClass="w-7 h-7" />
          <span className="hidden sm:inline text-xs font-semibold text-slate-800 dark:text-slate-200 max-w-[120px] truncate">
            {displayName}
          </span>
          <ChevronDown
            className={`w-3.5 h-3.5 text-slate-500 dark:text-slate-400 transition-transform ${
              open ? 'rotate-180' : ''
            }`}
            aria-hidden="true"
          />
        </button>
      )}

      {open && (
        <div
          role="menu"
          aria-label="User account menu"
          className={`absolute ${menuPositionClass} z-50 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl shadow-slate-900/15 dark:shadow-black/60 py-1.5 animate-page-enter`}
        >
          {/* User Identity Header */}
          <div className="px-3.5 py-2.5 border-b border-slate-100 dark:border-slate-800 flex items-center gap-2.5">
            <UserAvatar
              avatarUrl={avatarUrl}
              fullName={displayName}
              email={displayEmail}
              sizeClass="w-9 h-9"
              textClass="text-sm"
            />
            <div className="min-w-0 flex-1">
              <p className="text-xs font-bold text-slate-900 dark:text-white truncate">{displayName}</p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate" title={displayEmail}>
                {displayEmail}
              </p>
            </div>
          </div>

          {/* Account Navigation Items */}
          <div className="py-1 px-1.5 space-y-0.5">
            <button
              type="button"
              role="menuitem"
              onClick={() => navigate('profile')}
              className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer text-left"
            >
              <User className="w-4 h-4 text-sky-600 dark:text-sky-400" aria-hidden="true" />
              <span>{t.profileMenu.myProfile}</span>
            </button>

            <button
              type="button"
              role="menuitem"
              onClick={() => navigate('settings')}
              className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer text-left"
            >
              <Settings className="w-4 h-4 text-sky-600 dark:text-sky-400" aria-hidden="true" />
              <span>{t.profileMenu.settings}</span>
            </button>

            <button
              type="button"
              role="menuitem"
              onClick={() => navigate('security')}
              className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer text-left"
            >
              <Shield className="w-4 h-4 text-sky-600 dark:text-sky-400" aria-hidden="true" />
              <span>{t.profileMenu.security}</span>
            </button>

            <button
              type="button"
              role="menuitem"
              onClick={() => navigate('privacy')}
              className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer text-left"
            >
              <Database className="w-4 h-4 text-sky-600 dark:text-sky-400" aria-hidden="true" />
              <span>{t.profileMenu.dataPrivacy}</span>
            </button>
          </div>

          <div className="my-1 border-t border-slate-100 dark:border-slate-800" />

          <div className="px-1.5 pb-0.5">
            <button
              type="button"
              role="menuitem"
              onClick={() => void handleLogout()}
              className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-xs font-semibold text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-500/10 transition-colors cursor-pointer text-left"
            >
              <LogOut className="w-4 h-4" aria-hidden="true" />
              <span>{t.profileMenu.logout}</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
