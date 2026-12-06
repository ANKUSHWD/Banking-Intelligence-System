import { createClient, SupabaseClient } from '@supabase/supabase-js';
import dotenv from 'dotenv';
import path from 'path';

// Load environment variables from server root or project root
dotenv.config({ path: path.resolve(process.cwd(), '.env') });
dotenv.config({ path: path.resolve(process.cwd(), '../.env') });

const supabaseUrl = process.env.SUPABASE_URL || '';
const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
const supabaseAnonKey = process.env.SUPABASE_ANON_KEY || '';
const supabaseKey = supabaseServiceKey || supabaseAnonKey;

if (!supabaseUrl || !supabaseKey) {
  console.warn(
    '⚠️ [Supabase Config] Missing SUPABASE_URL or SUPABASE_KEY. Please verify your .env file.'
  );
} else if (!supabaseServiceKey) {
  console.warn(
    '⚠️ [Supabase Config] Missing SUPABASE_SERVICE_ROLE_KEY; server admin/ingestion operations may be restricted by RLS.'
  );
}

// Server-side client (service role when configured) for RAG index & token verification
export const supabase = createClient(supabaseUrl, supabaseKey, {
  auth: {
    persistSession: false,
    autoRefreshToken: false,
  },
});

/**
 * Creates a per-request Supabase client scoped to the verified user's JWT so PostgreSQL RLS
 * (`auth.uid() = user_id`) is enforced at the database layer.
 */
export function createUserSupabaseClient(accessToken: string): SupabaseClient {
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

export function getPublicAuthConfig() {
  return {
    supabaseUrl,
    supabaseAnonKey,
    configured: Boolean(supabaseUrl && supabaseAnonKey),
  };
}
