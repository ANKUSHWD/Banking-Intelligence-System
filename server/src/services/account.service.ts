import crypto from 'crypto';
import { SupabaseClient, User } from '@supabase/supabase-js';
import { createStatelessAnonClient, supabase } from '../config/supabase.js';
import { validateUploadSecurity } from '../utils/upload-security.js';

export type ResponseLanguagePreference = 'auto' | 'English' | 'Hindi' | 'Hinglish';
export type ColorModePreference = 'system' | 'light' | 'dark';
export type HighContrastPreference = 'system' | 'on' | 'off';
export type AccentPreset =
  | 'default'
  | 'sky'
  | 'indigo'
  | 'emerald'
  | 'violet'
  | 'rose'
  | 'amber'
  | 'teal'
  | 'custom';

export const VALID_RESPONSE_LANGUAGES = new Set<ResponseLanguagePreference>([
  'auto',
  'English',
  'Hindi',
  'Hinglish',
]);
export const VALID_COLOR_MODES = new Set<ColorModePreference>(['system', 'light', 'dark']);
export const VALID_HIGH_CONTRAST_MODES = new Set<HighContrastPreference>(['system', 'on', 'off']);
export const VALID_ACCENT_PRESETS = new Set<AccentPreset>([
  'default',
  'sky',
  'indigo',
  'emerald',
  'violet',
  'rose',
  'amber',
  'teal',
  'custom',
]);

const USER_SETTINGS_COLUMNS =
  'user_id, default_response_language, save_chat_history, auto_generate_titles, color_mode, high_contrast_mode, accent_preset, custom_accent_hex, created_at, updated_at';

function normalizeHexColor(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  const shortMatch = /^#?([0-9a-f]{3})$/i.exec(trimmed);
  if (shortMatch) {
    const [r, g, b] = shortMatch[1].split('');
    return `#${r}${r}${g}${g}${b}${b}`.toLowerCase();
  }
  const fullMatch = /^#?([0-9a-f]{6})$/i.exec(trimmed);
  return fullMatch ? `#${fullMatch[1].toLowerCase()}` : null;
}

export const MAX_AVATAR_BYTES = 1024 * 1024; // 1 MB
const ALLOWED_AVATAR_MIMES = new Set(['image/png', 'image/jpeg', 'image/webp']);
const AVATAR_MIME_TO_EXT: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
};

export interface ProfileRecord {
  id: string;
  full_name: string | null;
  avatar_url: string | null;
  phone_number: string | null;
  created_at: string;
  updated_at: string;
}

export interface UserSettingsRecord {
  user_id: string;
  default_response_language: ResponseLanguagePreference;
  save_chat_history: boolean;
  auto_generate_titles: boolean;
  color_mode: ColorModePreference;
  high_contrast_mode: HighContrastPreference;
  accent_preset: AccentPreset;
  custom_accent_hex: string;
  created_at: string;
  updated_at: string;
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

export interface AccountSummary {
  profile: ProfileRecord;
  settings: UserSettingsRecord;
  authMeta: AuthMetaSummary;
}

export class AccountError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

function getMetadataFullName(user: User): string | null {
  const raw = user.user_metadata?.full_name || user.user_metadata?.name;
  return typeof raw === 'string' && raw.trim() ? raw.trim().slice(0, 100) : null;
}

function getMetadataAvatarUrl(user: User): string | null {
  const raw = user.user_metadata?.avatar_url || user.user_metadata?.picture;
  if (typeof raw !== 'string' || !raw.trim()) return null;
  try {
    const parsed = new URL(raw.trim());
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.toString() : null;
  } catch {
    return null;
  }
}

async function clearUserAvatarFolder(db: SupabaseClient, userId: string): Promise<void> {
  const storageClient = db.storage.from('avatars');
  const { data: listed, error: listErr } = await storageClient.list(userId, { limit: 100 });
  if (listErr || !listed || listed.length === 0) return;

  const paths = listed
    .filter((item) => item.name && item.name !== '.emptyFolderPlaceholder')
    .map((item) => `${userId}/${item.name}`);

  if (paths.length > 0) {
    await storageClient.remove(paths);
  }
}

export class AccountService {
  static getAuthMeta(user: User): AuthMetaSummary {
    const metaProviders = Array.isArray(user.app_metadata?.providers)
      ? user.app_metadata.providers.filter((p): p is string => typeof p === 'string')
      : typeof user.app_metadata?.provider === 'string'
      ? [user.app_metadata.provider]
      : [];
    const identityProviders = Array.isArray(user.identities)
      ? user.identities
          .map((i) => i?.provider)
          .filter((p): p is string => typeof p === 'string')
      : [];
    const providers = Array.from(new Set([...metaProviders, ...identityProviders]));
    const hasPasswordIdentity = providers.includes('email');

    return {
      id: user.id,
      email: user.email || null,
      pendingEmail: (user as any).new_email || null,
      emailVerified: Boolean(user.email_confirmed_at || (user as any).confirmed_at),
      emailVerifiedAt: user.email_confirmed_at || null,
      createdAt: user.created_at,
      lastSignInAt: user.last_sign_in_at || null,
      providers,
      hasPasswordIdentity,
    };
  }

  static async getAccount(db: SupabaseClient, authUser: User): Promise<AccountSummary> {
    const userId = authUser.id;
    const { data: existingProfile, error: profErr } = await db
      .from('profiles')
      .select('id, full_name, avatar_url, phone_number, created_at, updated_at')
      .eq('id', userId)
      .maybeSingle();

    if (profErr) {
      throw new AccountError(`Failed to load profile: ${profErr.message}`, 500);
    }

    let profile = existingProfile as ProfileRecord | null;
    if (!profile) {
      const now = new Date().toISOString();
      const { data: inserted, error: insErr } = await db
        .from('profiles')
        .upsert(
          {
            id: userId,
            full_name: getMetadataFullName(authUser),
            avatar_url: getMetadataAvatarUrl(authUser),
            phone_number: null,
            created_at: authUser.created_at || now,
            updated_at: now,
          },
          { onConflict: 'id' }
        )
        .select('id, full_name, avatar_url, phone_number, created_at, updated_at')
        .single();

      if (insErr || !inserted) {
        throw new AccountError(`Failed to initialize profile: ${insErr?.message || 'Unknown error'}`, 500);
      }
      profile = inserted as ProfileRecord;
    }

    const settings = await this.getUserSettings(db, userId, true);
    return {
      profile,
      settings,
      authMeta: this.getAuthMeta(authUser),
    };
  }

  static async getUserSettings(
    db: SupabaseClient,
    userId: string,
    createIfMissing = false
  ): Promise<UserSettingsRecord> {
    const { data, error } = await db
      .from('user_settings')
      .select(USER_SETTINGS_COLUMNS)
      .eq('user_id', userId)
      .maybeSingle();

    if (!error && data) {
      return data as UserSettingsRecord;
    }

    const now = new Date().toISOString();
    const defaults: UserSettingsRecord = {
      user_id: userId,
      default_response_language: 'auto',
      save_chat_history: true,
      auto_generate_titles: true,
      color_mode: 'dark',
      high_contrast_mode: 'off',
      accent_preset: 'default',
      custom_accent_hex: '#e11d48',
      created_at: now,
      updated_at: now,
    };

    if (!createIfMissing) {
      return defaults;
    }

    const { data: inserted, error: insErr } = await db
      .from('user_settings')
      .upsert(
        {
          user_id: userId,
          default_response_language: 'auto',
          save_chat_history: true,
          auto_generate_titles: true,
          color_mode: 'dark',
          high_contrast_mode: 'off',
          accent_preset: 'default',
          custom_accent_hex: '#e11d48',
          created_at: now,
          updated_at: now,
        },
        { onConflict: 'user_id' }
      )
      .select(USER_SETTINGS_COLUMNS)
      .single();

    if (insErr || !inserted) {
      return defaults;
    }
    return inserted as UserSettingsRecord;
  }

  static async updateProfile(
    db: SupabaseClient,
    authUser: User,
    body: any
  ): Promise<ProfileRecord> {
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      throw new AccountError('Request body must be a JSON object.');
    }

    const fullName = typeof body.full_name === 'string' ? body.full_name.replace(/\s+/g, ' ').trim() : '';
    if (fullName.length < 2 || fullName.length > 100) {
      throw new AccountError('Full name must be between 2 and 100 characters.');
    }

    let phoneNumber: string | null = null;
    if (body.phone_number !== undefined && body.phone_number !== null) {
      if (typeof body.phone_number !== 'string') {
        throw new AccountError('Phone number must be a string.');
      }
      const trimmedPhone = body.phone_number.trim();
      if (trimmedPhone.length > 0) {
        if (!/^\+?[0-9\s\-()]{7,20}$/.test(trimmedPhone)) {
          throw new AccountError('Phone number must be 7–20 characters and contain only digits, spaces, +, -, or parentheses.');
        }
        phoneNumber = trimmedPhone;
      }
    }

    // Ensure profile row exists first before updating
    await this.getAccount(db, authUser);

    const now = new Date().toISOString();
    const { data, error } = await db
      .from('profiles')
      .update({
        full_name: fullName,
        phone_number: phoneNumber,
        updated_at: now,
      })
      .eq('id', authUser.id)
      .select('id, full_name, avatar_url, phone_number, created_at, updated_at')
      .single();

    if (error || !data) {
      throw new AccountError(`Failed to update profile: ${error?.message || 'Unknown error'}`, 500);
    }

    // Keep Supabase Auth user_metadata.full_name synchronized (never touches user ID or chat ownership)
    await supabase.auth.admin
      .updateUserById(authUser.id, {
        user_metadata: {
          ...(authUser.user_metadata || {}),
          full_name: fullName,
        },
      })
      .catch(() => {});

    return data as ProfileRecord;
  }

  static async uploadAvatar(
    db: SupabaseClient,
    authUser: User,
    file: { buffer: Buffer; originalname: string; mimetype: string }
  ): Promise<ProfileRecord> {
    if (!file.buffer || file.buffer.length === 0) {
      throw new AccountError('Please select a valid image file.');
    }
    if (file.buffer.length > MAX_AVATAR_BYTES) {
      throw new AccountError('Avatar image must be 1 MB or smaller.');
    }

    let securityCheck: { safeFileName: string; verifiedImageMime?: string };
    try {
      securityCheck = validateUploadSecurity(file, { mode: 'attachment' });
    } catch (err: any) {
      throw new AccountError(err?.message || 'Invalid avatar image upload.');
    }

    const mime = securityCheck.verifiedImageMime;
    if (!mime || !ALLOWED_AVATAR_MIMES.has(mime)) {
      throw new AccountError('Avatar must be a PNG, JPEG, or WebP image.');
    }

    const ext = AVATAR_MIME_TO_EXT[mime] || 'png';
    const objectPath = `${authUser.id}/avatar-${crypto.randomUUID()}.${ext}`;

    // Ensure profile row exists
    await this.getAccount(db, authUser);

    // Delete old avatar files in this user's folder before uploading the replacement
    await clearUserAvatarFolder(db, authUser.id).catch(() => {});

    const storageBucket = db.storage.from('avatars');
    const { error: uploadErr } = await storageBucket.upload(objectPath, file.buffer, {
      contentType: mime,
      upsert: true,
      cacheControl: '3600',
    });

    if (uploadErr) {
      throw new AccountError(`Failed to upload avatar image: ${uploadErr.message}`, 500);
    }

    const { data: urlData } = storageBucket.getPublicUrl(objectPath);
    const publicUrl = urlData?.publicUrl;
    if (!publicUrl) {
      throw new AccountError('Could not generate avatar URL.', 500);
    }

    const { data: updated, error: dbErr } = await db
      .from('profiles')
      .update({
        avatar_url: publicUrl,
        updated_at: new Date().toISOString(),
      })
      .eq('id', authUser.id)
      .select('id, full_name, avatar_url, phone_number, created_at, updated_at')
      .single();

    if (dbErr || !updated) {
      throw new AccountError(`Failed to save avatar URL: ${dbErr?.message || 'Unknown error'}`, 500);
    }

    return updated as ProfileRecord;
  }

  static async removeAvatar(db: SupabaseClient, authUser: User): Promise<ProfileRecord> {
    await this.getAccount(db, authUser);
    await clearUserAvatarFolder(db, authUser.id).catch(() => {});

    const { data: updated, error } = await db
      .from('profiles')
      .update({
        avatar_url: null,
        updated_at: new Date().toISOString(),
      })
      .eq('id', authUser.id)
      .select('id, full_name, avatar_url, phone_number, created_at, updated_at')
      .single();

    if (error || !updated) {
      throw new AccountError(`Failed to remove profile picture: ${error?.message || 'Unknown error'}`, 500);
    }

    return updated as ProfileRecord;
  }

  static async updateSettings(
    db: SupabaseClient,
    authUser: User,
    body: any
  ): Promise<UserSettingsRecord> {
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      throw new AccountError('Request body must be a JSON object.');
    }

    const current = await this.getUserSettings(db, authUser.id, true);
    const nextLanguage =
      body.default_response_language !== undefined
        ? body.default_response_language
        : current.default_response_language;

    if (typeof nextLanguage !== 'string' || !VALID_RESPONSE_LANGUAGES.has(nextLanguage as ResponseLanguagePreference)) {
      throw new AccountError(
        `Invalid \`default_response_language\`. Allowed values: ${Array.from(VALID_RESPONSE_LANGUAGES).join(', ')}.`
      );
    }

    const saveChatHistory =
      body.save_chat_history !== undefined ? body.save_chat_history : current.save_chat_history;
    if (typeof saveChatHistory !== 'boolean') {
      throw new AccountError('Field `save_chat_history` must be a boolean.');
    }

    const autoGenerateTitles =
      body.auto_generate_titles !== undefined ? body.auto_generate_titles : current.auto_generate_titles;
    if (typeof autoGenerateTitles !== 'boolean') {
      throw new AccountError('Field `auto_generate_titles` must be a boolean.');
    }

    const colorMode = body.color_mode !== undefined ? body.color_mode : current.color_mode;
    if (typeof colorMode !== 'string' || !VALID_COLOR_MODES.has(colorMode as ColorModePreference)) {
      throw new AccountError(
        `Invalid \`color_mode\`. Allowed values: ${Array.from(VALID_COLOR_MODES).join(', ')}.`
      );
    }

    const highContrastMode =
      body.high_contrast_mode !== undefined ? body.high_contrast_mode : current.high_contrast_mode;
    if (
      typeof highContrastMode !== 'string' ||
      !VALID_HIGH_CONTRAST_MODES.has(highContrastMode as HighContrastPreference)
    ) {
      throw new AccountError(
        `Invalid \`high_contrast_mode\`. Allowed values: ${Array.from(VALID_HIGH_CONTRAST_MODES).join(', ')}.`
      );
    }

    const accentPreset = body.accent_preset !== undefined ? body.accent_preset : current.accent_preset;
    if (typeof accentPreset !== 'string' || !VALID_ACCENT_PRESETS.has(accentPreset as AccentPreset)) {
      throw new AccountError(
        `Invalid \`accent_preset\`. Allowed values: ${Array.from(VALID_ACCENT_PRESETS).join(', ')}.`
      );
    }

    const customAccentHex =
      body.custom_accent_hex !== undefined
        ? normalizeHexColor(body.custom_accent_hex)
        : current.custom_accent_hex || '#e11d48';
    if (!customAccentHex) {
      throw new AccountError('Field `custom_accent_hex` must be a valid 3- or 6-digit hex color.');
    }

    const now = new Date().toISOString();
    const { data, error } = await db
      .from('user_settings')
      .upsert(
        {
          user_id: authUser.id,
          default_response_language: nextLanguage,
          save_chat_history: saveChatHistory,
          auto_generate_titles: autoGenerateTitles,
          color_mode: colorMode,
          high_contrast_mode: highContrastMode,
          accent_preset: accentPreset,
          custom_accent_hex: customAccentHex,
          updated_at: now,
        },
        { onConflict: 'user_id' }
      )
      .select(USER_SETTINGS_COLUMNS)
      .single();

    if (error || !data) {
      throw new AccountError(`Failed to save settings: ${error?.message || 'Unknown error'}`, 500);
    }

    return data as UserSettingsRecord;
  }

  static async verifyReauthentication(
    authUser: User,
    params: { currentPassword?: string; confirmationEmail?: string }
  ): Promise<void> {
    const authMeta = this.getAuthMeta(authUser);
    if (authMeta.hasPasswordIdentity) {
      const pw = typeof params.currentPassword === 'string' ? params.currentPassword : '';
      if (!pw || pw.length > 128) {
        throw new AccountError('Current password is required to verify your identity.', 401);
      }
      if (!authUser.email) {
        throw new AccountError('Account email is missing.', 400);
      }
      const stateless = createStatelessAnonClient();
      const { data, error } = await stateless.auth.signInWithPassword({
        email: authUser.email,
        password: pw,
      });
      if (error || !data?.user || data.user.id !== authUser.id) {
        throw new AccountError('Current password is incorrect.', 401);
      }
      return;
    }

    // OAuth-only account without password credential: require exact registered email confirmation
    const enteredEmail = typeof params.confirmationEmail === 'string' ? params.confirmationEmail.trim().toLowerCase() : '';
    const actualEmail = (authUser.email || '').trim().toLowerCase();
    if (!actualEmail || enteredEmail !== actualEmail) {
      throw new AccountError('Please confirm your registered email address to authorize this action.', 401);
    }
  }

  static async exportAccountData(
    db: SupabaseClient,
    authUser: User,
    scope: 'all' | 'account' | 'chats'
  ) {
    const summary = await this.getAccount(db, authUser);
    const result: Record<string, any> = {
      exportedAt: new Date().toISOString(),
      scope,
    };

    if (scope === 'all' || scope === 'account') {
      result.account = {
        id: summary.authMeta.id,
        email: summary.authMeta.email,
        pendingEmail: summary.authMeta.pendingEmail,
        emailVerified: summary.authMeta.emailVerified,
        emailVerifiedAt: summary.authMeta.emailVerifiedAt,
        createdAt: summary.authMeta.createdAt,
        lastSignInAt: summary.authMeta.lastSignInAt,
        providers: summary.authMeta.providers,
      };
      result.profile = summary.profile;
      result.settings = summary.settings;
    }

    if (scope === 'all' || scope === 'chats') {
      const { data: chats, error: chatsErr } = await db
        .from('chats')
        .select('id, title, created_at, updated_at')
        .eq('user_id', authUser.id)
        .order('updated_at', { ascending: false })
        .limit(500);
      if (chatsErr) {
        throw new AccountError(`Failed to export conversations: ${chatsErr.message}`, 500);
      }

      const { data: messages, error: msgsErr } = await db
        .from('messages')
        .select('id, chat_id, role, content, metadata, created_at')
        .eq('user_id', authUser.id)
        .order('created_at', { ascending: true })
        .limit(5000);
      if (msgsErr) {
        throw new AccountError(`Failed to export conversation messages: ${msgsErr.message}`, 500);
      }

      const messagesByChat = new Map<string, any[]>();
      for (const m of messages || []) {
        const list = messagesByChat.get(m.chat_id) || [];
        list.push({
          id: m.id,
          role: m.role,
          content: m.content,
          citations: m.metadata?.citations || undefined,
          attachments: m.metadata?.attachments || undefined,
          createdAt: m.created_at,
        });
        messagesByChat.set(m.chat_id, list);
      }

      result.conversations = (chats || []).map((c) => ({
        id: c.id,
        title: c.title,
        createdAt: c.created_at,
        updatedAt: c.updated_at,
        messages: messagesByChat.get(c.id) || [],
      }));
    }

    return result;
  }

  static async deleteAllChats(db: SupabaseClient, authUser: User): Promise<{ deletedChats: number }> {
    const { data: existingChats, error: countErr } = await db
      .from('chats')
      .select('id')
      .eq('user_id', authUser.id);
    if (countErr) {
      throw new AccountError(`Failed to inspect conversations: ${countErr.message}`, 500);
    }

    const { error: msgErr } = await db.from('messages').delete().eq('user_id', authUser.id);
    if (msgErr) {
      throw new AccountError(`Failed to delete conversation messages: ${msgErr.message}`, 500);
    }

    const { error: chatErr } = await db.from('chats').delete().eq('user_id', authUser.id);
    if (chatErr) {
      throw new AccountError(`Failed to delete conversations: ${chatErr.message}`, 500);
    }

    return { deletedChats: (existingChats || []).length };
  }

  static async deleteAccountPermanently(
    db: SupabaseClient,
    authUser: User,
    params: { confirmation?: string; currentPassword?: string; confirmationEmail?: string }
  ): Promise<void> {
    const confirmation = typeof params.confirmation === 'string' ? params.confirmation.trim() : '';
    const enteredEmail =
      typeof params.confirmationEmail === 'string' ? params.confirmationEmail.trim().toLowerCase() : '';
    const actualEmail = (authUser.email || '').trim().toLowerCase();

    if (enteredEmail) {
      if (!actualEmail || enteredEmail !== actualEmail) {
        throw new AccountError(
          'Unregistered email ID. This email does not match your registered account.',
          400
        );
      }
    } else if (confirmation !== 'DELETE') {
      throw new AccountError('Registered email confirmation is required.', 400);
    }

    await this.verifyReauthentication(authUser, {
      currentPassword: params.currentPassword,
      confirmationEmail: params.confirmationEmail,
    });

    const userId = authUser.id;
    await clearUserAvatarFolder(db, userId).catch(() => {});

    const { error: msgErr } = await db.from('messages').delete().eq('user_id', userId);
    if (msgErr) {
      throw new AccountError(`Failed deleting user messages: ${msgErr.message}`, 500);
    }

    const { error: chatErr } = await db.from('chats').delete().eq('user_id', userId);
    if (chatErr) {
      throw new AccountError(`Failed deleting user chats: ${chatErr.message}`, 500);
    }

    const { error: setErr } = await db.from('user_settings').delete().eq('user_id', userId);
    if (setErr) {
      throw new AccountError(`Failed deleting user settings: ${setErr.message}`, 500);
    }

    const { error: profErr } = await db.from('profiles').delete().eq('id', userId);
    if (profErr) {
      throw new AccountError(`Failed deleting user profile: ${profErr.message}`, 500);
    }

    const { error: authErr } = await supabase.auth.admin.deleteUser(userId);
    if (authErr) {
      throw new AccountError(`Failed deleting authentication user: ${authErr.message}`, 500);
    }
  }
}
