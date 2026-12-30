import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { useAuth } from './AuthContext.js';
import { useAppearance } from './AppearanceContext.js';
import type { AccentPreset, ColorModePreference, HighContrastPreference } from '../lib/appearance.js';
import { clearAllAuthStorage, getSupabaseClient } from '../lib/supabase.js';
import { formatApiError, isNetworkError, safeReadJson } from '../lib/http.js';

export type ResponseLanguagePreference = 'auto' | 'English' | 'Hindi' | 'Hinglish';
export type AccountSection = 'profile' | 'settings' | 'security' | 'privacy';

export interface UserProfile {
  id: string;
  full_name: string | null;
  avatar_url: string | null;
  phone_number: string | null;
  created_at: string;
  updated_at: string;
}

export interface UserSettings {
  user_id: string;
  default_response_language: ResponseLanguagePreference;
  save_chat_history: boolean;
  auto_generate_titles: boolean;
  color_mode: ColorModePreference;
  high_contrast_mode: HighContrastPreference;
  accent_preset: AccentPreset;
  custom_accent_hex: string;
  created_at?: string;
  updated_at?: string;
}

export interface AuthMetaSummary {
  id: string;
  email: string | null;
  pendingEmail: string | null;
  emailVerified: boolean;
  emailVerifiedAt: string | null;
  createdAt: string;
  lastSignInAt: string | null;
  providers: string[];
  hasPasswordIdentity: boolean;
}

export interface ReauthInput {
  currentPassword?: string;
  confirmationEmail?: string;
}

interface AccountContextValue {
  profile: UserProfile | null;
  settings: UserSettings;
  authMeta: AuthMetaSummary | null;
  loadingAccount: boolean;
  accountError: string | null;
  chatRefreshNonce: number;
  refreshAccount: () => Promise<void>;
  notifyChatsChanged: () => void;
  updateProfile: (input: { full_name: string; phone_number: string | null }) => Promise<UserProfile>;
  uploadAvatar: (file: File) => Promise<UserProfile>;
  removeAvatar: () => Promise<UserProfile>;
  updateSettings: (
    input: Partial<
      Pick<
        UserSettings,
        | 'default_response_language'
        | 'save_chat_history'
        | 'auto_generate_titles'
        | 'color_mode'
        | 'high_contrast_mode'
        | 'accent_preset'
        | 'custom_accent_hex'
      >
    >
  ) => Promise<UserSettings>;
  reauthenticate: (reauth: ReauthInput) => Promise<void>;
  requestEmailChange: (newEmail: string, reauth: ReauthInput) => Promise<void>;
  changePassword: (newPassword: string, reauth: ReauthInput) => Promise<void>;
  signOutAllSessions: () => Promise<void>;
  exportData: (scope: 'all' | 'account' | 'chats') => Promise<void>;
  deleteChatById: (chatId: string) => Promise<void>;
  deleteAllChats: () => Promise<number>;
  deleteAccount: (params: { confirmation: string } & ReauthInput) => Promise<void>;
}

function readStoredLanguagePref(): ResponseLanguagePreference {
  try {
    const val = localStorage.getItem('bankiq-ui-language');
    if (val === 'auto' || val === 'English' || val === 'Hindi' || val === 'Hinglish') {
      return val;
    }
  } catch {
    // ignore storage errors
  }
  return 'auto';
}

function syncUiLanguageDom(pref: ResponseLanguagePreference): void {
  try {
    localStorage.setItem('bankiq-ui-language', pref);
    if (typeof document !== 'undefined') {
      document.documentElement.lang = pref === 'Hindi' ? 'hi' : 'en';
    }
  } catch {
    // ignore storage errors
  }
}

const DEFAULT_SETTINGS: UserSettings = {
  user_id: '',
  default_response_language: readStoredLanguagePref(),
  save_chat_history: true,
  auto_generate_titles: true,
  color_mode: 'dark',
  high_contrast_mode: 'off',
  accent_preset: 'default',
  custom_accent_hex: '#e11d48',
};

const AccountContext = createContext<AccountContextValue | null>(null);

function downloadJsonFile(filename: string, data: unknown): void {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const AccountProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user, getAccessToken, signOut, refreshUser } = useAuth();
  const { hydrateAppearance } = useAppearance();
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [settings, setSettings] = useState<UserSettings>(DEFAULT_SETTINGS);
  const [authMeta, setAuthMeta] = useState<AuthMetaSummary | null>(null);
  const [loadingAccount, setLoadingAccount] = useState<boolean>(false);
  const [accountError, setAccountError] = useState<string | null>(null);
  const [chatRefreshNonce, setChatRefreshNonce] = useState<number>(0);

  const notifyChatsChanged = useCallback(() => {
    setChatRefreshNonce((n) => n + 1);
  }, []);

  const refreshAccount = useCallback(async () => {
    if (!user?.id) {
      setProfile(null);
      setSettings({
        ...DEFAULT_SETTINGS,
        default_response_language: readStoredLanguagePref(),
      });
      setAuthMeta(null);
      setAccountError(null);
      return;
    }

    setLoadingAccount(true);
    setAccountError(null);
    try {
      const token = await getAccessToken();
      if (!token) return;

      const res = await fetch('/api/account', {
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await safeReadJson(res);
      if (!res.ok) {
        throw new Error(formatApiError(res, data, 'Failed to load account profile.'));
      }
      setProfile(data?.profile ?? null);
      const nextSettings: UserSettings = {
        ...DEFAULT_SETTINGS,
        user_id: user.id,
        ...(data?.settings || {}),
      };
      setSettings(nextSettings);
      syncUiLanguageDom(nextSettings.default_response_language);
      hydrateAppearance({
        colorMode: nextSettings.color_mode,
        highContrast: nextSettings.high_contrast_mode,
        accentPreset: nextSettings.accent_preset,
        customAccentHex: nextSettings.custom_accent_hex,
      });
      setAuthMeta(data?.authMeta ?? null);
    } catch (err: any) {
      setAccountError(
        isNetworkError(err)
          ? 'Offline: could not refresh profile details.'
          : err?.message || 'Failed to load account details.'
      );
    } finally {
      setLoadingAccount(false);
    }
  }, [user?.id, getAccessToken, hydrateAppearance]);

  useEffect(() => {
    void refreshAccount();
  }, [refreshAccount]);

  useEffect(() => {
    syncUiLanguageDom(settings.default_response_language);
  }, [settings.default_response_language]);

  const authFetchJson = useCallback(
    async (url: string, init: RequestInit, fallbackError: string) => {
      const token = await getAccessToken();
      if (!token) {
        throw new Error('Authentication required. Please sign in again.');
      }
      const headers = new Headers(init.headers);
      headers.set('Authorization', `Bearer ${token}`);
      if (init.body && !(init.body instanceof FormData) && !headers.has('Content-Type')) {
        headers.set('Content-Type', 'application/json');
      }
      const res = await fetch(url, { ...init, headers });
      const data = await safeReadJson(res);
      if (!res.ok) {
        throw new Error(formatApiError(res, data, fallbackError));
      }
      return data;
    },
    [getAccessToken]
  );

  const updateProfile = useCallback(
    async (input: { full_name: string; phone_number: string | null }): Promise<UserProfile> => {
      const data = await authFetchJson(
        '/api/account/profile',
        {
          method: 'PATCH',
          body: JSON.stringify(input),
        },
        'Failed to update profile.'
      );
      setProfile(data.profile);
      await refreshUser();
      return data.profile;
    },
    [authFetchJson, refreshUser]
  );

  const uploadAvatar = useCallback(
    async (file: File): Promise<UserProfile> => {
      const formData = new FormData();
      formData.append('avatar', file);
      const data = await authFetchJson(
        '/api/account/avatar',
        {
          method: 'POST',
          body: formData,
        },
        'Failed to upload profile picture.'
      );
      setProfile(data.profile);
      return data.profile;
    },
    [authFetchJson]
  );

  const removeAvatar = useCallback(async (): Promise<UserProfile> => {
    const data = await authFetchJson(
      '/api/account/avatar',
      { method: 'DELETE' },
      'Failed to remove profile picture.'
    );
    setProfile(data.profile);
    return data.profile;
  }, [authFetchJson]);

  const updateSettings = useCallback(
    async (
      input: Partial<
        Pick<
          UserSettings,
          | 'default_response_language'
          | 'save_chat_history'
          | 'auto_generate_titles'
          | 'color_mode'
          | 'high_contrast_mode'
          | 'accent_preset'
          | 'custom_accent_hex'
        >
      >
    ): Promise<UserSettings> => {
      const data = await authFetchJson(
        '/api/account/settings',
        {
          method: 'PATCH',
          body: JSON.stringify(input),
        },
        'Failed to save settings.'
      );
      setSettings(data.settings);
      if (data?.settings) {
        syncUiLanguageDom(data.settings.default_response_language);
        hydrateAppearance({
          colorMode: data.settings.color_mode,
          highContrast: data.settings.high_contrast_mode,
          accentPreset: data.settings.accent_preset,
          customAccentHex: data.settings.custom_accent_hex,
        });
      }
      return data.settings;
    },
    [authFetchJson, hydrateAppearance]
  );

  const reauthenticate = useCallback(
    async (reauth: ReauthInput): Promise<void> => {
      await authFetchJson(
        '/api/account/reauthenticate',
        {
          method: 'POST',
          body: JSON.stringify(reauth),
        },
        'Identity verification failed.'
      );
    },
    [authFetchJson]
  );

  const requestEmailChange = useCallback(
    async (newEmail: string, reauth: ReauthInput): Promise<void> => {
      const trimmed = newEmail.trim();
      if (!trimmed) {
        throw new Error('Please enter a valid new email address.');
      }
      await reauthenticate(reauth);

      const client = await getSupabaseClient();
      const emailRedirectTo = typeof window !== 'undefined' ? window.location.origin : undefined;
      const { error } = await client.auth.updateUser(
        { email: trimmed },
        emailRedirectTo ? { emailRedirectTo } : undefined
      );
      if (error) {
        throw new Error(error.message);
      }
      await refreshUser();
      await refreshAccount();
    },
    [reauthenticate, refreshUser, refreshAccount]
  );

  const changePassword = useCallback(
    async (newPassword: string, reauth: ReauthInput): Promise<void> => {
      if (authMeta?.hasPasswordIdentity) {
        await reauthenticate(reauth);
      }

      const client = await getSupabaseClient();
      const { error } = await client.auth.updateUser({ password: newPassword });
      if (error) {
        throw new Error(error.message);
      }
      await refreshUser();
      await refreshAccount();
    },
    [authMeta?.hasPasswordIdentity, reauthenticate, refreshUser, refreshAccount]
  );

  const signOutAllSessions = useCallback(async () => {
    await signOut({ global: true });
  }, [signOut]);

  const exportData = useCallback(
    async (scope: 'all' | 'account' | 'chats'): Promise<void> => {
      const data = await authFetchJson(
        `/api/account/export?scope=${encodeURIComponent(scope)}`,
        { method: 'GET' },
        'Failed to export data.'
      );
      const dateStr = new Date().toISOString().slice(0, 10);
      downloadJsonFile(`bankiq-${scope}-${dateStr}.json`, data);
    },
    [authFetchJson]
  );

  const deleteChatById = useCallback(
    async (chatId: string): Promise<void> => {
      await authFetchJson(
        `/api/chats/${encodeURIComponent(chatId)}`,
        { method: 'DELETE' },
        'Failed to delete conversation.'
      );
      notifyChatsChanged();
    },
    [authFetchJson, notifyChatsChanged]
  );

  const deleteAllChats = useCallback(async (): Promise<number> => {
    const data = await authFetchJson('/api/chats', { method: 'DELETE' }, 'Failed to delete conversations.');
    notifyChatsChanged();
    return Number(data?.deletedChats || 0);
  }, [authFetchJson, notifyChatsChanged]);

  const deleteAccount = useCallback(
    async (params: { confirmation: string } & ReauthInput): Promise<void> => {
      await authFetchJson(
        '/api/account',
        {
          method: 'DELETE',
          body: JSON.stringify(params),
        },
        'Failed to delete account.'
      );
      clearAllAuthStorage();
      await signOut({ localOnly: true }).catch(() => {});
    },
    [authFetchJson, signOut]
  );

  return (
    <AccountContext.Provider
      value={{
        profile,
        settings,
        authMeta,
        loadingAccount,
        accountError,
        chatRefreshNonce,
        refreshAccount,
        notifyChatsChanged,
        updateProfile,
        uploadAvatar,
        removeAvatar,
        updateSettings,
        reauthenticate,
        requestEmailChange,
        changePassword,
        signOutAllSessions,
        exportData,
        deleteChatById,
        deleteAllChats,
        deleteAccount,
      }}
    >
      {children}
    </AccountContext.Provider>
  );
};

export function useAccount(): AccountContextValue {
  const ctx = useContext(AccountContext);
  if (!ctx) {
    throw new Error('useAccount must be used inside AccountProvider.');
  }
  return ctx;
}
