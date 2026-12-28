-- ==============================================================================
-- Migration 007: Make Rose (#e11d48) the default accent and allow 'sky' preset
-- Idempotent: safe to run repeatedly via `npm run db:migrate`
-- ==============================================================================

ALTER TABLE public.user_settings
    ALTER COLUMN custom_accent_hex SET DEFAULT '#e11d48';

ALTER TABLE public.user_settings
    DROP CONSTRAINT IF EXISTS user_settings_accent_preset_check;
ALTER TABLE public.user_settings
    ADD CONSTRAINT user_settings_accent_preset_check
    CHECK (accent_preset IN ('default', 'sky', 'indigo', 'emerald', 'violet', 'rose', 'amber', 'teal', 'custom'));
