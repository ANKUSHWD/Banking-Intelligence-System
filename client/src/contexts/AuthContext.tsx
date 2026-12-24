import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import type { Session, User } from '@supabase/supabase-js';
import { clearAllAuthStorage, getSupabaseClient, isGoogleOAuthEnabled, setRememberSession } from '../lib/supabase.js';

interface AuthContextValue {
  user: User | null;
  session: Session | null;
  loading: boolean;
  passwordRecoveryMode: boolean;
  googleOAuthEnabled: boolean;
  authConfigError: string | null;
  signIn: (email: string, password: string, rememberSession: boolean) => Promise<void>;
  signUp: (fullName: string, email: string, password: string) => Promise<{ needsEmailVerification: boolean }>;
  signInWithGoogle: (loginHint?: string) => Promise<string | null>;
  sendPasswordReset: (email: string) => Promise<void>;
  updatePassword: (newPassword: string) => Promise<void>;
  resendVerification: (email: string) => Promise<void>;
  signOut: () => Promise<void>;
  getAccessToken: () => Promise<string | null>;
  clearPasswordRecoveryMode: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<User | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);
  const [passwordRecoveryMode, setPasswordRecoveryMode] = useState(false);
  const [googleOAuthEnabled, setGoogleOAuthEnabled] = useState(true);
  const [authConfigError, setAuthConfigError] = useState<string | null>(null);

  useEffect(() => {
    let mounted = true;
    let subscription: { unsubscribe: () => void } | null = null;

    (async () => {
      try {
        const client = await getSupabaseClient();
        if (!mounted) return;
        setGoogleOAuthEnabled(isGoogleOAuthEnabled());

        const { data } = await client.auth.getSession();
        if (!mounted) return;
        setSession(data.session ?? null);
        setUser(data.session?.user ?? null);

        // Check URL hash/query for recovery link if getSession already processed it
        if (typeof window !== 'undefined' && window.location.hash.includes('type=recovery')) {
          setPasswordRecoveryMode(true);
        }

        const listener = client.auth.onAuthStateChange((event, nextSession) => {
          if (!mounted) return;
          setSession(nextSession ?? null);
          setUser(nextSession?.user ?? null);
          if (event === 'PASSWORD_RECOVERY') {
            setPasswordRecoveryMode(true);
          } else if (event === 'SIGNED_OUT') {
            setPasswordRecoveryMode(false);
          }
        });
        subscription = listener.data.subscription;
      } catch (err: any) {
        if (mounted) {
          setAuthConfigError(err.message || 'Failed to initialize authentication.');
        }
      } finally {
        if (mounted) setLoading(false);
      }
    })();

    return () => {
      mounted = false;
      subscription?.unsubscribe();
    };
  }, []);

  const signIn = useCallback(async (email: string, password: string, rememberSession: boolean) => {
    clearAllAuthStorage();
    setRememberSession(rememberSession);
    const client = await getSupabaseClient();
    await client.auth.signOut({ scope: 'local' }).catch(() => {});
    const { data, error } = await client.auth.signInWithPassword({
      email: email.trim(),
      password,
    });
    if (error) throw new Error(error.message);
    setSession(data.session ?? null);
    setUser(data.user ?? null);
  }, []);

  const signUp = useCallback(async (fullName: string, email: string, password: string) => {
    const client = await getSupabaseClient();
    const redirectTo = typeof window !== 'undefined' ? window.location.origin : undefined;
    const { data, error } = await client.auth.signUp({
      email: email.trim(),
      password,
      options: {
        data: { full_name: fullName.trim() },
        emailRedirectTo: redirectTo,
      },
    });
    if (error) throw new Error(error.message);
    return { needsEmailVerification: !data.session };
  }, []);

  const signInWithGoogle = useCallback(async (loginHint?: string): Promise<string | null> => {
    clearAllAuthStorage();
    setRememberSession(true);
    const client = await getSupabaseClient();
    await client.auth.signOut({ scope: 'local' }).catch(() => {});
    const redirectTo = typeof window !== 'undefined' ? window.location.origin : undefined;
    const queryParams: Record<string, string> = { prompt: 'select_account' };
    if (loginHint && loginHint.trim()) {
      queryParams.login_hint = loginHint.trim();
    }
    const { data, error } = await client.auth.signInWithOAuth({
      provider: 'google',
      options: {
        redirectTo,
        queryParams,
        skipBrowserRedirect: true,
      },
    });
    if (error) throw new Error(error.message);
    if (typeof window !== 'undefined' && data?.url) {
      window.location.assign(data.url);
    }
    return data?.url ?? null;
  }, []);

  const sendPasswordReset = useCallback(async (email: string) => {
    const client = await getSupabaseClient();
    const redirectTo = typeof window !== 'undefined' ? window.location.origin : undefined;
    const { error } = await client.auth.resetPasswordForEmail(email.trim(), { redirectTo });
    if (error) throw new Error(error.message);
  }, []);

  const updatePassword = useCallback(async (newPassword: string) => {
    const client = await getSupabaseClient();
    const { error } = await client.auth.updateUser({ password: newPassword });
    if (error) throw new Error(error.message);
    setPasswordRecoveryMode(false);
  }, []);

  const resendVerification = useCallback(async (email: string) => {
    const client = await getSupabaseClient();
    const redirectTo = typeof window !== 'undefined' ? window.location.origin : undefined;
    const { error } = await client.auth.resend({
      type: 'signup',
      email: email.trim(),
      options: { emailRedirectTo: redirectTo },
    });
    if (error) throw new Error(error.message);
  }, []);

  const signOut = useCallback(async () => {
    const client = await getSupabaseClient();
    await client.auth.signOut();
    clearAllAuthStorage();
    setSession(null);
    setUser(null);
    setPasswordRecoveryMode(false);
  }, []);

  const getAccessToken = useCallback(async (): Promise<string | null> => {
    try {
      const client = await getSupabaseClient();
      const { data } = await client.auth.getSession();
      const current = data.session;
      if (!current) return null;

      // Proactively rotate refresh/access token when within 60 seconds of expiry
      const nowSec = Math.floor(Date.now() / 1000);
      if (current.expires_at && current.expires_at - nowSec <= 60) {
        const { data: refreshed, error } = await client.auth.refreshSession();
        if (!error && refreshed.session) {
          setSession(refreshed.session);
          setUser(refreshed.session.user ?? null);
          return refreshed.session.access_token;
        }
      }
      return current.access_token ?? null;
    } catch {
      return session?.access_token ?? null;
    }
  }, [session]);

  const clearPasswordRecoveryMode = useCallback(() => {
    setPasswordRecoveryMode(false);
  }, []);

  return (
    <AuthContext.Provider
      value={{
        user,
        session,
        loading,
        passwordRecoveryMode,
        googleOAuthEnabled,
        authConfigError,
        signIn,
        signUp,
        signInWithGoogle,
        sendPasswordReset,
        updatePassword,
        resendVerification,
        signOut,
        getAccessToken,
        clearPasswordRecoveryMode,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider.');
  }
  return ctx;
}
