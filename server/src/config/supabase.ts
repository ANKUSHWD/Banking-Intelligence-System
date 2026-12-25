import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { getEnv } from './runtime-env.js';

let cachedKeySignature = '';
let cachedClient: SupabaseClient | null = null;

function resolveSupabaseConfig() {
  const supabaseUrl = getEnv('SUPABASE_URL') || '';
  const supabaseServiceKey = getEnv('SUPABASE_SERVICE_ROLE_KEY') || '';
  const supabaseAnonKey = getEnv('SUPABASE_ANON_KEY') || '';
  return {
    supabaseUrl,
    supabaseServiceKey,
    supabaseAnonKey,
    supabaseKey: supabaseServiceKey || supabaseAnonKey,
  };
}

function getSupabaseClient(): SupabaseClient {
  const { supabaseUrl, supabaseServiceKey, supabaseKey } = resolveSupabaseConfig();
  const sig = `${supabaseUrl}|${supabaseKey}`;
  if (cachedClient && cachedKeySignature === sig) {
    return cachedClient;
  }

  if (!supabaseUrl || !supabaseKey) {
    console.warn(
      '⚠️ [Supabase Config] Missing SUPABASE_URL or SUPABASE_KEY. Please verify your environment configuration.'
    );
  } else if (!supabaseServiceKey) {
    console.warn(
      '⚠️ [Supabase Config] Missing SUPABASE_SERVICE_ROLE_KEY; server admin/ingestion operations may be restricted by RLS.'
    );
  }

  cachedKeySignature = sig;
  cachedClient = createClient(supabaseUrl, supabaseKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  });
  return cachedClient;
}

// Server-side client (lazy proxy so both Node scripts and Cloudflare Workers resolve runtime env bindings cleanly)
export const supabase = new Proxy({} as SupabaseClient, {
  get(_target, prop) {
    const client = getSupabaseClient();
    const value = Reflect.get(client, prop, client);
    return typeof value === 'function' ? value.bind(client) : value;
  },
});

/**
 * Creates a per-request Supabase client scoped to the verified user's JWT so PostgreSQL RLS
 * (`auth.uid() = user_id`) is enforced at the database layer.
 */
export function createUserSupabaseClient(accessToken: string): SupabaseClient {
  const { supabaseUrl, supabaseAnonKey, supabaseKey } = resolveSupabaseConfig();
  const clientKey = supabaseAnonKey || supabaseKey;
  return createClient(supabaseUrl, clientKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
    global: {
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    },
  });
}

export function createStatelessAnonClient(): SupabaseClient {
  const { supabaseUrl, supabaseAnonKey, supabaseKey } = resolveSupabaseConfig();
  return createClient(supabaseUrl, supabaseAnonKey || supabaseKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  });
}

export function getPublicAuthConfig() {
  const { supabaseUrl, supabaseAnonKey } = resolveSupabaseConfig();
  return {
    supabaseUrl,
    supabaseAnonKey,
    configured: Boolean(supabaseUrl && supabaseAnonKey),
    googleOAuthEnabled: getEnv('AUTH_GOOGLE_ENABLED') !== 'false',
    githubOAuthEnabled: getEnv('AUTH_GITHUB_ENABLED') === 'true',
  };
}
