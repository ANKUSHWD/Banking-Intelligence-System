import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import type { Session, User } from '@supabase/supabase-js';
import { clearAllAuthStorage, getSupabaseClient, isGithubOAuthEnabled, isGoogleOAuthEnabled, setRememberSession } from '../lib/supabase.js';
import { SESSION_EXPIRED_EVENT } from '../lib/http.js';
import { sanitizeRedirectPath } from '../lib/url.js';

const AUTH_REDIRECT_STORAGE_KEY = 'bankiq-auth-redirect';

function persistAuthRedirect(path?: string): string {
  const safePath = sanitizeRedirectPath(path, '/chat');
  try {
    sessionStorage.setItem(AUTH_REDIRECT_STORAGE_KEY, safePath);
  } catch {
    // ignore storage errors
  }
  return safePath;
}

function consumeAuthRedirect(): string | null {
  try {
    const raw = sessionStorage.getItem(AUTH_REDIRECT_STORAGE_KEY);
    if (!raw) return null;
    sessionStorage.removeItem(AUTH_REDIRECT_STORAGE_KEY);
    return sanitizeRedirectPath(raw, '/chat');
  } catch {
    return null;
  }
}

function clearAuthRedirect(): void {
  try {
    sessionStorage.removeItem(AUTH_REDIRECT_STORAGE_KEY);
  } catch {
    // ignore storage errors
  }
}

interface AuthContextValue {
  user: User | null;
  session: Session | null;
  loading: boolean;
  passwordRecoveryMode: boolean;
  googleOAuthEnabled: boolean;
  githubOAuthEnabled: boolean;
  authConfigError: string | null;
  signIn: (email: string, password: string, rememberSession: boolean) => Promise<void>;
  signUp: (fullName: string, email: string, password: string, redirectPath?: string) => Promise<{ needsEmailVerification: boolean }>;
  signInWithGoogle: (loginHint?: string, redirectPath?: string) => Promise<string | null>;
  signInWithGithub: (redirectPath?: string) => Promise<string | null>;
  sendPasswordReset: (email: string) => Promise<void>;
  updatePassword: (newPassword: string) => Promise<void>;
  resendVerification: (email: string, redirectPath?: string) => Promise<void>;
  signOut: (options?: { localOnly?: boolean; global?: boolean }) => Promise<void>;
  refreshUser: () => Promise<User | null>;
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
  const [githubOAuthEnabled, setGithubOAuthEnabled] = useState(false);
  const [authConfigError, setAuthConfigError] = useState<string | null>(null);
  const sessionRef = useRef<Session | null>(null);
  const suppressExpiryErrorRef = useRef(false);
  sessionRef.current = session;

  useEffect(() => {
    let mounted = true;
    let subscription: { unsubscribe: () => void } | null = null;

    (async () => {
      try {
        const searchParams =
          typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null;
        const hashParams =
          typeof window !== 'undefined' && window.location.hash.startsWith('#')
            ? new URLSearchParams(window.location.hash.slice(1))
            : null;
        const urlType = searchParams?.get('type') || hashParams?.get('type');
        const urlError =
          searchParams?.get('error_description') ||
          hashParams?.get('error_description') ||
          searchParams?.get('error') ||
          hashParams?.get('error');

        const client = await getSupabaseClient();
        if (!mounted) return;
        setGoogleOAuthEnabled(isGoogleOAuthEnabled());
        setGithubOAuthEnabled(isGithubOAuthEnabled());

        // Register listener BEFORE getSession() so PKCE PASSWORD_RECOVERY events are never missed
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

        const { data } = await client.auth.getSession();
        if (!mounted) return;
        setSession(data.session ?? null);
        setUser(data.session?.user ?? null);

        if (urlType === 'recovery') {
          setPasswordRecoveryMode(true);
        }
        if (urlError) {
          setAuthConfigError(urlError.replace(/\+/g, ' '));
        }

        // Scrub OAuth/recovery params (?code=, #access_token=, ?error=) while preserving app path & query params
        if (typeof window !== 'undefined') {
          const hasAuthQuery =
            searchParams?.has('code') ||
            searchParams?.has('error') ||
            searchParams?.has('error_description') ||
            searchParams?.has('type') ||
            searchParams?.has('state');
          const hasAuthHash =
            window.location.hash.includes('access_token=') ||
            window.location.hash.includes('error=');

          let targetUrl = `${window.location.pathname || '/'}`;
          if (searchParams) {
            const cleaned = new URLSearchParams(searchParams);
            ['code', 'error', 'error_description', 'type', 'state'].forEach((k) => cleaned.delete(k));
            const qs = cleaned.toString();
            if (qs) targetUrl += `?${qs}`;
          }

          if (data.session && urlType !== 'recovery') {
            const storedRedirect = consumeAuthRedirect();
            const currentNorm = (window.location.pathname || '/').replace(/\/+$/, '') || '/';
            if (storedRedirect && (currentNorm === '/' || currentNorm === '/login' || currentNorm === '/signup')) {
              targetUrl = storedRedirect;
            }
          }

          if (hasAuthQuery || hasAuthHash || targetUrl !== `${window.location.pathname}${window.location.search}`) {
            window.history.replaceState({}, document.title, targetUrl);
            window.dispatchEvent(new PopStateEvent('popstate'));
          }
        }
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

  // Re-validate session expiration when tab regains focus
  useEffect(() => {
    if (!session) return;
    const verifyExpiry = async () => {
      const nowSec = Math.floor(Date.now() / 1000);
      if (session.expires_at && session.expires_at - nowSec <= 60) {
        try {
          const client = await getSupabaseClient();
          const { data, error } = await client.auth.refreshSession();
          if (error || !data.session) {
            await client.auth.signOut({ scope: 'local' }).catch(() => {});
            clearAllAuthStorage();
            setSession(null);
            setUser(null);
          } else {
            setSession(data.session);
            setUser(data.session.user ?? null);
          }
        } catch {
          // ignore transient network check failures
        }
      }
    };
    const onVisibility = () => {
      if (document.visibilityState === 'visible') void verifyExpiry();
    };
    window.addEventListener('focus', verifyExpiry);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('focus', verifyExpiry);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [session]);

  // Sign out cleanly when an API call reports an expired/rejected 401 session
  useEffect(() => {
    const handleSessionExpired = async () => {
      // Only show expiration notice if an active session existed and user wasn't intentionally signing out / deleting account
      const hadActiveSession = Boolean(sessionRef.current) && !suppressExpiryErrorRef.current;
      try {
        const client = await getSupabaseClient();
        if (sessionRef.current && !suppressExpiryErrorRef.current) {
          const { data, error } = await client.auth.refreshSession();
          if (!error && data.session) {
            setSession(data.session);
            setUser(data.session.user ?? null);
            return;
          }
        }
        await client.auth.signOut({ scope: 'local' }).catch(() => {});
      } catch {
        // Fallback to local cleanup below
      }
      clearAllAuthStorage();
      setSession(null);
      setUser(null);
      setPasswordRecoveryMode(false);
      if (hadActiveSession) {
        setAuthConfigError('Your session has expired. Please sign in again.');
      }
    };

    window.addEventListener(SESSION_EXPIRED_EVENT, handleSessionExpired);
    return () => window.removeEventListener(SESSION_EXPIRED_EVENT, handleSessionExpired);
  }, []);

  const signIn = useCallback(async (email: string, password: string, rememberSession: boolean) => {
    suppressExpiryErrorRef.current = true;
    setAuthConfigError(null);
    clearAllAuthStorage();
    setRememberSession(rememberSession);
    const client = await getSupabaseClient();
    await client.auth.signOut({ scope: 'local' }).catch(() => {});
    const { data, error } = await client.auth.signInWithPassword({
      email: email.trim(),
      password,
    });
    suppressExpiryErrorRef.current = false;
    if (error) throw new Error(error.message);
    setSession(data.session ?? null);
    setUser(data.user ?? null);
  }, []);

  const signUp = useCallback(async (fullName: string, email: string, password: string, redirectPath?: string) => {
    const client = await getSupabaseClient();
    const safeTarget = sanitizeRedirectPath(redirectPath, '/chat');
    const redirectTo = typeof window !== 'undefined' ? `${window.location.origin}${safeTarget}` : undefined;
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

  const signInWithGoogle = useCallback(async (loginHint?: string, redirectPath?: string): Promise<string | null> => {
    clearAllAuthStorage();
    setRememberSession(true);
    const safeTarget = persistAuthRedirect(redirectPath);
    const client = await getSupabaseClient();
    await client.auth.signOut({ scope: 'local' }).catch(() => {});
    const redirectTo = typeof window !== 'undefined' ? `${window.location.origin}${safeTarget}` : undefined;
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

  const signInWithGithub = useCallback(async (redirectPath?: string): Promise<string | null> => {
    clearAllAuthStorage();
    setRememberSession(true);
    const safeTarget = persistAuthRedirect(redirectPath);
    const client = await getSupabaseClient();
    await client.auth.signOut({ scope: 'local' }).catch(() => {});
    const redirectTo = typeof window !== 'undefined' ? `${window.location.origin}${safeTarget}` : undefined;
    const { data, error } = await client.auth.signInWithOAuth({
      provider: 'github',
      options: {
        redirectTo,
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
    const rawOrigin = typeof window !== 'undefined' ? window.location.origin : undefined;
    const isLocal =
      typeof window !== 'undefined' &&
      (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1');
    const candidateRedirect =
      rawOrigin && rawOrigin.startsWith('http://') && !isLocal
        ? rawOrigin.replace(/^http:/i, 'https:')
        : rawOrigin;

    const gateRes = await fetch('/api/auth/password-reset/request', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: email.trim(), redirectTo: candidateRedirect }),
    });
    const gateData = await gateRes.json().catch(() => null);
    if (!gateRes.ok) {
      throw new Error(gateData?.error || 'Could not send password reset email.');
    }

    const client = await getSupabaseClient();
    const { error } = await client.auth.resetPasswordForEmail(email.trim(), {
      redirectTo: gateData?.redirectTo || candidateRedirect,
    });
    if (error) throw new Error(error.message);
  }, []);

  const updatePassword = useCallback(async (newPassword: string) => {
    const client = await getSupabaseClient();
    const { data } = await client.auth.getSession();
    const accessToken = data.session?.access_token;
    if (!accessToken) {
      throw new Error('Password recovery session is missing or expired. Please request a new reset link.');
    }

    const res = await fetch('/api/auth/password-reset/confirm', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify({ newPassword }),
    });
    const payload = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error(payload?.error || 'Could not update password.');
    }

    await client.auth.signOut({ scope: 'local' }).catch(() => {});
    clearAllAuthStorage();
    setSession(null);
    setUser(null);
    setPasswordRecoveryMode(false);
  }, []);

  const resendVerification = useCallback(async (email: string, redirectPath?: string) => {
    const client = await getSupabaseClient();
    const safeTarget = sanitizeRedirectPath(redirectPath, '/chat');
    const redirectTo = typeof window !== 'undefined' ? `${window.location.origin}${safeTarget}` : undefined;
    const { error } = await client.auth.resend({
      type: 'signup',
      email: email.trim(),
      options: { emailRedirectTo: redirectTo },
    });
    if (error) throw new Error(error.message);
  }, []);

  const signOut = useCallback(async (options?: { localOnly?: boolean; global?: boolean }) => {
    suppressExpiryErrorRef.current = true;
    setAuthConfigError(null);
    sessionRef.current = null;
    clearAuthRedirect();
    try {
      const client = await getSupabaseClient();
      const scope = options?.global ? 'global' : options?.localOnly ? 'local' : undefined;
      await client.auth.signOut(scope ? { scope } : undefined);
    } finally {
      clearAllAuthStorage();
      setSession(null);
      setUser(null);
      setPasswordRecoveryMode(false);
      setTimeout(() => {
        suppressExpiryErrorRef.current = false;
      }, 500);
    }
  }, []);

  const refreshUser = useCallback(async (): Promise<User | null> => {
    try {
      const client = await getSupabaseClient();
      const { data, error } = await client.auth.getUser();
      if (!error && data?.user) {
        setUser(data.user);
        return data.user;
      }
      return null;
    } catch {
      return null;
    }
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
      return sessionRef.current?.access_token ?? null;
    }
  }, []);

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
        githubOAuthEnabled,
        authConfigError,
        signIn,
        signUp,
        signInWithGoogle,
        signInWithGithub,
        sendPasswordReset,
        updatePassword,
        resendVerification,
        signOut,
        refreshUser,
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
