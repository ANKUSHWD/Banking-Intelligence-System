import { createClient, SupabaseClient } from '@supabase/supabase-js';

const REMEMBER_SESSION_KEY = 'bankiq-remember-session';

export function getRememberSession(): boolean {
  try {
    const val = localStorage.getItem(REMEMBER_SESSION_KEY);
    return val === 'true';
  } catch {
    return false;
  }
}

export function clearAllAuthStorage(): void {
  try {
    for (const store of [localStorage, sessionStorage]) {
      for (let i = store.length - 1; i >= 0; i--) {
        const key = store.key(i);
        if (key && key.startsWith('sb-') && (key.endsWith('-auth-token') || key.endsWith('-code-verifier'))) {
          store.removeItem(key);
        }
      }
    }
    localStorage.removeItem('bankiq-chat-sessions');
    localStorage.removeItem(REMEMBER_SESSION_KEY);
  } catch {
    // ignore storage errors
  }
}

export function setRememberSession(remember: boolean): void {
  try {
    localStorage.setItem(REMEMBER_SESSION_KEY, remember ? 'true' : 'false');
    if (!remember) {
      // Clear any persisted Supabase auth tokens from localStorage when switching to session-only mode
      for (let i = localStorage.length - 1; i >= 0; i--) {
        const key = localStorage.key(i);
        if (key && key.startsWith('sb-') && key.endsWith('-auth-token')) {
          const val = localStorage.getItem(key);
          if (val) sessionStorage.setItem(key, val);
          localStorage.removeItem(key);
        }
      }
    }
  } catch {
    // ignore storage errors
  }
}

const adaptiveStorage = {
  getItem: (key: string): string | null => {
    try {
      if (getRememberSession()) {
        return localStorage.getItem(key) ?? sessionStorage.getItem(key);
      }
      return sessionStorage.getItem(key) ?? localStorage.getItem(key);
    } catch {
      return null;
    }
  },
  setItem: (key: string, value: string): void => {
    try {
      if (getRememberSession()) {
        localStorage.setItem(key, value);
        sessionStorage.removeItem(key);
      } else {
        sessionStorage.setItem(key, value);
        localStorage.removeItem(key);
      }
    } catch {
      // ignore storage errors
    }
  },
  removeItem: (key: string): void => {
    try {
      localStorage.removeItem(key);
      sessionStorage.removeItem(key);
    } catch {
      // ignore storage errors
    }
  },
};

const AUTH_CONFIG_CACHE_KEY = 'bankiq-auth-config';

let clientPromise: Promise<SupabaseClient> | null = null;
let cachedClient: SupabaseClient | null = null;
let cachedGoogleEnabled = true;
let cachedGithubEnabled = false;

function readCachedAuthConfig(): {
  supabaseUrl: string;
  supabaseAnonKey: string;
  googleOAuthEnabled: boolean;
  githubOAuthEnabled: boolean;
} | null {
  try {
    const raw = sessionStorage.getItem(AUTH_CONFIG_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed?.supabaseUrl && parsed?.supabaseAnonKey) {
      return {
        supabaseUrl: parsed.supabaseUrl,
        supabaseAnonKey: parsed.supabaseAnonKey,
        googleOAuthEnabled: parsed.googleOAuthEnabled !== false,
        githubOAuthEnabled: parsed.githubOAuthEnabled === true,
      };
    }
  } catch {
    // ignore cache parse errors
  }
  return null;
}

export function isGoogleOAuthEnabled(): boolean {
  return cachedGoogleEnabled;
}

export function isGithubOAuthEnabled(): boolean {
  return cachedGithubEnabled;
}

export async function getSupabaseClient(): Promise<SupabaseClient> {
  if (cachedClient) return cachedClient;
  if (clientPromise) return clientPromise;

  clientPromise = (async () => {
    let supabaseUrl = (import.meta as any).env?.VITE_SUPABASE_URL || '';
    let supabaseAnonKey = (import.meta as any).env?.VITE_SUPABASE_ANON_KEY || '';

    if (!supabaseUrl || !supabaseAnonKey) {
      const cachedCfg = readCachedAuthConfig();
      if (cachedCfg) {
        supabaseUrl = cachedCfg.supabaseUrl;
        supabaseAnonKey = cachedCfg.supabaseAnonKey;
        cachedGoogleEnabled = cachedCfg.googleOAuthEnabled;
        cachedGithubEnabled = cachedCfg.githubOAuthEnabled;
        // Silently refresh config in background without blocking auth
        fetch('/api/auth/config')
          .then((r) => (r.ok ? r.json() : null))
          .then((cfg) => {
            if (cfg?.supabaseUrl && cfg?.supabaseAnonKey) {
              sessionStorage.setItem(AUTH_CONFIG_CACHE_KEY, JSON.stringify(cfg));
              cachedGoogleEnabled = cfg.googleOAuthEnabled !== false;
              cachedGithubEnabled = cfg.githubOAuthEnabled === true;
            }
          })
          .catch(() => {});
      } else {
        const res = await fetch('/api/auth/config');
        if (!res.ok) {
          throw new Error('Could not load authentication configuration from server.');
        }
        const cfg = await res.json();
        supabaseUrl = cfg.supabaseUrl || '';
        supabaseAnonKey = cfg.supabaseAnonKey || '';
        cachedGoogleEnabled = cfg.googleOAuthEnabled !== false;
        cachedGithubEnabled = cfg.githubOAuthEnabled === true;
        try {
          if (supabaseUrl && supabaseAnonKey) {
            sessionStorage.setItem(AUTH_CONFIG_CACHE_KEY, JSON.stringify(cfg));
          }
        } catch {
          // ignore storage quota errors
        }
      }
    }

    if (!supabaseUrl || !supabaseAnonKey) {
      throw new Error('Supabase URL or anon key is missing in server configuration.');
    }

    cachedClient = createClient(supabaseUrl, supabaseAnonKey, {
      auth: {
        flowType: 'pkce',
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
        storage: adaptiveStorage,
      },
    });
    return cachedClient;
  })();

  return clientPromise;
}

// Pre-warm Supabase client on initial module load so OAuth/login clicks are instant
if (typeof window !== 'undefined') {
  void getSupabaseClient().catch(() => {});
}
