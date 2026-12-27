-- ==============================================================================
-- Migration 006: Sync Appearance Preferences in user_settings
-- Idempotent: safe to run repeatedly via `npm run db:migrate`
-- ==============================================================================

ALTER TABLE public.user_settings
    ADD COLUMN IF NOT EXISTS color_mode TEXT NOT NULL DEFAULT 'dark',
    ADD COLUMN IF NOT EXISTS high_contrast_mode TEXT NOT NULL DEFAULT 'off',
    ADD COLUMN IF NOT EXISTS accent_preset TEXT NOT NULL DEFAULT 'default',
    ADD COLUMN IF NOT EXISTS custom_accent_hex TEXT NOT NULL DEFAULT '#0284c7';

ALTER TABLE public.user_settings
    DROP CONSTRAINT IF EXISTS user_settings_color_mode_check;
ALTER TABLE public.user_settings
    ADD CONSTRAINT user_settings_color_mode_check
    CHECK (color_mode IN ('system', 'light', 'dark'));

ALTER TABLE public.user_settings
    DROP CONSTRAINT IF EXISTS user_settings_high_contrast_mode_check;
ALTER TABLE public.user_settings
    ADD CONSTRAINT user_settings_high_contrast_mode_check
    CHECK (high_contrast_mode IN ('system', 'on', 'off'));

ALTER TABLE public.user_settings
    DROP CONSTRAINT IF EXISTS user_settings_accent_preset_check;
ALTER TABLE public.user_settings
    ADD CONSTRAINT user_settings_accent_preset_check
    CHECK (accent_preset IN ('default', 'indigo', 'emerald', 'violet', 'rose', 'amber', 'teal', 'custom'));

ALTER TABLE public.user_settings
    DROP CONSTRAINT IF EXISTS user_settings_custom_accent_hex_check;
ALTER TABLE public.user_settings
    ADD CONSTRAINT user_settings_custom_accent_hex_check
    CHECK (custom_accent_hex ~ '^#[0-9a-f]{6}$');
